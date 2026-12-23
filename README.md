# localwallet

A simple, open-source, local-first multi-chain crypto wallet you run on your own computer.

Your recovery phrase and private keys are encrypted in your browser with your PIN (`AES-GCM-256` + `PBKDF2-SHA256`, `600,000` rounds, AAD downgrade protection) and never leave your device.

## Supported Blockchains (17 Chains)

| Family | Chains | Tokens | Status |
| :--- | :--- | :--- | :--- |
| **UTXO (SegWit)** | **Bitcoin (BTC)**, **Litecoin (LTC)** | — | Receive, QR, balance, fees, history, live send |
| **UTXO (Legacy / CashAddr)** | **Dogecoin (DOGE)**, **Dash (DASH)**, **Bitcoin Cash (BCH)** | — | Receive, QR, balance, history, live send |
| **EVM (EIP-1559)** | **Ethereum (ETH)**, **Base**, **Arbitrum**, **Optimism**, **Polygon (POL)**, **Gnosis (xDAI)** | **ERC-20** (`USDC`, `USDT`, `DAI`) | Receive, QR, balance, fees, history, live send |
| **Non-EVM** | **Solana (SOL)**, **Tron (TRX)**, **Stellar (XLM)**, **Nano (XNO)** | **SPL** (`USDC`, `USDT`), **TRC-20** (`USDT`, `USDC`) | Receive, QR, balance, history, live send |
| **TON** | **The Open Network (TON)** (`wallet v4r2`, canonical `StateInit`) | **Jetton** (`USDT`) | Receive, QR, balance, seqno, history, auto-deploy live send |
| **Privacy** | **Monero (XMR)** | — | Real addresses & encrypted subaddresses (`#0` hidden), offline QR, encrypted local scanner + real-time 10-block Locked/Spendable breakdown, `monero-oxide` / `monero-wallet` Rust WASM **`ClsagBulletproofPlus` RingCT send verified live on stagenet** |

**Totals:** **17 / 17** live send & receive · **17 / 17** live balance & history · **17 / 17** real address derivation, checksum validation & offline SVG QR.

See [ROADMAP.md](./ROADMAP.md) for the full per-chain table and next milestones, and [ARCHITECTURE.md](./ARCHITECTURE.md) for the security model.

**Live demo:** https://localwallet.vercel.app/

## Key Features

- **Single BIP-39 Vault:** One recovery phrase across all chains, encrypted locally with per-vault random salt & IV.
- **Session Key & Auto-Lock:** Non-extractable in-memory `CryptoKey`, 5-minute auto-lock, unlock backoff throttle, and 30-second auto-hide + PIN re-auth for **Reveal Keys**.
- **Built-in Tools:** Encrypted **Backup Export / Import**, **Encrypted Address Book**, custom RPC **Nodes** modal, and searchable **All (17)** network picker.
- **Strict Security:** Zero trackers, zero inline scripts/styles, strict CSP (`vercel.json` & Cloudflare `_headers`), and `.npmrc` supply-chain hardening (`ignore-scripts=true`, `save-exact=true`).
- **Tiny Stateless Proxies:** Read-only balance/history and signed-tx broadcast endpoints under `api/` (zero keys, zero user logging).

## Quick Start

Requires Node.js 22 or newer.

```bash
npm install --ignore-scripts
npm run dev
```

Open `http://localhost:3000` for **staging/testnet**, or `http://localhost:3000/?env=production` for **mainnet**.

## Useful Commands

```bash
npm test       # Run all 111 unit & security tests
npm run build  # Bundle the static app into dist/app.js
```

> **Monero RingCT WASM included:** The compiled zero-network `monero-oxide` / `monero-wallet` WASM artifacts (`src/chains/xmr/wasm/localwallet_xmr_wasm_bg.wasm` + `.js`, ~750 KB) are committed so **all 17 chains work out of the box** on both Vercel and a fresh `git clone`—no Rust toolchain required to run.
>
> **Verify / rebuild from source:**
> ```bash
> cd xmr-wasm
> wasm-pack build --target web --release --out-dir ../src/chains/xmr/wasm
> ```
> Current `localwallet_xmr_wasm_bg.wasm` SHA-256: `8d762f8d2d9214a4e9183c9a73a699d2806f3b9de78d5d11c04718c25c6f339a`.

## Good to Know

- **Back up your recovery phrase** and keep an encrypted backup file from the **Backup** tab.
- **TON mnemonic note:** `localwallet` uses standard **BIP-39** (`m/44'/607'/0'`, Ledger/Trust standard) with canonical `wallet v4r2` contracts (`SHA-256` verified against `feb5ff68…dabd5c0`). Addresses send and receive seamlessly with Tonkeeper, MyTonWallet, and exchanges, though Tonkeeper uses TON's separate 24-word mnemonic format.
- **Turn off browser extensions** on wallet pages when possible.
- **No warranty:** Use small test amounts while reviewing the code for yourself.

## Support

If this project helps you, check [.github/FUNDING.yml](./.github/FUNDING.yml) to sponsor or support development.

## License

[MIT](./LICENSE)
