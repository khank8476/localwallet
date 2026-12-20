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
        const sats = Math.max(0, funded - spent);
        return {
          balance: (sats / 1e8).toFixed(8),
          unit: cfg.symbol,
          confirmed: `${sats.toLocaleString()} sats (${cfg.networkName})`,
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
        if (!Array.isArray(txs)) return [];
        return txs.slice(0, 10).map((tx) => ({
          id: String(tx.txid || "").slice(0, 12) + "…",
          status: tx.status?.confirmed ? `Confirmed (#${tx.status.block_height})` : "Pending",
          fee: typeof tx.fee === "number" ? `${tx.fee} sats` : "—",
        }));
      } catch {
        return [];
      }
    },
  };
}

export const btcAdapter = createBtcAdapter();
