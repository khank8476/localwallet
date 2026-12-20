# localwallet

A simple, open-source, local-first crypto wallet you run on your own computer.

Your recovery phrase and private keys are encrypted in your browser with your PIN and never sent to any server.

## Supported Coins

| Coin | Status |
| :--- | :--- |
| **Bitcoin (BTC)** | Create/restore, receive, offline QR, balance, fees, history, send |
| **Litecoin (LTC)** | Create/restore, receive, offline QR, balance, fees, history, send |
| **Monero (XMR)** | Create/restore, addresses & subaddresses, offline QR, Feather-compatible key export, address & fee checks (browser sending coming later) |

See [ROADMAP.md](./ROADMAP.md) for what is done and what is planned next.

## Quick Start

Requires Node.js 22 or newer.

```bash
npm install --ignore-scripts
npm run dev
```

Open `http://localhost:3000` for **staging/testnet**, or `http://localhost:3000/?env=production` for **mainnet**.

## Useful Commands

```bash
npm test       # Run all unit and security tests
npm run build  # Build the static app into dist/
```

## Good to Know

- **Back up your recovery phrase** and keep an encrypted backup file from the **Backup** tab.
- **Turn off browser extensions** on wallet pages when possible.
- **No warranty:** Use small test amounts while reviewing the code for yourself.
- **Supply-chain safety:** `.npmrc` sets `ignore-scripts=true` and `save-exact=true`.

## Support

If this project helps you, check [.github/FUNDING.yml](./.github/FUNDING.yml) to sponsor or support development.

## License

[MIT](./LICENSE)
