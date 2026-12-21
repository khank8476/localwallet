# localwallet Roadmap

> **Rule:** Keep honest status right here—never put developer notes on the user-facing website.

---

## Honest Per-Chain Status Table (All 17 Blockchains)

| Chain | Receive & QR | Live Balance | Tokens | History | Send in UI | Status Notes |
| :--- | :---: | :---: | :---: | :---: | :---: | :--- |
| **BTC** | ✅ | ✅ | — | ✅ | ✅ Live | BIP-84 (`bc1q`/`tb1q`), official vector verified, PSBT signing & broadcast live. |
| **LTC** | ✅ | ✅ | — | ✅ | ✅ Live | BIP-84 (`ltc1q`/`tltc1q`), Litecoin Space proxy, SegWit signing & broadcast live (*note: Litecoin Space is deprecating testnet3 in favor of testnet4*). |
| **ETH** | ✅ | ✅ | ✅ ERC-20 | ✅ | ✅ Live | EIP-55 vector verified, EIP-1559 native + `USDC`/`USDT`/`DAI`, Blockscout v2 history. |
| **Base** | ✅ | ✅ | ✅ ERC-20 | ✅ | ✅ Live | `chainId: 8453` / Sepolia `84532`, native + `USDC`/`DAI`, Blockscout v2 history. |
| **Arbitrum** | ✅ | ✅ | ✅ ERC-20 | ✅ | ✅ Live | `chainId: 42161` / Sepolia `421614`, native + `USDC`/`USDT`/`DAI`, Blockscout v2 history (mainnet & Sepolia). |
| **Optimism** | ✅ | ✅ | ✅ ERC-20 | ✅ | ✅ Live | `chainId: 10` / Sepolia `11155420`, native + `USDC`/`USDT`/`DAI`, Blockscout v2 history (mainnet & Sepolia). |
| **Polygon** | ✅ | ✅ | ✅ ERC-20 | ✅ | ✅ Live | `chainId: 137` / Amoy `80002`, native `POL` + `USDC`/`USDT`/`DAI`, Blockscout v2 history on **mainnet** (*Amoy testnet has no free keyless Blockscout v2 API yet; balance/send live*). |
| **Gnosis** | ✅ | ✅ | ✅ ERC-20 | ✅ | ✅ Live | `chainId: 100` / Chiado `10200`, native `xDAI` + `USDC`, Blockscout v2 history (mainnet & Chiado). |
| **DOGE** | ✅ | ✅ | — | ✅ | ✅ Live | P2PKH (`D...`), Blockchair UTXO + prev-tx fetch, local signing & broadcast live on **mainnet** (*testnet stays offline without a custom testnet indexer URL*). |
| **DASH** | ✅ | ✅ | — | ✅ | ✅ Live | P2PKH (`X...`), Blockchair UTXO + prev-tx fetch, local signing & broadcast live on **mainnet** (*testnet stays offline without a custom testnet indexer URL*). |
| **BCH** | ✅ | ✅ | — | ✅ | ✅ Live | CashAddr (`bitcoincash:q...`), `SIGHASH_FORKID` (`0x41`) signing, balance & history live on **mainnet** (*testnet stays offline without a custom testnet indexer URL*). |
| **SOL** | ✅ | ✅ | ✅ SPL | ✅ | ✅ Live | Ed25519 native + SPL ATA `USDC`/`USDT` signing, live blockhash & history. |
| **TRX** | ✅ | ✅ | ✅ TRC-20 | ✅ | ✅ Live | `T...`, `USDT`/`USDC`, TronGrid build + local `txID` tamper check + secp256k1 sign & broadcast. |
| **XLM** | ✅ | ✅ | — | ✅ | ✅ Live | `G...`, Horizon sequence fetch + canonical XDR `Payment` sign & broadcast. |
| **XNO** | ✅ | ✅ | — | ✅ | ✅ Live | `nano_...`, Rainstorm frontier/PoW + Blake2b-512 Ed25519 state-block sign & publish. |
| **TON** | ✅ | ✅ | ✅ Jetton | ✅ | ✅ Live | Canonical `wallet v4r2` `StateInit` addresses (`UQ...`/`0Q...`), official BoC SHA-256 verified (`feb5ff68…dabd5c0`), zero-dep BoC serializer + parser, auto-deploy `StateInit` on `seqno === 0`, `USDT` Jetton (`op 0x0f8a7ea5`), Toncenter balance/seqno/history & TonAPI Jetton lookup live. |
| **XMR** | ✅ | ✅ Scanner | — | ✅ Scanner | ✅ Live (Stagenet) | Real `4...`/`5...` + encrypted Feather-style `8...`/`7...` subaddresses (`#0` hidden), spend/view key export, encrypted vault sync (`state.unlockedVault.xmrSync`), local **Restore-Height Scanner** + hybrid SSE, **real-time 10-block Locked vs Spendable breakdown**, `monero-oxide v0.1.0` + `monero-wallet v0.2.0` Rust WASM **`ClsagBulletproofPlus` RingCT signing verified live on stagenet** (`86ad7172…01dde`, fee `0.00005816 tXMR`), vintage confirm modal & `explorer-stage.xmr-tw.org` links. |

**Current Totals:** **17 / 17** live send+receive in UI · **17 / 17** live balance & history · **17 / 17** real address derivation, checksum validation & offline QR.

---

## Live Staging / Testnet QA Tracker (1-by-1 User Testing)

| Chain | Testnet Balance | Testnet Activity | SSE Live Update | Reason / Notes |
| :--- | :---: | :---: | :---: | :--- |
| **BTC (`tBTC`)** | ✅ Tested | ✅ Tested | ✅ Tested | Live pending mempool + confirmed balance & rich Activity rows verified on testnet3. |
| **SOL (`tSOL`)** | ✅ Tested | ✅ Tested | ✅ Tested | Balance, Activity & explorer links verified live on devnet. |
| **TON (`0Q...`)** | ✅ Tested | ✅ Tested | ✅ Tested | Canonical `wallet v4r2` balance, Activity & Tonviewer links verified live on testnet. |
| **Polygon (`POL`)** | ✅ Tested | ❌ Empty | ✅ Tested | Balance updated live on Amoy; **no free keyless Blockscout v2 API** for Amoy history yet (mainnet history works). |
| **LTC (`tLTC`)** | ⚠️ Upstream 502 | ⚠️ Upstream 502 | ⏳ Blocked | Code supports mempool + Activity identically to BTC, but **`litecoinspace.org/testnet` (testnet3) returned `502 OK`** on their own site (they are migrating to testnet4). |
| **BCH (`bchtest:`)** | ❌ Offline | ❌ Offline | ⏳ Offline | `api/utxo.js` uses Blockchair (**mainnet only**); returns `0.00000000` / `[]` on testnet without a custom testnet indexer key (e.g., Tatum). |
| **DOGE (`tDOGE`)** | ❌ Offline | ❌ Offline | ⏳ Offline | Same as BCH — Blockchair has no free public testnet dashboard. |
| **DASH (`tDASH`)** | ❌ Offline | ❌ Offline | ⏳ Offline | Same as BCH — Blockchair has no free public testnet dashboard. |
| **ETH (Sepolia)** | ⏳ To test | ⏳ To test | ⏳ To test | Live Sepolia RPC + Blockscout v2 history wired. |
| **Base (Sepolia)** | ⏳ To test | ⏳ To test | ⏳ To test | Live Base Sepolia RPC + Blockscout v2 history wired. |
| **Arbitrum (Sepolia)** | ⏳ To test | ⏳ To test | ⏳ To test | Live Arbitrum Sepolia RPC + Blockscout v2 history wired. |
| **Optimism (Sepolia)** | ⏳ To test | ⏳ To test | ⏳ To test | Live Optimism Sepolia RPC + Blockscout v2 history wired. |
| **Gnosis (Chiado)** | ⏳ To test | ⏳ To test | ⏳ To test | Live Chiado RPC + Blockscout v2 history wired. |
| **TRX (Nile/Shasta)** | ⏳ To test | ⏳ To test | ⏳ To test | Live TronGrid testnet balance, history & send wired. |
| **XLM (Testnet)** | ⏳ To test | ⏳ To test | ⏳ To test | Live Horizon testnet balance, history & send wired (use Friendbot). |
| **XNO (Nano)** | ✅ Tested | ✅ Tested | ✅ Tested | Balance, receivable Activity, local Blake2b-64 PoW **Receive Pending** (open & receive, 30s safety cap) & `nanexplorer.com` links verified live on mainnet. |
| **XMR (Stagenet)** | ✅ Tested | ✅ Tested | ✅ Tip + Scan | **End-to-end receive & RingCT send verified live on stagenet!** Received on subaddress `#1` (`7...`), sent `0.01 tXMR` to `Subaddr #2` (`86ad71725fb261343947fb096d6b61b90e093d050e53a4ae411cb11362a01dde`, fee `0.000058160000 tXMR`), real-time 10-block Locked vs Spendable UI, encrypted vault sync, vintage confirm modal. |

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
- [x] **XMR End-to-End RingCT Emission (`xmr-wasm/src/lib.rs`):** Real `RctType::ClsagBulletproofPlus` `SignableTransaction::new(...).sign(&mut rng, &spend_scalar)` compiled cleanly (`0.79s`, zero errors/warnings) with Web Crypto `r_seed`, `OutputWithDecoys::read`, `Change::new`, `signed.hash()`, `signed.serialize()`, and `calculate_fee_from_weight()`.
- [x] **XMR Stagenet Live Test (Step 3):** Compiled `.wasm` via `wasm-pack`, funded stagenet subaddress `#1`, scanned outputs locally, signed a real `ClsagBulletproofPlus` RingCT tx in-browser, and verified broadcast + confirmation (`86ad71725fb261343947fb096d6b61b90e093d050e53a4ae411cb11362a01dde`, fee `0.000058160000 tXMR`).
- [ ] **XMR Next Enhancements (Post-v1):**
  - **Can users just download & run?** Yes for all 16 non-XMR chains (`npm install --ignore-scripts && npm run dev`). For **Monero RingCT signing**, `src/chains/xmr/wasm/` is currently `.gitignore`d for clean source-only git hygiene — users either build `xmr-wasm/` once with Rust + `wasm-pack` (`~1s` incremental), or we can attach verified prebuilt `.wasm` binaries to GitHub Releases / a **Tauri desktop installer**.
  - Key-image spent detection during scan (`is_key_image_spent` so restored wallets immediately mark old spent outputs).
  - Full daemon `output_distribution` Gamma decoy sampling matching `wallet2`.
  - Optional **Tauri desktop wrapper** (zero-CORS direct daemon RPC, isolated desktop window without browser extensions, and optional bundled `xmr-fastsync-proxy` sidecar).
- [x] **Live Mempool & Incoming TX Monitor (SSE):** Real-time Server-Sent Events (`/api/stream` covering all 17 chains) + `src/core/live-monitor.js` (`EventSource` auto-reconnect, live pill indicator, subtle incoming TX banner, clean teardown on lock/chain switch).
- [x] **TON Canonical `wallet_v4r2` Code BoC:** Official compiled BoC wired in `src/chains/ton/v4r2-code.js` and SHA-256 verified bit-for-bit against `feb5ff6820e2ff0d9483e7e0d62c817d846789fb4ae580c878866d959dabd5c0`. *Note: `localwallet` uses BIP-39 (`m/44'/607'/0'`, Ledger/Trust standard); Tonkeeper/MyTonWallet use TON's separate 24-word mnemonic, though addresses are real mainnet `v4r2` contracts that send/receive seamlessly with Tonkeeper & exchanges.*
- [ ] **Additional Privacy Coins:** `ZEC` (transparent `t1...` / shielded WASM), `FIRO`.
- [ ] **Cross-Chain Swap (`BTC ↔ XMR ↔ USDC`)** via `api/swap.js`.
- [ ] **Deploy to Vercel / Cloudflare Pages** + custom domain (`localwallet.org` / `.site`).
- [ ] **Optional Desktop Wrapper (Tauri)** for browser-extension isolation.
- [ ] **Independent External Security Audit** before holding large mainnet balances.

---

## Testnet / Stagenet / Devnet Faucets (All 17 Chains)

> Always open `http://localhost:3000` (with the `STAGING` badge visible) for testnets. **Never** send testnet coins to mainnet addresses.

| Chain | Test Network | Faucet URL(s) |
| :--- | :--- | :--- |
| **BTC** | Testnet3 (`tb1q...`) | `https://coinfaucet.eu/en/btc-testnet/` *(note: `api/btc.js` uses testnet3, not testnet4)* |
| **LTC** | Testnet (`tltc1q...`) | `https://cypherfaucet.com/ltc-testnet` *(explorer: `https://litecoinspace.org/testnet`)* |
| **ETH** | Sepolia | `https://cloud.google.com/application/web3/faucet/ethereum/sepolia` · `https://www.alchemy.com/faucets/ethereum-sepolia` |
| **Base** | Base Sepolia | `https://www.alchemy.com/faucets/base-sepolia` |
| **Arbitrum** | Arbitrum Sepolia | `https://www.alchemy.com/faucets/arbitrum-sepolia` |
| **Optimism** | Optimism Sepolia | `https://www.alchemy.com/faucets/optimism-sepolia` |
| **Polygon** | Amoy | `https://faucet.polygon.technology/` |
| **Gnosis** | Chiado | `https://faucet.chiadochain.net/` |
| **DOGE** | Testnet (`n...`/`m...`) | `https://faucet.triangleplatform.com/dogecoin/testnet` *(public DOGE testnet faucets rotate often)* |
| **DASH** | Testnet (`y...`) | `https://faucet.testnet.networks.dash.org/` |
| **BCH** | Testnet (`bchtest:q...`) | `https://tbch.googol.cash/` |
| **SOL** | Devnet | `https://faucet.solana.com/` |
| **TRX** | Nile / Shasta | `https://nileex.io/join/getJoinPage` · `https://shasta.tronex.io/` |
| **XLM** | Testnet | `https://laboratory.stellar.org/#account-creator?network=test` (Friendbot) |
| **XNO** | Mainnet micro-payout | `https://nanswap.com/nano-faucet` *(no standard public testnet faucet; test in `?env=production`)* |
| **TON** | Testnet (`0Q...`) | Telegram bot **`@testgiver_ton_bot`** |
| **XMR** | Stagenet (`5...`/`7...`) | `https://cypherfaucet.com/` · `https://stagenet-faucet.xmr-tw.org/` |
