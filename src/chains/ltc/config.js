/**
 * Litecoin configuration (uses same audited @scure/bip32 + @scure/btc-signer stack).
 * - staging    -> Litecoin Testnet (`tltc1q...`, m/84'/1'/0'/0/0)
 * - production -> Litecoin Mainnet (`ltc1q...`,  m/84'/2'/0'/0/0)
 */
import { detectEnvironment } from "../../core/env.js";

export const LTC_MAINNET = {
  bech32: "ltc",
  pubKeyHash: 0x30,
  scriptHash: 0x32,
  wif: 0xb0,
};

export const LTC_TESTNET = {
  bech32: "tltc",
  pubKeyHash: 0x6f,
  scriptHash: 0x3a,
  wif: 0xef,
};

export function getLtcConfig(env = detectEnvironment()) {
  const isProd = env === "production";
  return {
    id: "ltc",
    symbol: isProd ? "LTC" : "tLTC",
    name: "Litecoin",
    networkName: isProd ? "mainnet" : "testnet",
    standard: isProd ? "BIP-84 Mainnet (ltc1q)" : "BIP-84 Testnet (tltc1q)",
    accentColor: "#5f5349",
    badgeText: isProd ? "Mainnet" : "Testnet",
    proxyBase: `/api/ltc?net=${isProd ? "mainnet" : "testnet"}`,
    derivationPath: isProd ? "m/84'/2'/0'/0/0" : "m/84'/1'/0'/0/0",
    dustLimitSats: 546,
    sendSubtitle: `Validates Litecoin ${isProd ? "mainnet" : "testnet"} address & dust limit before signing locally.`,
    addressPlaceholder: isProd ? "ltc1q..." : "tltc1q...",
    amountLabel: `Amount (${isProd ? "LTC" : "tLTC"})`,
    amountPlaceholder: "e.g. 0.001",
    unitLabel: "litoshis",
  };
}
