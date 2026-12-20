# localwallet-xmr-wasm

Zero-network **Monero RingCT / Bulletproofs+** signing core compiled from Rust to WebAssembly (`wasm32-unknown-unknown`) using [`monero-oxide`](https://docs.rs/monero-oxide) and [`monero-wallet`](https://docs.rs/monero-wallet).

## Why This Design?
- **No `wallet2` bloat:** Uses pure-Rust `monero-oxide` instead of porting multi-MB C++ `wallet2`.
- **Zero network inside WASM:** JS fetches decoys/fees via `/api/xmr` (or `xmr-fastsync-proxy`) and passes fixed blobs in.
- **No `getrandom` panic:** JS injects 32 bytes from `crypto.getRandomValues` (`rng_seed_hex`) into `ChaCha20Rng`.
- **Secret zeroization:** Key buffers are wiped with `zeroize` immediately after signing.

## Build Steps (Run Once Online)

```powershell
# 1. Add the WebAssembly target & wasm-pack
rustup target add wasm32-unknown-unknown
cargo install wasm-pack

# 2. Uncomment `monero-oxide` and `monero-wallet` in Cargo.toml, then build
cd xmr-wasm
wasm-pack build --target web --release --out-dir ../src/chains/xmr/wasm
```

## Wire Into `localwallet`

In `src/main.js` (or lazy-loaded on first XMR send):

```js
import init, { sign_ringct_tx, wasm_version } from "./chains/xmr/wasm/localwallet_xmr_wasm.js";
import { createWebCryptoRngSeedHex, registerXmrWasm } from "./chains/xmr/wasm-bridge.js";

await init();
registerXmrWasm({
  version: wasm_version(),
  signRingCtTx: (params) =>
    JSON.parse(
      sign_ringct_tx(
        JSON.stringify({
          ...params,
          rng_seed_hex: createWebCryptoRngSeedHex(),
        })
      )
    ),
});
```

