import { fetchJson } from "../../core/http.js";
import { mnemonicToSeed } from "../../core/seed.js";
import { getXmrConfig } from "./config.js";
import { bip39SeedToXmrSeed32, deriveMoneroKeysFromSeed, deriveMoneroSubaddress } from "./keys.js";
import { prepareMoneroSignRequest, selectRingDecoys } from "./tx-prepare.js";
import { signMoneroRingCtTx } from "./wasm-bridge.js";

// Monero Base58 alphabet excludes 0, O, I, l
const XMR_BASE58_RE = /^[1-9A-HJ-NP-Za-km-z]+$/;

/**
 * Validates Monero address format and blocks cross-network mixups
 * (`stagenet` 5/7 vs `mainnet` 4/8).
 * @param {string} address
 * @param {"mainnet" | "stagenet"} [networkName]
 */
export function validateXmrAddress(address, networkName = "mainnet") {
  if (typeof address !== "string") {
    throw new Error("Invalid Monero address.");
  }
  const clean = address.trim();
  const len = clean.length;
  if (len !== 95 && len !== 106) {
    throw new Error("Invalid Monero address length (expected 95 or 106 chars).");
  }
  if (!XMR_BASE58_RE.test(clean)) {
    throw new Error("Monero address contains invalid Base58 characters.");
  }

  const prefix = clean[0];
  if (networkName === "mainnet") {
    const validMainnet = (len === 95 && (prefix === "4" || prefix === "8")) || (len === 106 && prefix === "4");
    if (!validMainnet) {
      throw new Error("Invalid Monero mainnet address prefix (expected 4 or 8).");
    }
  } else {
    const validStagenet = (len === 95 && (prefix === "5" || prefix === "7")) || (len === 106 && prefix === "5");
    if (!validStagenet) {
      throw new Error("Invalid Monero stagenet address prefix (expected 5 or 7).");
    }
  }

  return clean;
}

/**
 * Factory creating a Monero adapter bound to `staging` (stagenet) or
 * `production` (mainnet).
 *
 * NOTE: Full Ed25519 public spend/view key & RingCT signing will plug in
 * `monero-oxide` WASM (tracked in ROADMAP.md).
 * @param {"staging" | "production"} [env]
 */
export function createXmrAdapter(env) {
  const cfg = getXmrConfig(env);

  return {
    ...cfg,

    /**
     * Derives a REAL 95-character Monero Ed25519 standard address
     * (`4...` on mainnet, `5...` on stagenet) from the BIP-39 seed.
     * Private keys are wiped immediately after deriving the public address.
     * @param {string} mnemonic
     */
    async derivePreviewAddress(mnemonic) {
      return this.deriveSubaddress(mnemonic, 0, 0);
    },

    /**
     * Derives a real Monero address or subaddress `(major, minor)`.
     * Secret keys are wiped immediately after derivation.
     * @param {string} mnemonic
     * @param {number} [major]
     * @param {number} [minor]
     */
    async deriveSubaddress(mnemonic, major = 0, minor = 0) {
      const bip39Seed = await mnemonicToSeed(mnemonic);
      const xmrSeed = bip39SeedToXmrSeed32(bip39Seed, cfg.derivationPath, cfg.networkName);
      bip39Seed.fill(0);
      const keys = deriveMoneroKeysFromSeed(xmrSeed, cfg.networkName);
      xmrSeed.fill(0);
      try {
        return deriveMoneroSubaddress(keys, major, minor, cfg.networkName);
      } finally {
        keys.spendSec.fill(0);
        keys.viewSec.fill(0);
      }
    },

    async fetchBalance() {
      try {
        const info = await fetchJson(cfg.proxyBase, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ jsonrpc: "2.0", id: "0", method: "get_info" }),
        });
        const height = info?.result?.height ?? "—";
        return {
          balance: "0.000000000000",
          unit: cfg.symbol,
          confirmed: `Network tip #${height} (${cfg.networkName})`,
          source: "Monero RPC proxy",
        };
      } catch {
        return {
          balance: "0.000000000000",
          unit: cfg.symbol,
          confirmed: `Keys stay local (${cfg.networkName})`,
          source: "Offline",
        };
      }
    },

    async estimateFee() {
      try {
        const data = await fetchJson(cfg.proxyBase, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ jsonrpc: "2.0", id: "0", method: "get_fee_estimate" }),
        });
        const fee = data?.result?.fee;
        return {
          low: fee ? `${fee} piconero/B` : "—",
          normal: fee ? `${fee} piconero/B` : "—",
          priority: fee ? `${fee * 4} piconero/B` : "—",
          source: "Live Monero RPC proxy",
        };
      } catch {
        return {
          low: "—",
          normal: "—",
          priority: "—",
          source: "Connect /api/xmr proxy",
        };
      }
    },

    async fetchDecoyOutputs(outputIndices) {
      const outputs = outputIndices.map((index) => ({ amount: 0, index }));
      return fetchJson(cfg.proxyBase, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ method: "get_outs", outputs }),
      });
    },

    async fetchTransactions(txHashes) {
      return fetchJson(cfg.proxyBase, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ method: "get_transactions", txs_hashes: txHashes }),
      });
    },

    async fetchBlockHeaders(startHeight, endHeight) {
      return fetchJson(cfg.proxyBase, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          method: "get_block_headers_range",
          params: { start_height: startHeight, end_height: endHeight },
        }),
      });
    },

    async prepareAndSignTx({
      mnemonic,
      destination,
      amountStr,
      feePerByte = 20000,
      scannedOutputs = [],
      totalChainOutputs = 0,
    }) {
      const cleanDest = validateXmrAddress(destination, cfg.networkName);
      const bip39Seed = await mnemonicToSeed(mnemonic);
      const xmrSeed = bip39SeedToXmrSeed32(bip39Seed, cfg.derivationPath, cfg.networkName);
      bip39Seed.fill(0);
      const keys = deriveMoneroKeysFromSeed(xmrSeed, cfg.networkName);
      xmrSeed.fill(0);

      const toHex = (b) => Array.from(b, (x) => x.toString(16).padStart(2, "0")).join("");
      try {
        const inputsWithDecoys = [];
        for (const out of scannedOutputs) {
          const ring = selectRingDecoys(out.globalOutputIndex, totalChainOutputs);
          const decoyData = await this.fetchDecoyOutputs(ring);
          inputsWithDecoys.push({ ...out, ringIndices: ring, decoys: decoyData?.outs || [] });
        }
        const request = prepareMoneroSignRequest({
          network: cfg.networkName,
          spendPubHex: toHex(keys.spendPub),
          spendKeyHex: toHex(keys.spendSec),
          viewKeyHex: toHex(keys.viewSec),
          destination: cleanDest,
          amountStr,
          feePerByte,
          inputs: inputsWithDecoys,
        });
        return await signMoneroRingCtTx(request);
      } finally {
        keys.spendSec.fill(0);
        keys.viewSec.fill(0);
      }
    },

    async broadcastTx(txAsHex) {
      return fetchJson(cfg.proxyBase, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ method: "send_raw_transaction", tx_as_hex: txAsHex }),
      });
    },

    async getHistory() {
      return [];
    },
  };
}

export const xmrAdapter = createXmrAdapter();
