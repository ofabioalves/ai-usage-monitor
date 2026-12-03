import { Resvg, initWasm } from "@resvg/resvg-wasm";
import { build } from "esbuild";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { createRequire } from "node:module";
import { join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const root = fileURLToPath(new URL("../", import.meta.url));
export const pluginDir = join(root, "ulanzi-plugin/com.ulanzi.aiusagemonitor.ulanziPlugin");
export const resourcesDir = join(pluginDir, "resources");
export const wasmSource = createRequire(import.meta.url).resolve("@resvg/resvg-wasm/index_bg.wasm");
export const iconFiles = [
  "plugin-icon.png", "category-icon.png", "action-unified.png", "action-codex.png",
  "action-claude.png", "action-antigravity.png", "offline.png",
];

let wasmReady = false;

function buildBarsIconSvg(accent, bg = "#0F1117") {
  return [
    `<svg xmlns="http://www.w3.org/2000/svg" width="196" height="196" viewBox="0 0 196 196">`,
    `<rect x="8" y="8" width="180" height="180" rx="34" fill="${bg}" stroke="${accent}" stroke-width="10"/>`,
    `<rect x="38" y="42" width="120" height="24" rx="12" fill="#1E293B"/>`,
    `<rect x="38" y="42" width="84" height="24" rx="12" fill="#10A37F"/>`,
    `<rect x="38" y="86" width="120" height="24" rx="12" fill="#1E293B"/>`,
    `<rect x="38" y="86" width="102" height="24" rx="12" fill="#D97757"/>`,
    `<rect x="38" y="130" width="120" height="24" rx="12" fill="#1E293B"/>`,
    `<rect x="38" y="130" width="66" height="24" rx="12" fill="#4285F4"/>`,
    `</svg>`,
  ].join("");
}

function buildMonogramIconSvg(label, accent, fontFamily, bg = "#0F1117") {
  const fontSize = label.length <= 2 ? 78 : 62;
  return [
    `<svg xmlns="http://www.w3.org/2000/svg" width="196" height="196" viewBox="0 0 196 196">`,
    `<rect x="8" y="8" width="180" height="180" rx="34" fill="${bg}" stroke="${accent}" stroke-width="10"/>`,
    `<rect x="34" y="144" width="128" height="14" rx="7" fill="${accent}"/>`,
    `<text x="98" y="102" fill="#F8FAFC" font-family="${fontFamily}" font-size="${fontSize}" font-weight="700" text-anchor="middle" dominant-baseline="central">${label}</text>`,
    `</svg>`,
  ].join("");
}

export async function generateIcons() {
  const { outputFiles: [bundle] } = await build({
    stdin: {
      contents: 'export { loadSystemFonts, DARK_THEME } from "./src/renderer/index.ts"; export { ProviderRegistry } from "./src/domain/index.ts";',
      resolveDir: root,
    },
    bundle: true,
    platform: "node",
    target: "node20",
    format: "esm",
    write: false,
  });
  const { loadSystemFonts, ProviderRegistry, DARK_THEME } = await import(
    `data:text/javascript;base64,${Buffer.from(bundle.contents).toString("base64")}`
  );
  if (!wasmReady) {
    await initWasm(await readFile(wasmSource));
    wasmReady = true;
  }
  const { fontBuffers, defaultFontFamily } = loadSystemFonts();
  const registry = ProviderRegistry.default();
  const { syncAccent, staleAccent } = DARK_THEME;
  const svgs = [
    buildBarsIconSvg(syncAccent),
    buildBarsIconSvg(syncAccent),
    buildBarsIconSvg(syncAccent),
    ...registry.listSpecs().map(({ accentColor, shortCode }) =>
      buildMonogramIconSvg(shortCode, accentColor, defaultFontFamily)),
    buildMonogramIconSvg("OFF", staleAccent, defaultFontFamily),
  ];
  await mkdir(resourcesDir, { recursive: true });
  await Promise.all(iconFiles.map(async (file, index) => {
    const resvg = new Resvg(svgs[index], {
      fitTo: { mode: "width", value: 196 },
      font: { fontBuffers, defaultFontFamily, loadSystemFonts: false },
    });
    const pngBytes = resvg.render().asPng();
    await writeFile(join(resourcesDir, file), pngBytes);
  }));
  console.log(`${iconFiles.length} ícones PNG de 196 × 196 gerados.`);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  await generateIcons();
}
