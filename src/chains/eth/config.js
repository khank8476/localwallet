/**
 * Ethereum configuration (uses already-installed audited @scure/bip32 + @noble/*).
 * - staging    -> Ethereum Sepolia Testnet (`chainId: 11155111`)
 * - production -> Ethereum Mainnet         (`chainId: 1`)
 */
import { detectEnvironment } from "../../core/env.js";

export function getEthConfig(env = detectEnvironment()) {
  const isProd = env === "production";
  return {
    id: "eth",
    family: "evm",
    symbol: isProd ? "ETH" : "SepoliaETH",
    name: "Ethereum",
    networkName: isProd ? "mainnet" : "sepolia",
    chainId: isProd ? 1 : 11155111,
    standard: isProd ? "BIP-44 Mainnet (EIP-55)" : "BIP-44 Sepolia (EIP-55)",
    accentColor: "#485673",
    badgeText: isProd ? "Mainnet" : "Sepolia",
    proxyBase: `/api/eth?net=${isProd ? "mainnet" : "sepolia"}`,
    derivationPath: "m/44'/60'/0'/0/0",
    sendSubtitle: `Validates EIP-55 checksum & signs EIP-1559 locally on ${isProd ? "mainnet" : "Sepolia"}.`,
    addressPlaceholder: "0x...",
    amountLabel: isProd ? "Amount (ETH)" : "Amount (SepoliaETH)",
    amountPlaceholder: "e.g. 0.01",
    unitLabel: "wei",
  };
}

