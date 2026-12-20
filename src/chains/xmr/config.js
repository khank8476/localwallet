/**
 * Monero configuration with strict environment separation:
 * - staging    -> Monero Stagenet (`5...` / `7...` subaddress)
 * - production -> Monero Mainnet  (`4...` / `8...` subaddress)
 */
import { detectEnvironment } from "../../core/env.js";

export function getXmrConfig(env = detectEnvironment()) {
  const isProd = env === "production";
  return {
    id: "xmr",
    symbol: isProd ? "XMR" : "tXMR",
    name: "Monero",
    networkName: isProd ? "mainnet" : "stagenet",
    standard: isProd
      ? "Mainnet (4/8)"
      : "Stagenet (5/7)",
    accentColor: "#315E4D",
    badgeText: isProd ? "Mainnet" : "Stagenet",
    proxyBase: `/api/xmr?net=${isProd ? "mainnet" : "stagenet"}`,
    derivationPath: isProd ? "m/44'/128'/0'/0/0" : "m/44'/1'/0'/0/0",
    sendSubtitle: `Validates Monero ${isProd ? "mainnet (4/8)" : "stagenet (5/7)"} Base58 address format.`,
    addressPlaceholder: isProd ? "4... or 8..." : "5... or 7...",
    amountLabel: "Amount (XMR)",
    amountPlaceholder: "e.g. 0.1",
    unitLabel: "piconero",
  };
}

export const XMR_CONFIG = getXmrConfig();
