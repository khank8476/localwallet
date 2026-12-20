/**
 * Legacy UTXO (P2PKH) transaction builder & local signer for Dogecoin (`DOGE`) and Dash (`DASH`).
 * Uses `@scure/btc-signer` with required `nonWitnessUtxo` previous-tx bytes for safety.
 * (BCH requires SIGHASH_FORKID 0x41 and is intentionally gated until added.)
 */
import { HDKey } from "@scure/bip32";
import * as btc from "@scure/btc-signer";
import { mnemonicToSeed } from "../../core/seed.js";
import { validateBtcSendAmount } from "../btc/adapter.js";
import { validateP2pkhAddress } from "./networks.js";

const LEGACY_BASE_BYTES = 10;
const LEGACY_INPUT_BYTES = 148;
const LEGACY_OUTPUT_BYTES = 34;

export function estimateLegacyP2pkhFeeSats(inputCount, outputCount, feeRateSatVb) {
  const bytes =
    LEGACY_BASE_BYTES +
    inputCount * LEGACY_INPUT_BYTES +
    outputCount * LEGACY_OUTPUT_BYTES;
  return Math.ceil(bytes * feeRateSatVb);
}

function hexToBytes(hex) {
  const clean = String(hex ?? "").trim().replace(/^0x/, "");
  if (!/^[0-9a-fA-F]+$/.test(clean) || clean.length % 2 !== 0) {
    throw new Error("Invalid hex string in nonWitnessUtxo.");
  }
  const out = new Uint8Array(clean.length / 2);
  for (let i = 0; i < out.length; i++) {
    out[i] = Number.parseInt(clean.slice(i * 2, i * 2 + 2), 16);
  }
  return out;
}

/**
 * Builds and signs a legacy P2PKH transaction locally.
 * Each UTXO must include `nonWitnessUtxoHex` (full raw previous transaction hex).
 */
export async function buildAndSignLegacyTx({
  coinId,
  mnemonic,
  derivationPath,
  networkParams,
  utxos,
  toAddress,
  amountSats,
  feeRateSatVb,
  dustLimitSats = 1000,
}) {
  if (coinId === "bch") {
    throw new Error("BCH requires SIGHASH_FORKID signing (not yet enabled).");
  }
  const cleanTo = validateP2pkhAddress(toAddress, networkParams, `${coinId.toUpperCase()} address`);
  const targetSats = validateBtcSendAmount(amountSats, dustLimitSats);

  if (!Number.isFinite(feeRateSatVb) || feeRateSatVb <= 0 || feeRateSatVb > 10_000) {
    throw new Error("Invalid legacy fee rate.");
  }
  if (!Array.isArray(utxos) || utxos.length === 0) {
    throw new Error("No spendable UTXOs available.");
  }

  const sorted = [...utxos]
    .filter((u) => Number.isSafeInteger(u.value) && u.value > 0)
    .sort((a, b) => b.value - a.value);

  const selected = [];
  let totalIn = 0;
  let feeSats = 0;
  let changeSats = 0;

  for (const u of sorted) {
    if (!u.nonWitnessUtxoHex) {
      throw new Error("Legacy P2PKH signing requires full nonWitnessUtxoHex for every input.");
    }
    selected.push(u);
    totalIn += u.value;

    const feeWithChange = estimateLegacyP2pkhFeeSats(selected.length, 2, feeRateSatVb);
    if (totalIn >= targetSats + feeWithChange + dustLimitSats) {
      feeSats = feeWithChange;
      changeSats = totalIn - targetSats - feeSats;
      break;
    }

    const feeNoChange = estimateLegacyP2pkhFeeSats(selected.length, 1, feeRateSatVb);
    if (totalIn >= targetSats + feeNoChange) {
      feeSats = totalIn - targetSats;
      changeSats = 0;
      break;
    }
  }

  if (feeSats === 0) {
    throw new Error("Insufficient balance to cover amount and network fee.");
  }

  const seed = await mnemonicToSeed(mnemonic);
  let privKey = null;

  try {
    const hd = HDKey.fromMasterSeed(seed).derive(derivationPath);
    if (!hd.privateKey || !hd.publicKey) {
      throw new Error("Failed to derive legacy signing key.");
    }
    privKey = hd.privateKey;
    const p2pkh = btc.p2pkh(hd.publicKey, networkParams);

    const tx = new btc.Transaction({ allowLegacyWitnessUtxo: false });
    for (const u of selected) {
      tx.addInput({
        txid: u.txid,
        index: u.vout,
        nonWitnessUtxo: hexToBytes(u.nonWitnessUtxoHex),
      });
    }

    tx.addOutputAddress(cleanTo, BigInt(targetSats), networkParams);
    if (changeSats >= dustLimitSats) {
      tx.addOutputAddress(p2pkh.address, BigInt(changeSats), networkParams);
    }

    tx.sign(privKey);
    tx.finalize();

    return {
      txid: tx.id,
      hex: tx.hex,
      feeSats,
      changeSats,
      inputsUsed: selected.length,
    };
  } finally {
    seed.fill(0);
    if (privKey) privKey.fill(0);
  }
}

