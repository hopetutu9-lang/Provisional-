import { run } from "./database";
import { readSettings, writeSettings } from "./account";
import { scanSymbol } from "./strategy";
import { executeSignal } from "./execution";
import { config } from "./env";
import { HttpError } from "./types";

let busy = false;

export function recordLog(
  level: "info" | "warning" | "error" | "trade",
  message: string,
): void {
  const safe = message
    .replace(/(?:api[_ -]?key|secret|signature|token)[=: ]+[^\s,;]+/gi, "[redacted]")
    .slice(0, 300);
  run("INSERT INTO logs(level,message,created_at) VALUES (?,?,?)", [
    level,
    safe,
    new Date().toISOString(),
  ]);
}

export async function runAutomationCycle(): Promise<void> {
  if (busy) return;
  const settings = readSettings();
  if (settings.botStatus !== "running" || !settings.autoTrading) return;
  if (
    settings.environment === "real" &&
    (!config.enableLiveTrading || !settings.liveTradingEnabled)
  ) {
    writeSettings({ ...settings, autoTrading: false });
    recordLog("error", "Live trading gate is off. Automatic entries were disabled.");
    return;
  }
  busy = true;
  try {
    for (const symbol of settings.symbols) {
      const current = readSettings();
      if (current.botStatus !== "running" || !current.autoTrading) break;
      try {
        const signal = await scanSymbol(symbol, current, current.environment);
        if (signal?.status === "accepted") {
          try {
            await executeSignal(signal);
          } catch (error) {
            recordLog(
              "warning",
              error instanceof HttpError
                ? `Automatic entry skipped for ${symbol}: ${error.message}`
                : `Automatic entry skipped for ${symbol} after an exchange error.`,
            );
          }
        }
      } catch (error) {
        recordLog(
          "error",
          error instanceof HttpError
            ? `Market scan failed for ${symbol}: ${error.message}`
            : `Market scan failed for ${symbol}.`,
        );
      }
      await new Promise((resolve) => setTimeout(resolve, 750));
    }
  } finally {
    busy = false;
  }
}

export function startAutomationScheduler(): NodeJS.Timeout {
  return setInterval(() => {
    void runAutomationCycle().catch(() => {
      recordLog("error", "Automation cycle stopped after an unexpected server error.");
    });
  }, 30_000);
}
