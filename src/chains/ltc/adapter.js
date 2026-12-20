import { HDKey } from "@scure/bip32";
import * as btc from "@scure/btc-signer";
import { fetchJson } from "../../core/http.js";
import { mnemonicToSeed } from "../../core/seed.js";
import { buildAndSignUtxoTx } from "../btc/tx.js";
import { getLtcConfig, LTC_MAINNET, LTC_TESTNET } from "./config.js";

/**
 * Validates a Litecoin address (`ltc1q...` mainnet or `tltc1q...` testnet).
 * @param {string} address
 * @param {"mainnet" | "testnet"} [networkName]
 */
export function validateLtcAddress(address, networkName = "mainnet") {
  if (typeof address !== "string" || address.trim().length < 14) {
    throw new Error("Invalid Litecoin address.");
  }
  const clean = address.trim();
  const network = networkName === "mainnet" ? LTC_MAINNET : LTC_TESTNET;
  try {
    btc.Address(network).decode(clean);
    return clean;
  } catch {
    throw new Error(`Invalid Litecoin address for ${networkName}.`);
  }
}

export function createLtcAdapter(env) {
  const cfg = getLtcConfig(env);
  const network = cfg.networkName === "mainnet" ? LTC_MAINNET : LTC_TESTNET;

  return {
    ...cfg,

    async derivePreviewAddress(mnemonic) {
      const seed = await mnemonicToSeed(mnemonic);
      try {
        const hd = HDKey.fromMasterSeed(seed).derive(cfg.derivationPath);
        if (!hd.publicKey) {
          throw new Error("Failed to derive Litecoin public key.");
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
        const litoshis = Math.max(0, funded - spent);
        return {
          balance: (litoshis / 1e8).toFixed(8),
          unit: cfg.symbol,
          confirmed: `${litoshis.toLocaleString()} litoshis (${cfg.networkName})`,
          source: `Litecoin Space ${cfg.networkName} proxy`,
        };
      } catch {
        return {
          balance: "0.00000000",
          unit: cfg.symbol,
          confirmed: `Offline (${cfg.networkName})`,
          source: "Local derivation",
        };
      }
    },

    async estimateFee() {
      try {
        const fees = await fetchJson(
          `${cfg.proxyBase}&path=${encodeURIComponent("/v1/fees/recommended")}`
        );
        return {
          low: `${fees.hourFee} lit/vB`,
          normal: `${fees.halfHourFee} lit/vB`,
          priority: `${fees.fastestFee} lit/vB`,
          source: `Live ${cfg.networkName} fees`,
        };
      } catch {
        return {
          low: "—",
          normal: "—",
          priority: "—",
          source: "Offline",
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
      return text.trim();
    },

    async buildSignedTx({ mnemonic, utxos, toAddress, amountSats, feeRateSatVb }) {
      const cleanTo = validateLtcAddress(toAddress, cfg.networkName);
      return buildAndSignUtxoTx({
        mnemonic,
        derivationPath: cfg.derivationPath,
        network,
        utxos,
        toAddress: cleanTo,
        amountSats,
        feeRateSatVb,
        dustLimitSats: cfg.dustLimitSats,
      });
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
          fee: typeof tx.fee === "number" ? `${tx.fee} litoshis` : "—",
        }));
      } catch {
        return [];
      }
    },
  };
}

export const ltcAdapter = createLtcAdapter();
