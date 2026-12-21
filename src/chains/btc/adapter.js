import { HDKey } from "@scure/bip32";
import * as btc from "@scure/btc-signer";
import { fetchJson } from "../../core/http.js";
import { mnemonicToSeed } from "../../core/seed.js";
import { getBtcConfig } from "./config.js";

/**
 * Validates a Bitcoin send amount in satoshis against negative/zero/NaN/dust attacks.
 * @param {number | bigint} sats
 * @param {number} [dustLimitSats]
 */
export function validateBtcSendAmount(sats, dustLimitSats = 546) {
  if (typeof sats !== "number" || !Number.isSafeInteger(sats) || sats <= 0) {
    throw new Error("Amount must be a positive integer number of satoshis.");
  }
  if (sats < dustLimitSats) {
    throw new Error(`Amount is below Bitcoin dust limit (${dustLimitSats} sats).`);
  }
  return sats;
}

/**
 * Parses a decimal coin string (e.g. "0.001" BTC or LTC) into exact integer
 * satoshis/litoshis using BigInt string math (zero floating-point rounding bugs).
 * @param {string} amountStr
 * @param {number} [dustLimitSats]
 * @param {string} [symbol]
 */
export function parseCoinsToSats(amountStr, dustLimitSats = 546, symbol = "BTC") {
  const clean = String(amountStr ?? "").trim();
  if (!/^\d+(\.\d{1,8})?$/.test(clean)) {
    throw new Error(`Enter a valid positive ${symbol} amount (up to 8 decimals).`);
  }
  const [whole, frac = ""] = clean.split(".");
  const satsBig = BigInt(whole) * 100_000_000n + BigInt(frac.padEnd(8, "0"));
  if (satsBig <= 0n) {
    throw new Error(`Amount must be greater than zero ${symbol}.`);
  }
  if (satsBig > BigInt(Number.MAX_SAFE_INTEGER)) {
    throw new Error(`Amount exceeds safe ${symbol} range.`);
  }
  const sats = Number(satsBig);
  if (sats < dustLimitSats) {
    throw new Error(
      `Amount is below ${symbol} dust limit (${(dustLimitSats / 1e8).toFixed(8)} ${symbol}).`
    );
  }
  return sats;
}

/**
 * Validates a Bitcoin address and blocks accidental cross-network sends
 * (e.g. sending a `tb1q...` testnet address inside production mainnet).
 * @param {string} address
 * @param {"mainnet" | "testnet"} [networkName]
 */
export function validateBtcAddress(address, networkName = "mainnet") {
  if (typeof address !== "string" || address.trim().length < 14) {
    throw new Error("Invalid Bitcoin address.");
  }
  const clean = address.trim();
  const network = networkName === "mainnet" ? btc.NETWORK : btc.TEST_NETWORK;

  try {
    btc.Address(network).decode(clean);
    return clean;
  } catch {
    throw new Error(`Invalid Bitcoin address for ${networkName}.`);
  }
}

/**
 * Factory creating a Bitcoin adapter bound to either `staging` (testnet) or
 * `production` (mainnet) so staging can never touch real funds.
 * @param {"staging" | "production"} [env]
 */
export function createBtcAdapter(env) {
  const cfg = getBtcConfig(env);
  const network = cfg.networkName === "mainnet" ? btc.NETWORK : btc.TEST_NETWORK;

  return {
    ...cfg,

    /**
     * Derives the real BIP-84 Native SegWit P2WPKH address (`bc1q...` or `tb1q...`).
     * @param {string} mnemonic
     */
    async derivePreviewAddress(mnemonic) {
      const seed = await mnemonicToSeed(mnemonic);
      try {
        const hd = HDKey.fromMasterSeed(seed).derive(cfg.derivationPath);
        if (!hd.publicKey) {
          throw new Error("Failed to derive Bitcoin public key.");
        }
        return btc.p2wpkh(hd.publicKey, network).address;
      } finally {
        seed.fill(0);
      }
    },

    async fetchBalance(address) {
      try {
        const data = await fetchJson(
          `${cfg.proxyBase}&path=${encodeURIComponent(`/address/${address}`)}`
        );
        const funded = data?.chain_stats?.funded_txo_sum ?? 0;
        const spent = data?.chain_stats?.spent_txo_sum ?? 0;
        const confirmedSats = Math.max(0, funded - spent);
        const mempoolDelta =
          (data?.mempool_stats?.funded_txo_sum ?? 0) -
          (data?.mempool_stats?.spent_txo_sum ?? 0);
        const totalSats = Math.max(0, confirmedSats + mempoolDelta);
        const pendingNote =
          mempoolDelta !== 0
            ? ` · ${mempoolDelta > 0 ? "+" : ""}${mempoolDelta.toLocaleString()} sats pending`
            : "";
        return {
          balance: (totalSats / 1e8).toFixed(8),
          unit: cfg.symbol,
          confirmed: `${confirmedSats.toLocaleString()} sats confirmed${pendingNote} (${cfg.networkName})`,
          source: `Mempool ${cfg.networkName} proxy`,
        };
      } catch {
        return {
          balance: "0.00000000",
          unit: cfg.symbol,
          confirmed: `Offline (${cfg.networkName})`,
          source: "Local derivation ready",
        };
      }
    },

    async estimateFee() {
      try {
        const fees = await fetchJson(
          `${cfg.proxyBase}&path=${encodeURIComponent("/v1/fees/recommended")}`
        );
        return {
          low: `${fees.hourFee} sat/vB`,
          normal: `${fees.halfHourFee} sat/vB`,
          priority: `${fees.fastestFee} sat/vB`,
          source: `Live ${cfg.networkName} fees`,
        };
      } catch {
        return {
          low: "—",
          normal: "—",
          priority: "—",
          source: "Connect /api/btc proxy",
        };
      }
    },

    async fetchUtxos(address) {
      return fetchJson(`${cfg.proxyBase}&path=${encodeURIComponent(`/address/${address}/utxo`)}`);
    },

    async broadcastTx(hex) {
      const res = await fetch(`${cfg.proxyBase}&path=${encodeURIComponent("/tx")}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ hex }),
      });
      const text = await res.text();
      if (!res.ok) {
        throw new Error(text || `Broadcast failed (HTTP ${res.status})`);
      }
      return text.trim(); // txid
    },

    async getHistory(address) {
      if (!address) return [];
      try {
        const txs = await fetchJson(
          `${cfg.proxyBase}&path=${encodeURIComponent(`/address/${address}/txs`)}`
        );
        if (!Array.isArray(txs)) return null;
        return txs.slice(0, 15).map((tx) => {
          const received = (tx.vout || []).reduce(
            (sum, out) => sum + (out?.scriptpubkey_address === address ? Number(out.value || 0) : 0),
            0
          );
          const sent = (tx.vin || []).reduce(
            (sum, inp) =>
              sum + (inp?.prevout?.scriptpubkey_address === address ? Number(inp.prevout.value || 0) : 0),
            0
          );
          const netSats = received - sent;
          const confirmed = Boolean(tx.status?.confirmed);
          const blockHeight = tx.status?.block_height;
          const time = tx.status?.block_time
            ? new Date(tx.status.block_time * 1000).toLocaleString()
            : "Unconfirmed (in mempool)";
          return {
            id: `${String(tx.txid || "").slice(0, 10)}…${String(tx.txid || "").slice(-6)}`,
            fullId: String(tx.txid || ""),
            amount: `${netSats >= 0 ? "+" : ""}${(netSats / 1e8).toFixed(8)} ${cfg.symbol}`,
            direction: netSats >= 0 ? "in" : "out",
            status: confirmed ? `Confirmed (#${blockHeight})` : "Pending (mempool)",
            confirmed,
            time,
            fee: typeof tx.fee === "number" ? `${tx.fee.toLocaleString()} sats` : "—",
          };
        });
      } catch {
        return null; // Signal transient failure so UI keeps last good rows
      }
    },
  };
}

export const btcAdapter = createBtcAdapter();
