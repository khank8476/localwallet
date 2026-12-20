/**
 * Tiny stateless TON proxy using Toncenter v2 public API (Mainnet & Testnet).
 * - Strict network, mode, and 48-char base64url address allowlists.
 * - Zero state, zero keys, zero user logging.
 */
const BASES = {
  mainnet: process.env.TON_API_URL || "https://toncenter.com/api/v2",
  testnet: process.env.TON_TESTNET_API_URL || "https://testnet.toncenter.com/api/v2",
};
const TONAPI_MAINNET = process.env.TONAPI_URL || "https://tonapi.io/v2";
const TON_ADDR_RE = /^[A-Za-z0-9_-]{48}$/;
const OFFICIAL_USDT_MASTER_FRIENDLY = "EQCxE6mUtQJKFnGfaROTKOt1lZbDiiX1kCixRv7Nw2Id_sDs";
const OFFICIAL_USDT_MASTER_HEX = (() => {
  const buf = Buffer.from(OFFICIAL_USDT_MASTER_FRIENDLY, "base64url");
  const wc = buf.readInt8(1);
  return `${wc}:${buf.subarray(2, 34).toString("hex")}`;
})();

function formatJettonUnits(rawStr, decimals = 6) {
  const raw = BigInt(rawStr || "0");
  const base = 10n ** BigInt(decimals);
  const whole = raw / base;
  const frac = (raw % base).toString().padStart(decimals, "0").slice(0, Math.min(decimals, 6));
  return `${whole}.${frac}`;
}

export default async function handler(req, res) {
  const net = String(req.query?.net || "mainnet").toLowerCase();
  const base = BASES[net];
  if (!base) return res.status(400).json({ error: "Disallowed TON network." });

  // Signed BOC broadcast
  if (req.method === "POST") {
    const boc = String(req.body?.boc || "").trim();
    if (!/^[A-Za-z0-9+/]+={0,2}$/.test(boc) || boc.length < 40 || boc.length > 8000) {
      return res.status(400).json({ error: "Invalid TON BoC payload." });
    }
    try {
      const r = await fetch(`${base}/sendBoc`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ boc }),
      });
      const text = await r.text();
      res.setHeader("Content-Type", "application/json");
      return res.status(r.status).send(text);
    } catch {
      return res.status(502).json({ error: "Upstream Toncenter unreachable." });
    }
  }

  const mode = String(req.query?.mode || "balance").toLowerCase();
  const address = String(req.query?.address || "").trim();
  if (!TON_ADDR_RE.test(address)) {
    return res.status(400).json({ error: "Invalid TON address format." });
  }

  if (mode === "seqno") {
    try {
      const r = await fetch(`${base}/runGetMethod`, {
        method: "POST",
        headers: { "Content-Type": "application/json", Accept: "application/json" },
        body: JSON.stringify({ address, method: "seqno", stack: [] }),
      });
      if (!r.ok) return res.status(200).json({ seqno: 0, initialized: false });
      const data = await r.json();
      const result = data?.result;
      if (!data?.ok || !result || result.exit_code !== 0 || !Array.isArray(result.stack) || result.stack.length === 0) {
        return res.status(200).json({ seqno: 0, initialized: false });
      }
      const entry = result.stack[0];
      const rawVal = Array.isArray(entry) ? entry[1] : null;
      const seqno = rawVal ? Number.parseInt(String(rawVal), String(rawVal).startsWith("0x") ? 16 : 10) : 0;
      return res.status(200).json({
        seqno: Number.isFinite(seqno) && seqno >= 0 ? seqno : 0,
        initialized: true,
      });
    } catch {
      return res.status(200).json({ seqno: 0, initialized: false });
    }
  }

  if (mode === "tokens") {
    if (net !== "mainnet") {
      return res.status(200).json({ tokens: [] });
    }
    try {
      const r = await fetch(`${TONAPI_MAINNET}/accounts/${encodeURIComponent(address)}/jettons`, {
        headers: { Accept: "application/json" },
      });
      if (!r.ok) return res.status(200).json({ tokens: [] });
      const data = await r.json();
      const balances = Array.isArray(data?.balances) ? data.balances : [];
      const match = balances.find((b) => {
        const masterAddr = String(b?.jetton?.address || "").toLowerCase();
        return (
          masterAddr === OFFICIAL_USDT_MASTER_HEX.toLowerCase() ||
          String(b?.jetton?.address || "") === OFFICIAL_USDT_MASTER_FRIENDLY
        );
      });
      const tokens = match
        ? [
            {
              symbol: "USDT",
              name: "Tether USD",
              standard: "Jetton",
              decimals: 6,
              address: OFFICIAL_USDT_MASTER_FRIENDLY,
              jettonWalletAddress: String(match?.wallet_address?.address || ""),
              balance: formatJettonUnits(match?.balance || "0", 6),
              rawBalance: String(match?.balance || "0"),
            },
          ]
        : [
            {
              symbol: "USDT",
              name: "Tether USD",
              standard: "Jetton",
              decimals: 6,
              address: OFFICIAL_USDT_MASTER_FRIENDLY,
              jettonWalletAddress: "",
              balance: "0.000000",
              rawBalance: "0",
            },
          ];
      res.setHeader("Cache-Control", "s-maxage=15, stale-while-revalidate=30");
      return res.status(200).json({ tokens });
    } catch {
      return res.status(200).json({ tokens: [] });
    }
  }

  if (mode === "history") {
    try {
      const r = await fetch(`${base}/getTransactions?address=${encodeURIComponent(address)}&limit=10`, {
        headers: { Accept: "application/json" },
      });
      if (!r.ok) return res.status(200).json({ history: [] });
      const data = await r.json();
      const history = (data?.result || []).map((tx) => {
        const fullId = String(tx.transaction_id?.hash || "");
        return {
          id: `${fullId.slice(0, 12)}…`,
          fullId,
          status: "Confirmed",
          confirmed: true,
          time: tx.utime ? new Date(tx.utime * 1000).toLocaleString() : "—",
          fee: tx.fee ? `${(Number(tx.fee) / 1e9).toFixed(5)} TON` : "—",
        };
      });
      res.setHeader("Cache-Control", "s-maxage=15, stale-while-revalidate=30");
      return res.status(200).json({ history });
    } catch {
      return res.status(200).json({ history: [] });
    }
  }

  try {
    const r = await fetch(`${base}/getAddressBalance?address=${encodeURIComponent(address)}`, {
      headers: { Accept: "application/json" },
    });
    if (!r.ok) return res.status(r.status).json({ error: "Upstream TON API error." });
    const data = await r.json();
    const nano = BigInt(data?.result || "0");
    const whole = nano / 10n ** 9n;
    const frac = (nano % 10n ** 9n).toString().padStart(9, "0").slice(0, 6);
    res.setHeader("Cache-Control", "s-maxage=15, stale-while-revalidate=30");
    return res.status(200).json({ balance: `${whole}.${frac}`, network: net });
  } catch {
    return res.status(502).json({ error: "Upstream Toncenter unreachable." });
  }
}

