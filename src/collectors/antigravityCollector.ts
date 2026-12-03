import { readdir } from "node:fs/promises";
import { homedir } from "node:os";
import { join } from "node:path";
import * as http from "node:http";
import * as https from "node:https";
import { CollectorError, type ProviderCollector } from "../core/collector.js";
import { GOOGLE_ANTIGRAVITY_ID, type ProviderSnapshot, type QuotaWindow } from "../domain/index.js";
import { failure, quota, readJson, record } from "./httpHelpers.js";

type Rpc = (url: URL, headers: Record<string, string>, signal: AbortSignal) => Promise<unknown>;
interface Options { daemonDir?: string; rpc?: Rpc; timeoutMs?: number }
const offline = () => failure("offline", "process_offline");

const requestRpc: Rpc = (url, headers, signal) => new Promise((resolve, reject) => {
  if (url.hostname !== "127.0.0.1") return reject(offline());
  const secure = url.protocol === "https:";
  const request = (secure ? https : http).request(url, {
    method: "POST", headers, signal, ...(secure ? { rejectUnauthorized: false } : {}),
  }, (response) => {
    response.on("error", () => reject(offline()));
    if (response.statusCode !== 200) {
      response.resume();
      reject(failure("error", "rpc_status"));
      return;
    }
    const chunks: Buffer[] = [];
    let size = 0;
    response.on("data", (chunk: Buffer) => {
      size += chunk.length;
      if (size > 1024 * 1024) request.destroy(new Error("rpc_size"));
      else chunks.push(chunk);
    });
    response.on("end", () => {
      try { resolve(JSON.parse(Buffer.concat(chunks).toString("utf8"))); }
      catch { reject(failure("error", "invalid_response")); }
    });
  });
  request.on("error", () => reject(offline()));
  request.end("{}");
});

function quotaGroup(label: string) {
  if (/gemini/i.test(label)) return "gemini";
  if (/claude|gpt|shared|pool/i.test(label)) return "pool";
  return null;
}

function parseWindows(value: unknown) {
  const windows = new Map<string, QuotaWindow>();
  function visit(node: unknown, inheritedGroup: ReturnType<typeof quotaGroup> = null) {
    if (Array.isArray(node)) { node.forEach((item) => visit(item, inheritedGroup)); return; }
    const obj = record(node);
    const model = record(obj.modelOrAlias);
    const modelIds = Array.isArray(obj.modelIds) ? obj.modelIds : [];
    const ownLabel = [obj.label, obj.displayName, obj.modelId, obj.model, obj.name, obj.quotaId, model.model, ...modelIds]
      .filter((v) => typeof v === "string").join(" ");
    const group = quotaGroup(ownLabel) ?? inheritedGroup;
    const fraction = obj.remainingFraction;
    if (typeof fraction === "number" && group) {
      const period = obj.window === "weekly" ? "7d" : obj.window === "5h" ? "5h" : null;
      const name = group === "pool" ? "Pool" : period ?? "Gemini";
      const window = quota(name, Math.round((1 - fraction) * 10000) / 100, obj.resetTime);
      if (window && window.usedPercent !== null && window.usedPercent > (windows.get(name)?.usedPercent ?? -1)) {
        if (period) window.windowSeconds = period === "5h" ? 5 * 3600 : 7 * 86400;
        windows.set(name, window);
      }
    }
    for (const [key, child] of Object.entries(obj)) {
      if (!child || typeof child !== "object") continue;
      visit(child, group ?? quotaGroup(key));
    }
  }
  visit(value);
  const fiveHour = windows.get("5h");
  const weekly = windows.get("7d");
  return {
    primaryWindow: fiveHour ?? weekly ?? windows.get("Gemini") ?? null,
    weeklyWindow: fiveHour ? weekly ?? null : null,
    secondaryWindow: windows.get("Pool") ?? null,
  };
}

export class AntigravityCollector implements ProviderCollector {
  readonly providerId = GOOGLE_ANTIGRAVITY_ID;
  constructor(private readonly options: Options = {}) {}

  async collect(now: Date): Promise<ProviderSnapshot> {
    const dir = this.options.daemonDir ?? process.env.AI_USAGE_MONITOR_ANTIGRAVITY_DAEMON_DIR
      ?? join(process.env.USERPROFILE || homedir(), ".gemini", "antigravity", "daemon");
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), this.options.timeoutMs ?? 8000);
    let invalidResponse = false;
    let rpcStatusError = false;
    try {
      const entries = await readdir(dir, { withFileTypes: true }).catch(() => []);
      for (const entry of entries) {
        if (!entry.isFile() || !entry.name.endsWith(".json")) continue;
        const meta = await readJson(join(dir, entry.name)).catch(() => null);
        if (!meta || [meta.host, meta.hostname, meta.address].some((v) => v != null && v !== "127.0.0.1")) continue;
        const token = meta.csrfToken ?? meta.csrf_token;
        if (typeof token !== "string" || !token) continue;
        const headers = { "Content-Type": "application/json", "x-antigravity-csrf-token": token, "x-codeium-csrf-token": token };
        const schemes: Array<{ scheme: "https" | "http"; port: unknown }> = [
          { scheme: "https", port: meta.httpsPort ?? meta.https_port ?? meta.port },
          { scheme: "http", port: meta.httpPort ?? meta.http_port },
        ];
        for (const { scheme, port } of schemes) {
          if (!Number.isInteger(port) || Number(port) < 1 || Number(port) > 65535) continue;
          for (const method of ["RetrieveUserQuotaSummary", "GetUserStatus"]) {
            if (controller.signal.aborted) throw offline();
            const url = new URL(`${scheme}://127.0.0.1:${port}/exa.language_server_pb.LanguageServerService/${method}`);
            try {
              const data = await (this.options.rpc ?? requestRpc)(url, headers, controller.signal);
              const values = parseWindows(data);
              if (values.primaryWindow || values.secondaryWindow) {
                return { providerId: this.providerId, status: "ok", source: "local_rpc", collectedAt: now, ...values };
              }
              invalidResponse = true;
            } catch (error) {
              if (error instanceof CollectorError && error.errorCode === "rpc_status") rpcStatusError = true;
              continue;
            }
          }
        }
      }
      if (invalidResponse) throw failure("error", "invalid_response");
      if (rpcStatusError) throw failure("error", "rpc_status");
      throw offline();
    } finally { clearTimeout(timer); }
  }
}
