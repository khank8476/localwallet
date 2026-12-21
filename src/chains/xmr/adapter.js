import { fetchJson } from "../../core/http.js";
import { mnemonicToSeed } from "../../core/seed.js";
import { getXmrConfig } from "./config.js";
import { bip39SeedToXmrSeed32, deriveMoneroKeysFromSeed, deriveMoneroSubaddress } from "./keys.js";
import { formatPiconero, buildSubaddressSpendPubMap, scanDecodedTransactions, validateRestoreHeight } from "./sync.js";
import { prepareMoneroSignRequest, selectRingDecoys } from "./tx-prepare.js";
import {
  computeXmrKeyImagesWasm,
  ensureXmrWasmLoaded,
  signMoneroRingCtTx,
} from "./wasm-bridge.js";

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

    async fetchBlock(height) {
      return fetchJson(cfg.proxyBase, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ method: "get_block", params: { height } }),
      });
    },

    async checkKeyImagesSpent(keyImages) {
      return fetchJson(cfg.proxyBase, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ method: "is_key_image_spent", key_images: keyImages }),
      });
    },

    /**
     * Checks unspent-marked outputs against Monero daemon `is_key_image_spent`
     * (0 = unspent, 1 = spent in block, 2 = spent in mempool).
     * Private spend/view keys never leave the browser.
     */
    async reconcileSpentOutputs({ mnemonic, outputs = [] }) {
      const candidates = (outputs || []).filter((o) => !o.spent && o.txHash);
      if (candidates.length === 0) return outputs || [];

      try {
        await ensureXmrWasmLoaded();
      } catch {
        return outputs;
      }

      const missingHashes = [
        ...new Set(candidates.filter((o) => !o.asHex).map((o) => o.txHash)),
      ];
      const rawTxByHash = new Map();
      for (let i = 0; i < missingHashes.length; i += 25) {
        const txData = await this.fetchTransactions(missingHashes.slice(i, i + 25));
        for (const tx of txData?.txs || []) {
          if (tx?.tx_hash && tx?.as_hex) rawTxByHash.set(tx.tx_hash, tx.as_hex);
        }
      }

      const ready = candidates
        .map((o) => ({ out: o, raw_tx_hex: String(o.asHex || rawTxByHash.get(o.txHash) || "") }))
        .filter((x) => x.raw_tx_hex.length > 0);
      if (ready.length === 0) return outputs;

      const bip39Seed = await mnemonicToSeed(mnemonic);
      const xmrSeed = bip39SeedToXmrSeed32(bip39Seed, cfg.derivationPath, cfg.networkName);
      bip39Seed.fill(0);
      const keys = deriveMoneroKeysFromSeed(xmrSeed, cfg.networkName);
      xmrSeed.fill(0);
      const toHex = (b) => Array.from(b, (x) => x.toString(16).padStart(2, "0")).join("");

      let keyImages = [];
      try {
        const res = computeXmrKeyImagesWasm({
          spend_pub_hex: toHex(keys.spendPub),
          spend_key_hex: toHex(keys.spendSec),
          view_key_hex: toHex(keys.viewSec),
          items: ready.map(({ out, raw_tx_hex }) => ({
            raw_tx_hex,
            output_index: Number(out.outputIndex),
            global_output_index: Number(out.globalOutputIndex || 0),
            block_height: Number(out.blockHeight || 0),
          })),
        });
        keyImages = Array.isArray(res?.key_images) ? res.key_images : [];
      } catch {
        return outputs;
      } finally {
        keys.spendSec.fill(0);
        keys.viewSec.fill(0);
      }

      if (keyImages.length !== ready.length) return outputs;

      const spentKeySet = new Set();
      for (let i = 0; i < keyImages.length; i += 64) {
        const batch = keyImages.slice(i, i + 64);
        const statusResp = await this.checkKeyImagesSpent(batch);
        const statuses = Array.isArray(statusResp?.spent_status) ? statusResp.spent_status : [];
        for (let j = 0; j < statuses.length; j++) {
          if (Number(statuses[j]) !== 0) {
            const { out } = ready[i + j];
            spentKeySet.add(`${out.txHash}:${out.outputIndex}`);
          }
        }
      }

      if (spentKeySet.size === 0) return outputs;
      return outputs.map((o) =>
        spentKeySet.has(`${o.txHash}:${o.outputIndex}`)
          ? { ...o, spent: true, keyImageSpent: true }
          : o
      );
    },

    /**
     * Incrementally scans a bounded range of Monero blocks locally using the private
     * view key (which never leaves the browser) to detect incoming outputs & amounts.
     */
    async scanBlocks({ mnemonic, startHeight, maxBlocks = 15, onProgress }) {
      const info = await fetchJson(cfg.proxyBase, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ method: "get_info" }),
      });
      const tipHeight = Number(info?.result?.height || 0);
      if (!tipHeight) {
        throw new Error("Could not fetch Monero tip height.");
      }

      const latestMined = Math.max(0, tipHeight - 1);
      const start =
        startHeight !== null && startHeight !== undefined
          ? Math.min(validateRestoreHeight(startHeight, tipHeight), latestMined)
          : Math.max(0, latestMined - maxBlocks + 1);
      const end = Math.min(latestMined, start + maxBlocks - 1);

      const bip39Seed = await mnemonicToSeed(mnemonic);
      const xmrSeed = bip39SeedToXmrSeed32(bip39Seed, cfg.derivationPath, cfg.networkName);
      bip39Seed.fill(0);
      const keys = deriveMoneroKeysFromSeed(xmrSeed, cfg.networkName);
      xmrSeed.fill(0);

      const foundOutputs = [];
      const subaddrMap = buildSubaddressSpendPubMap(
        { viewSec: keys.viewSec, spendPub: keys.spendPub },
        20
      );
      let scannedCount = 0;

      try {
        for (let h = start; h <= end; h++) {
          onProgress?.({ current: h, start, end, tipHeight, found: foundOutputs.length });
          const blk = await this.fetchBlock(h);
          const txHashes = Array.isArray(blk?.result?.tx_hashes) ? blk.result.tx_hashes : [];
          if (txHashes.length > 0) {
            for (let i = 0; i < txHashes.length; i += 25) {
              const slice = txHashes.slice(i, i + 25);
              const txData = await this.fetchTransactions(slice);
              const txs = Array.isArray(txData?.txs) ? txData.txs : [];
              const hits = scanDecodedTransactions(txs, {
                viewSec: keys.viewSec,
                spendPub: keys.spendPub,
                subaddrMap,
              });
              foundOutputs.push(...hits);
            }
          }
          scannedCount += 1;
        }
      } finally {
        keys.spendSec.fill(0);
        keys.viewSec.fill(0);
      }

      const totalPico = foundOutputs.reduce((sum, o) => sum + BigInt(o.amountPico || 0), 0n);
      const history = foundOutputs.map((o) => {
        const subLabel =
          o.subaddress && o.subaddress.minor > 0 ? `Subaddr #${o.subaddress.minor}` : "Primary #0";
        return {
          id: `${o.txHash.slice(0, 10)}…${o.txHash.slice(-6)}`,
          fullId: o.txHash,
          dedupeKey: `${o.txHash}:in:${o.outputIndex}`,
          direction: "in",
          amount: `+${o.amountXmr} ${cfg.symbol}`,
          status: o.inPool
            ? `Pending · ${subLabel}`
            : `Confirmed (#${o.blockHeight}) · ${subLabel}`,
          confirmed: !o.inPool,
          time: o.timestamp ? new Date(o.timestamp * 1000).toLocaleString() : "—",
          fee: "—",
        };
      });

      return {
        startHeight: start,
        scannedToHeight: Math.max(start, end),
        tipHeight,
        scannedCount,
        balancePico: totalPico.toString(),
        balanceXmr: formatPiconero(totalPico),
        outputs: foundOutputs,
        history,
      };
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
        let latestHeight = 0;
        try {
          const info = await fetchJson(cfg.proxyBase, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ method: "get_info" }),
          });
          latestHeight = Math.max(0, Number(info?.result?.height || 0) - 1);
        } catch {
          // Non-fatal; WASM signer uses item block heights as fallback
        }

        const missingTxHashes = [
          ...new Set(
            scannedOutputs
              .filter((o) => !o.asHex && o.txHash)
              .map((o) => o.txHash)
          ),
        ];
        const rawTxByHash = new Map();
        if (missingTxHashes.length > 0) {
          for (let i = 0; i < missingTxHashes.length; i += 25) {
            const slice = missingTxHashes.slice(i, i + 25);
            const txData = await this.fetchTransactions(slice);
            for (const tx of txData?.txs || []) {
              if (tx?.tx_hash && tx?.as_hex) {
                rawTxByHash.set(tx.tx_hash, tx.as_hex);
              }
            }
          }
        }

        const inputsWithDecoys = [];
        for (const out of scannedOutputs) {
          if (latestHeight > 0 && out.blockHeight > 0) {
            const confs = latestHeight - out.blockHeight + 1;
            if (confs < 10) {
              throw new Error(
                `Input in block #${out.blockHeight} is still locked (${confs}/10 confirmations).`
              );
            }
          }
          const rawTxHex = String(out.asHex || rawTxByHash.get(out.txHash) || "");
          if (!rawTxHex) {
            throw new Error(
              `Missing raw transaction data for input ${out.txHash?.slice(0, 10) || "unknown"}. Re-scan blocks first.`
            );
          }

          let ring = null;
          let outs = null;
          const safeTotal = Math.max(
            Number(out.globalOutputIndex) + 1,
            Number(totalChainOutputs) || Number(out.globalOutputIndex) + 100
          );
          for (let attempt = 0; attempt < 5; attempt++) {
            const decoyUpper =
              attempt === 0 ? safeTotal : Math.max(Number(out.globalOutputIndex) + 1, safeTotal - attempt * 250);
            const candidateRing = selectRingDecoys(out.globalOutputIndex, decoyUpper);
            const decoyData = await this.fetchDecoyOutputs(candidateRing);
            const candidateOuts = Array.isArray(decoyData?.outs) ? decoyData.outs : [];
            if (candidateOuts.length !== candidateRing.length) {
              throw new Error(
                `Node returned ${candidateOuts.length} decoys for a ring of ${candidateRing.length}.`
              );
            }
            const hasLocked = candidateOuts.some((d) => d?.unlocked === false);
            if (!hasLocked) {
              ring = candidateRing;
              outs = candidateOuts;
              break;
            }
          }
          if (!ring || !outs) {
            throw new Error(
              "Could not assemble an unlocked 16-member decoy ring. Try again after a few blocks."
            );
          }

          inputsWithDecoys.push({
            raw_tx_hex: rawTxHex,
            output_index: Number(out.outputIndex),
            global_output_index: Number(out.globalOutputIndex),
            block_height: Number(out.blockHeight || 0),
            decoys: outs.map((d, i) => ({
              index: ring[i],
              key: d.key,
              mask: d.mask,
            })),
          });
        }
        const request = prepareMoneroSignRequest({
          network: cfg.networkName,
          spendPubHex: toHex(keys.spendPub),
          spendKeyHex: toHex(keys.spendSec),
          viewKeyHex: toHex(keys.viewSec),
          destination: cleanDest,
          amountStr,
          feePerByte,
          latestHeight,
          inputs: inputsWithDecoys,
        });
        return await signMoneroRingCtTx(request);
      } finally {
        keys.spendSec.fill(0);
        keys.viewSec.fill(0);
      }
    },

    async broadcastTx(txAsHex) {
      const resp = await fetchJson(cfg.proxyBase, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ method: "send_raw_transaction", tx_as_hex: txAsHex }),
      });
      if (resp?.status !== "OK") {
        const flags = [
          resp?.double_spend && "double_spend",
          resp?.fee_too_low && "fee_too_low",
          resp?.invalid_input && "invalid_input",
          resp?.invalid_output && "invalid_output",
          resp?.low_mixin && "low_mixin",
          resp?.overspend && "overspend",
          resp?.too_big && "too_big",
          resp?.not_relayed && "not_relayed",
          resp?.sanity_check_failed && "sanity_check_failed",
        ].filter(Boolean);
        const detail = resp?.reason || flags.join(", ") || resp?.status || "Rejected by Monero node";
        throw new Error(`Monero daemon rejected tx: ${detail}`);
      }
      return resp;
    },

    async getHistory() {
      return [];
    },
  };
}

export const xmrAdapter = createXmrAdapter();
