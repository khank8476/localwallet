/**
 * Official SPL (Solana) & TRC-20 (Tron) token registries.
 * Strictly keyed by chainId so mint/contract addresses are never mixed up.
 */
export const NON_EVM_TOKENS = {
  sol: [
    {
      symbol: "USDC",
      name: "USD Coin",
      standard: "SPL",
      decimals: 6,
      address: "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v",
    },
    {
      symbol: "USDT",
      name: "Tether USD",
      standard: "SPL",
      decimals: 6,
      address: "Es9vMFrzaCERmJfrF4H2FYD4KCoNkY11McCe8BenwNYB",
    },
  ],
  trx: [
    {
      symbol: "USDT",
      name: "Tether USD",
      standard: "TRC-20",
      decimals: 6,
      address: "TR7NHqjeKQxGTCi8q8ZY4pL8otSzgjLj6t",
    },
    {
      symbol: "USDC",
      name: "USD Coin",
      standard: "TRC-20",
      decimals: 6,
      address: "TEkxiTehnzSmSe2XqrBj4w32RUN966rdz8",
    },
  ],
};

export function getNonEvmTokens(chainId) {
  return NON_EVM_TOKENS[chainId] || [];
}

