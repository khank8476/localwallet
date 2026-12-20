/**
 * Shared ChainAdapter Contract (DRY & KISS).
 *
 * Every chain lives in its own isolated folder under `src/chains/<id>/`
 * and exports an object matching this shape. Adding a new chain means:
 *   1. Add `src/chains/<new>/config.js` + `adapter.js`
 *   2. Register it in `src/chains/registry.js`
 *
 * @typedef {object} ChainAdapter
 * @property {string} id - Lowercase identifier (e.g. "btc", "xmr").
 * @property {string} symbol - Ticker (e.g. "BTC", "XMR").
 * @property {string} name - Display name.
 * @property {string} standard - Derivation/address standard label.
 * @property {string} accentColor - Warm vintage accent color.
 * @property {string} badgeText - Short tagline shown in the ledger header.
 * @property {string} proxyBase - Stateless edge proxy path (e.g. "/api/btc").
 * @property {(mnemonic: string) => Promise<string>} derivePreviewAddress
 * @property {(address: string) => Promise<{ balance: string, unit: string, confirmed: string, source: string }>} fetchBalance
 * @property {() => Promise<{ low: string, normal: string, priority: string, source: string }>} estimateFee
 * @property {() => Promise<Array<{ dir: string, amount: string, status: string, time: string }>>} getHistory
 */
export {};

