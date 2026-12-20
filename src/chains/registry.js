import { btcAdapter } from "./btc/adapter.js";
import { xmrAdapter } from "./xmr/adapter.js";
import { ltcAdapter } from "./ltc/adapter.js";
import { ethAdapter } from "./eth/adapter.js";
import { evmFamilyAdapters } from "./evm/networks.js";
import { utxoFamilyAdapters } from "./utxo/networks.js";
import { nonEvmFamilyAdapters } from "./non-evm/networks.js";
import { tonAdapter } from "./ton/adapter.js";

/**
 * Single source of truth for active networks shown in localwallet.
 * 17 real chains across UTXO, Privacy, EVM, Non-EVM/Ed25519, and TON.
 */
export const CHAINS = [
  btcAdapter,
  xmrAdapter,
  ltcAdapter,
  ethAdapter,
  ...evmFamilyAdapters,
  ...utxoFamilyAdapters,
  ...nonEvmFamilyAdapters,
  tonAdapter,
];

export function getChainById(id) {
  return CHAINS.find((c) => c.id === id) || CHAINS[0];
}
