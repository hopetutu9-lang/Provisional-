export type EnvironmentName = "testnet" | "real";
export type Role = "admin" | "operator" | "viewer";
export type BotStatus = "stopped" | "running" | "paused" | "emergency";

export interface BotSettings {
  environment: EnvironmentName;
  botStatus: BotStatus;
  autoTrading: boolean;
  liveTradingEnabled: boolean;
  riskPerTradePct: number;
  dailyLossLimitPct: number;
  maxPositions: number;
  leverage: number;
  marginMode: "ISOLATED" | "CROSSED";
  symbols: string[];
  minConfidence: number;
  minRiskReward: number;
  structureFilter: boolean;
  fvgFilter: boolean;
  orderBlockFilter: boolean;
  liquiditySweepFilter: boolean;
  updatedAt: string;
}

export interface SessionUser {
  id: number;
  email: string;
  role: Role;
  tokenVersion: number;
}

export interface Candle {
  openTime: number;
  open: number;
  high: number;
  low: number;
  close: number;
  volume: number;
  closeTime: number;
  closed: boolean;
}

export interface SignalRecord {
  id: number;
  symbol: string;
  direction: "LONG" | "SHORT";
  status: "accepted" | "rejected" | "open" | "closed";
  confidence: number;
  entry: number;
  stopLoss: number;
  takeProfits: number[];
  timeframe: string;
  confirmations: string[];
  reasons: string[];
  createdAt: string;
}

export interface CredentialsRecord {
  apiKey: string;
  apiSecret: string;
  environment: EnvironmentName;
}

export class HttpError extends Error {
  constructor(
    public readonly status: number,
    message: string,
  ) {
    super(message);
    this.name = "HttpError";
  }
}
