/**
 * Official TON Jetton token registry.
 */
export const TON_JETTONS = {
  mainnet: [
    {
      symbol: "USDT",
      name: "Tether USD",
      standard: "Jetton",
      decimals: 6,
      address: "EQCxE6mUtQJKFnGfaROTKOt1lZbDiiX1kCixRv7Nw2Id_sDs",
    },
  ],
  testnet: [],
};

export function getTonJettons(networkName) {
  return TON_JETTONS[networkName] || [];
}

