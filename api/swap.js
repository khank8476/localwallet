/**
 * Tiny stateless swap quote endpoint (BTC <-> XMR).
 * Plug your preferred non-custodial quote source here (THORChain XMR pools,
 * BasicSwap aggregator, or your own hybrid orderbook API).
 */
export default async function handler(req, res) {
  const from = String(req.query?.from || "").toUpperCase();
  const to = String(req.query?.to || "").toUpperCase();
  const amount = Number.parseFloat(String(req.query?.amount || ""));

  if (!["BTC", "XMR"].includes(from) || !["BTC", "XMR"].includes(to) || from === to) {
    return res.status(400).json({ error: "Unsupported pair. Use BTC <-> XMR." });
  }
  if (!Number.isFinite(amount) || amount <= 0) {
    return res.status(400).json({ error: "Invalid swap amount." });
  }

  res.setHeader("Cache-Control", "no-store");
  return res.status(200).json({
    from,
    to,
    amountIn: amount,
    amountOut: null,
    route: "THORChain XMR Vault / Atomic Swap (awaiting live liquidity endpoint)",
    custody: "Non-custodial — signed locally in your browser",
    note: "Configure live quote upstream URL in api/swap.js to activate executable quotes.",
  });
}

