import { build } from "esbuild";
import { copyFile, mkdir, stat } from "node:fs/promises";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { generateIcons, iconFiles, pluginDir, resourcesDir, wasmSource } from "./generate-icons.mjs";

const root = fileURLToPath(new URL("../", import.meta.url));
const dist = join(pluginDir, "dist");
const bundle = join(dist, "app.js");
const wasm = join(dist, "resvg.wasm");

await mkdir(dist, { recursive: true });
await build({
  entryPoints: [join(root, "src/plugin/app.ts")],
  outfile: bundle,
  bundle: true,
  platform: "node",
  target: "node20",
  format: "cjs",
  define: {
    "process.env.WS_NO_BUFFER_UTIL": "true",
    "process.env.WS_NO_UTF_8_VALIDATE": "true",
  },
  minifySyntax: true,
  sourcemap: false,
  logLevel: "info",
});
await copyFile(wasmSource, wasm);

const resources = iconFiles.map((file) => join(resourcesDir, file));
const present = await Promise.all(resources.map((file) => stat(file).catch((error) => {
  if (error.code !== "ENOENT") throw error;
  return undefined;
})));
if (present.some((file) => !file?.isFile())) await generateIcons();
const [bundleInfo, wasmInfo, ...assets] = await Promise.all([
  stat(bundle), stat(wasm), stat(join(pluginDir, "manifest.json")), ...resources.map((file) => stat(file)),
]);
if (assets.some((file) => !file.isFile())) throw new Error("Manifesto ou ícones ausentes.");
console.log(`Bundle: ${bundleInfo.size} bytes. WASM: ${wasmInfo.size} bytes. Manifesto e ${resources.length} PNGs presentes.`);
