/**
 * Tiny stateless Non-EVM proxy (SOL, TRX, XLM, XNO).
 * - Strict coin, network, address, and payload allowlists prevent SSRF.
 * - Supports balance, history, token balances (SPL/TRC-20), unsigned tx build
 *   (TRX/XLM/XNO/SOL), and signed transaction broadcast.
 * - Zero state, zero keys, zero user logging.
 */
const ADDR_PATTERNS = {
  sol: /^[1-9A-HJ-NP-Za-km-z]{32,44}$/,
  trx: /^T[1-9A-HJ-NP-Za-km-z]{33}$/,
  xlm: /^G[A-Z2-7]{55}$/,
  xno: /^nano_[13456789abcdefghijkmnopqrstuwxyz]{60}$/,
};

const SPL_MINTS = {
  EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v: { symbol: "USDC", decimals: 6 },
  Es9vMFrzaCERmJfrF4H2FYD4KCoNkY11McCe8BenwNYB: { symbol: "USDT", decimals: 6 },
};
const TRC20_CONTRACTS = {
  TR7NHqjeKQxGTCi8q8ZY4pL8otSzgjLj6t: { symbol: "USDT", decimals: 6 },
  TEkxiTehnzSmSe2XqrBj4w32RUN966rdz8: { symbol: "USDC", decimals: 6 },
};

function solEndpoint(net) {
  return net === "mainnet"
    ? process.env.SOL_RPC_URL || "https://api.mainnet-beta.solana.com"
    : "https://api.devnet.solana.com";
}

function trxBase(net) {
  return net === "mainnet" ? "https://api.trongrid.io" : "https://api.shasta.trongrid.io";
}

function xlmBase(net) {
  return net === "mainnet" ? "https://horizon.stellar.org" : "https://horizon-testnet.stellar.org";
}

function xnoEndpoint() {
  return process.env.XNO_RPC_URL || "https://rainstorm.city/api";
}

async function fetchSolBalance(address, net) {
  const r = await fetch(solEndpoint(net), {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "getBalance", params: [address] }),
  });
  if (!r.ok) throw new Error(`HTTP ${r.status}`);
  const data = await r.json();
  return (Number(data?.result?.value ?? 0) / 1e9).toFixed(6);
}

async function fetchTrxBalance(address, net) {
  const r = await fetch(`${trxBase(net)}/v1/accounts/${address}`, { headers: { Accept: "application/json" } });
  if (!r.ok) throw new Error(`HTTP ${r.status}`);
  const data = await r.json();
  return (Number(data?.data?.[0]?.balance ?? 0) / 1e6).toFixed(6);
}

async function fetchXlmBalance(address, net) {
  const r = await fetch(`${xlmBase(net)}/accounts/${address}`, { headers: { Accept: "application/json" } });
  if (r.status === 404) return "0.000000";
  if (!r.ok) throw new Error(`HTTP ${r.status}`);
  const data = await r.json();
  const native = data?.balances?.find((b) => b.asset_type === "native");
  return Number(native?.balance ?? 0).toFixed(6);
}

async function fetchXnoBalance(address, net) {
  if (net !== "mainnet") return "0.000000";
  const r = await fetch(xnoEndpoint(), {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ action: "account_balance", account: address }),
  });
  if (!r.ok) throw new Error(`HTTP ${r.status}`);
  const data = await r.json();
  const confirmed = BigInt(data?.balance ?? "0");
  const receivable = BigInt(data?.receivable ?? data?.pending ?? "0");
  const raw = confirmed + receivable;
  const whole = raw / 10n ** 30n;
  const frac = (raw % 10n ** 30n).toString().padStart(30, "0").slice(0, 6);
  return `${whole}.${frac}`;
}

async function fetchSolTokens(address, net) {
  if (net !== "mainnet") return [];
  const r = await fetch(solEndpoint(net), {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      jsonrpc: "2.0",
      id: 1,
      method: "getTokenAccountsByOwner",
      params: [
        address,
        { programId: "TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA" },
        { encoding: "jsonParsed" },
      ],
    }),
  });
  if (!r.ok) throw new Error(`HTTP ${r.status}`);
  const data = await r.json();
  const balances = { USDC: "0.00", USDT: "0.00" };
  for (const acc of data?.result?.value || []) {
    const info = acc?.account?.data?.parsed?.info;
    const meta = SPL_MINTS[info?.mint];
    if (meta && info?.tokenAmount?.uiAmountString) {
      balances[meta.symbol] = Number(info.tokenAmount.uiAmountString).toFixed(2);
    }
  }
  return Object.entries(balances).map(([symbol, formatted]) => ({ symbol, formatted }));
}

async function fetchTrxTokens(address, net) {
  if (net !== "mainnet") return [];
  const r = await fetch(`${trxBase(net)}/v1/accounts/${address}`, { headers: { Accept: "application/json" } });
  if (!r.ok) throw new Error(`HTTP ${r.status}`);
  const data = await r.json();
  const balances = { USDT: "0.00", USDC: "0.00" };
  for (const entry of data?.data?.[0]?.trc20 || []) {
    for (const [contract, rawStr] of Object.entries(entry || {})) {
      const meta = TRC20_CONTRACTS[contract];
      if (meta) {
        const raw = BigInt(rawStr || "0");
        const base = 10n ** BigInt(meta.decimals);
        const whole = raw / base;
        const frac = (raw % base).toString().padStart(meta.decimals, "0").slice(0, 2);
        balances[meta.symbol] = `${whole}.${frac}`;
      }
    }
  }
  return Object.entries(balances).map(([symbol, formatted]) => ({ symbol, formatted }));
}

async function fetchHistory(coin, address, net) {
  if (coin === "sol") {
    const r = await fetch(solEndpoint(net), {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "getSignaturesForAddress", params: [address, { limit: 10 }] }),
    });
    if (!r.ok) return [];
    const data = await r.json();
    const sigs = Array.isArray(data?.result) ? data.result : [];
    if (sigs.length === 0) return [];

    // Fetch exact SOL balance deltas & fees in small chunks of 2 to avoid public RPC 429s
    const txDetails = new Map();
    const topSigs = sigs.slice(0, 6);
    for (let start = 0; start < topSigs.length; start += 2) {
      const chunk = topSigs.slice(start, start + 2);
      try {
        const batch = chunk.map((tx, i) => ({
          jsonrpc: "2.0",
          id: i + 1,
          method: "getTransaction",
          params: [tx.signature, { encoding: "jsonParsed", maxSupportedTransactionVersion: 0 }],
        }));
        const batchRes = await fetch(solEndpoint(net), {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(batch),
        });
        if (!batchRes.ok) continue;
        const batchJson = await batchRes.json();
        if (!Array.isArray(batchJson)) continue;
        for (const entry of batchJson) {
          const idx = Number(entry?.id) - 1;
          const res = entry?.result;
          if (idx >= 0 && idx < chunk.length && res?.meta) {
            const keys = res?.transaction?.message?.accountKeys || [];
            const acctIdx = keys.findIndex(
              (k) => (typeof k === "string" ? k : k?.pubkey) === address
            );
            const pre = acctIdx >= 0 ? Number(res.meta.preBalances?.[acctIdx] ?? 0) : null;
            const post = acctIdx >= 0 ? Number(res.meta.postBalances?.[acctIdx] ?? 0) : null;
            txDetails.set(chunk[idx].signature, {
              delta: pre !== null && post !== null ? post - pre : null,
              feeLamports: Number(res.meta.fee ?? 0),
            });
          }
        }
      } catch {
        // Non-fatal: continue with remaining chunks
      }
    }

    return sigs.map((tx) => {
      const fullId = String(tx.signature || "");
      const det = txDetails.get(fullId);
      const hasDelta = det && det.delta !== null;
      const isIn = hasDelta ? det.delta >= 0 : true;
      const amount = hasDelta
        ? `${isIn ? "+" : "-"}${(Math.abs(det.delta) / 1e9).toFixed(6)} SOL`
        : "—";
      const fee = det?.feeLamports
        ? `${(det.feeLamports / 1e9).toFixed(6)} SOL`
        : "—";
      const statusRaw = tx.err ? "Failed" : String(tx.confirmationStatus || "Confirmed");
      const status = statusRaw.charAt(0).toUpperCase() + statusRaw.slice(1);
      return {
        id: `${fullId.slice(0, 12)}…`,
        fullId,
        ...(hasDelta ? { direction: isIn ? "in" : "out", amount } : { amount: "—" }),
        status,
        confirmed: !tx.err,
        time: tx.blockTime ? new Date(tx.blockTime * 1000).toLocaleString() : "—",
        fee,
      };
    });
  }
  if (coin === "trx") {
    const r = await fetch(`${trxBase(net)}/v1/accounts/${address}/transactions?limit=10`, { headers: { Accept: "application/json" } });
    if (!r.ok) return [];
    const data = await r.json();
    return (data?.data || []).map((tx) => {
      const fullId = String(tx.txID || "");
      return {
        id: `${fullId.slice(0, 12)}…`,
        fullId,
        status: tx.ret?.[0]?.contractRet || "Confirmed",
        confirmed: tx.ret?.[0]?.contractRet === "SUCCESS",
        time: tx.block_timestamp ? new Date(tx.block_timestamp).toLocaleString() : "—",
        fee: tx.net_fee ? `${tx.net_fee} sun` : "—",
      };
    });
  }
  if (coin === "xlm") {
    const r = await fetch(`${xlmBase(net)}/accounts/${address}/transactions?order=desc&limit=10`, { headers: { Accept: "application/json" } });
    if (!r.ok) return [];
    const data = await r.json();
    return (data?._embedded?.records || []).map((tx) => {
      const fullId = String(tx.hash || "");
      return {
        id: `${fullId.slice(0, 12)}…`,
        fullId,
        status: tx.successful ? "Confirmed" : "Failed",
        confirmed: Boolean(tx.successful),
        time: tx.created_at ? new Date(tx.created_at).toLocaleString() : "—",
        fee: tx.fee_charged ? `${tx.fee_charged} stroops` : "—",
      };
    });
  }
  if (coin === "xno" && net === "mainnet") {
    const [histRes, recvRes] = await Promise.all([
      fetch(xnoEndpoint(), {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "account_history", account: address, count: "10" }),
      }),
      fetch(xnoEndpoint(), {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "receivable", account: address, count: "10", threshold: "1" }),
      }).catch(() => null),
    ]);
    const items = [];
    if (recvRes && recvRes.ok) {
      const rData = await recvRes.json();
      const blocks = Array.isArray(rData?.blocks) ? rData.blocks : Object.keys(rData?.blocks || {});
      for (const hash of blocks) {
        const fullId = String(hash || "");
        if (!fullId) continue;
        items.push({
          id: `${fullId.slice(0, 12)}…`,
          fullId,
          status: "Receivable (pending)",
          confirmed: false,
          time: "Awaiting receive block",
          fee: "0 XNO",
        });
      }
    }
    if (histRes.ok) {
      const data = await histRes.json();
      for (const tx of Array.isArray(data?.history) ? data.history : []) {
        const fullId = String(tx.hash || "");
        items.push({
          id: `${fullId.slice(0, 12)}…`,
          fullId,
          status: tx.type || "Confirmed",
          confirmed: true,
          time: tx.local_timestamp ? new Date(Number(tx.local_timestamp) * 1000).toLocaleString() : "—",
          fee: "0 XNO",
        });
      }
    }
    return items;
  }
  return [];
}

export default async function handler(req, res) {
  const coin = String(req.query?.coin || "").toLowerCase();
  const net = String(req.query?.net || "mainnet").toLowerCase();
  const mode = String(req.query?.mode || "balance").toLowerCase();
  const address = String(req.query?.address || "").trim();

  const pattern = ADDR_PATTERNS[coin];
  if (!pattern) return res.status(400).json({ error: "Disallowed non-EVM coin." });
  if (net !== "mainnet" && net !== "testnet") return res.status(400).json({ error: "Disallowed network." });

  // Build unsigned TRX / TRC-20 transaction via TronGrid
  if (req.method === "POST" && mode === "trx_build") {
    if (coin !== "trx") return res.status(400).json({ error: "trx_build is only for TRX." });
    const { owner_address, to_address, amount, contract_address, parameter } = req.body || {};
    if (!pattern.test(String(owner_address || "")) || !pattern.test(String(to_address || ""))) {
      return res.status(400).json({ error: "Invalid Tron addresses." });
    }
    try {
      const url = contract_address
        ? `${trxBase(net)}/wallet/triggersmartcontract`
        : `${trxBase(net)}/wallet/createtransaction`;
      if (contract_address && !TRC20_CONTRACTS[contract_address]) {
        return res.status(400).json({ error: "Disallowed TRC-20 contract." });
      }
      const body = contract_address
        ? {
            owner_address,
            contract_address,
            function_selector: "transfer(address,uint256)",
            parameter: String(parameter || ""),
            fee_limit: 20_000_000,
            visible: true,
          }
        : {
            owner_address,
            to_address,
            amount: Number(amount),
            visible: true,
          };
      const r = await fetch(url, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      });
      const data = await r.json();
      const unsignedTx = contract_address ? data?.transaction : data;
      res.setHeader("Cache-Control", "no-store");
      return res.status(r.status).json(unsignedTx || data);
    } catch {
      return res.status(502).json({ error: "Upstream TronGrid build failed." });
    }
  }

  // Signed transaction broadcasts
  if (req.method === "POST") {
    if (coin === "sol") {
      const txBase64 = String(req.body?.txBase64 || "").trim();
      if (!/^[A-Za-z0-9+/]+={0,2}$/.test(txBase64) || txBase64.length < 100 || txBase64.length > 4000) {
        return res.status(400).json({ error: "Invalid signed Solana transaction payload." });
      }
      try {
        const r = await fetch(solEndpoint(net), {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "sendTransaction", params: [txBase64, { encoding: "base64" }] }),
        });
        const text = await r.text();
        res.setHeader("Content-Type", "application/json");
        return res.status(r.status).send(text);
      } catch {
        return res.status(502).json({ error: "Upstream Solana RPC unreachable." });
      }
    }

    if (coin === "trx") {
      const signedTx = req.body?.signedTx;
      const sig = signedTx?.signature?.[0];
      if (!signedTx?.txID || !/^[0-9a-f]{64}$/i.test(signedTx.txID) || !/^[0-9a-f]{130}$/i.test(String(sig || ""))) {
        return res.status(400).json({ error: "Invalid signed Tron transaction." });
      }
      try {
        const r = await fetch(`${trxBase(net)}/wallet/broadcasttransaction`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(signedTx),
        });
        const text = await r.text();
        res.setHeader("Content-Type", "application/json");
        return res.status(r.status).send(text);
      } catch {
        return res.status(502).json({ error: "Upstream TronGrid broadcast failed." });
      }
    }

    if (coin === "xlm") {
      const xdrBase64 = String(req.body?.xdrBase64 || "").trim();
      if (!/^[A-Za-z0-9+/]+={0,2}$/.test(xdrBase64) || xdrBase64.length < 100 || xdrBase64.length > 8000) {
        return res.status(400).json({ error: "Invalid Stellar XDR envelope." });
      }
      try {
        const r = await fetch(`${xlmBase(net)}/transactions`, {
          method: "POST",
          headers: { "Content-Type": "application/x-www-form-urlencoded" },
          body: `tx=${encodeURIComponent(xdrBase64)}`,
        });
        const text = await r.text();
        res.setHeader("Content-Type", "application/json");
        return res.status(r.status).send(text);
      } catch {
        return res.status(502).json({ error: "Upstream Horizon broadcast failed." });
      }
    }

    if (coin === "xno") {
      const block = req.body?.block;
      const requestedSubtype = String(req.body?.subtype || "send").toLowerCase();
      const allowedSubtypes = new Set(["send", "receive", "open"]);
      if (!allowedSubtypes.has(requestedSubtype)) {
        return res.status(400).json({ error: "Disallowed Nano block subtype." });
      }
      if (!block || block.type !== "state" || !/^[0-9A-F]{128}$/i.test(String(block.signature || ""))) {
        return res.status(400).json({ error: "Invalid Nano state block." });
      }
      const zeroHash = "0".repeat(64);
      const isOpen = String(block.previous || "") === zeroHash;
      const workTarget = isOpen
        ? String(req.body?.workHash || "")
        : String(block.previous || "");
      try {
        let work = /^[0-9a-f]{16}$/i.test(String(block.work || "")) ? block.work : "";
        if (!work && /^[0-9A-F]{64}$/i.test(workTarget)) {
          const wr = await fetch(xnoEndpoint(), {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
              action: "work_generate",
              hash: workTarget,
              difficulty: requestedSubtype === "send" ? "fffffff800000000" : "fffffe0000000000",
            }),
          });
          if (wr.ok) {
            const wd = await wr.json();
            if (/^[0-9a-f]{16}$/i.test(String(wd?.work || ""))) {
              work = wd.work;
            }
          }
        }
        if (!work) {
          return res.status(502).json({
            error: "Missing Nano PoW work (RPC work_generate disabled).",
          });
        }
        const r = await fetch(xnoEndpoint(), {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            action: "process",
            json_block: "true",
            subtype: requestedSubtype,
            block: { ...block, work },
          }),
        });
        const text = await r.text();
        res.setHeader("Content-Type", "application/json");
        return res.status(r.status).send(text);
      } catch {
        return res.status(502).json({ error: "Upstream Nano RPC unreachable." });
      }
    }
  }

  // GET modes requiring valid blockhash / address
  if (mode === "blockhash") {
    if (coin !== "sol") return res.status(400).json({ error: "Blockhash is only for SOL." });
    try {
      const r = await fetch(solEndpoint(net), {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "getLatestBlockhash", params: [{ commitment: "finalized" }] }),
      });
      const data = await r.json();
      res.setHeader("Cache-Control", "no-store");
      return res.status(200).json({ blockhash: data?.result?.value?.blockhash || "", network: net });
    } catch {
      return res.status(502).json({ error: "Upstream Solana RPC unreachable." });
    }
  }

  if (!pattern.test(address)) {
    return res.status(400).json({ error: "Invalid address format." });
  }

  if (mode === "sequence" && coin === "xlm") {
    try {
      const r = await fetch(`${xlmBase(net)}/accounts/${address}`, { headers: { Accept: "application/json" } });
      if (!r.ok) return res.status(r.status).json({ error: "Stellar account not funded or unavailable." });
      const data = await r.json();
      res.setHeader("Cache-Control", "no-store");
      return res.status(200).json({ sequence: String(data?.sequence || "0") });
    } catch {
      return res.status(502).json({ error: "Upstream Horizon unreachable." });
    }
  }

  if (mode === "account_info" && coin === "xno") {
    if (net !== "mainnet") return res.status(400).json({ error: "Nano testnet not configured." });
    try {
      const r = await fetch(xnoEndpoint(), {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "account_info", account: address, representative: "true" }),
      });
      const data = await r.json();
      if (data?.error && /not found/i.test(data.error)) {
        res.setHeader("Cache-Control", "no-store");
        return res.status(200).json({
          opened: false,
          frontier: "0".repeat(64),
          balance: "0",
          representative: address,
        });
      }
      res.setHeader("Cache-Control", "no-store");
      return res.status(r.status).json({ ...data, opened: true });
    } catch {
      return res.status(502).json({ error: "Upstream Nano RPC unreachable." });
    }
  }

  if (mode === "receivable" && coin === "xno") {
    if (net !== "mainnet") return res.status(200).json({ blocks: [] });
    try {
      const r = await fetch(xnoEndpoint(), {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "receivable",
          account: address,
          count: "10",
          threshold: "1",
          include_amount: "true",
        }),
      });
      if (!r.ok) return res.status(200).json({ blocks: [] });
      const data = await r.json();
      const rawBlocks = data?.blocks && typeof data.blocks === "object" && !Array.isArray(data.blocks)
        ? Object.entries(data.blocks)
        : [];
      const blocks = rawBlocks.map(([hash, amt]) => {
        const raw = BigInt(typeof amt === "string" ? amt : amt?.amount || "0");
        const whole = raw / 10n ** 30n;
        const frac = (raw % 10n ** 30n).toString().padStart(30, "0").slice(0, 6);
        return { hash, amountRaw: raw.toString(), amountXno: `${whole}.${frac}` };
      });
      res.setHeader("Cache-Control", "no-store");
      return res.status(200).json({ blocks });
    } catch {
      return res.status(200).json({ blocks: [] });
    }
  }

  if (mode === "tokens") {
    if (coin !== "sol" && coin !== "trx") {
      return res.status(400).json({ error: "Token lookup is only supported for SOL and TRX." });
    }
    try {
      const tokens = coin === "sol" ? await fetchSolTokens(address, net) : await fetchTrxTokens(address, net);
      res.setHeader("Cache-Control", "s-maxage=15, stale-while-revalidate=30");
      return res.status(200).json({ tokens, network: net });
    } catch {
      return res.status(502).json({ error: "Upstream token RPC unreachable." });
    }
  }

  if (mode === "history") {
    try {
      const history = await fetchHistory(coin, address, net);
      res.setHeader("Cache-Control", "s-maxage=15, stale-while-revalidate=30");
      return res.status(200).json({ history, network: net });
    } catch {
      return res.status(502).json({ error: "Upstream history RPC unreachable." });
    }
  }

  try {
    let balance = "0.000000";
    if (coin === "sol") balance = await fetchSolBalance(address, net);
    else if (coin === "trx") balance = await fetchTrxBalance(address, net);
    else if (coin === "xlm") balance = await fetchXlmBalance(address, net);
    else if (coin === "xno") balance = await fetchXnoBalance(address, net);

    res.setHeader("Cache-Control", "s-maxage=15, stale-while-revalidate=30");
    return res.status(200).json({ balance, network: net });
  } catch {
    return res.status(502).json({ error: "Upstream non-EVM RPC unreachable." });
  }
}
