/**
 * Minimal DRY factory for upcoming network placeholders.
 * Makes it trivial to preview horizontal scrolling and plan future integrations.
 */
export function createPlaceholderAdapter({ id, symbol, name, standard, accentColor = "#5f5349" }) {
  return {
    id,
    symbol,
    name,
    networkName: "coming-soon",
    standard,
    accentColor,
    badgeText: "Coming soon",
    proxyBase: "—",
    async derivePreviewAddress() {
      return `${name} adapter not enabled yet (modular slot ready in src/chains/).`;
    },
    async fetchBalance() {
      return {
        balance: "—",
        unit: symbol,
        confirmed: "Planned integration",
        source: "Placeholder",
      };
    },
    async estimateFee() {
      return { low: "—", normal: "—", priority: "—", source: "—" };
    },
    async getHistory() {
      return [];
    },
  };
}

