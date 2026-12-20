/**
 * Official ERC-20 token registry keyed strictly by EVM `chainId`.
 * Avoids any cross-chain contract confusion (USDC = 6 dec, USDT = 6 dec, DAI = 18 dec).
 */
export const ERC20_TOKENS_BY_CHAIN_ID = {
  // Ethereum Mainnet (1)
  1: [
    { symbol: "USDC", name: "USD Coin", decimals: 6, address: "0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48" },
    { symbol: "USDT", name: "Tether USD", decimals: 6, address: "0xdAC17F958D2ee523a2206206994597C13D831ec7" },
    { symbol: "DAI", name: "Dai Stablecoin", decimals: 18, address: "0x6B175474E89094C44Da98b954EedeAC495271d0F" },
  ],
  // Base Mainnet (8453)
  8453: [
    { symbol: "USDC", name: "USD Coin", decimals: 6, address: "0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913" },
    { symbol: "DAI", name: "Dai Stablecoin", decimals: 18, address: "0x50c5725949A6F0c72E6C4a641F24049A917DB0Cb" },
  ],
  // Arbitrum One (42161)
  42161: [
    { symbol: "USDC", name: "USD Coin", decimals: 6, address: "0xaf88d065e77c8cC2239327C5EDb3A432268e5831" },
    { symbol: "USDT", name: "Tether USD", decimals: 6, address: "0xFd086bC7CD5C481DCC9C85ebE478A1C0b69FCbb9" },
    { symbol: "DAI", name: "Dai Stablecoin", decimals: 18, address: "0xDA10009cBd5D07dd0CeCc66161FC93D7c9000da1" },
  ],
  // Optimism Mainnet (10)
  10: [
    { symbol: "USDC", name: "USD Coin", decimals: 6, address: "0x0b2C639c533813f4Aa9D7837CAf62653d097Ff85" },
    { symbol: "USDT", name: "Tether USD", decimals: 6, address: "0x94b008aA00579c1307B0EF2c499aD98a8ce58e58" },
    { symbol: "DAI", name: "Dai Stablecoin", decimals: 18, address: "0xDA10009cBd5D07dd0CeCc66161FC93D7c9000da1" },
  ],
  // Polygon Mainnet (137)
  137: [
    { symbol: "USDC", name: "USD Coin", decimals: 6, address: "0x3c499c542cEF5E3811e1192ce70d8cC03d5c3359" },
    { symbol: "USDT", name: "Tether USD", decimals: 6, address: "0xc2132D05D31c914a87C6611C10748AEb04B58e8F" },
    { symbol: "DAI", name: "Dai Stablecoin", decimals: 18, address: "0x8f3Cf7ad23Cd3CaDbD9735AFf958023239c6A063" },
  ],
  // Gnosis Mainnet (100)
  100: [
    { symbol: "USDC", name: "USD Coin (Bridged)", decimals: 6, address: "0xDDAfbb505ad214D7b80b1f830fcCc89B60fb7A83" },
  ],
  // Sepolia Testnet (11155111) — Circle official testnet USDC
  11155111: [
    { symbol: "USDC", name: "Testnet USDC", decimals: 6, address: "0x1c7D4B196Cb0C7B01d743Fbc6116a902379C7238" },
  ],
  // Base Sepolia Testnet (84532)
  84532: [
    { symbol: "USDC", name: "Testnet USDC", decimals: 6, address: "0x036CbD53842c5426634e7929541eC2318f3dCF7e" },
  ],
};

export function getTokensForChainId(chainId) {
  return ERC20_TOKENS_BY_CHAIN_ID[chainId] || [];
}

