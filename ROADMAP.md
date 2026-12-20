# localwallet Roadmap

> **Rule:** Finish **one blockchain completely** (keys, receive, QR, proxy API, balance scan, send/broadcast, tests) before enabling the next in the UI. Keep roadmap notes here—never on the user-facing website.

---

## Core Platform & Security — **COMPLETE**
- [x] Zero-tracker vintage UI (`18px` base Inter-style sans-serif, mobile-responsive, **Lantern Owl** SVG mascot & favicon).
- [x] Horizontally scrollable, mouse-draggable, wheel-scrollable, keyboard-accessible network bar + **Overview · Send · Activity · Backup** tabs.
- [x] Strict `staging` vs `production` isolation (`src/core/env.js`): namespaced `localStorage` keys + `env` bound inside AES-GCM AAD.
- [x] Encrypted vault (`src/core/vault.js`): `PBKDF2-SHA256` (600k iterations) + 32B random salt + `AES-GCM-256` + 12B random IV + downgrade/tamper guard.
- [x] Brute-force unlock backoff throttle (`src/core/throttle.js`) + 5-minute auto-lock + 30-second auto-hide & PIN re-auth for **Reveal Seed**.
- [x] Encrypted backup **Export / Import** with strict schema & prototype-pollution validation.
- [x] Zero-dependency offline ISO/IEC 18004 SVG QR generator (`src/core/qr.js`).
- [x] Supply-chain safety: `.npmrc` (`ignore-scripts=true`, `save-exact=true`, `audit-level=moderate`), exact-pinned `@scure/*` + `esbuild`, 0 vulnerabilities.
- [x] Single-file production bundle (`scripts/build.mjs` → `dist/app.js`), strict CSP, `vercel.json` & Cloudflare `_headers`.
- [x] Local dev server (`dev-server.mjs`) running both `dist/` and local `/api/*` proxies.
- [x] Adversarial hack & release audit test suites (**36/36 tests passing**).

---

## Chain 1: Bitcoin (`BTC`) — **COMPLETE**
- [x] Real BIP-39 12/24-word mnemonic & checksum validation (`src/core/seed.js`).
- [x] Real BIP-84 Native SegWit derivation: `staging` → **Testnet (`tb1q...`)**, `production` → **Mainnet (`bc1q...`)**.
- [x] Official BIP-84 reference vector verified bit-for-bit.
- [x] Stateless proxy (`api/btc.js`) with SSRF allowlist: balance, fees, history, UTXOs, hex-validated `POST /tx`.
- [x] Live **Receive + Offline QR**, **Recent Activity**, and **UTXO selection → local PSBT signing → broadcast**.
- [x] Cross-network, dust, fee-rate, and insufficient-balance hack tests.

---

## Chain 2: Monero (`XMR`) — **COMPLETE (Except RingCT WASM Crate)**
- [x] Strict `staging` (**Stagenet `5`/`7`**) vs `production` (**Mainnet `4`/`8`**) separation (`src/chains/xmr/config.js`).
- [x] Real 95-char Ed25519 keys & CryptoNote Base58 standard addresses (`4...`/`5...`) + **real subaddresses (`8...`/`7...`)** (`src/chains/xmr/keys.js`) + **`New Subaddress`** button in Overview tab.
- [x] Offline QR code rendering for 95-char addresses & subaddresses.
- [x] Address validator blocking wrong lengths, forbidden Base58 chars (`0`/`O`/`I`/`l`), and cross-network mixups.
- [x] PIN-gated **Private Spend Key & Private View Key** export (compatible with Feather Wallet / Cake Wallet recovery).
- [x] Compact View-Tag Stream (**CVTS**) 45-byte binary encoder/parser with DoS cap (`src/chains/xmr/cvts.js`).
- [x] Real Monero cofactor-8 **stealth-address & 1-byte view-tag output scanner** (`src/chains/xmr/scanner.js`) + `filterCvtsCandidates()`.
- [x] Stateless proxy (`api/xmr.js`): `get_info`, `get_fee_estimate`, **plus** strictly hex-validated `send_raw_transaction` broadcast.
- [x] Localhost CORS (`http://localhost:3000` + `OPTIONS` preflight) added to `xmr-fastsync-proxy` (`src/http.rs`, `src/proxy.rs`).
- [x] Clean RingCT WASM plug-in boundary (`src/chains/xmr/wasm-bridge.js`).
- [ ] **Final Step (Requires Online Rust/WASM Build):** Install `wasm32-unknown-unknown` + `wasm-pack`, compile `monero-oxide` → WASM, and call `registerXmrWasm(module)` for full browser-native **RingCT / Bulletproofs+** transaction signing. *(We intentionally do not hand-roll un-audited RingCT/CLSAG cryptography in JS.)*

---

## Chain 3: Litecoin (`LTC`) — **COMPLETE**
- [x] BIP-84 address derivation (`ltc1q...` mainnet / `tltc1q...` testnet) + validator (`src/chains/ltc/`).
- [x] Stateless proxy (`api/ltc.js`, Litecoin Space API: balance, fees, history, UTXOs, hex-validated `POST /tx`) + local `/api/ltc` routing in `dev-server.mjs`.
- [x] Shared local SegWit signing (`buildAndSignUtxoTx` in `src/chains/btc/tx.js`) reused cleanly by both BTC and LTC.
- [x] Enabled `ltcAdapter` in `src/chains/registry.js` with curated tab copy across **Overview · Send · Activity · Backup**.
- [x] Unit & hack tests (`tests/ltc.test.mjs`): derivation, local tx signing, cross-network block, `/api/ltc` SSRF/hex guard, and zero copy-leakage check.

---

## Later Releases
- [ ] **Swap Feature (BTC ↔ XMR):** Connect `api/swap.js` to THORChain XMR pools / atomic-swap quotes with slippage & expiry guards.
- [ ] **Deploy to Vercel** + custom `.online` domain.
- [ ] **Additional Chains:** `eth`, `usdc-base`, `sol`, `zec`, `arb` (one complete chain at a time).
- [ ] **Optional Desktop Wrapper (Tauri):** Ship `dist/` outside browser extension reach.
