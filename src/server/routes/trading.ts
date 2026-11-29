import bcrypt from "bcryptjs";
import { Router, type Request, type RequestHandler } from "express";
import rateLimit from "express-rate-limit";
import { z } from "zod/v4";
import { clearSessionCookie, readSession, setSessionCookie, verifyPassword } from "../trading/auth";
import { all, first, insertId, run } from "../trading/database";
import { encryptSecret } from "../trading/credentials";
import { config } from "../trading/env";
import { futuresRequest, getSavedCredentials, marketCandles, marketTickers } from "../trading/exchange";
import {
  connectionStatus,
  dashboardData,
  mapSignal,
  mapTrade,
  readSettings,
  syncAccount,
  writeSettings,
} from "../trading/account";
import {
  closeExchangePosition,
  disconnectCredentials,
  listExchangeOrders,
  persistCredentials,
  setExchangeLeverage,
  setExchangeMarginMode,
  validateCredentials,
} from "../trading/execution";
import { recordLog, runAutomationCycle } from "../trading/engine";
import { scanSymbol, storedSignals } from "../trading/strategy";
import type { Role, SessionUser } from "../trading/types";
import { HttpError } from "../trading/types";

const router = Router();

interface AuthorizedRequest extends Request {
  authUser?: SessionUser;
}

const loginLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 10,
  standardHeaders: true,
  legacyHeaders: false,
  skipSuccessfulRequests: true,
  message: { error: "Too many login attempts. Wait 15 minutes and try again." },
});

const authGuard: RequestHandler = (request, response, next) => {
  const signedIn = readSession(request);
  if (!signedIn) {
    response.status(401).json({ error: "Sign in to continue." });
    return;
  }
  const user = first<{
    id: number;
    email: string;
    role: Role;
    token_version: number;
  }>(
    "SELECT id,email,role,token_version FROM users WHERE id = ? AND active = 1",
    [signedIn.id],
  );
  if (!user || user.token_version !== signedIn.tokenVersion) {
    response.status(401).json({ error: "Your session has expired. Sign in again." });
    return;
  }
  (request as AuthorizedRequest).authUser = {
    id: Number(user.id),
    email: String(user.email),
    role: user.role,
    tokenVersion: Number(user.token_version),
  };
  next();
};

const adminGuard: RequestHandler = (request, response, next) => {
  if ((request as AuthorizedRequest).authUser?.role !== "admin") {
    response.status(403).json({ error: "Administrator permission is required." });
    return;
  }
  next();
};

const operatorGuard: RequestHandler = (request, response, next) => {
  if ((request as AuthorizedRequest).authUser?.role === "viewer") {
    response.status(403).json({ error: "This account has read-only access." });
    return;
  }
  next();
};

function body<T extends z.ZodType>(schema: T, value: unknown): z.output<T> {
  const result = schema.safeParse(value);
  if (!result.success) {
    throw new HttpError(400, result.error.issues[0]?.message ?? "Invalid request.");
  }
  return result.data;
}

function requestUser(request: Request): SessionUser {
  const user = (request as AuthorizedRequest).authUser;
  if (!user) throw new HttpError(401, "Sign in to continue.");
  return user;
}

function sendError(response: import("express").Response, error: unknown): void {
  if (error instanceof HttpError) {
    response.status(error.status).json({ error: error.message });
    return;
  }
  response.status(500).json({ error: "The request could not be completed. Check server logs." });
}

function publicUser(row: Record<string, unknown>) {
  return {
    id: Number(row.id),
    email: String(row.email),
    role: String(row.role) as Role,
    active: Boolean(row.active),
    createdAt: String(row.created_at),
  };
}

function recordAccessError(action: string, error: unknown): void {
  const message = error instanceof HttpError ? error.message : "Unexpected service error.";
  recordLog("error", `${action}: ${message}`);
}

router.post("/auth/login", loginLimiter, async (request, response) => {
  try {
    const input = body(
      z.object({
        email: z.email(),
        password: z.string().min(1).max(256),
      }),
      request.body,
    );
    const user = first<{
      id: number;
      email: string;
      password_hash: string;
      role: Role;
      token_version: number;
    }>(
      "SELECT id,email,password_hash,role,token_version FROM users WHERE email = ? COLLATE NOCASE AND active = 1",
      [input.email],
    );
    if (!user || !(await verifyPassword(input.password, user.password_hash))) {
      response.status(401).json({ error: "Email or password is incorrect." });
      return;
    }
    const sessionUser: SessionUser = {
      id: user.id,
      email: user.email,
      role: user.role,
      tokenVersion: user.token_version,
    };
    setSessionCookie(response, sessionUser);
    response.json({ authenticated: true, email: user.email, role: user.role });
  } catch (error) {
    sendError(response, error);
  }
});

router.post("/auth/logout", (_request, response) => {
  clearSessionCookie(response);
  response.json({ success: true });
});

router.get("/auth/me", authGuard, (request, response) => {
  const user = requestUser(request);
  response.json({ authenticated: true, email: user.email, role: user.role });
});

router.post("/auth/password", authGuard, async (request, response) => {
  try {
    const input = body(
      z.object({
        currentPassword: z.string().min(1).max(256),
        newPassword: z.string().min(12).max(256),
      }),
      request.body,
    );
    const user = requestUser(request);
    const saved = first<{ password_hash: string }>(
      "SELECT password_hash FROM users WHERE id = ?",
      [user.id],
    );
    if (!saved || !(await verifyPassword(input.currentPassword, saved.password_hash))) {
      response.status(400).json({ error: "Current password is incorrect." });
      return;
    }
    const passwordHash = await bcrypt.hash(input.newPassword, 12);
    run(
      "UPDATE users SET password_hash = ?, token_version = token_version + 1 WHERE id = ?",
      [passwordHash, user.id],
    );
    const updated = first<{ id: number; email: string; role: Role; token_version: number }>(
      "SELECT id,email,role,token_version FROM users WHERE id = ?",
      [user.id],
    );
    if (updated) {
      setSessionCookie(response, {
        id: updated.id,
        email: updated.email,
        role: updated.role,
        tokenVersion: updated.token_version,
      });
    }
    recordLog("info", `Password changed for ${user.email}.`);
    response.json({ success: true });
  } catch (error) {
    sendError(response, error);
  }
});

router.get("/dashboard", authGuard, async (_request, response) => {
  try {
    response.json(await dashboardData());
  } catch (error) {
    recordAccessError("Dashboard refresh", error);
    sendError(response, error);
  }
});

router.get("/markets", authGuard, async (_request, response) => {
  try {
    response.json(await marketTickers(readSettings().environment));
  } catch (error) {
    sendError(response, error);
  }
});

router.get("/markets/klines", authGuard, async (request, response) => {
  try {
    const query = body(
      z.object({
        symbol: z.string().regex(/^[A-Z0-9]{3,20}$/),
        interval: z.enum(["15m", "1h", "4h"]),
        limit: z.coerce.number().int().min(20).max(200).default(100),
      }),
      request.query,
    );
    response.json(
      await marketCandles(
        readSettings().environment,
        query.symbol,
        query.interval,
        query.limit,
      ),
    );
  } catch (error) {
    sendError(response, error);
  }
});

router.get("/signals", authGuard, (request, response) => {
  try {
    const query = body(
      z.object({
        status: z.enum(["all", "accepted", "rejected", "open", "closed"]).optional(),
        limit: z.coerce.number().int().min(1).max(200).default(50),
      }),
      request.query,
    );
    response.json(storedSignals(query.status, query.limit));
  } catch (error) {
    sendError(response, error);
  }
});

router.post("/signals/scan", authGuard, operatorGuard, async (request, response) => {
  try {
    const input = body(
      z.object({
        symbols: z
          .array(z.string().regex(/^[A-Z0-9]{3,20}$/))
          .min(1)
          .max(30),
      }),
      request.body,
    );
    const settings = readSettings();
    const results = await Promise.all(
      input.symbols.map(async (symbol) => {
        try {
          return await scanSymbol(symbol, settings, settings.environment);
        } catch (error) {
          recordAccessError(`Signal scan ${symbol}`, error);
          return null;
        }
      }),
    );
    response.json(results.filter((signal) => signal !== null));
  } catch (error) {
    sendError(response, error);
  }
});

router.get("/trades", authGuard, (request, response) => {
  try {
    const status = z.enum(["all", "open", "closed"]).optional().parse(request.query.status);
    const rows = all<Record<string, unknown>>(
      status && status !== "all"
        ? "SELECT * FROM trade_history WHERE status = ? ORDER BY id DESC LIMIT 200"
        : "SELECT * FROM trade_history ORDER BY id DESC LIMIT 200",
      status && status !== "all" ? [status] : [],
    );
    response.json(rows.map(mapTrade));
  } catch (error) {
    sendError(response, error);
  }
});

router.get("/positions", authGuard, async (_request, response) => {
  try {
    const account = await syncAccount();
    response.json(account.positions);
  } catch (error) {
    recordAccessError("Position sync", error);
    sendError(response, error);
  }
});

router.post("/positions/:symbol/close", authGuard, adminGuard, async (request, response) => {
  try {
    const symbol = z.string().regex(/^[A-Z0-9]{3,20}$/).parse(request.params.symbol);
    response.json(await closeExchangePosition(symbol));
  } catch (error) {
    sendError(response, error);
  }
});

router.get("/orders", authGuard, async (_request, response) => {
  try {
    response.json(await listExchangeOrders());
  } catch (error) {
    recordAccessError("Order sync", error);
    sendError(response, error);
  }
});

router.get("/settings", authGuard, adminGuard, (_request, response) => {
  response.json(readSettings());
});

router.put("/settings", authGuard, adminGuard, (request, response) => {
  try {
    const input = body(
      z.object({
        environment: z.enum(["testnet", "real"]),
        autoTrading: z.boolean(),
        liveTradingEnabled: z.boolean(),
        riskPerTradePct: z.number().min(0.1).max(2),
        dailyLossLimitPct: z.number().min(0.5).max(20),
        maxPositions: z.number().int().min(1).max(10),
        leverage: z.number().int().min(1).max(20),
        marginMode: z.enum(["ISOLATED", "CROSSED"]),
        symbols: z.array(z.string().regex(/^[A-Z0-9]{3,20}$/)).min(1).max(30),
        minConfidence: z.number().min(40).max(100),
        minRiskReward: z.number().min(1).max(10),
        structureFilter: z.boolean(),
        fvgFilter: z.boolean(),
        orderBlockFilter: z.boolean(),
        liquiditySweepFilter: z.boolean(),
        liveTradingConfirmed: z.boolean(),
      }),
      request.body,
    );
    if (input.environment === "real" || input.liveTradingEnabled) {
      if (!config.enableLiveTrading) {
        throw new HttpError(403, "Real trading is disabled by the deployment's ENABLE_LIVE_TRADING setting.");
      }
      if (!input.liveTradingConfirmed) {
        throw new HttpError(400, "Confirm the live-trading warning before enabling real mode.");
      }
      if (input.environment !== "real") {
        throw new HttpError(400, "Select the real environment before enabling live trading.");
      }
    }
    const credentials = getSavedCredentials();
    if (credentials && credentials.environment !== input.environment) {
      throw new HttpError(409, "Disconnect the current Binance credentials and reconnect for the selected environment.");
    }
    const current = readSettings();
    if (input.autoTrading && current.botStatus === "emergency") {
      throw new HttpError(409, "Emergency lock is active. Stop the bot before enabling automatic entries.");
    }
    const { liveTradingConfirmed: _confirmed, ...persisted } = input;
    response.json(
      writeSettings({
        ...current,
        ...persisted,
        liveTradingEnabled: input.liveTradingEnabled && config.enableLiveTrading,
        autoTrading: input.autoTrading && current.botStatus !== "emergency",
      }),
    );
  } catch (error) {
    sendError(response, error);
  }
});

router.post("/bot/control", authGuard, adminGuard, async (request, response) => {
  try {
    const input = body(
      z.object({
        action: z.enum(["start", "pause", "resume", "stop", "enable_auto", "disable_auto"]),
      }),
      request.body,
    );
    const settings = readSettings();
    let next = settings;
    switch (input.action) {
      case "start":
        if (settings.botStatus === "emergency") {
          throw new HttpError(409, "Emergency lock is active. Stop the bot to clear the lock.");
        }
        next = { ...settings, botStatus: "running" };
        break;
      case "pause":
        next = { ...settings, botStatus: "paused" };
        break;
      case "resume":
        if (settings.botStatus === "emergency") {
          throw new HttpError(409, "Emergency lock is active. Stop the bot to clear the lock.");
        }
        next = { ...settings, botStatus: "running" };
        break;
      case "stop":
        next = { ...settings, botStatus: "stopped", autoTrading: false };
        break;
      case "enable_auto":
        if (!connectionStatus().connected) {
          throw new HttpError(409, "Connect Binance before enabling automatic trading.");
        }
        if (settings.environment === "real" && (!config.enableLiveTrading || !settings.liveTradingEnabled)) {
          throw new HttpError(403, "Real trading is not confirmed and enabled.");
        }
        if (settings.botStatus === "emergency") {
          throw new HttpError(409, "Emergency lock is active.");
        }
        next = { ...settings, autoTrading: true };
        break;
      case "disable_auto":
        next = { ...settings, autoTrading: false };
        break;
    }
    next = writeSettings(next);
    if (next.botStatus === "running" && next.autoTrading) {
      void runAutomationCycle();
    }
    recordLog("info", `Bot control action applied: ${input.action}.`);
    response.json({
      status: next.botStatus,
      autoTrading: next.autoTrading,
      environment: next.environment,
      liveTradingEnabled: next.liveTradingEnabled,
      entriesHalted: next.botStatus === "emergency",
    });
  } catch (error) {
    sendError(response, error);
  }
});

router.post("/bot/emergency-stop", authGuard, adminGuard, (request, response) => {
  try {
    const input = body(
      z.object({ confirmation: z.literal("STOP NEW ENTRIES") }),
      request.body,
    );
    if (input.confirmation !== "STOP NEW ENTRIES") {
      throw new HttpError(400, "Emergency stop confirmation is required.");
    }
    const current = readSettings();
    const next = writeSettings({
      ...current,
      botStatus: "emergency",
      autoTrading: false,
    });
    recordLog("error", "Emergency stop activated. New entries are halted; existing positions remain open for manual management.");
    response.json({
      status: next.botStatus,
      autoTrading: next.autoTrading,
      environment: next.environment,
      liveTradingEnabled: next.liveTradingEnabled,
      entriesHalted: true,
    });
  } catch (error) {
    sendError(response, error);
  }
});

const credentialSchema = z.object({
  apiKey: z.string().min(20).max(256),
  apiSecret: z.string().min(20).max(256),
  environment: z.enum(["testnet", "real"]),
});

router.post("/binance/validate", authGuard, adminGuard, async (request, response) => {
  try {
    const input = body(credentialSchema, request.body);
    if (input.environment === "real" && !config.enableLiveTrading) {
      throw new HttpError(403, "This deployment has real Binance connections disabled.");
    }
    await validateCredentials(input.apiKey, input.apiSecret, input.environment);
    response.json({
      connected: true,
      environment: input.environment,
      message: "Binance credentials are valid for the selected futures environment.",
      validatedAt: new Date().toISOString(),
    });
  } catch (error) {
    sendError(response, error);
  }
});

router.post("/binance/connect", authGuard, adminGuard, async (request, response) => {
  try {
    const input = body(credentialSchema, request.body);
    if (input.environment === "real" && !config.enableLiveTrading) {
      throw new HttpError(403, "This deployment has real Binance connections disabled.");
    }
    await validateCredentials(input.apiKey, input.apiSecret, input.environment);
    persistCredentials(
      encryptSecret(input.apiKey),
      encryptSecret(input.apiSecret),
      input.environment,
    );
    response.json(connectionStatus());
  } catch (error) {
    sendError(response, error);
  }
});

router.delete("/binance/credentials", authGuard, adminGuard, (request, response) => {
  disconnectCredentials();
  response.json({ success: true });
});

router.get("/binance/account", authGuard, async (_request, response) => {
  try {
    response.json(await syncAccount());
  } catch (error) {
    recordAccessError("Binance account sync", error);
    sendError(response, error);
  }
});

router.put("/binance/leverage", authGuard, adminGuard, async (request, response) => {
  try {
    const input = body(
      z.object({
        symbol: z.string().regex(/^[A-Z0-9]{3,20}$/),
        leverage: z.number().int().min(1).max(20),
      }),
      request.body,
    );
    response.json(await setExchangeLeverage(input.symbol, input.leverage));
  } catch (error) {
    sendError(response, error);
  }
});

router.put("/binance/margin-mode", authGuard, adminGuard, async (request, response) => {
  try {
    const input = body(
      z.object({
        symbol: z.string().regex(/^[A-Z0-9]{3,20}$/),
        marginMode: z.enum(["ISOLATED", "CROSSED"]),
      }),
      request.body,
    );
    response.json(await setExchangeMarginMode(input.symbol, input.marginMode));
  } catch (error) {
    sendError(response, error);
  }
});

router.get("/logs", authGuard, adminGuard, (request, response) => {
  try {
    const limit = z.coerce.number().int().min(1).max(200).default(100).parse(request.query.limit);
    const rows = all<Record<string, unknown>>(
      "SELECT id,level,message,created_at FROM logs ORDER BY id DESC LIMIT ?",
      [limit],
    );
    response.json(
      rows.map((row) => ({
        id: Number(row.id),
        level: String(row.level) as "info" | "warning" | "error" | "trade",
        message: String(row.message),
        createdAt: String(row.created_at),
      })),
    );
  } catch (error) {
    sendError(response, error);
  }
});

router.get("/users", authGuard, adminGuard, (_request, response) => {
  const users = all<Record<string, unknown>>(
    "SELECT id,email,role,active,created_at FROM users ORDER BY id ASC",
  );
  response.json(users.map(publicUser));
});

router.post("/users", authGuard, adminGuard, async (request, response) => {
  try {
    const input = body(
      z.object({
        email: z.email(),
        password: z.string().min(12).max(256),
        role: z.enum(["operator", "viewer"]),
      }),
      request.body,
    );
    const passwordHash = await bcrypt.hash(input.password, 12);
    run(
      "INSERT INTO users(email,password_hash,role,active,created_at) VALUES (?,?,?,1,?)",
      [input.email.trim().toLowerCase(), passwordHash, input.role, new Date().toISOString()],
    );
    const created = first<Record<string, unknown>>(
      "SELECT id,email,role,active,created_at FROM users WHERE id = ?",
      [insertId()],
    );
    if (!created) throw new HttpError(500, "The new user could not be loaded.");
    response.status(201).json(publicUser(created));
  } catch (error) {
    if (String(error).toLowerCase().includes("unique")) {
      response.status(409).json({ error: "An account with that email already exists." });
      return;
    }
    sendError(response, error);
  }
});

router.patch("/users/:id", authGuard, adminGuard, (request, response) => {
  try {
    const id = z.coerce.number().int().positive().parse(request.params.id);
    const input = body(
      z.object({
        role: z.enum(["admin", "operator", "viewer"]),
        active: z.boolean(),
      }),
      request.body,
    );
    const actor = requestUser(request);
    const target = first<{ id: number; role: Role; active: number }>(
      "SELECT id,role,active FROM users WHERE id = ?",
      [id],
    );
    if (!target) throw new HttpError(404, "User not found.");
    if (id === actor.id && !input.active) {
      throw new HttpError(400, "You cannot deactivate your own admin account.");
    }
    if (target.role === "admin" && Number(target.active) === 1 && (!input.active || input.role !== "admin")) {
      const remaining = first<{ count: number }>(
        "SELECT COUNT(*) AS count FROM users WHERE role = 'admin' AND active = 1",
      );
      if (Number(remaining?.count) <= 1) {
        throw new HttpError(409, "At least one active administrator must remain.");
      }
    }
    run("UPDATE users SET role = ?, active = ? WHERE id = ?", [
      input.role,
      input.active ? 1 : 0,
      id,
    ]);
    if (input.role === "admin") {
      run("INSERT OR IGNORE INTO admins(user_id,created_at) VALUES (?,?)", [
        id,
        new Date().toISOString(),
      ]);
    } else {
      run("DELETE FROM admins WHERE user_id = ?", [id]);
    }
    const updated = first<Record<string, unknown>>(
      "SELECT id,email,role,active,created_at FROM users WHERE id = ?",
      [id],
    );
    if (!updated) throw new HttpError(404, "User not found.");
    response.json(publicUser(updated));
  } catch (error) {
    sendError(response, error);
  }
});

router.get("/reports/export", authGuard, operatorGuard, (request, response) => {
  try {
    const rows = all<Record<string, unknown>>(
      "SELECT id,symbol,direction,status,entry,exit,quantity,leverage,pnl,created_at,closed_at FROM trade_history ORDER BY id DESC",
    );
    const columns = [
      "id",
      "symbol",
      "direction",
      "status",
      "entry",
      "exit",
      "quantity",
      "leverage",
      "pnl",
      "created_at",
      "closed_at",
    ];
    const quote = (value: unknown) =>
      `"${String(value ?? "").replaceAll('"', '""')}"`;
    const csv = [
      columns.join(","),
      ...rows.map((row) => columns.map((column) => quote(row[column])).join(",")),
    ].join("\r\n");
    response.setHeader("Content-Type", "text/csv; charset=utf-8");
    response.setHeader("Content-Disposition", 'attachment; filename="trading-report.csv"');
    response.send(csv);
  } catch (error) {
    sendError(response, error);
  }
});

export default router;
