/**
 * Stateless Server-Sent Events (SSE) realtime monitor for all 17 blockchains.
 * Reuses existing strict-allowlist proxy handlers — zero duplicated URLs, zero keys,
 * zero user logging. Caps lifetime at 50s for serverless compatibility (EventSource
 * auto-reconnects seamlessly using `retry: 12000`).
 */
import btcHandler from "./btc.js";
import ethHandler from "./eth.js";
import ltcHandler from "./ltc.js";
import nonEvmHandler from "./non-evm.js";
import tonHandler from "./ton.js";
import utxoHandler from "./utxo.js";
import xmrHandler from "./xmr.js";

const ALLOWED_CHAINS = new Set([
  "btc",
  "ltc",
  "eth",
  "base",
  "arbitrum",
  "optimism",
  "polygon",
  "gnosis",
  "doge",
  "dash",
  "bch",
  "sol",
  "trx",
  "xlm",
  "xno",
  "ton",
  "xmr",
]);

const ADDR_RE = /^[A-Za-z0-9:_-]{20,120}$/;
const POLL_INTERVAL_MS = 12_000;
const RETRY_MS = 3_000;
const MAX_STREAM_MS = 50_000;
const IS_SERVERLESS = Boolean(process.env.VERCEL);

async function invokeHandler(handler, { method = "GET", query = {}, body = {} }) {
  return new Promise((resolve) => {
    let statusCode = 200;
    const res = {
      setHeader() {},
      status(code) {
        statusCode = code;
        return this;
      },
      json(payload) {
        resolve({ ok: statusCode >= 200 && statusCode < 300, data: payload });
        return this;
      },
      send(text) {
        try {
          resolve({ ok: statusCode >= 200 && statusCode < 300, data: JSON.parse(text) });
        } catch {
          resolve({ ok: statusCode >= 200 && statusCode < 300, data: null });
        }
        return this;
      },
    };
    Promise.resolve(handler({ method, query, body }, res)).catch(() =>
      resolve({ ok: false, data: null })
    );
  });
}

async function fetchChainSnapshot(chain, net, address) {
  try {
    if (chain === "btc") {
      const [addrRes, txRes] = await Promise.all([
        invokeHandler(btcHandler, { query: { net, path: `/address/${address}` } }),
        invokeHandler(btcHandler, { query: { net, path: `/address/${address}/txs` } }),
      ]);
      const txs = Array.isArray(txRes.data) ? txRes.data : [];
      const funded = Number(addrRes.data?.chain_stats?.funded_txo_sum || 0) +
        Number(addrRes.data?.mempool_stats?.funded_txo_sum || 0);
      const spent = Number(addrRes.data?.chain_stats?.spent_txo_sum || 0) +
        Number(addrRes.data?.mempool_stats?.spent_txo_sum || 0);
      return {
        chain,
        net,
        balance: String(Math.max(0, funded - spent)),
        txCount: txs.length,
        latestTxId: txs[0]?.txid || null,
        pendingCount: Number(addrRes.data?.mempool_stats?.tx_count || 0),
        ts: Date.now(),
      };
    }

    if (chain === "ltc") {
      const [addrRes, txRes] = await Promise.all([
        invokeHandler(ltcHandler, { query: { net, path: `/address/${address}` } }),
        invokeHandler(ltcHandler, { query: { net, path: `/address/${address}/txs` } }),
      ]);
      const txs = Array.isArray(txRes.data) ? txRes.data : [];
      const funded = Number(addrRes.data?.chain_stats?.funded_txo_sum || 0) +
        Number(addrRes.data?.mempool_stats?.funded_txo_sum || 0);
      const spent = Number(addrRes.data?.chain_stats?.spent_txo_sum || 0) +
        Number(addrRes.data?.mempool_stats?.spent_txo_sum || 0);
      return {
        chain,
        net,
        balance: String(Math.max(0, funded - spent)),
        txCount: txs.length,
        latestTxId: txs[0]?.txid || null,
        pendingCount: Number(addrRes.data?.mempool_stats?.tx_count || 0),
        ts: Date.now(),
      };
    }

    if (["eth", "base", "arbitrum", "optimism", "polygon", "gnosis"].includes(chain)) {
      const [balRes, histRes] = await Promise.all([
        invokeHandler(ethHandler, {
          method: "POST",
          query: { chain, net },
          body: { jsonrpc: "2.0", id: 1, method: "eth_getBalance", params: [address, "latest"] },
        }),
        invokeHandler(ethHandler, {
          method: "GET",
          query: { chain, net, mode: "history", address },
        }),
      ]);
      const history = Array.isArray(histRes.data?.history) ? histRes.data.history : [];
      return {
        chain,
        net,
        balance: String(balRes.data?.result ?? "0x0"),
        txCount: history.length,
        latestTxId: history[0]?.id || null,
        pendingCount: 0,
        ts: Date.now(),
      };
    }

    if (["doge", "dash", "bch"].includes(chain)) {
      const [balRes, histRes] = await Promise.all([
        invokeHandler(utxoHandler, {
          method: "GET",
          query: { coin: chain, net, address },
        }),
        invokeHandler(utxoHandler, {
          method: "GET",
          query: { coin: chain, net, mode: "history", address },
        }),
      ]);
      const history = Array.isArray(histRes.data?.history) ? histRes.data.history : [];
      return {
        chain,
        net,
        balance: String(balRes.data?.balance ?? "0"),
        txCount: history.length,
        latestTxId: history[0]?.id || null,
        pendingCount: 0,
        ts: Date.now(),
      };
    }

    if (["sol", "trx", "xlm", "xno"].includes(chain)) {
      const [balRes, histRes] = await Promise.all([
        invokeHandler(nonEvmHandler, {
          method: "GET",
          query: { coin: chain, net, address },
        }),
        invokeHandler(nonEvmHandler, {
          method: "GET",
          query: { coin: chain, net, mode: "history", address },
        }),
      ]);
      const history = Array.isArray(histRes.data?.history) ? histRes.data.history : [];
      return {
        chain,
        net,
        balance: String(balRes.data?.balance ?? "0"),
        txCount: history.length,
        latestTxId: history[0]?.id || null,
        pendingCount: 0,
        ts: Date.now(),
      };
    }

    if (chain === "ton") {
      const [balRes, histRes] = await Promise.all([
        invokeHandler(tonHandler, {
          method: "GET",
          query: { net, mode: "balance", address },
        }),
        invokeHandler(tonHandler, {
          method: "GET",
          query: { net, mode: "history", address },
        }),
      ]);
      const history = Array.isArray(histRes.data?.history) ? histRes.data.history : [];
      return {
        chain,
        net,
        balance: String(balRes.data?.balance ?? "0.000000"),
        txCount: history.length,
        latestTxId: history[0]?.id || null,
        pendingCount: 0,
        ts: Date.now(),
      };
    }

    if (chain === "xmr") {
      const infoRes = await invokeHandler(xmrHandler, {
        method: "POST",
        query: { net },
        body: { method: "get_info" },
      });
      const tipHeight = Number(infoRes.data?.result?.height || 0);
      return {
        chain,
        net,
        balance: String(tipHeight), // Tracks chain tip height without touching view key
        txCount: 0,
        latestTxId: tipHeight ? `block-${tipHeight}` : null,
        pendingCount: 0, // Do not trigger scans on unrelated global mempool noise
        ts: Date.now(),
      };
    }
  } catch {
    return null;
  }
  return null;
}

function writeSse(res, event, data) {
  res.write(`event: ${event}\n`);
  res.write(`data: ${JSON.stringify(data)}\n\n`);
}

export default async function handler(req, res) {
  if (req.method !== "GET") {
    return res.status(405).json({ error: "GET required." });
  }

  const chain = String(req.query?.chain || "").toLowerCase();
  const net = String(req.query?.net || "mainnet").toLowerCase();
  const address = String(req.query?.address || "").trim();
  const oneshot = req.query?.oneshot === "1";

  if (!ALLOWED_CHAINS.has(chain)) {
    return res.status(400).json({ error: "Disallowed blockchain for SSE stream." });
  }
  if (!/^[a-z0-9-]+$/.test(net)) {
    return res.status(400).json({ error: "Invalid network parameter." });
  }
  if (!ADDR_RE.test(address)) {
    return res.status(400).json({ error: "Invalid address parameter." });
  }

  res.setHeader("Content-Type", "text/event-stream; charset=utf-8");
  res.setHeader("Cache-Control", "no-cache, no-transform");
  res.setHeader("Connection", "keep-alive");
  res.setHeader("X-Accel-Buffering", "no");
  if (typeof res.flushHeaders === "function") res.flushHeaders();

  res.write(`retry: ${RETRY_MS}\n\n`);
  writeSse(res, "ready", { chain, net, status: "live", pollMs: POLL_INTERVAL_MS });

  if (oneshot) {
    res.end();
    return;
  }

  let closed = false;
  let lastKey = "";

  const tick = async () => {
    if (closed) return;
    const snap = await fetchChainSnapshot(chain, net, address);
    if (closed) return;
    if (!snap) {
      writeSse(res, "heartbeat", { ts: Date.now(), status: "degraded" });
      return;
    }
    const key = `${snap.balance}|${snap.txCount}|${snap.latestTxId}|${snap.pendingCount}`;
    if (key !== lastKey) {
      lastKey = key;
      writeSse(res, "update", snap);
    } else {
      writeSse(res, "heartbeat", { ts: snap.ts, status: "live" });
    }
  };

  await tick();

  const intervalId = setInterval(tick, POLL_INTERVAL_MS);
  const maxTimer = IS_SERVERLESS
    ? setTimeout(() => {
        if (!closed) {
          writeSse(res, "recycle", { ts: Date.now() });
        }
        cleanup();
        res.end();
      }, MAX_STREAM_MS)
    : null;

  const cleanup = () => {
    if (closed) return;
    closed = true;
    clearInterval(intervalId);
    if (maxTimer) clearTimeout(maxTimer);
  };

  if (typeof req.on === "function") {
    req.on("close", cleanup);
  }
}

export { ALLOWED_CHAINS };

