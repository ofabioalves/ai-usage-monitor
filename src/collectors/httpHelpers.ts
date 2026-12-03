import { readFile } from "node:fs/promises";
import { CollectorError } from "../core/collector.js";
import type { ProviderStatus, QuotaWindow } from "../domain/index.js";

export function record(value: unknown): Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value)
    ? value as Record<string, unknown> : {};
}

export async function readJson(path: string) {
  return record(JSON.parse(await readFile(path, "utf8")));
}

export function failure(status: ProviderStatus, errorCode: string, retryAfterSeconds: number | null = null) {
  return new CollectorError("Falha na coleta de cota.", { status, errorCode, retryAfterSeconds });
}

export function timestamp(value: unknown): string | null {
  const ms = typeof value === "number" ? value * 1000 : typeof value === "string" ? Date.parse(value) : NaN;
  const date = new Date(ms);
  return Number.isFinite(date.getTime()) ? date.toISOString() : null;
}

export function quota(name: string, used: unknown, reset: unknown): QuotaWindow | null {
  if (typeof used !== "number" || !Number.isFinite(used) || used < 0 || used > 100) return null;
  return { name, usedPercent: used, resetsAt: timestamp(reset) };
}

export interface ApiOptions {
  endpoint?: string;
  timeoutMs?: number;
  fetch?: typeof fetch;
}

const MAX_RETRY_AFTER_SECONDS = 86_400;

export async function requestUsage(options: ApiOptions, official: string, headers: Record<string, string>,
  now: Date, minimumRetry = 0) {
  const url = URL.canParse(options.endpoint ?? official) ? new URL(options.endpoint ?? official) : null;
  if (!url || url.protocol !== "https:" || url.origin !== new URL(official).origin || url.username || url.password) {
    throw failure("error", "invalid_endpoint");
  }
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), options.timeoutMs ?? 8000);
  try {
    const response = await (options.fetch ?? fetch)(url, { headers, redirect: "manual", signal: controller.signal });
    if (response.status === 429) {
      void response.body?.cancel().catch(() => {});
      const raw = response.headers.get("retry-after")?.trim();
      const seconds = raw && /^\d+$/.test(raw) ? Number(raw) : raw ? Math.ceil((Date.parse(raw) - +now) / 1000) : NaN;
      const bounded = Number.isFinite(seconds) ? Math.min(Math.max(minimumRetry, seconds), MAX_RETRY_AFTER_SECONDS) : minimumRetry || null;
      throw failure("rate_limited", "http_429", bounded);
    }
    if (response.status >= 300 && response.status < 400) {
      void response.body?.cancel().catch(() => {});
      throw failure("error", "redirect_rejected");
    }
    if (!response.ok) {
      void response.body?.cancel().catch(() => {});
      const auth = response.status === 401 || response.status === 403;
      throw failure(auth ? "auth_missing" : "error", `http_${response.status}`);
    }
    try {
      return record(await response.json());
    } catch {
      throw failure(controller.signal.aborted ? "offline" : "error", controller.signal.aborted ? "timeout" : "invalid_response");
    }
  } catch (error) {
    if (error instanceof CollectorError) throw error;
    throw failure("offline", controller.signal.aborted ? "timeout" : "network_error");
  } finally {
    clearTimeout(timer);
  }
}
