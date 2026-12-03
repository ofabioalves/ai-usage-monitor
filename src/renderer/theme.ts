import type { ProviderStatus } from "../domain/index.js";

export interface RenderTheme {
  readonly size: 196;
  readonly background: string;
  readonly panel: string;
  readonly text: string;
  readonly muted: string;
  readonly staleText: string;
  readonly warning: string;
  readonly critical: string;
  readonly unknown: string;
  readonly syncAccent: string;
  readonly rateLimitAccent: string;
  readonly authAccent: string;
  readonly errorAccent: string;
  readonly staleAccent: string;
}

export const DARK_THEME: RenderTheme = Object.freeze({
  size: 196,
  background: "#0F1117",
  panel: "#1B2330",
  text: "#F8FAFC",
  muted: "#A8B4C5",
  staleText: "#94A3B8",
  warning: "#F59E0B",
  critical: "#EF4444",
  unknown: "#475569",
  syncAccent: "#3B82F6",
  rateLimitAccent: "#F59E0B",
  authAccent: "#EC4899",
  errorAccent: "#EF4444",
  staleAccent: "#64748B",
});

const BADGES: Record<ProviderStatus, string> = {
  ok: "",
  stale: "!",
  rate_limited: "429",
  auth_missing: "AUTH",
  offline: "OFF",
  error: "ERR",
};

export function statusBadge(status: ProviderStatus): string {
  return BADGES[status];
}

export function statusColor(status: ProviderStatus, accent: string, theme: RenderTheme): string {
  const colors: Record<ProviderStatus, string> = {
    ok: accent,
    stale: theme.staleAccent,
    rate_limited: theme.rateLimitAccent,
    auth_missing: theme.authAccent,
    offline: theme.unknown,
    error: theme.errorAccent,
  };
  return colors[status];
}
