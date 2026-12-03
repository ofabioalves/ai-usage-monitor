import { randomUUID } from "node:crypto";
import { mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { basename, dirname, join } from "node:path";
import {
  contentHash, ProviderRegistry, validateQuotaWindow,
  type DataSource, type ProviderSnapshot, type ProviderStatus, type QuotaWindow, type UsageSummarySnapshot,
} from "../domain/index.js";

interface SnapshotStoreOptions {
  registry?: ProviderRegistry;
  cachePath?: string | null;
  now?: () => Date;
}

interface SnapshotUpdate {
  revision: number;
  summary: UsageSummarySnapshot;
  changed: boolean;
}

interface SnapshotFailure {
  providerId: string;
  status: ProviderStatus;
  errorCode: string;
  errorMessage?: string | null;
  now: Date;
  nextRefreshAt?: Date | null;
}

const STATUSES: ReadonlySet<unknown> = new Set<ProviderStatus>([
  "ok", "stale", "rate_limited", "auth_missing", "offline", "error",
]);
const SOURCES: ReadonlySet<unknown> = new Set<DataSource>(["api", "local_rpc", "passive_log", "mock"]);

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isDateString(value: unknown): value is string {
  return typeof value === "string" && Number.isFinite(Date.parse(value));
}

function optionalText(value: unknown): string | null | undefined {
  return typeof value === "string" || value === null ? value : undefined;
}

function readWindow(value: unknown): QuotaWindow | null | undefined {
  if (value === undefined || value === null) return value;
  if (!isRecord(value)) throw new Error("Janela inválida no cache.");

  const { name, usedPercent, resetsAt, windowSeconds } = value;
  if (
    typeof name !== "string" || !name.trim() ||
    (usedPercent !== null && typeof usedPercent !== "number") ||
    (resetsAt !== null && !isDateString(resetsAt)) ||
    (windowSeconds != null && typeof windowSeconds !== "number")
  ) {
    throw new Error("Janela inválida no cache.");
  }
  return validateQuotaWindow({ name, usedPercent, resetsAt, windowSeconds });
}

function cacheWindow(window: QuotaWindow | null | undefined): QuotaWindow | null | undefined {
  if (!window) return window;
  const { name, usedPercent, resetsAt, windowSeconds } = window;
  return { name, usedPercent, resetsAt, windowSeconds };
}

function cacheSnapshot(snapshot: ProviderSnapshot): ProviderSnapshot {
  const { providerId, status, planLabel, collectedAt, source, errorCode, nextRefreshAt } = snapshot;
  return {
    providerId, status, planLabel, collectedAt, source, errorCode, nextRefreshAt,
    primaryWindow: cacheWindow(snapshot.primaryWindow),
    secondaryWindow: cacheWindow(snapshot.secondaryWindow),
    weeklyWindow: cacheWindow(snapshot.weeklyWindow),
  };
}

/** Mantém a leitura mais recente de cada provedor e persiste apenas campos de cota. */
export class SnapshotStore {
  private readonly registry: ProviderRegistry;
  private readonly cachePath: string | null;
  private readonly now: () => Date;
  private readonly snapshots = new Map<string, ProviderSnapshot>();
  private currentRevision = 0;

  constructor({ registry = ProviderRegistry.default(), cachePath = null, now = () => new Date() }: SnapshotStoreOptions = {}) {
    this.registry = registry;
    this.cachePath = cachePath;
    this.now = now;
    this.loadFromDisk();
  }

  get revision(): number {
    return this.currentRevision;
  }

  getSnapshot(now = this.now()): UsageSummarySnapshot {
    return { providers: Object.fromEntries(this.snapshots), generatedAt: now.toISOString() };
  }

  getProvider(providerId: string): ProviderSnapshot | undefined {
    return this.snapshots.get(providerId);
  }

  recordSuccess(snapshot: ProviderSnapshot, now = this.now()): SnapshotUpdate {
    this.registry.require(snapshot.providerId);
    return this.record(snapshot, now);
  }

  recordFailure({ providerId, status, errorCode, errorMessage = null, now, nextRefreshAt = null }: SnapshotFailure): SnapshotUpdate {
    this.registry.require(providerId);
    const previous = this.getProvider(providerId);
    return this.record({
      providerId, status, errorCode, errorMessage,
      planLabel: previous ? previous.planLabel : null,
      primaryWindow: previous ? previous.primaryWindow : null,
      secondaryWindow: previous ? previous.secondaryWindow : null,
      weeklyWindow: previous?.weeklyWindow,
      collectedAt: previous?.collectedAt ?? now.toISOString(),
      source: previous?.source ?? "api",
      nextRefreshAt: nextRefreshAt?.toISOString() ?? null,
    }, now);
  }

  private record(snapshot: ProviderSnapshot, now: Date): SnapshotUpdate {
    const hashOptions = { minuteBucket: true, now };
    const previousHash = contentHash(this.getSnapshot(now), hashOptions);
    this.snapshots.set(snapshot.providerId, snapshot);
    this.currentRevision += 1;
    const summary = this.getSnapshot(now);
    const changed = previousHash !== contentHash(summary, hashOptions);
    this.persist();
    return { revision: this.currentRevision, summary, changed };
  }

  private loadFromDisk(): void {
    if (!this.cachePath) return;
    let cache: unknown;
    try {
      cache = JSON.parse(readFileSync(this.cachePath, "utf8"));
    } catch {
      return;
    }
    if (!isRecord(cache) || !isRecord(cache.providers)) return;

    for (const [providerId, value] of Object.entries(cache.providers)) {
      if (!this.registry.get(providerId) || !isRecord(value) || value.providerId !== providerId) continue;
      const { status, source, collectedAt, nextRefreshAt } = value;
      if (!STATUSES.has(status) || !SOURCES.has(source) || !isDateString(collectedAt)) continue;

      try {
        this.snapshots.set(providerId, {
          providerId,
          status: "stale",
          source: source as DataSource,
          collectedAt,
          planLabel: optionalText(value.planLabel),
          primaryWindow: readWindow(value.primaryWindow),
          secondaryWindow: readWindow(value.secondaryWindow),
          weeklyWindow: readWindow(value.weeklyWindow),
          errorCode: optionalText(value.errorCode),
          nextRefreshAt: isDateString(nextRefreshAt) || nextRefreshAt === null ? nextRefreshAt : undefined,
        });
      } catch {
        continue;
      }
    }
  }

  private persist(): void {
    if (!this.cachePath) return;
    const directory = dirname(this.cachePath);
    const temporaryPath = join(directory, `.${basename(this.cachePath)}.${randomUUID()}.tmp`);
    try {
      mkdirSync(directory, { recursive: true });
      const providers = Object.fromEntries([...this.snapshots].map(([id, snapshot]) => [id, cacheSnapshot(snapshot)]));
      writeFileSync(temporaryPath, JSON.stringify({ providers }), { flag: "wx", mode: 0o600 });
      renameSync(temporaryPath, this.cachePath);
    } catch {
      try {
        rmSync(temporaryPath, { force: true });
      } catch {
        // O cache em disco é opcional e a leitura em memória continua disponível.
      }
    }
  }
}
