# localwallet — Architecture & Threat Model

See the full architecture and security specification for this zero-dependency, modular, non-custodial BTC + XMR web wallet:

- **One folder = one chain** (`src/chains/btc/`, `src/chains/xmr/`, registered in `src/chains/registry.js`).
- **Zero-dependency core** using built-in WebCrypto (`PBKDF2-SHA256` 600,000 iterations + 256-bit random salt + `AES-GCM-256` with 96-bit random IV and AAD downgrade protection).
- **Stateless edge proxies** in `api/` (`btc.js`, `xmr.js`, `swap.js`) with strict allowlists—ready for Vercel Serverless Functions or Cloudflare Workers.
- **Production upgrade path:** Pin only `@scure/bip39`, `@scure/bip32`, `@scure/btc-signer`, `@noble/hashes`, `@noble/curves`, and `monero-oxide` (WASM) when enabling live mainnet transaction signing.

