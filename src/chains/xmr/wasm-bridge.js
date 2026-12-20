/**
 * Clean plug-in boundary for `monero-oxide` (Rust -> WASM) RingCT / Bulletproofs+ signing.
 *
 * We intentionally do NOT hand-roll un-audited RingCT / CLSAG cryptography in JS.
 * Once `monero-oxide` WASM is compiled outside the offline sandbox:
 *   1. Install `wasm32-unknown-unknown` & `wasm-pack`
 *   2. Build the WASM crate and place output in `src/chains/xmr/wasm/`
 *   3. Call `registerXmrWasm(module)` at app bootstrap
 */
let loadedWasm = null;

export function registerXmrWasm(wasmModule) {
  if (!wasmModule || typeof wasmModule.signRingCtTx !== "function") {
    throw new Error("Invalid XMR WASM module: missing signRingCtTx export.");
  }
  loadedWasm = wasmModule;
}

export function isXmrWasmReady() {
  return loadedWasm !== null;
}

export async function signMoneroRingCtTx(params) {
  if (!loadedWasm) {
    throw new Error(
      "RingCT signing requires the compiled monero-oxide WASM module (not loaded)."
    );
  }
  return loadedWasm.signRingCtTx(params);
}

