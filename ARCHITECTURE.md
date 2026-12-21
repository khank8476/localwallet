# localwallet — Architecture & Security Model

`localwallet` is a local-first, non-custodial multi-chain web wallet supporting **17 blockchains**. All key derivation, encryption, scanning, and transaction signing run exclusively inside the user's browser.

## Core Layout

- **`src/core/`** — Shared primitives: WebCrypto vault encryption, BIP-39 seed handling, offline SVG QR generator, address book, block explorer URL builder, and SSE live monitor.
- **`src/chains/`** — Modular chain adapters (`btc`, `ltc`, `eth`/EVM family, `doge`, `dash`, `bch`, `sol`, `trx`, `xlm`, `xno`, `ton`, `xmr`) registered in `src/chains/registry.js`.
- **`xmr-wasm/`** — Zero-network Rust → WebAssembly Monero RingCT / Bulletproofs+ / CLSAG signing & key-image core built on audited `monero-oxide v0.1.0` and `monero-wallet v0.2.0`.
- **`api/`** — Thin stateless serverless proxies (`btc.js`, `ltc.js`, `eth.js`, `utxo.js`, `non-evm.js`, `ton.js`, `xmr.js`, `stream.js`) used only for CORS compatibility, public chain reads, and broadcasting already-signed transactions.
- **`scripts/build.mjs`** — Bundles the frontend into `dist/app.js` and copies static assets (including compiled `.wasm` if present).

## Encryption & Key Handling

- **Vault encryption:** `PBKDF2-SHA256` (`600,000` iterations) with a random 32-byte salt → `AES-GCM-256` with a random 12-byte IV and AAD binding to prevent cross-environment downgrade or ciphertext tampering.
- **In-memory session:** Unlock derives a non-extractable `CryptoKey` held only in memory (never storing the plaintext PIN), with a 5-minute auto-lock and unlock backoff throttling.
- **Monero privacy:** Private view/spend keys, restore height, scanned outputs, and history are stored **only inside the encrypted vault** (`xmrSync`), never in plaintext `localStorage`. Key buffers inside WASM are wiped via `zeroize`.
- **Pinned dependencies:** Only audited cryptographic libraries (`@scure/*`, `@noble/*`, `monero-oxide`, `monero-wallet`). `.npmrc` sets `ignore-scripts=true` and `save-exact=true`.

## Strict Security Controls

- **Content Security Policy:** `default-src 'self'`, zero inline scripts/styles, zero external CDNs or trackers, and `'wasm-unsafe-eval'` solely for the local Monero WASM signer.
- **Serverless proxy boundaries:** Every `api/` endpoint validates network names, methods, hex formats, and batch sizes; proxies never accept private keys, view keys, or seed phrases.
- **Honest threat model:** Client-side encryption protects against server compromise and stolen encrypted storage, **but** cannot fully protect against malicious browser extensions, clipboard-hijacking malware, phishing domains, weak PINs, or a compromised OS. Use a clean browser profile, a strong passphrase, and hardware wallets for large mainnet balances.
