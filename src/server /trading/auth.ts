import bcrypt from "bcryptjs";
import jwt from "jsonwebtoken";
import type { CookieOptions, Request, Response } from "express";
import { config } from "./env";
import { first, run } from "./database";
import type { Role, SessionUser } from "./types";

const cookieName = "ict_session";
const cookieOptions: CookieOptions = {
  httpOnly: true,
  secure: config.secureCookies,
  sameSite: "strict",
  path: "/",
  maxAge: 8 * 60 * 60 * 1000,
};

export async function bootstrapAdmin(): Promise<void> {
  const existing = first<{ id: number }>(
    "SELECT id FROM users WHERE email = ? COLLATE NOCASE",
    [config.adminEmail],
  );
  if (existing) return;

  const createdAt = new Date().toISOString();
  const hash = await bcrypt.hash(config.adminPassword, 12);
  run(
    "INSERT INTO users(email, password_hash, role, active, created_at) VALUES (?, ?, 'admin', 1, ?)",
    [config.adminEmail, hash, createdAt],
  );
  const admin = first<{ id: number }>("SELECT last_insert_rowid() AS id");
  if (admin) {
    run("INSERT OR IGNORE INTO admins(user_id, created_at) VALUES (?, ?)", [
      admin.id,
      createdAt,
    ]);
    run(
      "INSERT OR IGNORE INTO user_permissions(user_id, permission) VALUES (?, '*')",
      [admin.id],
    );
  }
}

export async function verifyPassword(
  password: string,
  hash: string,
): Promise<boolean> {
  return bcrypt.compare(password, hash);
}

export function setSessionCookie(response: Response, user: SessionUser): void {
  const token = jwt.sign(
    {
      sub: String(user.id),
      email: user.email,
      role: user.role,
      ver: user.tokenVersion,
    },
    config.jwtSecret,
    { expiresIn: "8h", issuer: "binance-ict-smc" },
  );
  response.cookie(cookieName, token, cookieOptions);
}

export function clearSessionCookie(response: Response): void {
  response.clearCookie(cookieName, {
    httpOnly: true,
    secure: config.secureCookies,
    sameSite: "strict",
    path: "/",
  });
}

export function readSession(request: Request): SessionUser | null {
  const token = request.cookies?.[cookieName];
  if (typeof token !== "string") return null;
  try {
    const payload = jwt.verify(token, config.jwtSecret, {
      issuer: "binance-ict-smc",
    });
    if (typeof payload === "string" || !payload.sub) return null;
    return {
      id: Number(payload.sub),
      email: typeof payload.email === "string" ? payload.email : "",
      role: isRole(payload.role) ? payload.role : "viewer",
      tokenVersion: Number(payload.ver ?? 0),
    };
  } catch {
    return null;
  }
}

function isRole(value: unknown): value is Role {
  return value === "admin" || value === "operator" || value === "viewer";
}
