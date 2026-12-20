/**
 * Tiny stateless EVM JSON-RPC proxy (Ethereum + L2s / Sidechains).
 * - Strict network & method allowlists prevent SSRF and privileged RPC abuse.
 * - `eth_sendRawTransaction` accepts strictly hex-encoded signed transactions.
 * - Zero state, zero keys, zero user logging.
 */
const UPSTREAMS = {
  mainnet: process.env.ETH_RPC_URL || "https://ethereum-rpc.publicnode.com",
  sepolia: process.env.ETH_SEPOLIA_RPC_URL || "https://ethereum-sepolia-rpc.publicnode.com",
  base: process.env.BASE_RPC_URL || "https://base-rpc.publicnode.com",
  "base-sepolia": process.env.BASE_SEPOLIA_RPC_URL || "https://base-sepolia-rpc.publicnode.com",
  arbitrum: process.env.ARB_RPC_URL || "https://arbitrum-one-rpc.publicnode.com",
  "arbitrum-sepolia": process.env.ARB_SEPOLIA_RPC_URL || "https://arbitrum-sepolia-rpc.publicnode.com",
  optimism: process.env.OP_RPC_URL || "https://optimism-rpc.publicnode.com",
  "optimism-sepolia": process.env.OP_SEPOLIA_RPC_URL || "https://optimism-sepolia-rpc.publicnode.com",
  polygon: process.env.POLYGON_RPC_URL || "https://polygon-bor-rpc.publicnode.com",
  "polygon-amoy": process.env.POLYGON_AMOY_RPC_URL || "https://polygon-amoy-bor-rpc.publicnode.com",
  gnosis: process.env.GNOSIS_RPC_URL || "https://gnosis-rpc.publicnode.com",
  "gnosis-chiado": process.env.GNOSIS_CHIADO_RPC_URL || "https://gnosis-chiado-rpc.publicnode.com",
};

const ALLOWED_METHODS = new Set([
  "eth_getBalance",
  "eth_call",
  "eth_gasPrice",
  "eth_getTransactionCount",
  "eth_blockNumber",
  "eth_estimateGas",
  "eth_sendRawTransaction",
]);

const RAW_TX_RE = /^0x[0-9a-fA-F]{100,200000}$/;

const BLOCKSCOUT_HISTORY_BASES = {
  mainnet: "https://eth.blockscout.com/api/v2",
  sepolia: "https://eth-sepolia.blockscout.com/api/v2",
  base: "https://base.blockscout.com/api/v2",
  "base-sepolia": "https://base-sepolia.blockscout.com/api/v2",
  arbitrum: "https://arbitrum.blockscout.com/api/v2",
  "arbitrum-sepolia": "https://arbitrum-sepolia.blockscout.com/api/v2",
  optimism: "https://optimism.blockscout.com/api/v2",
  "optimism-sepolia": "https://optimism-sepolia.blockscout.com/api/v2",
  polygon: "https://polygon.blockscout.com/api/v2",
  gnosis: "https://gnosis.blockscout.com/api/v2",
  "gnosis-chiado": "https://gnosis-chiado.blockscout.com/api/v2",
};

export default async function handler(req, res) {
  const net = String(req.query?.net || "mainnet");
  const mode = String(req.query?.mode || "").toLowerCase();

  // Read-only EVM transaction history via Blockscout v2 (no API key required)
  if (mode === "history") {
    const address = String(req.query?.address || "").trim();
    if (!/^0x[0-9a-fA-F]{40}$/.test(address)) {
      return res.status(400).json({ error: "Invalid history request." });
    }
    const base = BLOCKSCOUT_HISTORY_BASES[net];
    if (!base) {
      // Testnet without public Blockscout v2 (e.g. polygon-amoy) — fail softly
      return res.status(200).json({ history: [] });
    }
    try {
      const r = await fetch(`${base}/addresses/${address}/transactions`, {
        headers: { Accept: "application/json" },
      });
      if (!r.ok) return res.status(200).json({ history: [] });
      const data = await r.json();
      const addrLower = address.toLowerCase();
      const history = (data?.items || []).slice(0, 15).map((tx) => {
        const toAddr = String(tx.to?.hash || "").toLowerCase();
        const isIn = toAddr === addrLower;
        const val = tx.value ? Number(tx.value) / 1e18 : 0;
        const fullId = String(tx.hash || "");
        return {
          id: `${fullId.slice(0, 10)}…${fullId.slice(-6)}`,
          fullId,
          direction: isIn ? "in" : "out",
          amount: `${isIn ? "+" : "-"}${val.toFixed(6)}`,
          status: tx.status === "ok" ? "Confirmed" : tx.status || "Pending",
          confirmed: tx.status === "ok",
          time: tx.timestamp ? new Date(tx.timestamp).toLocaleString() : "—",
          fee: tx.fee?.value ? `${(Number(tx.fee.value) / 1e18).toFixed(6)}` : "—",
        };
      });
      res.setHeader("Cache-Control", "s-maxage=20, stale-while-revalidate=40");
      return res.status(200).json({ history });
    } catch {
      return res.status(200).json({ history: [] });
    }
  }

  if (req.method !== "POST") {
    return res.status(405).json({ error: "POST required." });
  }

  const upstream = UPSTREAMS[net];
  if (!upstream) {
    return res.status(400).json({ error: "Disallowed EVM network." });
  }

  const body = req.body && typeof req.body === "object" ? req.body : {};
  if (!ALLOWED_METHODS.has(body.method)) {
    return res.status(400).json({ error: "Disallowed EVM RPC method." });
  }

  const params = Array.isArray(body.params) ? body.params : [];
  if (body.method === "eth_sendRawTransaction") {
    const rawHex = String(params[0] || "");
    if (!RAW_TX_RE.test(rawHex)) {
      return res.status(400).json({ error: "Invalid signed EVM transaction hex." });
    }
  }

  try {
    const upstreamRes = await fetch(upstream, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: body.method, params }),
    });
    const text = await upstreamRes.text();
    res.setHeader("Content-Type", "application/json");
    if (body.method !== "eth_sendRawTransaction") {
      res.setHeader("Cache-Control", "s-maxage=10, stale-while-revalidate=20");
    }
    return res.status(upstreamRes.status).send(text);
  } catch {
    return res.status(502).json({ error: "Upstream EVM RPC unreachable." });
  }
}
