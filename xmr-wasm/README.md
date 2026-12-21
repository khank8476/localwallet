# localwallet-xmr-wasm

Zero-network **Monero RingCT / Bulletproofs+ / CLSAG** signing and key-image core compiled from Rust to WebAssembly (`wasm32-unknown-unknown`) using [`monero-oxide`](https://docs.rs/monero-oxide) and [`monero-wallet`](https://docs.rs/monero-wallet).

## Design Principles

- **No `wallet2` bloat:** Pure-Rust `monero-oxide` + `monero-wallet v0.2.0`.
- **Zero network inside WASM:** JavaScript fetches public blocks, decoys, and fees via `/api/xmr` (or an opt-in local `xmr-fastsync-proxy`) and passes fixed JSON/hex blobs in.
- **Caller-injected entropy:** JavaScript passes 32 bytes from `crypto.getRandomValues` (`rng_seed_hex`) into `ChaCha20Rng`.
- **Secret zeroization:** Key buffers use `Zeroize` / `ZeroizeOnDrop` / `Zeroizing`.

## Exported Functions

- `validate_address(address, network)` — Validates mainnet (`4`/`8`) and stagenet (`5`/`7`) Base58 addresses.
- `derive_address(spend_pub_hex, view_key_hex, network, major, minor)` — View-only primary/subaddress derivation.
- `compute_key_images(request_json)` — Computes canonical key images `I = x * H_p(P)` locally for `is_key_image_spent` checks.
- `sign_ringct_tx(request_json)` — Builds and signs `ClsagBulletproofPlus` RingCT transactions locally.
- `wasm_version()` — Crate version health check.

## Build From Source

```bash
rustup target add wasm32-unknown-unknown
cargo install wasm-pack

cd xmr-wasm
wasm-pack build --target web --release --out-dir ../src/chains/xmr/wasm
```

After building, run `npm run build` from the repository root. `src/chains/xmr/wasm-bridge.js` automatically lazy-loads `/assets/localwallet_xmr_wasm.js` and `/assets/localwallet_xmr_wasm_bg.wasm` on first Monero send or key-image reconciliation.
