import { stat } from "node:fs/promises";
import { homedir } from "node:os";
import { join } from "node:path";
import { CollectorError, type ProviderCollector } from "../core/collector.js";
import { CLAUDE_CODE_ID, type ProviderSnapshot } from "../domain/index.js";
import { failure, quota, readJson, record, requestUsage, timestamp, type ApiOptions } from "./httpHelpers.js";

interface ClaudeOptions extends ApiOptions {
  credentialsPath?: string;
  passiveFile?: string;
  min429BackoffSeconds?: number;
}

function windows(data: Record<string, unknown>) {
  const five = record(data.five_hour), seven = record(data.seven_day);
  return {
    primaryWindow: quota("5h", five.utilization ?? five.used_percentage, five.resets_at),
    secondaryWindow: quota("7d", seven.utilization ?? seven.used_percentage, seven.resets_at),
  };
}

async function passive(path: string, now: Date): Promise<ProviderSnapshot | null> {
  try {
    const meta = await stat(path);
    const data = await readJson(path);
    const values = windows(record(data.rate_limits ?? data));
    if (!values.primaryWindow && !values.secondaryWindow) return null;
    const collectedAt = timestamp(data.timestamp) ?? meta.mtime.toISOString();
    const age = +now - Date.parse(collectedAt);
    return { providerId: CLAUDE_CODE_ID, source: "passive_log", status: age >= 0 && age <= 120000 ? "ok" : "stale",
      collectedAt, ...values };
  } catch { return null; }
}

export class ClaudeCodeCollector implements ProviderCollector {
  readonly providerId = CLAUDE_CODE_ID;
  constructor(private readonly options: ClaudeOptions = {}) {}

  async collect(now: Date): Promise<ProviderSnapshot> {
    const home = process.env.USERPROFILE || homedir();
    const local = process.env.LOCALAPPDATA || join(home, "AppData", "Local");
    const file = this.options.passiveFile ?? process.env.AI_USAGE_MONITOR_CLAUDE_PASSIVE_FILE
      ?? join(local, "ai-usage-monitor", "claude-statusline.json");
    const cached = await passive(file, now);
    if (cached?.status === "ok") return cached;
    try {
      const path = this.options.credentialsPath ?? join(home, ".claude", ".credentials.json");
      const creds = record(await readJson(path).catch(() => null));
      const token = record(creds.claudeAiOauth).accessToken ?? creds.accessToken;
      if (typeof token !== "string" || !token) throw failure("auth_missing", "auth_missing");
      const floor = this.options.min429BackoffSeconds;
      const data = await requestUsage(this.options, "https://api.anthropic.com/api/oauth/usage", {
        Authorization: `Bearer ${token}`, "anthropic-beta": "oauth-2025-04-20",
      }, now, Math.max(120, Number.isFinite(floor) ? floor! : 120));
      if (!("five_hour" in data || "seven_day" in data)) throw failure("error", "invalid_response");
      return { providerId: this.providerId, status: "ok", source: "api", collectedAt: now, ...windows(data) };
    } catch (error) {
      if (cached && error instanceof CollectorError && ["offline", "auth_missing"].includes(error.status)) return cached;
      throw error;
    }
  }
}
