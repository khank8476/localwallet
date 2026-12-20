import { btcAdapter } from "./btc/adapter.js";
import { xmrAdapter } from "./xmr/adapter.js";
import { ltcAdapter } from "./ltc/adapter.js";

/**
 * Single source of truth for active networks shown in the wallet.
 * Each chain implements its own isolated adapter with curated tab copy.
 */
export const CHAINS = [btcAdapter, xmrAdapter, ltcAdapter];

export function getChainById(id) {
  return CHAINS.find((c) => c.id === id) || CHAINS[0];
}
