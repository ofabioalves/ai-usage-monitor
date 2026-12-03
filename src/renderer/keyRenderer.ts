import { Resvg, initWasm } from "@resvg/resvg-wasm";
import { createHash } from "node:crypto";
import { existsSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { createDefaultConfig, type AppConfig, type ProviderRegistry, type UsageSummarySnapshot } from "../domain/index.js";
import { actionRoute, PLUGIN_UUID } from "../plugin/routes.js";
import { loadSystemFonts, type RendererFonts } from "./fonts.js";
import {
  buildOverviewSvg, buildProviderDetailSvg, buildStatusCardSvg,
  type OverviewSvgOptions, type ProviderDetailSvgOptions, type ProviderView,
} from "./svg.js";
import { DARK_THEME, type RenderTheme } from "./theme.js";

export interface RenderedKey {
  readonly pngBytes: Uint8Array;
  readonly dataUri: string;
  readonly etag: string;
  readonly width: number;
  readonly height: number;
  readonly cacheHit: boolean;
}

export interface KeyImageRendererOptions {
  registry: ProviderRegistry;
  config?: AppConfig;
  theme?: RenderTheme;
  cacheSize?: number;
  wasmPath?: string;
  fontBuffers?: Uint8Array[];
  defaultFontFamily?: string;
}

type OverviewOptions = Pick<OverviewSvgOptions, "page" | "mode" | "quota" | "syncActive" | "now">;
type DetailOptions = Pick<ProviderDetailSvgOptions, "view" | "syncActive" | "now">;

export interface RenderActionOptions extends OverviewOptions {
  action: string;
  view?: string;
}

let wasmInitialization: Promise<void> | undefined;

function initializeWasm(wasmPath?: string): Promise<void> {
  if (!wasmInitialization) {
    const bundledPath = typeof __dirname === "string" ? join(__dirname, "resvg.wasm") : undefined;
    const file = wasmPath ?? (bundledPath && existsSync(bundledPath)
      ? bundledPath
      : resolve(process.cwd(), "node_modules/@resvg/resvg-wasm/index_bg.wasm"));
    wasmInitialization = readFile(file).then((bytes) => initWasm(bytes)).catch((error: unknown) => {
      wasmInitialization = undefined;
      throw new Error(`Falha ao inicializar o renderer WASM em ${file}.`, { cause: error });
    });
  }
  return wasmInitialization;
}

export function pngToDataUri(pngBytes: Uint8Array): string {
  return `data:image/png;base64,${Buffer.from(pngBytes).toString("base64")}`;
}

function detailView(view: string): ProviderView {
  if (view === "highest" || view === "summary" || view === "primary" || view === "weekly" || view === "secondary") return view;
  throw new Error(`Visão de provedor desconhecida: ${view}`);
}

/** Rasteriza as visões e retém os PNGs mais recentes pelo SVG e seus buckets. */
export class KeyImageRenderer {
  private readonly registry: ProviderRegistry;
  private readonly config: AppConfig;
  private readonly theme: RenderTheme;
  private readonly cacheSize: number;
  private readonly cache = new Map<string, Omit<RenderedKey, "cacheHit">>();
  private fonts?: RendererFonts;
  private hits = 0;
  private misses = 0;

  constructor(private readonly options: KeyImageRendererOptions) {
    this.registry = options.registry;
    this.config = options.config ?? createDefaultConfig(this.registry);
    this.theme = options.theme ?? DARK_THEME;
    this.cacheSize = options.cacheSize ?? 128;
    if (!Number.isSafeInteger(this.cacheSize) || this.cacheSize < 0) {
      throw new Error("cacheSize deve ser um inteiro não negativo.");
    }
  }

  get cacheHits(): number { return this.hits; }
  get cacheMisses(): number { return this.misses; }

  clearCache(): void {
    this.cache.clear();
  }

  async init(): Promise<void> {
    this.fonts ??= this.options.fontBuffers === undefined
      ? loadSystemFonts()
      : { fontBuffers: this.options.fontBuffers, defaultFontFamily: "sans-serif" };
    await initializeWasm(this.options.wasmPath);
  }

  async renderOverview(snapshot: UsageSummarySnapshot, options: OverviewOptions = {}): Promise<RenderedKey> {
    await this.init();
    return this.rasterize(buildOverviewSvg(snapshot, {
      ...options, registry: this.registry, config: this.config, theme: this.theme, fontFamily: this.fontFamily,
    }));
  }

  async renderProviderDetail(
    snapshot: UsageSummarySnapshot, providerId: string, options: DetailOptions = {},
  ): Promise<RenderedKey> {
    const spec = this.registry.require(providerId);
    const provider = Object.hasOwn(snapshot.providers, providerId) ? snapshot.providers[providerId] : undefined;
    await this.init();
    return this.rasterize(buildProviderDetailSvg(provider, spec, {
      ...options, config: this.config, theme: this.theme, fontFamily: this.fontFamily,
    }));
  }

  async renderForAction(snapshot: UsageSummarySnapshot, options: RenderActionOptions): Promise<RenderedKey> {
    const { action, view, ...frameOptions } = options;
    const prefix = `${PLUGIN_UUID}.`;
    const suffix = action.startsWith(prefix) ? action.slice(prefix.length) : action;
    const route = actionRoute(`${prefix}${suffix}`);
    if (route?.quota === "Pool" && route.providerId) {
      return this.renderProviderDetail(snapshot, route.providerId, { ...frameOptions, view: "secondary" });
    }
    if (route?.quota === "5h" || route?.quota === "7d") {
      return this.renderOverview(snapshot, {
        ...frameOptions, mode: frameOptions.mode === "rings" ? "sessionRings" : "sessionBars", quota: route.quota,
      });
    }
    if (suffix === "unified") {
      return view === undefined || view === "overview"
        ? this.renderOverview(snapshot, frameOptions)
        : this.renderProviderDetail(snapshot, view, { ...frameOptions, view: "summary" });
    }
    const spec = this.registry.getByActionSuffix(suffix);
    if (!spec) throw new Error(`Action desconhecida: ${action}`);
    return this.renderProviderDetail(snapshot, spec.id, { ...frameOptions, view: detailView(view ?? "summary") });
  }

  async renderStatusCard(title: string, subtitle: string, accent: string, badge?: string): Promise<RenderedKey> {
    await this.init();
    return this.rasterize(buildStatusCardSvg(title, subtitle, accent, badge, this.theme, this.fontFamily));
  }

  private get fontFamily(): string {
    return this.options.defaultFontFamily ?? this.fonts?.defaultFontFamily ?? "sans-serif";
  }

  private rasterize(svg: string): RenderedKey {
    const key = createHash("sha256").update(svg).digest("hex");
    const cached = this.cache.get(key);
    if (cached) {
      this.cache.delete(key);
      this.cache.set(key, cached);
      this.hits++;
      return { ...cached, cacheHit: true };
    }
    this.misses++;
    const renderer = new Resvg(svg, {
      font: { fontBuffers: this.fonts?.fontBuffers ?? [], defaultFontFamily: this.fontFamily },
    });
    let frame: Omit<RenderedKey, "cacheHit">;
    try {
      const image = renderer.render();
      try {
        const pngBytes = image.asPng();
        frame = {
          pngBytes,
          dataUri: pngToDataUri(pngBytes),
          etag: createHash("sha256").update(pngBytes).digest("hex").slice(0, 16),
          width: image.width,
          height: image.height,
        };
      } finally {
        image.free();
      }
    } finally {
      renderer.free();
    }
    if (this.cacheSize > 0) {
      if (this.cache.size === this.cacheSize) {
        const oldest = this.cache.keys().next();
        if (!oldest.done) this.cache.delete(oldest.value);
      }
      this.cache.set(key, frame);
    }
    return { ...frame, cacheHit: false };
  }
}
