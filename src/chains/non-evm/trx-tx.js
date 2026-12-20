/**
 * Local Tron (`TRX` & `TRC-20`) transaction signer & ABI parameter encoder.
 * Never trusts an unverified txID: checks `sha256(raw_data_hex) === txID` before signing.
 */
import { secp256k1 } from "@noble/curves/secp256k1.js";
import { sha256 } from "@noble/hashes/sha2.js";
import { createBase58check } from "@scure/base";
import { HDKey } from "@scure/bip32";
import { mnemonicToSeed } from "../../core/seed.js";
import { validateNonEvmAddress } from "./networks.js";

const base58check = createBase58check(sha256);

function hexToBytes(hex) {
  const clean = String(hex ?? "").trim().replace(/^0x/, "");
  if (!/^[0-9a-fA-F]+$/.test(clean) || clean.length % 2 !== 0) {
    throw new Error("Invalid hex string.");
  }
  const out = new Uint8Array(clean.length / 2);
  for (let i = 0; i < out.length; i++) out[i] = Number.parseInt(clean.slice(i * 2, i * 2 + 2), 16);
  return out;
}

function bytesToHex(bytes) {
  return [...bytes].map((b) => b.toString(16).padStart(2, "0")).join("");
}

/**
 * Encodes TRC-20 `transfer(address,uint256)` parameter string (128 hex chars).
 */
export function encodeTrc20TransferParam(toTronAddress, rawAmount) {
  const clean = validateNonEvmAddress("trx", toTronAddress);
  if (typeof rawAmount !== "bigint" || rawAmount <= 0n) {
    throw new Error("TRC-20 amount must be positive integer units.");
  }
  const addr21 = base58check.decode(clean); // 0x41 + 20 bytes
  const addr20Hex = bytesToHex(addr21.slice(1)).padStart(64, "0");
  const amtHex = rawAmount.toString(16).padStart(64, "0");
  return `${addr20Hex}${amtHex}`;
}

/**
 * Verifies `sha256(raw_data_hex) === txID` and signs locally with secp256k1.
 * Returns the Tron-compatible signed transaction object with 65-byte `r+s+v` signature.
 */
export async function signTronTransaction(mnemonic, unsignedTx) {
  const txID = String(unsignedTx?.txID ?? "").toLowerCase();
  const rawHex = String(unsignedTx?.raw_data_hex ?? "");
  if (!/^[0-9a-f]{64}$/.test(txID) || !rawHex) {
    throw new Error("Invalid unsigned Tron transaction.");
  }

  const computedHash = bytesToHex(sha256(hexToBytes(rawHex)));
  if (computedHash !== txID) {
    throw new Error("Tron txID mismatch against raw_data_hex (possible tampering).");
  }

  const seed = await mnemonicToSeed(mnemonic);
  let privKey = null;

  try {
    const hd = HDKey.fromMasterSeed(seed).derive("m/44'/195'/0'/0/0");
    if (!hd.privateKey) throw new Error("Failed to derive Tron signing key.");
    privKey = hd.privateKey;

    const sig = secp256k1.sign(hexToBytes(txID), privKey, {
      prehash: false,
      format: "recovered",
    });
    // Tron expects r(32B) || s(32B) || v(1B: 0x00 or 0x01)
    const tronSig = bytesToHex(sig.slice(1, 65)) + sig[0].toString(16).padStart(2, "0");

    return {
      ...unsignedTx,
      signature: [tronSig],
    };
  } finally {
    seed.fill(0);
    if (privKey) privKey.fill(0);
  }
}

