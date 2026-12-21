/**
 * Tiny stateless Monero RPC proxy for browser CORS compatibility.
 * - Strict network (`mainnet`/`stagenet`) & RPC allowlists.
 * - Supports read-only `get_info`, `get_fee_estimate`, `get_block_headers_range`,
 *   `get_transactions`, `get_outs`, and hex-validated `send_raw_transaction`.
 * - Never logs request metadata or accepts private/view keys.
 */
const UPSTREAMS = {
  mainnet: [
    process.env.XMR_NODE_URL,
    "https://node.sethforprivacy.com:443",
    "http://node.sethforprivacy.com:18089",
    "https://nodes.hashvault.pro:18081",
  ].filter(Boolean),
  stagenet: [
    process.env.XMR_STAGENET_URL,
    "https://xmr.nodely.dev:38089",
    "http://xmr.nodely.dev:38081",
    "http://xmr-lux.boldsuck.org:38081",
    "http://stagenet.community.rino.io:38081",
  ].filter(Boolean),
};

async function fetchWithFailover(bases, path, payload) {
  let lastError = null;
  for (const base of bases) {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), 6000);
    try {
      const r = await fetch(`${base}${path}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
        signal: ctrl.signal,
      });
      if (r.ok) {
        const text = await r.text();
        clearTimeout(timer);
        return { ok: true, status: r.status, text };
      }
      lastError = new Error(`HTTP ${r.status}`);
    } catch (err) {
      lastError = err;
    } finally {
      clearTimeout(timer);
    }
  }
  return { ok: false, error: lastError };
}

const ALLOWED_JSON_RPC = new Set([
  "get_info",
  "get_fee_estimate",
  "get_block_headers_range",
  "get_block",
]);
const HEX_TX_RE = /^[0-9a-fA-F]{200,400000}$/;
const HEX_HASH_RE = /^[0-9a-fA-F]{64}$/;

export default async function handler(req, res) {
  if (req.method !== "POST") {
    return res.status(405).json({ error: "POST required." });
  }

  const net = String(req.query?.net || "mainnet");
  const upstreams = UPSTREAMS[net];
  if (!upstreams || upstreams.length === 0) {
    return res.status(400).json({ error: "Disallowed Monero network." });
  }

  const body = req.body && typeof req.body === "object" ? req.body : {};

  // Strictly hex-validated raw RingCT transaction broadcast
  if (body.method === "send_raw_transaction") {
    const txHex = String(body.tx_as_hex || "").trim();
    if (!HEX_TX_RE.test(txHex)) {
      return res.status(400).json({ error: "Invalid Monero raw transaction hex." });
    }
    const result = await fetchWithFailover(upstreams, "/send_raw_transaction", { tx_as_hex: txHex });
    if (!result.ok) {
      return res.status(502).json({ error: "Upstream Monero nodes unreachable." });
    }
    res.setHeader("Content-Type", "application/json");
    return res.status(result.status).send(result.text);
  }

  // Strictly bounded decoy output fetch for RingCT ring selection
  if (body.method === "get_outs") {
    const outputs = Array.isArray(body.outputs) ? body.outputs : null;
    if (!outputs || outputs.length === 0 || outputs.length > 64) {
      return res.status(400).json({ error: "outputs must be an array of 1..64 items." });
    }
    const cleanOutputs = [];
    for (const o of outputs) {
      const index = Number(o?.index);
      const amount = Number(o?.amount ?? 0);
      if (!Number.isSafeInteger(index) || index < 0 || amount !== 0) {
        return res.status(400).json({ error: "Invalid RingCT output descriptor." });
      }
      cleanOutputs.push({ amount: 0, index });
    }
    const result = await fetchWithFailover(upstreams, "/get_outs", {
      outputs: cleanOutputs,
      get_txid: true,
    });
    if (!result.ok) {
      return res.status(502).json({ error: "Upstream Monero nodes unreachable." });
    }
    res.setHeader("Content-Type", "application/json");
    return res.status(result.status).send(result.text);
  }

  // Strictly bounded transaction fetch by 64-hex hash
  if (body.method === "get_transactions") {
    const hashes = Array.isArray(body.txs_hashes) ? body.txs_hashes : null;
    if (!hashes || hashes.length === 0 || hashes.length > 100) {
      return res.status(400).json({ error: "txs_hashes must be an array of 1..100 hashes." });
    }
    for (const h of hashes) {
      if (typeof h !== "string" || !HEX_HASH_RE.test(h)) {
        return res.status(400).json({ error: "Invalid Monero transaction hash." });
      }
    }
    const result = await fetchWithFailover(upstreams, "/get_transactions", {
      txs_hashes: hashes,
      decode_as_json: true,
    });
    if (!result.ok) {
      return res.status(502).json({ error: "Upstream Monero nodes unreachable." });
    }
    res.setHeader("Content-Type", "application/json");
    return res.status(result.status).send(result.text);
  }

  // Strictly bounded key-image spent status check (never reveals private/view keys)
  if (body.method === "is_key_image_spent") {
    const images = Array.isArray(body.key_images) ? body.key_images : null;
    if (!images || images.length === 0 || images.length > 64) {
      return res.status(400).json({ error: "key_images must be an array of 1..64 hashes." });
    }
    for (const img of images) {
      if (typeof img !== "string" || !HEX_HASH_RE.test(img)) {
        return res.status(400).json({ error: "Invalid Monero key image hex." });
      }
    }
    const result = await fetchWithFailover(upstreams, "/is_key_image_spent", {
      key_images: images,
    });
    if (!result.ok) {
      return res.status(502).json({ error: "Upstream Monero nodes unreachable." });
    }
    res.setHeader("Content-Type", "application/json");
    return res.status(result.status).send(result.text);
  }

  if (!ALLOWED_JSON_RPC.has(body.method)) {
    return res.status(400).json({ error: "Disallowed Monero RPC method." });
  }

  const rpcPayload = { jsonrpc: "2.0", id: "0", method: body.method };
  if (body.method === "get_block") {
    const height = Number(body.params?.height);
    if (!Number.isSafeInteger(height) || height < 0) {
      return res.status(400).json({ error: "Invalid Monero block height." });
    }
    rpcPayload.params = { height };
  }
  if (body.method === "get_block_headers_range") {
    const start = Number(body.params?.start_height);
    const end = Number(body.params?.end_height);
    if (
      !Number.isSafeInteger(start) ||
      !Number.isSafeInteger(end) ||
      start < 0 ||
      end < start ||
      end - start > 100
    ) {
      return res.status(400).json({ error: "Invalid block header range (max 100 blocks)." });
    }
    rpcPayload.params = { start_height: start, end_height: end };
  }

  const result = await fetchWithFailover(upstreams, "/json_rpc", rpcPayload);
  if (!result.ok) {
    return res.status(502).json({ error: "Upstream Monero nodes unreachable." });
  }
  res.setHeader("Cache-Control", "s-maxage=10, stale-while-revalidate=20");
  res.setHeader("Content-Type", "application/json");
  return res.status(result.status).send(result.text);
}
