import { open, readdir, stat } from "node:fs/promises";
import { homedir } from "node:os";
import { join } from "node:path";
import { CollectorError, type ProviderCollector } from "../core/collector.js";
import { OPENAI_CODEX_ID, type ProviderSnapshot, type QuotaWindow } from "../domain/index.js";
import { failure, quota, readJson, record, requestUsage, timestamp, type ApiOptions } from "./httpHelpers.js";

interface CodexOptions extends ApiOptions { authPath?: string; sessionsDir?: string }
const official = "https://chatgpt.com/backend-api/wham/usage";
const plans = new Set(["free", "go", "plus", "pro", "team", "business", "enterprise", "edu"]);

function parseWindow(input: unknown): QuotaWindow | null {
  const { limit_window_seconds, window_minutes, used_percent, reset_at, resets_at } = record(input);
  const reportedSeconds = typeof limit_window_seconds === "number" && limit_window_seconds > 0
    && Number.isSafeInteger(limit_window_seconds) ? limit_window_seconds : null;
  const secondsFromMinutes = typeof window_minutes === "number" ? window_minutes * 60 : 0;
  const windowSeconds = reportedSeconds ?? (secondsFromMinutes > 0 && Number.isSafeInteger(secondsFromMinutes)
    ? secondsFromMinutes : null);
  const name = windowSeconds === 5 * 3600 ? "5h" : windowSeconds === 7 * 86400 ? "7d" : "Cota";
  const window = quota(name, used_percent, reset_at ?? resets_at);
  if (window && windowSeconds !== null) window.windowSeconds = windowSeconds;
  return window;
}

function windows(primary: unknown, secondary: unknown) {
  const readings = [parseWindow(primary), parseWindow(secondary)].filter((window) => window !== null);
  const fiveHour = readings.find(({ name }) => name === "5h");
  const weekly = readings.find(({ name }) => name === "7d");
  const other = readings.filter(({ name }) => name === "Cota");
  return {
    primaryWindow: fiveHour ?? other.shift() ?? null,
    secondaryWindow: weekly ?? other.shift() ?? null,
  };
}

const MAX_SESSION_DEPTH = 5;
const MAX_SESSION_FILES = 20;

async function sessionFiles(dir: string, files: { path: string; modified: number }[], depth = 0) {
  if (depth > MAX_SESSION_DEPTH) return;
  for (const entry of await readdir(dir, { withFileTypes: true }).catch(() => [])) {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) await sessionFiles(path, files, depth + 1);
    if (entry.isFile() && entry.name.endsWith(".jsonl")) {
      const info = await stat(path).catch(() => null);
      if (info) files.push({ path, modified: info.mtimeMs });
    }
  }
}

async function passive(dir: string, now: Date): Promise<ProviderSnapshot | null> {
  const files: { path: string; modified: number }[] = [];
  await sessionFiles(dir, files);
  for (const file of files.sort((a, b) => b.modified - a.modified).slice(0, MAX_SESSION_FILES)) {
    const handle = await open(file.path, "r").catch(() => null);
    if (!handle) continue;
    try {
      const size = (await handle.stat()).size;
      const buffer = Buffer.alloc(Math.min(size, 256 * 1024));
      const { bytesRead } = await handle.read(buffer, 0, buffer.length, size - buffer.length);
      const lines = buffer.toString("utf8", 0, bytesRead).split("\n");
      if (size > buffer.length) lines.shift();
      for (const line of lines.reverse()) {
        let event;
        try { event = record(JSON.parse(line)); } catch { continue; }
        const payload = record(event.payload);
        const limits = record(payload.rate_limits ?? event.rate_limits);
        const values = windows(limits.primary, limits.secondary);
        if (!values.primaryWindow && !values.secondaryWindow) continue;
        const collectedAt = timestamp(event.timestamp) ?? new Date(file.modified).toISOString();
        return { providerId: OPENAI_CODEX_ID, ...values, source: "passive_log", collectedAt,
          status: +now - Date.parse(collectedAt) > 1800000 ? "stale" : "ok" };
      }
    } catch { continue; } finally { await handle.close(); }
  }
  return null;
}

export class OpenAICodexCollector implements ProviderCollector {
  readonly providerId = OPENAI_CODEX_ID;
  constructor(private readonly options: CodexOptions = {}) {}

  async collect(now: Date): Promise<ProviderSnapshot> {
    const home = process.env.CODEX_HOME || join(process.env.USERPROFILE || homedir(), ".codex");
    try {
      const auth = await readJson(this.options.authPath ?? join(home, "auth.json")).catch(() => ({}));
      const tokens = record(record(auth).tokens);
      if (typeof tokens.access_token !== "string" || !tokens.access_token) throw failure("auth_missing", "auth_missing");
      const headers: Record<string, string> = { Authorization: `Bearer ${tokens.access_token}`, originator: "Codex Desktop" };
      if (typeof tokens.account_id === "string") headers["ChatGPT-Account-ID"] = tokens.account_id;
      const data = await requestUsage(this.options, official, headers, now);
      const limits = record(data.rate_limit);
      const values = windows(limits.primary_window, limits.secondary_window);
      if (!values.primaryWindow && !values.secondaryWindow) throw failure("error", "invalid_response");
      return { providerId: this.providerId, source: "api", collectedAt: now, status: "ok", ...values,
        planLabel: typeof data.plan_type === "string" && plans.has(data.plan_type) ? data.plan_type : null };
    } catch (error) {
      if (error instanceof CollectorError && ["auth_missing", "offline"].includes(error.status)) {
        const snapshot = await passive(this.options.sessionsDir ?? join(home, "sessions"), now);
        if (snapshot) return snapshot;
      }
      throw error;
    }
  }
}
