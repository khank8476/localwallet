/**
 * Shared EVM L2 & Sidechain network definitions (reuses `createEvmAdapter`).
 * Every network strictly separates `staging` (testnet) from `production` (mainnet).
 */
import { detectEnvironment } from "../../core/env.js";
import { createEvmAdapter } from "../eth/adapter.js";

const EVM_SPECS = [
  {
    id: "base",
    name: "Base",
    mainnet: { symbol: "ETH", net: "base", chainId: 8453, badge: "Mainnet" },
    staging: { symbol: "BaseETH", net: "base-sepolia", chainId: 84532, badge: "Sepolia" },
    accentColor: "#2e5da8",
  },
  {
    id: "arbitrum",
    name: "Arbitrum",
    mainnet: { symbol: "ETH", net: "arbitrum", chainId: 42161, badge: "Mainnet" },
    staging: { symbol: "ArbETH", net: "arbitrum-sepolia", chainId: 421614, badge: "Sepolia" },
    accentColor: "#2f6b8a",
  },
  {
    id: "optimism",
    name: "Optimism",
    mainnet: { symbol: "ETH", net: "optimism", chainId: 10, badge: "Mainnet" },
    staging: { symbol: "OPETH", net: "optimism-sepolia", chainId: 11155420, badge: "Sepolia" },
    accentColor: "#a8383b",
  },
  {
    id: "polygon",
    name: "Polygon",
    mainnet: { symbol: "POL", net: "polygon", chainId: 137, badge: "Mainnet" },
    staging: { symbol: "POL", net: "polygon-amoy", chainId: 80002, badge: "Amoy" },
    accentColor: "#6d4aa3",
  },
  {
    id: "gnosis",
    name: "Gnosis",
    mainnet: { symbol: "xDAI", net: "gnosis", chainId: 100, badge: "Mainnet" },
    staging: { symbol: "xDAI", net: "gnosis-chiado", chainId: 10200, badge: "Chiado" },
    accentColor: "#2f6452",
  },
];

export function createEvmFamilyAdapters(env = detectEnvironment()) {
  const isProd = env === "production";
  return EVM_SPECS.map((spec) => {
    const netCfg = isProd ? spec.mainnet : spec.staging;
    return createEvmAdapter({
      id: spec.id,
      name: spec.name,
      symbol: netCfg.symbol,
      networkName: netCfg.net,
      chainId: netCfg.chainId,
      standard: `BIP-44 ${netCfg.badge} (EIP-55)`,
      accentColor: spec.accentColor,
      badgeText: netCfg.badge,
      proxyBase: `/api/eth?net=${netCfg.net}`,
      derivationPath: "m/44'/60'/0'/0/0",
      sendSubtitle: `Validates EIP-55 checksum & signs EIP-1559 locally on ${spec.name} ${netCfg.badge}.`,
      addressPlaceholder: "0x...",
      amountLabel: `Amount (${netCfg.symbol})`,
      amountPlaceholder: "e.g. 0.01",
      unitLabel: "wei",
    });
  });
}

export const evmFamilyAdapters = createEvmFamilyAdapters();

