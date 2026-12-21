/**
 * Adaptable production bundler for localwallet.
 * Bundles `src/main.js` + audited `@scure/*` packages into a single
 * strict-CSP-compliant `dist/app.js` (no importmaps, no exposed `node_modules`).
 */
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import * as esbuild from "esbuild";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const DIST = path.join(ROOT, "dist");

fs.rmSync(DIST, { recursive: true, force: true });
fs.mkdirSync(path.join(DIST, "styles"), { recursive: true });
fs.mkdirSync(path.join(DIST, "assets"), { recursive: true });

await esbuild.build({
  entryPoints: [path.join(ROOT, "src/main.js")],
  bundle: true,
  format: "esm",
  target: ["es2022"],
  minify: true,
  sourcemap: false,
  outfile: path.join(DIST, "app.js"),
});

fs.copyFileSync(path.join(ROOT, "index.html"), path.join(DIST, "index.html"));
fs.copyFileSync(
  path.join(ROOT, "styles/vintage.css"),
  path.join(DIST, "styles/vintage.css")
);
fs.copyFileSync(
  path.join(ROOT, "assets/favicon.svg"),
  path.join(DIST, "assets/favicon.svg")
);
const xmrWasmSrc = path.join(ROOT, "src/chains/xmr/wasm/localwallet_xmr_wasm_bg.wasm");
const xmrWasmJsSrc = path.join(ROOT, "src/chains/xmr/wasm/localwallet_xmr_wasm.js");
if (fs.existsSync(xmrWasmSrc)) {
  fs.copyFileSync(xmrWasmSrc, path.join(DIST, "assets/localwallet_xmr_wasm_bg.wasm"));
}
if (fs.existsSync(xmrWasmJsSrc)) {
  fs.copyFileSync(xmrWasmJsSrc, path.join(DIST, "assets/localwallet_xmr_wasm.js"));
}
fs.copyFileSync(path.join(ROOT, "_headers"), path.join(DIST, "_headers"));

const stats = fs.statSync(path.join(DIST, "app.js"));
console.log(`Built dist/app.js (${(stats.size / 1024).toFixed(1)} KB)`);

