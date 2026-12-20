/**
 * Tiny stateless Monero RPC proxy for browser CORS compatibility.
 * - Strict network (`mainnet`/`stagenet`) & RPC allowlists.
 * - Supports read-only `get_info` / `get_fee_estimate` and hex-validated `send_raw_transaction`.
 * - Never logs request metadata or accepts private keys.
 */
const UPSTREAMS = {
  mainnet: process.env.XMR_NODE_URL || "http://node.sethforprivacy.com:18089",
  stagenet: process.env.XMR_STAGENET_URL || "http://stagenet.community.rino.io:38081",
};
const ALLOWED_JSON_RPC = new Set(["get_info", "get_fee_estimate"]);
const HEX_TX_RE = /^[0-9a-fA-F]{200,400000}$/;

export default async function handler(req, res) {
  if (req.method !== "POST") {
    return res.status(405).json({ error: "POST required." });
  }

  const net = String(req.query?.net || "mainnet");
  const upstream = UPSTREAMS[net];
  if (!upstream) {
    return res.status(400).json({ error: "Disallowed Monero network." });
  }

  const body = req.body && typeof req.body === "object" ? req.body : {};

  // Strictly hex-validated raw RingCT transaction broadcast
  if (body.method === "send_raw_transaction") {
    const txHex = String(body.tx_as_hex || "").trim();
    if (!HEX_TX_RE.test(txHex)) {
      return res.status(400).json({ error: "Invalid Monero raw transaction hex." });
    }
    try {
      const upstreamRes = await fetch(`${upstream}/send_raw_transaction`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ tx_as_hex: txHex }),
      });
      const text = await upstreamRes.text();
      res.setHeader("Content-Type", "application/json");
      return res.status(upstreamRes.status).send(text);
    } catch {
      return res.status(502).json({ error: "Upstream Monero node unreachable." });
    }
  }

  if (!ALLOWED_JSON_RPC.has(body.method)) {
    return res.status(400).json({ error: "Disallowed Monero RPC method." });
  }

  try {
    const upstreamRes = await fetch(`${upstream}/json_rpc`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ jsonrpc: "2.0", id: "0", method: body.method }),
    });
    const text = await upstreamRes.text();
    res.setHeader("Cache-Control", "s-maxage=10, stale-while-revalidate=20");
    res.setHeader("Content-Type", "application/json");
    return res.status(upstreamRes.status).send(text);
  } catch {
    return res.status(502).json({ error: "Upstream Monero node unreachable." });
  }
}
