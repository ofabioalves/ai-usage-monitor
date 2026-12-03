import { createHash } from "node:crypto";
import { computeSeverity } from "./formatting.js";
import { ProviderRegistry } from "./providers.js";

export type ProviderStatus = "ok" | "stale" | "rate_limited" | "auth_missing" | "offline" | "error";
export type DataSource = "api" | "local_rpc" | "passive_log" | "mock";
export type SeverityLevel = "normal" | "warning" | "critical" | "unknown";

/** Uso e momento de reset de uma janela de cota. */
export interface QuotaWindow {
  name: string;
  usedPercent: number | null;
  resetsAt: string | Date | null;
  windowSeconds?: number | null;
}

/** Estado de uso de um provedor em uma coleta. */
export interface ProviderSnapshot {
  providerId: string;
  status: ProviderStatus;
  planLabel?: string | null;
  primaryWindow?: QuotaWindow | null;
  secondaryWindow?: QuotaWindow | null;
  collectedAt: string | Date;
  source: DataSource;
  errorCode?: string | null;
  errorMessage?: string | null;
  nextRefreshAt?: string | Date | null;
}

/** Visão consolidada dos snapshots mais recentes. */
export interface UsageSummarySnapshot {
  providers: Record<string, ProviderSnapshot>;
  generatedAt: string | Date;
}

/** Parâmetros de exibição e coleta. */
export interface AppConfig {
  warningThreshold: number;
  criticalThreshold: number;
  defaultDisplayMode: string;
  pollIntervalsSeconds: Record<string, number>;
  refreshCooldownsSeconds: Record<string, number>;
}

/** Verifica os limites de uso e duração da janela. */
export function validateQuotaWindow(window: QuotaWindow): QuotaWindow {
  const { usedPercent, windowSeconds } = window;
  if (usedPercent !== null && (!Number.isFinite(usedPercent) || usedPercent < 0 || usedPercent > 100)) {
    throw new Error("usedPercent deve estar entre 0 e 100 ou ser nulo.");
  }
  if (windowSeconds != null && (!Number.isFinite(windowSeconds) || windowSeconds <= 0)) {
    throw new Error("windowSeconds deve ser positivo quando informado.");
  }
  return window;
}

/** Retorna o percentual restante com até duas casas decimais. */
export function remainingPercent(window: QuotaWindow): number | null {
  const { usedPercent } = window;
  return usedPercent === null ? null : Math.max(0, Math.round((100 - usedPercent) * 100) / 100);
}

function utcTimestamp(value: QuotaWindow["resetsAt"]): number | null {
  if (value === null) {
    return null;
  }
  if (value instanceof Date) {
    const timestamp = value.getTime();
    return Number.isFinite(timestamp) ? timestamp : null;
  }

  const localDateTime = /^(?:\d{4}|[+-]\d{6})-\d{2}-\d{2}[T ]/i.test(value);
  const hasTimezone = /(?:Z|[+-]\d{2}:?\d{2})$/i.test(value);
  const timestamp = Date.parse(localDateTime && !hasTimezone ? `${value}Z` : value);
  return Number.isFinite(timestamp) ? timestamp : null;
}

/** Retorna o instante de reset em milissegundos desde a época Unix. */
export function resetTimestamp(window: QuotaWindow): number | null {
  return utcTimestamp(window.resetsAt);
}

/** Retorna segundos inteiros até o reset, com mínimo de zero. */
export function resetInSeconds(window: QuotaWindow, now = new Date()): number | null {
  const reset = resetTimestamp(window);
  const current = now.getTime();
  if (reset === null || !Number.isFinite(current)) {
    return null;
  }
  return Math.max(0, Math.floor((reset - current) / 1000));
}

/** Seleciona a janela com maior uso conhecido e prioriza a primeira no empate. */
export function criticalWindow(snapshot: ProviderSnapshot): QuotaWindow | null {
  const { primaryWindow, secondaryWindow } = snapshot;
  const primaryUsed = primaryWindow?.usedPercent;
  const secondaryUsed = secondaryWindow?.usedPercent;
  if (secondaryWindow && secondaryUsed != null && (primaryUsed == null || secondaryUsed > primaryUsed)) {
    return secondaryWindow;
  }
  return primaryWindow ?? secondaryWindow ?? null;
}

/** Classifica o uso da janela mais crítica. */
export function snapshotSeverity(
  snapshot: ProviderSnapshot,
  warningThreshold = 70,
  criticalThreshold = 90,
): SeverityLevel {
  return computeSeverity(criticalWindow(snapshot)?.usedPercent, warningThreshold, criticalThreshold);
}

/** Retorna os snapshots disponíveis na ordem dos IDs solicitados. */
export function orderedSnapshots(
  summary: UsageSummarySnapshot,
  providerIds: readonly string[],
): ProviderSnapshot[] {
  return providerIds.flatMap((id) => {
    const snapshot = summary.providers[id];
    return snapshot && Object.hasOwn(summary.providers, id) ? [snapshot] : [];
  });
}

function windowContent(window: QuotaWindow | null | undefined, minuteBucket: boolean, now: Date) {
  if (!window) {
    return null;
  }

  const { name, usedPercent, resetsAt } = window;
  const roundedUsed = usedPercent === null ? null : Math.round(usedPercent * 10) / 10;
  if (minuteBucket) {
    const seconds = resetInSeconds(window, now);
    return [name, roundedUsed, seconds === null ? null : Math.floor(seconds / 60)];
  }

  const reset = utcTimestamp(resetsAt);
  return [name, roundedUsed, reset === null ? null : new Date(reset).toISOString()];
}

/** Calcula um SHA-256 estável para os campos que afetam a exibição. */
export function contentHash(
  summary: UsageSummarySnapshot,
  { minuteBucket = true, now = new Date() } = {},
): string {
  const providers = Object.entries(summary.providers);
  providers.sort(([left], [right]) => (left === right ? 0 : left < right ? -1 : 1));
  const content = providers.map(([id, snapshot]) => [
    id,
    snapshot.status,
    snapshot.planLabel ?? null,
    snapshot.errorCode ?? null,
    windowContent(snapshot.primaryWindow, minuteBucket, now),
    windowContent(snapshot.secondaryWindow, minuteBucket, now),
  ]);
  return createHash("sha256").update(JSON.stringify(content)).digest("hex");
}

/** Gera os valores padrão a partir dos provedores registrados. */
export function createDefaultConfig(registry = ProviderRegistry.default()): AppConfig {
  const specs = registry.listSpecs();
  return {
    warningThreshold: 70,
    criticalThreshold: 90,
    defaultDisplayMode: "overview",
    pollIntervalsSeconds: Object.fromEntries(specs.map((spec) => [spec.id, spec.defaultPollIntervalSeconds])),
    refreshCooldownsSeconds: Object.fromEntries(specs.map((spec) => [spec.id, spec.minRefreshCooldownSeconds])),
  };
}
