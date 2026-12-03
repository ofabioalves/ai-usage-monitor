import type { SeverityLevel } from "./models.js";

/** Classifica o percentual de uso com limiares inclusivos. */
export function computeSeverity(usedPercent: number | null | undefined, warning = 70, critical = 90): SeverityLevel {
  if (usedPercent == null) {
    return "unknown";
  }
  if (usedPercent >= critical) {
    return "critical";
  }
  return usedPercent >= warning ? "warning" : "normal";
}

/** Formata o percentual em unidades inteiras. */
export function formatPercent(value: number | null | undefined): string {
  return value == null ? "--" : `${Math.round(value)}%`;
}

/** Formata o tempo restante na granularidade adequada à unidade exibida. */
export function formatCountdown(seconds: number | null | undefined, compact = true): string {
  if (seconds == null) {
    return "--";
  }
  if (seconds <= 0) {
    return compact ? "now" : "0m";
  }
  if (seconds < 60) {
    return compact ? "<1m" : `${seconds}s`;
  }

  const minutes = Math.floor(seconds / 60);
  if (minutes < 60) {
    return `${minutes}m`;
  }

  const hours = Math.floor(minutes / 60);
  if (hours < 24) {
    const minutePart = minutes % 60;
    return compact ? `${hours}h${String(minutePart).padStart(2, "0")}` : `${hours}h ${minutePart}m`;
  }

  const days = Math.floor(hours / 24);
  const hourPart = hours % 24;
  return compact ? `${days}d${hourPart}h` : `${days}d ${hourPart}h`;
}
