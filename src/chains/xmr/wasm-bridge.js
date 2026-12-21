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

/**
 * Lazily loads the compiled `monero-wallet v0.2.0` WASM module in the browser
 * (only when the user clicks Send on Monero — keeps initial page load instant).
 */
export async function ensureXmrWasmLoaded() {
  if (loadedWasm) return loadedWasm;
  const jsUrl = "/assets/localwallet_xmr_wasm.js";
  const wasmUrl = "/assets/localwallet_xmr_wasm_bg.wasm";
  const mod = await import(/* @vite-ignore */ jsUrl);
  await mod.default({ module_or_path: wasmUrl });
  registerXmrWasm({
    version: mod.wasm_version(),
    validateAddress: mod.validate_address,
    deriveAddress: mod.derive_address,
    computeKeyImages:
      typeof mod.compute_key_images === "function"
        ? (params) => {
            try {
              return JSON.parse(mod.compute_key_images(JSON.stringify(params)));
            } catch (err) {
              throw new Error(err?.message || String(err));
            }
          }
        : null,
    signRingCtTx: (params) => {
      try {
        return JSON.parse(mod.sign_ringct_tx(JSON.stringify(params)));
      } catch (err) {
        throw new Error(err?.message || String(err));
      }
    },
  });
  return loadedWasm;
}

/**
 * Validates a Monero address via the loaded `monero-wallet v0.2.0` WASM module.
 */
export function validateXmrAddressWasm(address, network = "mainnet") {
  if (!loadedWasm || typeof loadedWasm.validateAddress !== "function") {
    throw new Error("XMR WASM address validator is not loaded.");
  }
  return loadedWasm.validateAddress(address, network);
}

/**
 * Derives a canonical Monero primary address or subaddress via `monero-wallet v0.2.0` WASM
 * (view-only: only needs public spend key + private view key).
 */
export function deriveXmrAddressWasm(spendPubHex, viewKeyHex, network = "mainnet", major = 0, minor = 0) {
  if (!loadedWasm || typeof loadedWasm.deriveAddress !== "function") {
    throw new Error("XMR WASM address deriver is not loaded.");
  }
  return loadedWasm.deriveAddress(spendPubHex, viewKeyHex, network, major, minor);
}

export function createWebCryptoRngSeedHex() {
  const bytes = new Uint8Array(32);
  globalThis.crypto.getRandomValues(bytes);
  let hex = "";
  for (let i = 0; i < bytes.length; i++) {
    hex += bytes[i].toString(16).padStart(2, "0");
  }
  bytes.fill(0);
  return hex;
}

/**
 * Computes canonical Monero key images `I = x * H_p(P)` via WASM (keys never leave browser).
 */
export function computeXmrKeyImagesWasm(params) {
  if (!loadedWasm || typeof loadedWasm.computeKeyImages !== "function") {
    throw new Error("XMR WASM key image helper is not available (rebuild xmr-wasm).");
  }
  return loadedWasm.computeKeyImages(params);
}

export async function signMoneroRingCtTx(params) {
  if (!loadedWasm) {
    throw new Error(
      "RingCT signing requires the compiled monero-oxide WASM module (not loaded)."
    );
  }
  const rng_seed_hex = params?.rng_seed_hex || createWebCryptoRngSeedHex();
  return loadedWasm.signRingCtTx({ ...params, rng_seed_hex });
}

