/**
 * Tiny stateless Bitcoin Esplora/Mempool proxy (supports mainnet & testnet).
 * - Strict path & network allowlists prevent SSRF / open-proxy abuse.
 * - Supports read-only balance/UTXO/history/fee GETs and hex-validated POST /tx broadcast.
 * - Zero state, zero keys, zero user logging.
 */
const UPSTREAMS = {
  mainnet: "https://mempool.space/api",
  testnet: "https://mempool.space/testnet/api",
};
const ALLOWED_PATH = /^(\/address\/[a-zA-Z0-9]{14,90}(\/(txs|utxo))?|\/v1\/fees\/recommended|\/blocks\/tip\/height)$/;
const HEX_TX_RE = /^[0-9a-fA-F]{100,200000}$/;

export default async function handler(req, res) {
  const net = String(req.query?.net || "mainnet");
  const upstream = UPSTREAMS[net];
  if (!upstream) {
    return res.status(400).json({ error: "Disallowed BTC network." });
  }

  // Signed transaction broadcast (strictly raw hex POST)
  if (req.method === "POST") {
    const path = String(req.query?.path || "");
    if (path !== "/tx") {
      return res.status(400).json({ error: "Only /tx is allowed for POST." });
    }
    const hex = String(req.body?.hex || "").trim();
    if (!HEX_TX_RE.test(hex)) {
      return res.status(400).json({ error: "Invalid raw transaction hex." });
    }
    try {
      const upstreamRes = await fetch(`${upstream}/tx`, {
        method: "POST",
        headers: { "Content-Type": "text/plain" },
        body: hex,
      });
      const text = await upstreamRes.text();
      res.setHeader("Content-Type", "text/plain");
      return res.status(upstreamRes.status).send(text);
    } catch {
      return res.status(502).json({ error: "Upstream BTC node unreachable." });
    }
  }

  const path = String(req.query?.path || "");
  if (!ALLOWED_PATH.test(path)) {
    return res.status(400).json({ error: "Disallowed BTC proxy path." });
  }

  try {
    const upstreamRes = await fetch(`${upstream}${path}`, {
      headers: { Accept: "application/json" },
    });
    const text = await upstreamRes.text();
    res.setHeader("Cache-Control", "s-maxage=10, stale-while-revalidate=20");
    res.setHeader("Content-Type", "application/json");
    return res.status(upstreamRes.status).send(text);
  } catch {
    return res.status(502).json({ error: "Upstream BTC node unreachable." });
  }
}
