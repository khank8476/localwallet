/**
 * Tiny stateless Litecoin Space API proxy (supports mainnet & testnet).
 * - Strict path & network allowlists prevent SSRF / open-proxy abuse.
 * - Supports read-only balance/UTXO/history/fee GETs and hex-validated POST /tx broadcast.
 * - Optional `SOCHAIN_API_KEY` env var enables automatic SoChain v3 (`LTCTEST`) fallback
 *   when `litecoinspace.org/testnet` returns 5xx. Never commit API keys to source.
 * - Zero state, zero keys, zero user logging.
 */
const UPSTREAMS = {
  mainnet: "https://litecoinspace.org/api",
  testnet: "https://litecoinspace.org/testnet/api",
};
const ALLOWED_PATH = /^(\/address\/[a-zA-Z0-9]{14,90}(\/(txs|utxo))?|\/v1\/fees\/recommended|\/blocks\/tip\/height)$/;
const HEX_TX_RE = /^[0-9a-fA-F]{100,200000}$/;

function getSochainHeaders() {
  const key = process.env.SOCHAIN_API_KEY;
  if (!key) return null;
  return { "API-KEY": key, Accept: "application/json", "Content-Type": "application/json" };
}

function ltcToSats(val) {
  const num = Number(val);
  return Number.isFinite(num) && num >= 0 ? Math.round(num * 1e8) : 0;
}

async function sochainTestnetFallback(path) {
  const headers = getSochainHeaders();
  if (!headers) return null;

  if (path === "/v1/fees/recommended") {
    return {
      status: 200,
      text: JSON.stringify({
        fastestFee: 2,
        halfHourFee: 1,
        hourFee: 1,
        economyFee: 1,
        minimumFee: 1,
        source: "sochain-fallback",
      }),
    };
  }

  const addrMatch = path.match(/^\/address\/([a-zA-Z0-9]{14,90})(\/(txs|utxo))?$/);
  if (!addrMatch) return null;
  const [, address, , sub] = addrMatch;

  if (!sub) {
    const r = await fetch(`https://sochain.com/api/v3/balance/LTCTEST/${address}`, { headers });
    if (!r.ok) return null;
    const j = await r.json();
    const confirmed = ltcToSats(j?.data?.confirmed);
    const unconfirmed = ltcToSats(j?.data?.unconfirmed);
    return {
      status: 200,
      text: JSON.stringify({
        chain_stats: { funded_txo_sum: confirmed, spent_txo_sum: 0 },
        mempool_stats: {
          funded_txo_sum: unconfirmed > 0 ? unconfirmed : 0,
          spent_txo_sum: unconfirmed < 0 ? Math.abs(unconfirmed) : 0,
          tx_count: unconfirmed !== 0 ? 1 : 0,
        },
        source: "sochain",
      }),
    };
  }

  if (sub === "txs") {
    let txs = [];
    const r = await fetch(`https://sochain.com/api/v3/transactions/LTCTEST/${address}/1`, { headers });
    if (r.ok) {
      const j = await r.json();
      txs = Array.isArray(j?.data?.transactions) ? j.data.transactions : [];
    }
    if (txs.length > 0) {
      const mapped = txs.slice(0, 10).map((t) => {
        const blockHeight = Number(t.block_height ?? t.block ?? 0) || undefined;
        const blockTime = Number(t.time ?? t.block_time ?? 0) || undefined;
        const inSats = ltcToSats(t.incoming?.value ?? t.received ?? 0);
        const outSats = ltcToSats(t.outgoing?.value ?? t.sent ?? 0);
        const valSats = ltcToSats(t.value ?? 0);
        const vout = inSats > 0
          ? [{ scriptpubkey_address: address, value: inSats }]
          : valSats > 0 && outSats === 0
          ? [{ scriptpubkey_address: address, value: valSats }]
          : [];
        const vin = outSats > 0
          ? [{ prevout: { scriptpubkey_address: address, value: outSats } }]
          : [];
        return {
          txid: String(t.hash || t.txid || ""),
          status: {
            confirmed: Boolean(blockHeight || (t.confirmations ?? 0) > 0),
            block_height: blockHeight,
            block_time: blockTime,
          },
          fee: t.fee ? ltcToSats(t.fee) : undefined,
          vout,
          vin,
        };
      });
      return { status: 200, text: JSON.stringify(mapped) };
    }

    // Fallback: list active UTXO funding transactions if /transactions returned empty
    const ur = await fetch(`https://sochain.com/api/v3/unspent_outputs/LTCTEST/${address}/1`, { headers });
    if (!ur.ok) return null;
    const uj = await ur.json();
    const outs = Array.isArray(uj?.data?.outputs) ? uj.data.outputs : [];
    const mapped = outs.slice(0, 10).map((o) => ({
      txid: String(o.hash || ""),
      status: {
        confirmed: Boolean(o.block || (o.confirmations ?? 1) > 0),
        block_height: Number(o.block ?? o.block_height ?? 0) || undefined,
        block_time: Number(o.time ?? 0) || undefined,
      },
      vout: [{ scriptpubkey_address: address, value: ltcToSats(o.value) }],
      vin: [],
    }));
    return { status: 200, text: JSON.stringify(mapped) };
  }

  if (sub === "utxo") {
    const r = await fetch(`https://sochain.com/api/v3/unspent_outputs/LTCTEST/${address}/1`, { headers });
    if (!r.ok) return null;
    const j = await r.json();
    const outs = Array.isArray(j?.data?.outputs) ? j.data.outputs : [];
    const mapped = outs.map((o) => ({
      txid: String(o.hash || ""),
      vout: Number(o.index || 0),
      value: ltcToSats(o.value),
      status: { confirmed: true },
    }));
    return { status: 200, text: JSON.stringify(mapped) };
  }

  return null;
}

export default async function handler(req, res) {
  const net = String(req.query?.net || "mainnet");
  const upstream = UPSTREAMS[net];
  if (!upstream) {
    return res.status(400).json({ error: "Disallowed LTC network." });
  }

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
      if (upstreamRes.ok) {
        const text = await upstreamRes.text();
        res.setHeader("Content-Type", "text/plain");
        return res.status(upstreamRes.status).send(text);
      }
      if (net === "testnet") {
        const headers = getSochainHeaders();
        if (headers) {
          const scRes = await fetch("https://sochain.com/api/v3/send_tx/LTCTEST", {
            method: "POST",
            headers,
            body: JSON.stringify({ tx_hex: hex }),
          });
          if (scRes.ok) {
            const scJson = await scRes.json();
            const txid = String(scJson?.data?.hash || "");
            if (txid) {
              res.setHeader("Content-Type", "text/plain");
              return res.status(200).send(txid);
            }
          }
        }
      }
      const text = await upstreamRes.text();
      res.setHeader("Content-Type", "text/plain");
      return res.status(upstreamRes.status).send(text);
    } catch {
      return res.status(502).json({ error: "Upstream LTC node unreachable." });
    }
  }

  const path = String(req.query?.path || "");
  if (!ALLOWED_PATH.test(path)) {
    return res.status(400).json({ error: "Disallowed LTC proxy path." });
  }

  try {
    const upstreamRes = await fetch(`${upstream}${path}`, {
      headers: { Accept: "application/json" },
    });
    if (upstreamRes.ok) {
      const text = await upstreamRes.text();
      res.setHeader("Cache-Control", "s-maxage=10, stale-while-revalidate=20");
      res.setHeader("Content-Type", "application/json");
      return res.status(upstreamRes.status).send(text);
    }
    if (net === "testnet") {
      const fb = await sochainTestnetFallback(path).catch(() => null);
      if (fb) {
        res.setHeader("Cache-Control", "s-maxage=10, stale-while-revalidate=20");
        res.setHeader("Content-Type", "application/json");
        return res.status(fb.status).send(fb.text);
      }
    }
    const text = await upstreamRes.text();
    res.setHeader("Cache-Control", "s-maxage=10, stale-while-revalidate=20");
    res.setHeader("Content-Type", "application/json");
    return res.status(upstreamRes.status).send(text);
  } catch {
    if (net === "testnet") {
      const fb = await sochainTestnetFallback(path).catch(() => null);
      if (fb) {
        res.setHeader("Cache-Control", "s-maxage=10, stale-while-revalidate=20");
        res.setHeader("Content-Type", "application/json");
        return res.status(fb.status).send(fb.text);
      }
    }
    return res.status(502).json({ error: "Upstream LTC node unreachable." });
  }
}

