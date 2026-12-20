import { fetchJson } from "../core/http.js";

/**
 * Stateless Swap Quote Router (BTC <-> XMR).
 * Queries `/api/swap` when deployed on Vercel/Cloudflare; falls back gracefully
 * to an illustrative route preview when running offline.
 */
export async function getSwapQuote({ from, to, amount }) {
  const numericAmount = Number.parseFloat(amount);
  if (!Number.isFinite(numericAmount) || numericAmount <= 0) {
    throw new Error("Enter a valid positive amount.");
  }
  if (from === to) {
    throw new Error("Choose two different assets to swap.");
  }

  try {
    const data = await fetchJson(
      `/api/swap?from=${encodeURIComponent(from)}&to=${encodeURIComponent(to)}&amount=${encodeURIComponent(numericAmount)}`
    );
    return { ...data, live: true };
  } catch {
    // Transparent offline preview (never pretends to be an executable trade).
    return {
      from,
      to,
      amountIn: numericAmount,
      amountOut: null,
      route: "THORChain XMR Vault / Atomic Swap (ready)",
      custody: "Non-custodial — signed on your device",
      note: "Deploy /api/swap on Vercel or Cloudflare Workers to stream live executable quotes.",
      live: false,
    };
  }
}

