import { build } from "esbuild";
import { mkdtemp, rmdir, unlink, writeFile } from "node:fs/promises";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("../", import.meta.url));
const args = process.argv.slice(2);
const port = args.length === 0 ? 4173 : args[0] === "--port" && args.length === 2 && /^\d+$/.test(args[1])
  ? Number(args[1])
  : NaN;
if (!Number.isInteger(port) || port > 65535) throw new Error("Use npm run simulator -- --port <0-65535>.");

const { outputFiles } = await build({
  entryPoints: [join(root, "src/simulator/server.ts")],
  bundle: true,
  platform: "node",
  target: "node20",
  format: "cjs",
  write: false,
});
const directory = await mkdtemp(join(tmpdir(), "ai-usage-simulator-"));
const bundle = join(directory, "server.cjs");
let startSimulator;
try {
  await writeFile(bundle, outputFiles[0].contents);
  ({ startSimulator } = createRequire(import.meta.url)(bundle));
} finally {
  await unlink(bundle).catch((error) => { if (error.code !== "ENOENT") throw error; });
  await rmdir(directory);
}

await startSimulator({
  port,
  assetsDir: join(root, "src/simulator"),
  wasmPath: join(root, "node_modules/@resvg/resvg-wasm/index_bg.wasm"),
});
