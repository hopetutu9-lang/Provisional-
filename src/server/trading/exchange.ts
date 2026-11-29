import { createHmac } from "node:crypto";
import { first } from "./database";
import { decryptSecret } from "./credentials";
import type { Candle, CredentialsRecord, EnvironmentName } from "./types";
import { HttpError } from "./types";

const hosts: Record<EnvironmentName, string> = {
  testnet: "https://testnet.binancefuture.com",
  real: "https://fapi.binance.com",
};

export interface Ticker {
  symbol: string;
  lastPrice: number;
  changePercent: number;
  quoteVolume: number;
  highPrice: number;
  lowPrice: number;
}

type RawTicker = {
  symbol: string;
  lastPrice: string;
  priceChangePercent: string;
  quoteVolume: string;
  highPrice: string;
  lowPrice: string;
};

export function getSavedCredentials(): CredentialsRecord | null {
  const row = first<{
    api_key_ciphertext: string;
    api_secret_ciphertext: string;
    environment: EnvironmentName;
  }>("SELECT api_key_ciphertext, api_secret_ciphertext, environment FROM encrypted_api_credentials WHERE id = 1");
  if (!row) return null;
  return {
    apiKey: decryptSecret(row.api_key_ciphertext),
    apiSecret: decryptSecret(row.api_secret_ciphertext),
    environment: row.environment,
  };
}

export async function futuresRequest<T>(
  credentials: CredentialsRecord,
  method: "GET" | "POST" | "DELETE",
  endpoint: string,
  values: Record<string, string | number | boolean> = {},
): Promise<T> {
  const params = new URLSearchParams();
  for (const [key, value] of Object.entries(values)) params.set(key, String(value));
  params.set("timestamp", String(Date.now()));
  params.set("recvWindow", "5000");
  const signature = createHmac("sha256", credentials.apiSecret)
    .update(params.toString())
    .digest("hex");
  params.set("signature", signature);

  const url = `${hosts[credentials.environment]}${endpoint}?${params.toString()}`;
  let response: Response;
  try {
    response = await fetch(url, {
      method,
      headers: { "X-MBX-APIKEY": credentials.apiKey, Accept: "application/json" },
      signal: AbortSignal.timeout(15000),
    });
  } catch (error) {
    if (error instanceof DOMException && error.name === "TimeoutError") {
      throw new HttpError(504, "Binance did not respond before the request timed out.");
    }
    throw new HttpError(502, "Could not reach Binance. Check the exchange connection and try again.");
  }

  const data = await response.json().catch(() => null) as
    | { code?: number; msg?: string }
    | null;
  if (!response.ok) {
    if (response.status === 429 || response.status === 418) {
      throw new HttpError(429, "Binance rate limit reached. Wait briefly before trying again.");
    }
    const message =
      typeof data?.msg === "string" ? safeExchangeMessage(data.msg) : "";
    throw new HttpError(
      response.status >= 500 ? 502 : response.status,
      message || `Binance rejected the request (${response.status}).`,
    );
  }
  return data as T;
}

function safeExchangeMessage(message: string): string {
  return message
    .replace(/(?:api[_ -]?key|secret|signature|token)[=: ]+[^\s,;]+/gi, "[redacted]")
    .slice(0, 200);
}

export async function publicFuturesRequest<T>(
  environment: EnvironmentName,
  endpoint: string,
): Promise<T> {
  let response: Response;
  try {
    response = await fetch(`${hosts[environment]}${endpoint}`, {
      headers: { Accept: "application/json" },
      signal: AbortSignal.timeout(15000),
    });
  } catch {
    throw new HttpError(502, "Could not load Binance futures market data.");
  }
  if (!response.ok) {
    if (response.status === 429) {
      throw new HttpError(429, "Binance market data is rate limited. Try again shortly.");
    }
    throw new HttpError(502, `Binance market data request failed (${response.status}).`);
  }
  return await response.json() as T;
}

export async function marketTickers(environment: EnvironmentName): Promise<Ticker[]> {
  const rows = await publicFuturesRequest<RawTicker[]>(
    environment,
    "/fapi/v1/ticker/24hr",
  );
  return rows
    .filter((row) => row.symbol.endsWith("USDT"))
    .map((row) => ({
      symbol: row.symbol,
      lastPrice: Number(row.lastPrice),
      changePercent: Number(row.priceChangePercent),
      quoteVolume: Number(row.quoteVolume),
      highPrice: Number(row.highPrice),
      lowPrice: Number(row.lowPrice),
    }))
    .filter((row) => Number.isFinite(row.lastPrice))
    .sort((a, b) => b.quoteVolume - a.quoteVolume);
}

export async function marketCandles(
  environment: EnvironmentName,
  symbol: string,
  interval: string,
  limit: number,
): Promise<Candle[]> {
  const query = new URLSearchParams({ symbol, interval, limit: String(limit) });
  const rows = await publicFuturesRequest<unknown[][]>(
    environment,
    `/fapi/v1/klines?${query.toString()}`,
  );
  const now = Date.now();
  return rows.map((row) => {
    const closeTime = Number(row[6]);
    return {
      openTime: Number(row[0]),
      open: Number(row[1]),
      high: Number(row[2]),
      low: Number(row[3]),
      close: Number(row[4]),
      volume: Number(row[5]),
      closeTime,
      closed: closeTime < now,
    };
  });
}

export function publicHost(environment: EnvironmentName): string {
  return hosts[environment];
}
