/**
 * Bitcoin configuration with strict environment separation:
 * - staging    -> Bitcoin Testnet (`tb1q...`, m/84'/1'/0'/0/0)
 * - production -> Bitcoin Mainnet (`bc1q...`, m/84'/0'/0'/0/0)
 */
import { detectEnvironment } from "../../core/env.js";

export function getBtcConfig(env = detectEnvironment()) {
  const isProd = env === "production";
  return {
    id: "btc",
    symbol: isProd ? "BTC" : "tBTC",
    name: "Bitcoin",
    networkName: isProd ? "mainnet" : "testnet",
    standard: isProd ? "BIP-84 Mainnet (bc1q)" : "BIP-84 Testnet (tb1q)",
    accentColor: "#B35A36",
    badgeText: isProd ? "Mainnet" : "Testnet",
    proxyBase: `/api/btc?net=${isProd ? "mainnet" : "testnet"}`,
    derivationPath: isProd ? "m/84'/0'/0'/0/0" : "m/84'/1'/0'/0/0",
    dustLimitSats: 546,
    sendSubtitle: `Validates Bitcoin ${isProd ? "mainnet" : "testnet"} address & dust limit before signing locally.`,
    addressPlaceholder: isProd ? "bc1q..." : "tb1q...",
    amountLabel: `Amount (${isProd ? "BTC" : "tBTC"})`,
    amountPlaceholder: "e.g. 0.0005",
    unitLabel: "sats",
  };
}

export const BTC_CONFIG = getBtcConfig();
