/**
 * Shared client-side P2WPKH (BIP-84) UTXO selection, PSBT construction & local signing.
 * Reused cleanly by both Bitcoin (`BTC`) and Litecoin (`LTC`) (DRY & KISS).
 * Private keys never leave memory and are wiped immediately in `finally`.
 */
import { HDKey } from "@scure/bip32";
import * as btc from "@scure/btc-signer";
import { mnemonicToSeed } from "../../core/seed.js";
import { validateBtcAddress, validateBtcSendAmount } from "./adapter.js";

const DEFAULT_DUST_SATS = 546;
const BASE_VBYTES = 11;
const INPUT_VBYTES = 68;
const OUTPUT_VBYTES = 31;

export function estimateP2wpkhFeeSats(inputCount, outputCount, feeRateSatVb) {
  const vbytes = BASE_VBYTES + inputCount * INPUT_VBYTES + outputCount * OUTPUT_VBYTES;
  return Math.ceil(vbytes * feeRateSatVb);
}

/**
 * Generic BIP-84 P2WPKH transaction builder & signer for any Bitcoin-like network params.
 */
export async function buildAndSignUtxoTx({
  mnemonic,
  derivationPath,
  network,
  utxos,
  toAddress,
  amountSats,
  feeRateSatVb,
  dustLimitSats = DEFAULT_DUST_SATS,
}) {
  const targetSats = validateBtcSendAmount(amountSats, dustLimitSats);

  if (!Number.isFinite(feeRateSatVb) || feeRateSatVb <= 0 || feeRateSatVb > 5000) {
    throw new Error("Invalid fee rate (must be between 1 and 5000 sat/vB).");
  }
  if (!Array.isArray(utxos) || utxos.length === 0) {
    throw new Error("No spendable UTXOs available.");
  }

  // Verify destination matches network params before touching any private key
  try {
    btc.Address(network).decode(toAddress.trim());
  } catch {
    throw new Error("Destination address does not match selected network.");
  }

  const sorted = [...utxos]
    .filter((u) => Number.isSafeInteger(u.value) && u.value > 0)
    .sort((a, b) => b.value - a.value);

  const selected = [];
  let totalIn = 0;
  let feeSats = 0;
  let changeSats = 0;

  for (const u of sorted) {
    selected.push(u);
    totalIn += u.value;

    const feeWithChange = estimateP2wpkhFeeSats(selected.length, 2, feeRateSatVb);
    if (totalIn >= targetSats + feeWithChange + dustLimitSats) {
      feeSats = feeWithChange;
      changeSats = totalIn - targetSats - feeSats;
      break;
    }

    const feeNoChange = estimateP2wpkhFeeSats(selected.length, 1, feeRateSatVb);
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
      throw new Error("Failed to derive signing key.");
    }
    privKey = hd.privateKey;
    const p2wpkh = btc.p2wpkh(hd.publicKey, network);

    const tx = new btc.Transaction();
    for (const u of selected) {
      tx.addInput({
        txid: u.txid,
        index: u.vout,
        witnessUtxo: {
          script: p2wpkh.script,
          amount: BigInt(u.value),
        },
      });
    }

    tx.addOutputAddress(toAddress.trim(), BigInt(targetSats), network);
    if (changeSats >= dustLimitSats) {
      tx.addOutputAddress(p2wpkh.address, BigInt(changeSats), network);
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

/**
 * Bitcoin convenience wrapper (preserves existing API & validation).
 */
export async function buildAndSignBtcTx({
  mnemonic,
  derivationPath,
  networkName,
  utxos,
  toAddress,
  amountSats,
  feeRateSatVb,
}) {
  const cleanTo = validateBtcAddress(toAddress, networkName);
  const network = networkName === "mainnet" ? btc.NETWORK : btc.TEST_NETWORK;
  return buildAndSignUtxoTx({
    mnemonic,
    derivationPath,
    network,
    utxos,
    toAddress: cleanTo,
    amountSats,
    feeRateSatVb,
    dustLimitSats: DEFAULT_DUST_SATS,
  });
}
