# localwallet Roadmap

> **Rule:** Keep honest status right here—never put developer notes on the user-facing website.

---

## Honest Per-Chain Status Table (All 17 Blockchains)

| Chain | Receive & QR | Live Balance | Tokens | History | Send in UI | Status Notes |
| :--- | :---: | :---: | :---: | :---: | :---: | :--- |
| **BTC** | ✅ | ✅ | — | ✅ | ✅ Live | BIP-84 (`bc1q`/`tb1q`), official vector verified, PSBT signing & broadcast live. |
| **LTC** | ✅ | ✅ | — | ✅ | ✅ Live | BIP-84 (`ltc1q`/`tltc1q`), Litecoin Space proxy, SegWit signing & broadcast live. |
| **ETH** | ✅ | ✅ | ✅ ERC-20 | ✅ | ✅ Live | EIP-55 vector verified, EIP-1559 native + `USDC`/`USDT`/`DAI`, Blockscout v2 history. |
| **Base** | ✅ | ✅ | ✅ ERC-20 | ✅ | ✅ Live | `chainId: 8453` / Sepolia `84532`, native + `USDC`/`DAI`, Blockscout v2 history. |
| **Arbitrum** | ✅ | ✅ | ✅ ERC-20 | ✅ | ✅ Live | `chainId: 42161` / Sepolia `421614`, native + `USDC`/`USDT`/`DAI`, Blockscout v2 history. |
| **Optimism** | ✅ | ✅ | ✅ ERC-20 | ✅ | ✅ Live | `chainId: 10` / Sepolia `11155420`, native + `USDC`/`USDT`/`DAI`, Blockscout v2 history. |
| **Polygon** | ✅ | ✅ | ✅ ERC-20 | ✅ | ✅ Live | `chainId: 137` / Amoy `80002`, native `POL` + `USDC`/`USDT`/`DAI`, Blockscout v2 history. |
| **Gnosis** | ✅ | ✅ | ✅ ERC-20 | ✅ | ✅ Live | `chainId: 100` / Chiado `10200`, native `xDAI` + `USDC`, Blockscout v2 history. |
| **DOGE** | ✅ | ✅ | — | ✅ | ✅ Live | P2PKH (`D...`), Blockchair UTXO + prev-tx fetch, local signing & broadcast live. |
| **DASH** | ✅ | ✅ | — | ✅ | ✅ Live | P2PKH (`X...`), Blockchair UTXO + prev-tx fetch, local signing & broadcast live. |
| **BCH** | ✅ | ✅ | — | ✅ | ✅ Live | CashAddr (`bitcoincash:q...`), `SIGHASH_FORKID` (`0x41`) signing, balance & history live. |
| **SOL** | ✅ | ✅ | ✅ SPL | ✅ | ✅ Live | Ed25519 native + SPL ATA `USDC`/`USDT` signing, live blockhash & history. |
| **TRX** | ✅ | ✅ | ✅ TRC-20 | ✅ | ✅ Live | `T...`, `USDT`/`USDC`, TronGrid build + local `txID` tamper check + secp256k1 sign & broadcast. |
| **XLM** | ✅ | ✅ | — | ✅ | ✅ Live | `G...`, Horizon sequence fetch + canonical XDR `Payment` sign & broadcast. |
| **XNO** | ✅ | ✅ | — | ✅ | ✅ Live | `nano_...`, Rainstorm frontier/PoW + Blake2b-512 Ed25519 state-block sign & publish. |
| **TON** | ✅ | ✅ | ✅ Jetton | ✅ | ✅ Live | Canonical `wallet v4r2` `StateInit` addresses (`UQ...`/`0Q...`), official BoC SHA-256 verified (`feb5ff68…dabd5c0`), zero-dep BoC serializer + parser, auto-deploy `StateInit` on `seqno === 0`, `USDT` Jetton (`op 0x0f8a7ea5`), Toncenter balance/seqno/history & TonAPI Jetton lookup live. |
| **XMR** | ✅ | ⏳ | — | ⏳ | ⏳ | Real `4...`/`5...` + encrypted Feather-style `8...`/`7...` subaddresses (`#0` hidden), spend/view key export, view-tag scanner & CVTS parser, `monero-oxide v0.1.0` + `monero-wallet v0.2.0` WASM core (`142 KB`, `validate_address` & view-only `derive_address`), decoy sampler (`ring_size = 16`), and bounded `/api/xmr` RPC (`get_outs`, `get_transactions`, `get_block_headers_range`). Needs full stagenet-tested `SignableTransaction` CLSAG/BP+ emission. |

**Current Totals:** **16 / 17** live send+receive in UI · **16 / 17** live balance & history · **17 / 17** real address derivation, checksum validation & offline QR.

---

## Core Platform & Security — **COMPLETE**
- [x] AES-GCM-256 + PBKDF2-SHA256 (`600,000` rounds) + 32B salt + 12B IV + AAD downgrade/cross-env guard.
- [x] Non-extractable in-memory session `CryptoKey` (1-click saves, zero plaintext PIN in RAM).
- [x] Unlock backoff throttle, Enter/Go keyboard unlock, 5-min auto-lock, 30-sec auto-hide & PIN re-auth for **Reveal Keys**.
- [x] Encrypted Backup **Export / Import**, **Encrypted Address Book**, **Custom RPC / `Nodes` Modal**.
- [x] Zero-dep offline SVG QR generator, responsive `375px → 2560px` vintage UI.
- [x] Searchable **`All (17)`** picker + drag/wheel scrollable bar + curated **Overview · Send · Activity · Backup** tabs.
- [x] Single-file bundle (`scripts/build.mjs` → `dist/app.js`), strict CSP, `vercel.json` & Cloudflare `_headers`.
- [x] Open-source ready: `MIT` `LICENSE`, `.github/FUNDING.yml`, clean `README.md`.

---

## Remaining Work
- [x] **XMR Rust WASM Toolchain & Core (`monero-oxide v0.1.0` + `monero-wallet v0.2.0`):** Compiled cleanly (`142 KB` `.wasm`, `wasm-opt = false`, `getrandom` `js` feature, zero-network, Web Crypto `rng_seed_hex` → `ChaCha20Rng`, `zeroize` key wiping, CSP `'wasm-unsafe-eval'`, `dist/assets/` bundling), `validate_address`, view-only `derive_address`, `selectRingDecoys` (`ring_size = 16`), and bounded `/api/xmr` RPC (`get_outs`, `get_transactions`, `get_block_headers_range`).
- [ ] **XMR End-to-End RingCT Emission:** Wire scanned spendable outputs + fetched decoys into `monero_wallet::send::SignableTransaction` inside `xmr-wasm/src/lib.rs` and test end-to-end on Monero **stagenet** before mainnet use.
- [ ] **Live Mempool & Incoming TX Monitor (SSE):** Real-time Server-Sent Events / streaming updates for incoming deposits and confirmation status without page refresh.
- [x] **TON Canonical `wallet_v4r2` Code BoC:** Official compiled BoC wired in `src/chains/ton/v4r2-code.js` and SHA-256 verified bit-for-bit against `feb5ff6820e2ff0d9483e7e0d62c817d846789fb4ae580c878866d959dabd5c0`. *Note: `localwallet` uses BIP-39 (`m/44'/607'/0'`, Ledger/Trust standard); Tonkeeper/MyTonWallet use TON's separate 24-word mnemonic, though addresses are real mainnet `v4r2` contracts that send/receive seamlessly with Tonkeeper & exchanges.*
- [ ] **Additional Privacy Coins:** `ZEC` (transparent `t1...` / shielded WASM), `FIRO`.
- [ ] **Cross-Chain Swap (`BTC ↔ XMR ↔ USDC`)** via `api/swap.js`.
- [ ] **Deploy to Vercel / Cloudflare Pages** + custom domain (`localwallet.org` / `.site`).
- [ ] **Optional Desktop Wrapper (Tauri)** for browser-extension isolation.
- [ ] **Independent External Security Audit** before holding large mainnet balances.
