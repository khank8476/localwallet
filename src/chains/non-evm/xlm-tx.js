/**
 * Minimal canonical Stellar (`XLM`) XDR `Payment` TransactionEnvelope builder & Ed25519 signer.
 * Uses only already-installed audited `@noble/curves` & `@noble/hashes` & `@scure/base`.
 */
import { ed25519 } from "@noble/curves/ed25519.js";
import { sha256 } from "@noble/hashes/sha2.js";
import { base32 } from "@scure/base";
import { mnemonicToSeed } from "../../core/seed.js";
import { deriveSlip10Ed25519, validateNonEvmAddress } from "./networks.js";

const NETWORK_PASSPHRASES = {
  mainnet: "Public Global Stellar Network ; September 2015",
  testnet: "Test SDF Network ; September 2015",
};

function concatBytes(...arrays) {
  const total = arrays.reduce((s, a) => s + a.length, 0);
  const out = new Uint8Array(total);
  let off = 0;
  for (const a of arrays) {
    out.set(a, off);
    off += a.length;
  }
  return out;
}

function u32BE(n) {
  const b = new Uint8Array(4);
  new DataView(b.buffer).setUint32(0, n >>> 0, false);
  return b;
}

function i64BE(n) {
  const b = new Uint8Array(8);
  new DataView(b.buffer).setBigInt64(0, BigInt(n), false);
  return b;
}

function decodeStellarPubKey(address) {
  const clean = validateNonEvmAddress("xlm", address);
  const padded = clean.padEnd(Math.ceil(clean.length / 8) * 8, "=");
  const decoded = base32.decode(padded);
  if (decoded.length !== 35 || decoded[0] !== 0x30) {
    throw new Error("Invalid Stellar StrKey payload.");
  }
  return decoded.slice(1, 33);
}

function encodeMuxedEd25519(pub32) {
  return concatBytes(u32BE(0), pub32); // KEY_TYPE_ED25519 (0)
}

function bytesToBase64(bytes) {
  let bin = "";
  for (let i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i]);
  return btoa(bin);
}

/**
 * Builds and signs a real Stellar native `XLM` Payment TransactionEnvelope (XDR base64).
 */
export async function buildAndSignXlmPayment({
  mnemonic,
  toAddress,
  stroops,
  sequence,
  feeStroops = 100,
  networkName = "mainnet",
}) {
  const destPub = decodeStellarPubKey(toAddress);
  if (typeof stroops !== "bigint" || stroops <= 0n) {
    throw new Error("Stellar amount must be positive stroops.");
  }
  const passphrase = NETWORK_PASSPHRASES[networkName] || NETWORK_PASSPHRASES.mainnet;
  const networkId = sha256(new TextEncoder().encode(passphrase));

  const seed = await mnemonicToSeed(mnemonic);
  let privKey = null;

  try {
    const keys = deriveSlip10Ed25519(seed, [44, 148, 0]);
    privKey = keys.privateKey;
    const srcPub = keys.publicKey;

    // Payment operation: [sourceAccount=none(0), opType=PAYMENT(1), dest, asset=NATIVE(0), amount(i64)]
    const paymentOp = concatBytes(
      u32BE(0), // no op source override
      u32BE(1), // OperationType::PAYMENT
      encodeMuxedEd25519(destPub),
      u32BE(0), // ASSET_TYPE_NATIVE
      i64BE(stroops)
    );

    // Transaction v1 body
    const txBody = concatBytes(
      encodeMuxedEd25519(srcPub),
      u32BE(feeStroops),
      i64BE(BigInt(sequence) + 1n),
      u32BE(0), // preconditions: PRECOND_NONE
      u32BE(0), // memo: MEMO_NONE
      u32BE(1), // 1 operation
      paymentOp,
      u32BE(0) // ext: 0
    );

    // Signature base: SHA-256(networkId || ENVELOPE_TYPE_TX(2) || txBody)
    const txHash = sha256(concatBytes(networkId, u32BE(2), txBody));
    const sig = ed25519.sign(txHash, privKey);
    const hint = srcPub.slice(28, 32);

    // TransactionEnvelope (ENVELOPE_TYPE_TX = 2)
    const envelopeXdr = concatBytes(
      u32BE(2),
      txBody,
      u32BE(1), // 1 signature
      hint,
      u32BE(sig.length),
      sig
    );

    return {
      txHash: [...txHash].map((b) => b.toString(16).padStart(2, "0")).join(""),
      xdrBase64: bytesToBase64(envelopeXdr),
      signature: sig,
      publicKey: srcPub,
      hashBytes: txHash,
    };
  } finally {
    seed.fill(0);
    if (privKey) privKey.fill(0);
  }
}

