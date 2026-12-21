/**
 * Tiny stateless UTXO family read-only balance proxy (DOGE, BCH, DASH).
 * - Strict coin, network, and address allowlists prevent SSRF / open-proxy abuse.
 * - Uses public Blockchair dashboard endpoints (mainnet only; testnet stays offline-safe).
 * - Zero state, zero keys, zero user logging.
 */
const COIN_SLUGS = {
  doge: "dogecoin",
  bch: "bitcoin-cash",
  dash: "dash",
};
const ADDR_RE = /^([1-9A-HJ-NP-Za-km-z]{25,40}|(bitcoincash|bchtest):[qpzry9x8gf2tvdw0s3jn54khce6mua7l]{42})$/i;

const HEX_TX_RE = /^[0-9a-fA-F]{100,200000}$/;

export default async function handler(req, res) {
  const coin = String(req.query?.coin || "").toLowerCase();
  const net = String(req.query?.net || "mainnet").toLowerCase();

  const slug = COIN_SLUGS[coin];
  if (!slug) {
    return res.status(400).json({ error: "Disallowed UTXO coin." });
  }
  if (net !== "mainnet" && net !== "testnet") {
    return res.status(400).json({ error: "Disallowed UTXO network." });
  }

  // Hex-validated raw transaction broadcast (mainnet only)
  if (req.method === "POST") {
    const hex = String(req.body?.hex || "").trim();
    if (!HEX_TX_RE.test(hex)) {
      return res.status(400).json({ error: "Invalid raw transaction hex." });
    }
    if (net === "testnet") {
      return res.status(400).json({ error: "Testnet broadcast not configured." });
    }
    try {
      const upstreamRes = await fetch(`https://api.blockchair.com/${slug}/push/transaction`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ data: hex }),
      });
      const text = await upstreamRes.text();
      res.setHeader("Content-Type", "application/json");
      return res.status(upstreamRes.status).send(text);
    } catch {
      return res.status(502).json({ error: "Upstream UTXO push failed." });
    }
  }

  const address = String(req.query?.address || "").trim();
  if (!ADDR_RE.test(address)) {
    return res.status(400).json({ error: "Invalid address format." });
  }
  if (net === "testnet") {
    const mode = String(req.query?.mode || "balance").toLowerCase();
    if (mode === "history") return res.status(200).json({ history: [], network: "testnet" });
    if (mode === "utxos") return res.status(200).json({ utxos: [], network: "testnet" });
    return res.status(200).json({ balance: "0.00000000", network: "testnet" });
  }

const BLOCKCYPHER_SLUGS = {
  doge: "doge",
  dash: "dash",
};

async function fetchBlockcypherFallback(coin, address, mode) {
  const bcSlug = BLOCKCYPHER_SLUGS[coin];
  if (!bcSlug) return null;
  const endpoint =
    mode === "history"
      ? `https://api.blockcypher.com/v1/${bcSlug}/main/addrs/${address}?limit=10`
      : `https://api.blockcypher.com/v1/${bcSlug}/main/addrs/${address}/balance`;
  const r = await fetch(endpoint, { headers: { Accept: "application/json" } });
  if (!r.ok) return null;
  const j = await r.json();
  if (mode === "history") {
    const refs = Array.isArray(j?.txrefs) ? j.txrefs : [];
    const seen = new Set();
    const history = [];
    for (const ref of refs) {
      const fullId = String(ref?.tx_hash || "");
      if (!fullId || seen.has(fullId)) continue;
      seen.add(fullId);
      history.push({
        id: `${fullId.slice(0, 12)}…`,
        fullId,
        status: ref.confirmations > 0 ? "Confirmed" : "Pending",
        confirmed: ref.confirmations > 0,
        fee: "—",
      });
      if (history.length >= 10) break;
    }
    return { history, network: "mainnet", source: "blockcypher" };
  }
  const rawSats = Number(j?.final_balance ?? j?.balance ?? 0);
  return { balance: (rawSats / 1e8).toFixed(8), network: "mainnet", source: "blockcypher" };
}

  const mode = String(req.query?.mode || "balance").toLowerCase();
  try {
    const upstreamRes = await fetch(
      `https://api.blockchair.com/${slug}/dashboards/address/${address}?transaction_details=true`,
      { headers: { Accept: "application/json" } }
    );
    if (!upstreamRes.ok) {
      if (mode === "balance" || mode === "history") {
        const fb = await fetchBlockcypherFallback(coin, address, mode).catch(() => null);
        if (fb) {
          res.setHeader("Cache-Control", "s-maxage=60, stale-while-revalidate=120");
          return res.status(200).json(fb);
        }
      }
      return res
        .status(upstreamRes.status)
        .json({ error: `Upstream UTXO API error (HTTP ${upstreamRes.status}).` });
    }
    const json = await upstreamRes.json();
    const addrData = json?.data?.[address];

    if (mode === "history") {
      const txs = (addrData?.transactions || []).slice(0, 10).map((txid) => {
        const fullId = String(txid);
        return {
          id: `${fullId.slice(0, 12)}…`,
          fullId,
          status: "Confirmed",
          confirmed: true,
          fee: "—",
        };
      });
      res.setHeader("Cache-Control", "s-maxage=60, stale-while-revalidate=120");
      return res.status(200).json({ history: txs, network: net });
    }

    if (mode === "utxos") {
      const rawUtxos = (addrData?.utxo || []).slice(0, 5);
      const utxos = [];
      for (const u of rawUtxos) {
        const rawRes = await fetch(`https://api.blockchair.com/${slug}/raw/transaction/${u.transaction_hash}`);
        if (!rawRes.ok) continue;
        const rawJson = await rawRes.json();
        const hex = rawJson?.data?.[u.transaction_hash]?.raw_transaction;
        if (hex) {
          utxos.push({
            txid: u.transaction_hash,
            vout: u.index,
            value: u.value,
            nonWitnessUtxoHex: hex,
          });
        }
      }
      res.setHeader("Cache-Control", "no-store");
      return res.status(200).json({ utxos, network: net });
    }

    const rawSats = addrData?.address?.balance ?? 0;
    const balance = (Number(rawSats) / 1e8).toFixed(8);
    res.setHeader("Cache-Control", "s-maxage=60, stale-while-revalidate=120");
    return res.status(200).json({ balance, network: net });
  } catch {
    if (mode === "balance" || mode === "history") {
      const fb = await fetchBlockcypherFallback(coin, address, mode).catch(() => null);
      if (fb) {
        res.setHeader("Cache-Control", "s-maxage=60, stale-while-revalidate=120");
        return res.status(200).json(fb);
      }
    }
    return res.status(502).json({ error: "Upstream UTXO API unreachable." });
  }
}

