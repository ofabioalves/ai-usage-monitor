export const OPENAI_CODEX_ID = "openai_codex";
export const CLAUDE_CODE_ID = "claude_code";
export const GOOGLE_ANTIGRAVITY_ID = "google_antigravity";

/** Metadados imutáveis para coleta, renderização e roteamento. */
export interface ProviderSpec {
  readonly id: string;
  readonly displayName: string;
  readonly shortCode: string;
  readonly accentColor: string;
  readonly actionSuffix: string;
  readonly defaultPollIntervalSeconds: number;
  readonly minRefreshCooldownSeconds: number;
  readonly windowLabels: readonly [string, string];
}

function isNonEmptyString(value: unknown): value is string {
  return typeof value === "string" && value.trim().length > 0;
}

/** Valida os metadados e devolve uma cópia congelada. */
export function validateProviderSpec(spec: ProviderSpec): ProviderSpec {
  for (const field of ["id", "displayName", "shortCode", "actionSuffix"] as const) {
    if (!isNonEmptyString(spec[field])) {
      throw new Error(`${field} deve ser uma string não vazia.`);
    }
  }

  if (typeof spec.accentColor !== "string" || !/^#[0-9A-Fa-f]{6}$/.test(spec.accentColor)) {
    throw new Error("accentColor deve estar no formato #RRGGBB.");
  }

  for (const field of ["defaultPollIntervalSeconds", "minRefreshCooldownSeconds"] as const) {
    const value = spec[field];
    if (!Number.isInteger(value) || value <= 0) {
      throw new Error(`${field} deve ser um inteiro positivo.`);
    }
  }

  const labels = spec.windowLabels;
  if (
    !Array.isArray(labels) ||
    labels.length !== 2 ||
    !isNonEmptyString(labels[0]) ||
    !isNonEmptyString(labels[1])
  ) {
    throw new Error("windowLabels deve conter dois rótulos não vazios.");
  }

  const windowLabels = Object.freeze([labels[0], labels[1]] as const);
  return Object.freeze({ ...spec, windowLabels });
}

const BUILTIN_SPECS: readonly ProviderSpec[] = [
  {
    id: OPENAI_CODEX_ID,
    displayName: "OpenAI / Codex",
    shortCode: "OAI",
    accentColor: "#10A37F",
    actionSuffix: "codex",
    defaultPollIntervalSeconds: 120,
    minRefreshCooldownSeconds: 30,
    windowLabels: ["5h", "7d"],
  },
  {
    id: CLAUDE_CODE_ID,
    displayName: "Claude Code",
    shortCode: "CLD",
    accentColor: "#D97757",
    actionSuffix: "claude",
    defaultPollIntervalSeconds: 240,
    minRefreshCooldownSeconds: 60,
    windowLabels: ["5h", "7d"],
  },
  {
    id: GOOGLE_ANTIGRAVITY_ID,
    displayName: "Antigravity",
    shortCode: "AGY",
    accentColor: "#4285F4",
    actionSuffix: "antigravity",
    defaultPollIntervalSeconds: 60,
    minRefreshCooldownSeconds: 30,
    windowLabels: ["5h", "Pool"],
  },
];

/** Registro por ordem de inserção com IDs e sufixos exclusivos. */
export class ProviderRegistry {
  private readonly specs = new Map<string, ProviderSpec>();

  constructor(specs?: Iterable<ProviderSpec>, { includeDefaults = true } = {}) {
    for (const spec of specs ?? (includeDefaults ? BUILTIN_SPECS : [])) {
      this.register(spec);
    }
  }

  static default(): ProviderRegistry {
    return new ProviderRegistry();
  }

  /** Registra o provedor e resolve colisões quando a substituição é solicitada. */
  register(spec: ProviderSpec, replace = false): void {
    const validated = validateProviderSpec(spec);
    const { id, actionSuffix } = validated;
    if (!replace && this.specs.has(id)) {
      throw new Error(`ID de provedor já registrado: ${id}`);
    }

    const suffixOwner = this.getByActionSuffix(actionSuffix);
    if (suffixOwner && suffixOwner.id !== id) {
      if (!replace) {
        throw new Error(`Sufixo de Action já registrado: ${actionSuffix}`);
      }
      this.specs.delete(suffixOwner.id);
    }

    this.specs.set(id, validated);
  }

  get(providerId: string): ProviderSpec | undefined {
    return this.specs.get(providerId);
  }

  require(providerId: string): ProviderSpec {
    const spec = this.get(providerId);
    if (!spec) {
      throw new Error(`ID de provedor desconhecido: ${providerId}`);
    }
    return spec;
  }

  getByActionSuffix(suffix: string): ProviderSpec | undefined {
    for (const spec of this.specs.values()) {
      if (spec.actionSuffix === suffix) {
        return spec;
      }
    }
    return undefined;
  }

  listSpecs(): ProviderSpec[] {
    return [...this.specs.values()];
  }

  orderedIds(): string[] {
    return [...this.specs.keys()];
  }
}
