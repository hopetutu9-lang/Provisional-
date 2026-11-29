import { all, first, insertId, run } from "./database";
import { syncAccount, readSettings, writeSettings } from "./account";
import { config } from "./env";
import { futuresRequest, getSavedCredentials, publicFuturesRequest } from "./exchange";
import type { BotSettings, SignalRecord } from "./types";
import { HttpError } from "./types";

interface SymbolFilter {
  filterType: string;
  stepSize?: string;
  minQty?: string;
  tickSize?: string;
  minNotional?: string;
  notional?: string;
}

interface ExchangeInfo {
  symbols: Array<{ symbol: string; filters: SymbolFilter[] }>;
}

interface ExchangeOrder {
  orderId: number;
  status: string;
  executedQty?: string;
  avgPrice?: string;
  origQty?: string;
  price?: string;
  updateTime?: number;
  symbol?: string;
}

function decimalPlaces(value: string): number {
  const normalized = value.replace(/0+$/, "");
  return normalized.includes(".") ? normalized.length - normalized.indexOf(".") - 1 : 0;
}

function formatStep(value: number, step: string): string {
  const precision = decimalPlaces(step);
  const factor = 10 ** precision;
  const floored = Math.floor(value * factor + 1e-10) / factor;
  return floored.toFixed(precision);
}

async function exchangeFilters(symbol: string) {
  const settings = readSettings();
  const info = await publicFuturesRequest<ExchangeInfo>(
    settings.environment,
    "/fapi/v1/exchangeInfo",
  );
  const entry = info.symbols.find((item) => item.symbol === symbol);
  if (!entry) throw new HttpError(400, `Binance does not list ${symbol} for USDT-M futures.`);
  const lot = entry.filters.find((filter) => filter.filterType === "LOT_SIZE");
  const price = entry.filters.find((filter) => filter.filterType === "PRICE_FILTER");
  const notional = entry.filters.find(
    (filter) => filter.filterType === "MIN_NOTIONAL" || filter.filterType === "NOTIONAL",
  );
  if (!lot?.stepSize || !price?.tickSize) {
    throw new HttpError(502, `Binance did not return quantity and price precision for ${symbol}.`);
  }
  return {
    stepSize: lot.stepSize,
    minQty: Number(lot.minQty ?? 0),
    tickSize: price.tickSize,
    minNotional: Number(notional?.minNotional ?? notional?.notional ?? 5),
  };
}

function formatPrice(value: number, tick: string): string {
  const precision = decimalPlaces(tick);
  const factor = 10 ** precision;
  const rounded = Math.round(value * factor) / factor;
  return rounded.toFixed(precision);
}

function tradingGate(settings: BotSettings): void {
  if (settings.botStatus !== "running") {
    throw new HttpError(409, "Bot is not running. Start the bot before placing an automatic entry.");
  }
  if (!settings.autoTrading) {
    throw new HttpError(409, "Automatic trading is disabled.");
  }
  if (
    settings.environment === "real" &&
    (!config.enableLiveTrading || !settings.liveTradingEnabled)
  ) {
    throw new HttpError(403, "Real trading is locked. Enable the deployment gate and confirm live trading as admin.");
  }
}

async function checkRiskGuards(
  settings: BotSettings,
  symbol: string,
): Promise<{ walletBalance: number; availableMargin: number }> {
  const account = await syncAccount();
  if (!account.connected || account.walletBalance === null || account.availableMargin === null) {
    throw new HttpError(409, "Binance account is not connected.");
  }
  if (account.environment !== settings.environment) {
    throw new HttpError(409, "Saved Binance credentials do not match the selected environment.");
  }
  if (account.positions.length >= settings.maxPositions) {
    throw new HttpError(409, "Maximum open position limit reached.");
  }
  if (account.positions.some((position) => position.symbol === symbol)) {
    throw new HttpError(409, `An open position already exists for ${symbol}.`);
  }
  const day = new Date().toISOString().slice(0, 10);
  const daily = all<{ pnl: number }>(
    "SELECT pnl FROM trade_history WHERE status = 'closed' AND substr(closed_at,1,10) = ?",
    [day],
  ).reduce((sum, trade) => sum + Number(trade.pnl), 0);
  if (daily <= -(account.walletBalance * settings.dailyLossLimitPct) / 100) {
    const next = { ...settings, botStatus: "paused" as const, autoTrading: false };
    writeSettings(next);
    log("warning", "Daily loss limit reached. Automatic entries were paused.");
    throw new HttpError(409, "Daily loss limit reached. Automatic entries are paused.");
  }
  if (account.availableMargin <= 0) {
    throw new HttpError(409, "Binance reports no available margin.");
  }
  return {
    walletBalance: account.walletBalance,
    availableMargin: account.availableMargin,
  };
}

function log(
  level: "info" | "warning" | "error" | "trade",
  message: string,
): void {
  const clean = message
    .replace(/(?:api[_ -]?key|secret|signature|token)[=: ]+[^\s,;]+/gi, "[redacted]")
    .slice(0, 300);
  run("INSERT INTO logs(level,message,created_at) VALUES (?,?,?)", [
    level,
    clean,
    new Date().toISOString(),
  ]);
}

function saveOrder(symbol: string, order: ExchangeOrder, side: string, type: string): void {
  run(
    `INSERT INTO orders(symbol,exchange_order_id,side,type,status,quantity,price,payload_json,updated_at)
     VALUES (?,?,?,?,?,?,?,?,?)`,
    [
      symbol,
      String(order.orderId),
      side,
      type,
      order.status,
      Number(order.executedQty ?? order.origQty ?? 0),
      Number(order.avgPrice ?? order.price ?? 0),
      JSON.stringify(order),
      new Date().toISOString(),
    ],
  );
}

export async function executeSignal(signal: SignalRecord): Promise<void> {
  const settings = readSettings();
  tradingGate(settings);
  const credentials = getSavedCredentials();
  if (!credentials) throw new HttpError(409, "Connect Binance API credentials before automatic trading.");
  const account = await checkRiskGuards(settings, signal.symbol);
  const distance = Math.abs(signal.entry - signal.stopLoss);
  if (!Number.isFinite(distance) || distance <= 0 || signal.status !== "accepted") {
    throw new HttpError(400, "Signal is not valid for execution.");
  }

  const filters = await exchangeFilters(signal.symbol);
  const riskAmount = (account.walletBalance * settings.riskPerTradePct) / 100;
  const riskQuantity = riskAmount / distance;
  const maxNotionalQuantity =
    (account.availableMargin * settings.leverage * 0.9) / signal.entry;
  const quantity = Number(
    formatStep(Math.min(riskQuantity, maxNotionalQuantity), filters.stepSize),
  );
  if (quantity < filters.minQty || quantity * signal.entry < filters.minNotional) {
    throw new HttpError(409, `Calculated size for ${signal.symbol} is below Binance's minimum quantity or notional.`);
  }

  try {
    await futuresRequest(credentials, "POST", "/fapi/v1/leverage", {
      symbol: signal.symbol,
      leverage: settings.leverage,
    });
    try {
      await futuresRequest(credentials, "POST", "/fapi/v1/marginType", {
        symbol: signal.symbol,
        marginType: settings.marginMode,
      });
    } catch (error) {
      if (!(error instanceof HttpError) || !/no need to change margin type/i.test(error.message)) {
        throw error;
      }
    }

    const side = signal.direction === "LONG" ? "BUY" : "SELL";
    const exitSide = signal.direction === "LONG" ? "SELL" : "BUY";
    const entryOrder = await futuresRequest<ExchangeOrder>(
      credentials,
      "POST",
      "/fapi/v1/order",
      {
        symbol: signal.symbol,
        side,
        type: "MARKET",
        quantity: formatStep(quantity, filters.stepSize),
        newOrderRespType: "RESULT",
        newClientOrderId: `ict_${signal.id}_${Date.now()}`.slice(0, 36),
      },
    );
    saveOrder(signal.symbol, entryOrder, side, "MARKET");
    const filledQuantity = Number(entryOrder.executedQty ?? 0);
    const averagePrice = Number(entryOrder.avgPrice ?? signal.entry);
    if (!Number.isFinite(filledQuantity) || filledQuantity <= 0) {
      throw new HttpError(502, "Binance accepted the order but reported no executed quantity.");
    }

    run(
      `INSERT INTO trade_history(symbol,direction,status,entry,exit,quantity,leverage,pnl,exchange_order_id,created_at)
       VALUES (?,?, 'open', ?, NULL, ?, ?, 0, ?, ?)`,
      [
        signal.symbol,
        signal.direction,
        averagePrice,
        filledQuantity,
        settings.leverage,
        String(entryOrder.orderId),
        new Date().toISOString(),
      ],
    );
    run("UPDATE signals SET status = 'open' WHERE id = ?", [signal.id]);

    let stopOrder: ExchangeOrder;
    try {
      stopOrder = await futuresRequest<ExchangeOrder>(
        credentials,
        "POST",
        "/fapi/v1/order",
        {
          symbol: signal.symbol,
          side: exitSide,
          type: "STOP_MARKET",
          stopPrice: formatPrice(signal.stopLoss, filters.tickSize),
          closePosition: true,
          workingType: "MARK_PRICE",
          newClientOrderId: `ict_sl_${signal.id}_${Date.now()}`.slice(0, 36),
        },
      );
    } catch (error) {
      throw new HttpError(
        502,
        `Protective stop could not be placed: ${publicError(error)}`,
      );
    }
    saveOrder(signal.symbol, stopOrder, exitSide, "STOP_MARKET");
    if (!Number.isFinite(Number(stopOrder.orderId)) || Number(stopOrder.orderId) <= 0) {
      throw new HttpError(502, "Protective stop order was not confirmed by Binance.");
    }
    const openAfterStop = await futuresRequest<ExchangeOrder[]>(
      credentials,
      "GET",
      "/fapi/v1/openOrders",
      { symbol: signal.symbol },
    ).catch((error) => {
      throw new HttpError(
        502,
        `Protective stop could not be verified: ${publicError(error)}`,
      );
    });
    if (!openAfterStop.some((order) => Number(order.orderId) === Number(stopOrder.orderId))) {
      throw new HttpError(502, "Protective stop could not be verified on Binance.");
    }

    const partialOne = Number(formatStep(filledQuantity / 3, filters.stepSize));
    const partialTwo = Number(formatStep(filledQuantity / 3, filters.stepSize));
    const partialThree = Number(
      (filledQuantity - partialOne - partialTwo).toFixed(decimalPlaces(filters.stepSize)),
    );
    const partials = [partialOne, partialTwo, partialThree];
    let takeProfitPlaced = false;
    for (let index = 0; index < 3; index += 1) {
      const part = partials[index]!;
      if (part < filters.minQty) continue;
      const target = signal.takeProfits[index];
      if (!target || !Number.isFinite(target)) continue;
      try {
        const tp = await futuresRequest<ExchangeOrder>(
          credentials,
          "POST",
          "/fapi/v1/order",
          {
            symbol: signal.symbol,
            side: exitSide,
            type: "TAKE_PROFIT_MARKET",
            stopPrice: formatPrice(target, filters.tickSize),
            quantity: formatStep(part, filters.stepSize),
            reduceOnly: true,
            workingType: "MARK_PRICE",
            newClientOrderId: `ict_tp${index + 1}_${signal.id}_${Date.now()}`.slice(0, 36),
          },
        );
        saveOrder(signal.symbol, tp, exitSide, `TAKE_PROFIT_${index + 1}`);
        takeProfitPlaced = true;
      } catch (error) {
        log("warning", `Position opened for ${signal.symbol}; TP${index + 1} was rejected. Protective SL remains active.`);
      }
    }
    if (!takeProfitPlaced) {
      log("warning", `Position opened for ${signal.symbol}; Binance minimum quantity prevented TP1–TP3 placement. Protective SL remains active.`);
    }
    log("trade", `Opened ${signal.direction} ${signal.symbol}; Binance confirmed the protective stop.`);
  } catch (error) {
    const latest = readSettings();
    const next = { ...latest, autoTrading: false };
    if (error instanceof HttpError && /protective stop|no executed quantity/i.test(error.message)) {
      next.botStatus = "emergency";
      next.autoTrading = false;
      log("error", `Emergency halt for ${signal.symbol}: protective order confirmation failed. Review the open exchange position immediately.`);
    } else {
      log("error", `Automatic entry for ${signal.symbol} failed: ${publicError(error)}`);
    }
    writeSettings(next);
    throw error;
  }
}

function publicError(error: unknown): string {
  return error instanceof HttpError
    ? error.message
    : "Exchange operation failed. Review Binance status and the server logs.";
}

export async function closeExchangePosition(symbol: string): Promise<{
  success: boolean;
  message: string;
  orderId: number | null;
}> {
  const credentials = getSavedCredentials();
  if (!credentials) throw new HttpError(409, "Binance API is not connected.");
  const account = await syncAccount();
  const position = account.positions.find((item) => item.symbol === symbol);
  if (!position) throw new HttpError(409, `No open position exists for ${symbol}.`);
  const filters = await exchangeFilters(symbol);
  const side = position.direction === "LONG" ? "SELL" : "BUY";
  const result = await futuresRequest<ExchangeOrder>(
    credentials,
    "POST",
    "/fapi/v1/order",
    {
      symbol,
      side,
      type: "MARKET",
      quantity: formatStep(position.quantity, filters.stepSize),
      reduceOnly: true,
      newOrderRespType: "RESULT",
      newClientOrderId: `ict_close_${Date.now()}`.slice(0, 36),
    },
  );
  saveOrder(symbol, result, side, "MARKET_CLOSE");
  await futuresRequest(credentials, "DELETE", "/fapi/v1/allOpenOrders", { symbol }).catch((error) => {
    log("warning", `Position close submitted for ${symbol}; cancel remaining conditional orders manually if needed.`);
  });
  const price = Number(result.avgPrice ?? position.markPrice);
  const executedQuantity = Number(result.executedQty ?? position.quantity);
  const pnl =
    position.direction === "LONG"
      ? (price - position.entryPrice) * executedQuantity
      : (position.entryPrice - price) * executedQuantity;
  const trade = first<{ id: number }>(
    "SELECT id FROM trade_history WHERE symbol = ? AND status = 'open' ORDER BY id DESC LIMIT 1",
    [symbol],
  );
  if (trade) {
    run(
      "UPDATE trade_history SET status = 'closed', exit = ?, pnl = ?, closed_at = ? WHERE id = ?",
      [price, pnl, new Date().toISOString(), trade.id],
    );
    run("UPDATE signals SET status = 'closed' WHERE symbol = ? AND status = 'open'", [symbol]);
  }
  await syncAccount();
  log("trade", `Close order submitted for ${symbol}; verify the final fill in Binance order history.`);
  return {
    success: true,
    message: `Binance accepted the reduce-only close order for ${symbol}.`,
    orderId: result.orderId ?? null,
  };
}

export async function listExchangeOrders() {
  const credentials = getSavedCredentials();
  if (!credentials) return [];
  const orders = await futuresRequest<Array<{
    symbol: string;
    orderId: number;
    side: string;
    type: string;
    status: string;
    origQty: string;
    price: string;
    updateTime: number;
  }>>(credentials, "GET", "/fapi/v1/openOrders");
  return orders.map((order) => ({
    symbol: order.symbol,
    orderId: order.orderId,
    side: order.side,
    type: order.type,
    status: order.status,
    quantity: Number(order.origQty),
    price: Number(order.price),
    updateTime: order.updateTime,
  }));
}

export async function setExchangeLeverage(symbol: string, leverage: number) {
  const credentials = getSavedCredentials();
  if (!credentials) throw new HttpError(409, "Connect Binance API before changing leverage.");
  const result = await futuresRequest<{ leverage: number }>(
    credentials,
    "POST",
    "/fapi/v1/leverage",
    { symbol, leverage },
  );
  return { success: true, message: `${symbol} leverage set to ${result.leverage}x.`, orderId: null };
}

export async function setExchangeMarginMode(
  symbol: string,
  marginMode: "ISOLATED" | "CROSSED",
) {
  const credentials = getSavedCredentials();
  if (!credentials) throw new HttpError(409, "Connect Binance API before changing margin mode.");
  try {
    await futuresRequest(credentials, "POST", "/fapi/v1/marginType", {
      symbol,
      marginType: marginMode,
    });
  } catch (error) {
    if (!(error instanceof HttpError) || !/no need to change margin type/i.test(error.message)) {
      throw error;
    }
  }
  return { success: true, message: `${symbol} margin mode set to ${marginMode}.`, orderId: null };
}

export async function validateCredentials(
  apiKey: string,
  apiSecret: string,
  environment: "testnet" | "real",
): Promise<void> {
  const account = await futuresRequest<{ canTrade: boolean }>(
    { apiKey, apiSecret, environment },
    "GET",
    "/fapi/v2/account",
  );
  if (account.canTrade === false) {
    throw new HttpError(403, "The Binance API key does not have USDT-M futures trading enabled.");
  }
}

export function persistCredentials(
  apiKeyCiphertext: string,
  apiSecretCiphertext: string,
  environment: "testnet" | "real",
): void {
  const now = new Date().toISOString();
  run(
    `INSERT INTO encrypted_api_credentials
      (id,api_key_ciphertext,api_secret_ciphertext,environment,validated_at,updated_at)
      VALUES (1,?,?,?,?,?)
      ON CONFLICT(id) DO UPDATE SET
        api_key_ciphertext=excluded.api_key_ciphertext,
        api_secret_ciphertext=excluded.api_secret_ciphertext,
        environment=excluded.environment,
        validated_at=excluded.validated_at,
        updated_at=excluded.updated_at`,
    [apiKeyCiphertext, apiSecretCiphertext, environment, now, now],
  );
  const settings = readSettings();
  writeSettings({ ...settings, environment });
  log("info", `Binance ${environment} credentials were validated and encrypted.`);
}

export function disconnectCredentials(): void {
  run("DELETE FROM encrypted_api_credentials WHERE id = 1");
  const settings = readSettings();
  writeSettings({ ...settings, autoTrading: false });
  log("warning", "Binance API credentials were disconnected. Automatic trading is disabled.");
}

export function createTradeRecordFromRejected(
  symbol: string,
  direction: "LONG" | "SHORT",
  entry: number,
  quantity: number,
  reason: string,
): void {
  run(
    `INSERT INTO trade_history(symbol,direction,status,entry,exit,quantity,leverage,pnl,created_at)
     VALUES (?,?,'rejected',?,NULL,?,?,0,?)`,
    [symbol, direction, entry, quantity, readSettings().leverage, new Date().toISOString()],
  );
  const id = insertId();
  log("warning", `Rejected trade ${id} (${symbol}): ${reason}`);
}
