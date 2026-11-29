import assert from "node:assert/strict";
import { build } from "esbuild";
import { randomBytes } from "node:crypto";
import { spawn } from "node:child_process";
import { mkdtemp, readFile, rm, stat } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import process from "node:process";

const dir = await mkdtemp(path.join(os.tmpdir(), "binance-bot-test-"));
const port = 18000 + Math.floor(Math.random() * 10000);
const env = {
  ...process.env,
  NODE_ENV: "production",
  PORT: String(port),
  DATA_DIR: dir,
  ADMIN_EMAIL: "admin@example.test",
  ADMIN_PASSWORD: "Safe-Test-Password-2026!",
  JWT_SECRET: randomBytes(32).toString("hex"),
  ENCRYPTION_KEY: randomBytes(32).toString("hex"),
  DEFAULT_ENVIRONMENT: "testnet",
  ENABLE_LIVE_TRADING: "false",
};
const child = spawn(process.execPath, ["--import", "tsx", "src/server/index.ts"], {
  env,
  stdio: ["ignore", "ignore", "pipe"],
});
let stderr = "";
child.stderr.setEncoding("utf8");
child.stderr.on("data", (chunk) => { stderr += chunk; });
const base = `http://127.0.0.1:${port}`;
const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
try {
  Object.assign(process.env, env);
  const compiled = await build({
    entryPoints: ["src/server/trading/credentials.ts"],
    bundle: true,
    format: "esm",
    platform: "node",
    write: false,
  });
  const moduleUrl = `data:text/javascript;base64,${Buffer.from(compiled.outputFiles[0].text).toString("base64")}`;
  const { encryptSecret, decryptSecret } = await import(moduleUrl);
  const sampleSecret = randomBytes(28).toString("hex");
  const encryptedSecret = encryptSecret(sampleSecret);
  assert.notEqual(encryptedSecret, sampleSecret);
  assert.equal(decryptSecret(encryptedSecret), sampleSecret, "AES-256-GCM credentials should round-trip");
  assert.throws(() => decryptSecret(encryptedSecret.replace(/.$/, "A")), "Modified ciphertext should fail authentication");
  let health;
  for (let attempt = 0; attempt < 50; attempt += 1) {
    if (child.exitCode !== null) throw new Error(`Server exited early: ${stderr}`);
    try {
      health = await fetch(`${base}/api/healthz`);
      if (health.ok) break;
    } catch {}
    await wait(200);
  }
  assert.equal(health?.status, 200, "Health endpoint should return HTTP 200");
  assert.deepEqual(await health.json(), { status: "ok" });
  const login = await fetch(`${base}/api/auth/login`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ email: env.ADMIN_EMAIL, password: env.ADMIN_PASSWORD }),
  });
  assert.equal(login.status, 200, "Bootstrapped administrator should be able to log in");
  const cookie = login.headers.get("set-cookie");
  assert.match(cookie ?? "", /HttpOnly/i, "Login cookie must be HttpOnly");
  assert.match(cookie ?? "", /Secure/i, "Production cookie must be secure");
  assert.match(cookie ?? "", /SameSite/i);
  const cookieValue = cookie.split(";")[0];
  const session = await fetch(`${base}/api/auth/me`, { headers: { cookie: cookieValue } });
  assert.equal(session.status, 200, "Session endpoint should accept the login cookie");
  const identity = await session.json();
  assert.equal(identity.email, env.ADMIN_EMAIL);
  assert.equal(identity.role, "admin");
  const settingsResponse = await fetch(`${base}/api/settings`, { headers: { cookie: cookieValue } });
  assert.equal(settingsResponse.status, 200);
  const settings = await settingsResponse.json();
  assert.equal(settings.environment, "testnet", "New installs should default to Futures Testnet");
  assert.equal(settings.liveTradingEnabled, false, "Live trading should default to disabled");
  const db = await readFile(path.join(dir, "trading.db"));
  assert.ok(db.length > 0, "SQLite database file should be persisted");
  assert.equal((await stat(path.join(dir, "trading.db"))).isFile(), true);
  console.log("PASS: startup, SQLite, admin login, AES-GCM, secure session, and safe Testnet defaults");
} finally {
  child.kill("SIGTERM");
  await Promise.race([new Promise((resolve) => child.once("exit", resolve)), wait(5000)]);
  await rm(dir, { recursive: true, force: true });
}
