import { all, first, run, insertId } from "./database";
import { marketCandles } from "./exchange";
import type { BotSettings, Candle, EnvironmentName, SignalRecord } from "./types";

interface Structure {
  direction: "bullish" | "bearish" | "neutral";
  high: number;
  low: number;
  bos: boolean;
  choch: boolean;
}

interface PriceZone {
  low: number;
  high: number;
  kind: "FVG" | "Order Block";
}

function pivots(candles: Candle[], span = 3): { highs: number[]; lows: number[] } {
  const highs: number[] = [];
  const lows: number[] = [];
  for (let i = span; i < candles.length - span; i += 1) {
    const candle = candles[i]!;
    const before = candles.slice(i - span, i);
    const after = candles.slice(i + 1, i + span + 1);
    if ([...before, ...after].every((item) => candle.high > item.high)) highs.push(i);
    if ([...before, ...after].every((item) => candle.low < item.low)) lows.push(i);
  }
  return { highs, lows };
}

function structure(candles: Candle[]): Structure {
  const { highs, lows } = pivots(candles);
  const highIndexes = highs.slice(-2);
  const lowIndexes = lows.slice(-2);
  const lastHighIndex = highIndexes.at(-1) ?? candles.length - 1;
  const lastLowIndex = lowIndexes.at(-1) ?? candles.length - 1;
  const lastHigh = candles[lastHighIndex]!.high;
  const lastLow = candles[lastLowIndex]!.low;
  const close = candles.at(-1)!.close;
  const previousHigh = highIndexes.length > 1 ? candles[highIndexes[0]!]!.high : lastHigh;
  const previousLow = lowIndexes.length > 1 ? candles[lowIndexes[0]!]!.low : lastLow;
  const rising = lastHigh > previousHigh && lastLow > previousLow;
  const falling = lastHigh < previousHigh && lastLow < previousLow;
  const bosUp = close > lastHigh;
  const bosDown = close < lastLow;
  const direction = bosUp || rising
    ? "bullish"
    : bosDown || falling
      ? "bearish"
      : "neutral";
  const priorCandles = candles.slice(0, -4);
  const priorPivot = structureTrend(priorCandles);
  const choch =
    (priorPivot === "bullish" && bosDown) ||
    (priorPivot === "bearish" && bosUp);
  return {
    direction,
    high: lastHigh,
    low: lastLow,
    bos: bosUp || bosDown,
    choch,
  };
}

function structureTrend(candles: Candle[]): "bullish" | "bearish" | "neutral" {
  if (candles.length < 30) return "neutral";
  const { highs, lows } = pivots(candles);
  if (highs.length < 2 || lows.length < 2) return "neutral";
  const hi = highs.slice(-2).map((index) => candles[index]!.high);
  const lo = lows.slice(-2).map((index) => candles[index]!.low);
  if (hi[1]! > hi[0]! && lo[1]! > lo[0]!) return "bullish";
  if (hi[1]! < hi[0]! && lo[1]! < lo[0]!) return "bearish";
  return "neutral";
}

function findFvg(candles: Candle[], direction: "LONG" | "SHORT"): PriceZone | null {
  for (let i = candles.length - 1; i >= Math.max(2, candles.length - 24); i -= 1) {
    const old = candles[i - 2]!;
    const current = candles[i]!;
    if (direction === "LONG" && current.low > old.high) {
      return { low: old.high, high: current.low, kind: "FVG" };
    }
    if (direction === "SHORT" && current.high < old.low) {
      return { low: current.high, high: old.low, kind: "FVG" };
    }
  }
  return null;
}

function findOrderBlock(
  candles: Candle[],
  direction: "LONG" | "SHORT",
): PriceZone | null {
  const recent = candles.slice(-30);
  const bodies = recent.map((candle) => Math.abs(candle.close - candle.open));
  const average = bodies.reduce((sum, body) => sum + body, 0) / Math.max(1, bodies.length);
  for (let i = recent.length - 1; i > 1; i -= 1) {
    const impulse = recent[i]!;
    const previous = recent[i - 1]!;
    const bullishImpulse = impulse.close > impulse.open && bodies[i]! > average * 1.35;
    const bearishImpulse = impulse.close < impulse.open && bodies[i]! > average * 1.35;
    if (direction === "LONG" && bullishImpulse && previous.close < previous.open) {
      return { low: previous.low, high: previous.open, kind: "Order Block" };
    }
    if (direction === "SHORT" && bearishImpulse && previous.close > previous.open) {
      return { low: previous.open, high: previous.high, kind: "Order Block" };
    }
  }
  return null;
}

function liquiditySweep(
  candles: Candle[],
  direction: "LONG" | "SHORT",
  swingLow: number,
  swingHigh: number,
): { found: boolean; price: number } {
  const recent = candles.slice(-6);
  if (direction === "LONG") {
    const candle = [...recent].reverse().find((item) => item.low < swingLow && item.close > swingLow);
    return { found: Boolean(candle), price: candle?.low ?? swingLow };
  }
  const candle = [...recent].reverse().find((item) => item.high > swingHigh && item.close < swingHigh);
  return { found: Boolean(candle), price: candle?.high ?? swingHigh };
}

function equalLiquidity(candles: Candle[], direction: "LONG" | "SHORT"): boolean {
  const highs = candles.slice(-30).map((item) => item.high);
  const lows = candles.slice(-30).map((item) => item.low);
  const points = direction === "LONG" ? lows : highs;
  for (let i = 0; i < points.length; i += 1) {
    for (let j = i + 3; j < points.length; j += 1) {
      if (Math.abs(points[i]! - points[j]!) / Math.max(points[i]!, points[j]!) < 0.0008) {
        return true;
      }
    }
  }
  return false;
}

function priceInZone(price: number, zone: PriceZone): boolean {
  return price >= zone.low && price <= zone.high;
}

function buildSignal(
  symbol: string,
  fourHour: Candle[],
  oneHour: Candle[],
  fifteenMinute: Candle[],
  settings: BotSettings,
): Omit<SignalRecord, "id" | "createdAt"> {
  const closed4h = fourHour.filter((candle) => candle.closed);
  const closed1h = oneHour.filter((candle) => candle.closed);
  const closed15m = fifteenMinute.filter((candle) => candle.closed);
  const fourHourStructure = structure(closed4h);
  const oneHourStructure = structure(closed1h);
  const fifteenStructure = structure(closed15m);
  const tentative =
    fourHourStructure.direction === "bearish" ||
    (fourHourStructure.direction === "neutral" &&
      closed15m.at(-1)!.close < closed15m.at(-1)!.open)
      ? "SHORT"
      : "LONG";
  const direction = tentative as "LONG" | "SHORT";
  const { highs, lows } = pivots(closed15m);
  const swingHigh = closed15m[highs.at(-1) ?? closed15m.length - 1]!.high;
  const swingLow = closed15m[lows.at(-1) ?? closed15m.length - 1]!.low;
  const sweep = liquiditySweep(closed15m, direction, swingLow, swingHigh);
  const zoneCandidates = [
    settings.fvgFilter ? findFvg(closed15m, direction) : null,
    settings.orderBlockFilter ? findOrderBlock(closed15m, direction) : null,
  ].filter((zone): zone is PriceZone => zone !== null);
  const last = closed15m.at(-1)!;
  const priceZone = zoneCandidates.find((zone) => priceInZone(last.close, zone));
  const bullishMss =
    direction === "LONG" &&
    sweep.found &&
    last.close > last.open &&
    last.close > closed15m.slice(-4, -1).reduce((max, candle) => Math.max(max, candle.high), 0);
  const bearishMss =
    direction === "SHORT" &&
    sweep.found &&
    last.close < last.open &&
    last.close < closed15m.slice(-4, -1).reduce((min, candle) => Math.min(min, candle.low), Infinity);
  const mss = bullishMss || bearishMss || fifteenStructure.choch;
  const range = Math.max(0, fourHourStructure.high - fourHourStructure.low);
  const equilibrium = fourHourStructure.low + range / 2;
  const oteLow =
    direction === "LONG"
      ? fourHourStructure.high - range * 0.79
      : fourHourStructure.low + range * 0.62;
  const oteHigh =
    direction === "LONG"
      ? fourHourStructure.high - range * 0.62
      : fourHourStructure.low + range * 0.79;
  const inOte = last.close >= oteLow && last.close <= oteHigh;
  const inDiscount = direction === "LONG" ? last.close <= equilibrium : last.close >= equilibrium;
  const entryZone = priceZone ?? zoneCandidates[0];
  const entry = entryZone ? (entryZone.low + entryZone.high) / 2 : last.close;
  const stopLoss =
    direction === "LONG"
      ? Math.min(sweep.price, entryZone?.low ?? last.low) - last.close * 0.0005
      : Math.max(sweep.price, entryZone?.high ?? last.high) + last.close * 0.0005;
  const risk = Math.abs(entry - stopLoss);
  const riskReward = risk > 0 ? (range * 0.25) / risk : 0;
  const takeProfits = [1, 2, 3].map((ratio) =>
    direction === "LONG" ? entry + risk * ratio : entry - risk * ratio,
  );
  const alignment4h =
    (direction === "LONG" && fourHourStructure.direction === "bullish") ||
    (direction === "SHORT" && fourHourStructure.direction === "bearish");
  const alignment1h =
    (direction === "LONG" && oneHourStructure.direction === "bullish") ||
    (direction === "SHORT" && oneHourStructure.direction === "bearish");
  const entryConfirmation =
    Boolean(priceZone) &&
    ((direction === "LONG" && last.close > last.open) ||
      (direction === "SHORT" && last.close < last.open));
  const confirmations: string[] = [];
  const reasons: string[] = [];
  const gates: Array<[string, boolean]> = [
    [`4H ${direction === "LONG" ? "bullish" : "bearish"} direction`, alignment4h],
    [`1H ${direction === "LONG" ? "bullish" : "bearish"} confirmation`, alignment1h],
    ["15M liquidity sweep", sweep.found],
    [`15M ${direction === "LONG" ? "bullish" : "bearish"} MSS / CHoCH`, mss],
    ["Price returned to an enabled FVG / order block", Boolean(priceZone)],
    ["15M entry candle confirmed the direction", entryConfirmation],
  ];
  for (const [name, passed] of gates) {
    if (passed) confirmations.push(name);
    else reasons.push(`Rejected: missing ${name.toLowerCase()}.`);
  }

  if (settings.structureFilter && !(fifteenStructure.bos || fifteenStructure.choch || mss)) {
    reasons.push("Rejected: no confirmed 15M break of structure, CHoCH, or MSS.");
  }
  if (settings.liquiditySweepFilter && !equalLiquidity(closed15m, direction) && !sweep.found) {
    reasons.push("Rejected: no equal-high/low liquidity pool or sweep.");
  }
  if (settings.fvgFilter && !zoneCandidates.some((zone) => zone.kind === "FVG")) {
    reasons.push("Rejected: no enabled fair value gap was identified.");
  }
  if (settings.orderBlockFilter && !zoneCandidates.some((zone) => zone.kind === "Order Block")) {
    reasons.push("Rejected: no enabled order block was identified.");
  }
  if (!inOte || !inDiscount) {
    reasons.push("Rejected: price is outside the configurable Fibonacci OTE / premium-discount confluence.");
  }
  if (riskReward < settings.minRiskReward) {
    reasons.push(`Rejected: projected risk/reward ${riskReward.toFixed(2)} is below ${settings.minRiskReward.toFixed(2)}.`);
  }

  let confidence = 0;
  if (alignment4h) confidence += 20;
  if (alignment1h) confidence += 15;
  if (sweep.found) confidence += 20;
  if (mss) confidence += 20;
  if (priceZone) confidence += 15;
  if (entryConfirmation) confidence += 10;
  if (inOte && inDiscount) confidence += 5;
  if (equalLiquidity(closed15m, direction)) confidence += 3;
  if (confidence < settings.minConfidence) {
    reasons.push(`Rejected: confidence ${confidence}% is below configured ${settings.minConfidence}%.`);
  }

  const structurallyValid =
    closed4h.length >= 100 &&
    closed1h.length >= 60 &&
    closed15m.length >= 60 &&
    entryZone !== undefined &&
    risk > 0 &&
    alignment4h &&
    alignment1h &&
    sweep.found &&
    mss &&
    Boolean(priceZone) &&
    entryConfirmation &&
    (!settings.structureFilter || fifteenStructure.bos || fifteenStructure.choch || mss) &&
    (!settings.liquiditySweepFilter || equalLiquidity(closed15m, direction) || sweep.found) &&
    (!settings.fvgFilter || zoneCandidates.some((zone) => zone.kind === "FVG")) &&
    (!settings.orderBlockFilter || zoneCandidates.some((zone) => zone.kind === "Order Block")) &&
    inOte &&
    inDiscount &&
    riskReward >= settings.minRiskReward &&
    confidence >= settings.minConfidence;

  if (closed4h.length < 100) reasons.push("Rejected: fewer than 100 closed 4H candles are available.");
  if (closed1h.length < 60) reasons.push("Rejected: fewer than 60 closed 1H candles are available.");
  if (closed15m.length < 60) reasons.push("Rejected: fewer than 60 closed 15M candles are available.");
  if (entryZone && risk <= 0) reasons.push("Rejected: entry-to-stop distance is not valid.");

  const uniqueReasons = [...new Set(reasons)];
  return {
    symbol,
    direction,
    status: structurallyValid ? "accepted" : "rejected",
    confidence,
    entry,
    stopLoss,
    takeProfits,
    timeframe: "4H / 1H / 15M",
    confirmations,
    reasons: uniqueReasons.length ? uniqueReasons : ["Accepted: all required multi-timeframe gates passed."],
  };
}

export async function scanSymbol(
  symbol: string,
  settings: BotSettings,
  environment: EnvironmentName,
): Promise<SignalRecord | null> {
  const [fourHour, oneHour, fifteenMinute] = await Promise.all([
    marketCandles(environment, symbol, "4h", 150),
    marketCandles(environment, symbol, "1h", 100),
    marketCandles(environment, symbol, "15m", 100),
  ]);
  if (fourHour.length < 100 || oneHour.length < 60 || fifteenMinute.length < 60) {
    return saveSignal(symbol, {
      symbol,
      direction: "LONG",
      status: "rejected",
      confidence: 0,
      entry: fourHour.at(-1)?.close ?? 0,
      stopLoss: fourHour.at(-1)?.close ?? 0,
      takeProfits: [],
      timeframe: "4H / 1H / 15M",
      confirmations: [],
      reasons: ["Rejected: insufficient closed candle history for multi-timeframe analysis."],
    });
  }
  const candidate = buildSignal(symbol, fourHour, oneHour, fifteenMinute, settings);
  return saveSignal(symbol, candidate);
}

function saveSignal(
  symbol: string,
  value: Omit<SignalRecord, "id" | "createdAt">,
): SignalRecord | null {
  const key = `${symbol}:${value.direction}:${value.status}`;
  const duplicate = first<{ id: number }>(
    "SELECT id FROM signals WHERE dedupe_key = ? AND created_at >= ? ORDER BY id DESC LIMIT 1",
    [key, new Date(Date.now() - 15 * 60 * 1000).toISOString()],
  );
  if (duplicate) return null;
  const createdAt = new Date().toISOString();
  run(
    `INSERT INTO signals
      (symbol,direction,status,confidence,entry,stop_loss,take_profits_json,timeframe,confirmations_json,reasons_json,created_at,dedupe_key)
      VALUES (?,?,?,?,?,?,?,?,?,?,?,?)`,
    [
      value.symbol,
      value.direction,
      value.status,
      value.confidence,
      value.entry,
      value.stopLoss,
      JSON.stringify(value.takeProfits),
      value.timeframe,
      JSON.stringify(value.confirmations),
      JSON.stringify(value.reasons),
      createdAt,
      key,
    ],
  );
  const id = insertId();
  return { ...value, id, createdAt };
}

export function storedSignals(status: string | undefined, limit: number): SignalRecord[] {
  const rows = all<{
    id: number;
    symbol: string;
    direction: "LONG" | "SHORT";
    status: SignalRecord["status"];
    confidence: number;
    entry: number;
    stop_loss: number;
    take_profits_json: string;
    timeframe: string;
    confirmations_json: string;
    reasons_json: string;
    created_at: string;
  }>(
    status && status !== "all"
      ? "SELECT * FROM signals WHERE status = ? ORDER BY id DESC LIMIT ?"
      : "SELECT * FROM signals ORDER BY id DESC LIMIT ?",
    status && status !== "all" ? [status, limit] : [limit],
  );
  return rows.map((row) => ({
    id: row.id,
    symbol: row.symbol,
    direction: row.direction,
    status: row.status,
    confidence: row.confidence,
    entry: row.entry,
    stopLoss: row.stop_loss,
    takeProfits: JSON.parse(row.take_profits_json) as number[],
    timeframe: row.timeframe,
    confirmations: JSON.parse(row.confirmations_json) as string[],
    reasons: JSON.parse(row.reasons_json) as string[],
    createdAt: row.created_at,
  }));
}
