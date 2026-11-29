import { createRequire } from "node:module";
import path from "node:path";
import { chmodSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import initSqlJs, { type Database as SqlDatabase, type SqlJsStatic, type SqlValue } from "sql.js";
import { config } from "./env";

const require = createRequire(import.meta.url);
const databaseFile = path.join(config.dataDir, "trading.db");
let database: SqlDatabase;

const schema = `
  PRAGMA foreign_keys = ON;
  CREATE TABLE IF NOT EXISTS users (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    email TEXT NOT NULL UNIQUE COLLATE NOCASE,
    password_hash TEXT NOT NULL,
    role TEXT NOT NULL CHECK(role IN ('admin','operator','viewer')),
    active INTEGER NOT NULL DEFAULT 1,
    token_version INTEGER NOT NULL DEFAULT 0,
    created_at TEXT NOT NULL
  );
  CREATE TABLE IF NOT EXISTS admins (
    user_id INTEGER PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
    created_at TEXT NOT NULL
  );
  CREATE TABLE IF NOT EXISTS permissions (
    role TEXT NOT NULL,
    permission TEXT NOT NULL,
    PRIMARY KEY(role, permission)
  );
  CREATE TABLE IF NOT EXISTS user_permissions (
    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    permission TEXT NOT NULL,
    PRIMARY KEY(user_id, permission)
  );
  CREATE TABLE IF NOT EXISTS encrypted_api_credentials (
    id INTEGER PRIMARY KEY CHECK(id = 1),
    api_key_ciphertext TEXT NOT NULL,
    api_secret_ciphertext TEXT NOT NULL,
    environment TEXT NOT NULL CHECK(environment IN ('testnet','real')),
    validated_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
  );
  CREATE TABLE IF NOT EXISTS bot_settings (
    id INTEGER PRIMARY KEY CHECK(id = 1),
    settings_json TEXT NOT NULL,
    updated_at TEXT NOT NULL
  );
  CREATE TABLE IF NOT EXISTS signals (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    symbol TEXT NOT NULL,
    direction TEXT NOT NULL,
    status TEXT NOT NULL,
    confidence REAL NOT NULL,
    entry REAL NOT NULL,
    stop_loss REAL NOT NULL,
    take_profits_json TEXT NOT NULL,
    timeframe TEXT NOT NULL,
    confirmations_json TEXT NOT NULL,
    reasons_json TEXT NOT NULL,
    created_at TEXT NOT NULL,
    dedupe_key TEXT NOT NULL
  );
  CREATE INDEX IF NOT EXISTS signals_created_at_idx ON signals(created_at DESC);
  CREATE INDEX IF NOT EXISTS signals_dedupe_idx ON signals(dedupe_key, created_at);
  CREATE TABLE IF NOT EXISTS orders (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    symbol TEXT NOT NULL,
    exchange_order_id TEXT,
    side TEXT NOT NULL,
    type TEXT NOT NULL,
    status TEXT NOT NULL,
    quantity REAL NOT NULL,
    price REAL NOT NULL DEFAULT 0,
    payload_json TEXT,
    updated_at TEXT NOT NULL
  );
  CREATE TABLE IF NOT EXISTS positions (
    symbol TEXT PRIMARY KEY,
    direction TEXT NOT NULL,
    quantity REAL NOT NULL,
    entry_price REAL NOT NULL,
    mark_price REAL NOT NULL,
    unrealized_pnl REAL NOT NULL,
    leverage INTEGER NOT NULL,
    margin_mode TEXT NOT NULL,
    updated_at TEXT NOT NULL
  );
  CREATE TABLE IF NOT EXISTS trade_history (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    symbol TEXT NOT NULL,
    direction TEXT NOT NULL,
    status TEXT NOT NULL,
    entry REAL NOT NULL,
    exit REAL,
    quantity REAL NOT NULL,
    leverage INTEGER NOT NULL,
    pnl REAL NOT NULL DEFAULT 0,
    exchange_order_id TEXT,
    created_at TEXT NOT NULL,
    closed_at TEXT
  );
  CREATE INDEX IF NOT EXISTS trades_created_at_idx ON trade_history(created_at DESC);
  CREATE TABLE IF NOT EXISTS performance (
    day TEXT PRIMARY KEY,
    realized_pnl REAL NOT NULL DEFAULT 0,
    trade_count INTEGER NOT NULL DEFAULT 0,
    wins INTEGER NOT NULL DEFAULT 0,
    updated_at TEXT NOT NULL
  );
  CREATE TABLE IF NOT EXISTS logs (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    level TEXT NOT NULL CHECK(level IN ('info','warning','error','trade')),
    message TEXT NOT NULL,
    created_at TEXT NOT NULL
  );
  PRAGMA user_version = 1;
`;

export async function initializeDatabase(): Promise<void> {
  mkdirSync(config.dataDir, { recursive: true, mode: 0o700 });
  const SQL: SqlJsStatic = await initSqlJs({
    locateFile: (file) => require.resolve(`sql.js/dist/${file}`),
  });
  const existing = readFileSyncIfPresent(databaseFile);
  database = existing ? new SQL.Database(existing) : new SQL.Database();
  database.exec(schema);
  seedPermissions();
  const now = new Date().toISOString();
  const settings = database.exec("SELECT id FROM bot_settings WHERE id = 1");
  if (settings.length === 0 || settings[0]?.values.length === 0) {
    const initial = {
      environment: config.defaultEnvironment,
      botStatus: "stopped",
      autoTrading: false,
      liveTradingEnabled: false,
      riskPerTradePct: 0.5,
      dailyLossLimitPct: 3,
      maxPositions: 3,
      leverage: 3,
      marginMode: "ISOLATED",
      symbols: ["BTCUSDT", "ETHUSDT"],
      minConfidence: 70,
      minRiskReward: 2,
      structureFilter: true,
      fvgFilter: true,
      orderBlockFilter: true,
      liquiditySweepFilter: true,
      updatedAt: now,
    };
    database.run(
      "INSERT INTO bot_settings (id, settings_json, updated_at) VALUES (1, ?, ?)",
      [JSON.stringify(initial), now],
    );
  }
  persistDatabase();
}

function readFileSyncIfPresent(file: string): Uint8Array | null {
  try {
    return readFileSync(file);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return null;
    throw error;
  }
}

function seedPermissions(): void {
  for (const [role, permission] of [
    ["admin", "*"],
    ["operator", "read"],
    ["operator", "scan"],
    ["operator", "trade"],
    ["viewer", "read"],
  ]) {
    database.run(
      "INSERT OR IGNORE INTO permissions(role, permission) VALUES (?, ?)",
      [role, permission],
    );
  }
}

export function getDatabase(): SqlDatabase {
  if (!database) throw new Error("Database has not been initialized.");
  return database;
}

export function all<T extends Record<string, unknown> = Record<string, unknown>>(
  sql: string,
  params: SqlValue[] = [],
): T[] {
  const statement = getDatabase().prepare(sql);
  try {
    statement.bind(params);
    const result: T[] = [];
    while (statement.step()) result.push(statement.getAsObject() as T);
    return result;
  } finally {
    statement.free();
  }
}

export function first<T extends Record<string, unknown> = Record<string, unknown>>(
  sql: string,
  params: SqlValue[] = [],
): T | undefined {
  return all<T>(sql, params)[0];
}

export function run(sql: string, params: SqlValue[] = []): void {
  getDatabase().run(sql, params);
  persistDatabase();
}

export function persistDatabase(): void {
  const target = getDatabase().export();
  const temp = `${databaseFile}.tmp`;
  writeFileSync(temp, target, { mode: 0o600 });
  renameSync(temp, databaseFile);
  chmodSync(databaseFile, 0o600);
}

export function insertId(): number {
  const row = first<{ id: number }>("SELECT last_insert_rowid() AS id");
  return Number(row?.id ?? 0);
}

export function closeDatabase(): void {
  if (database) database.close();
}
