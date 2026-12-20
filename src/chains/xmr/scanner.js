/**
 * Real Monero View-Tag & Stealth-Address Output Scanner.
 * Uses only already-installed audited `@noble/curves` & `@noble/hashes` (zero new deps).
 *
 * Implements the exact CryptoNote / Monero output-detection math:
 *   1. D = 8 * a * R                       (shared secret with cofactor 8)
 *   2. view_tag = keccak256("view_tag" || D || varint(i))[0]
 *   3. Hs = scalar_reduce(keccak256(D || varint(i)))
 *   4. P' = Hs * G + B                     (matches on-chain output key P iff owned)
 *
 * Your private view key `a` never leaves your device.
 */
import { ed25519 } from "@noble/curves/ed25519.js";
import { keccak_256 } from "@noble/hashes/sha3.js";

const ED25519_L =
  7237005577332262213973186563042994240857116359379907606001950938285454250989n;
const VIEW_TAG_DOMAIN = new TextEncoder().encode("view_tag");

function bytesToBigIntLE(bytes) {
  let result = 0n;
  for (let i = bytes.length - 1; i >= 0; i--) {
    result = (result << 8n) | BigInt(bytes[i]);
  }
  return result;
}

function encodeVarint(n) {
  if (!Number.isSafeInteger(n) || n < 0) {
    throw new Error("Output index must be a non-negative integer.");
  }
  const out = [];
  let v = n;
  while (v >= 0x80) {
    out.push((v & 0x7f) | 0x80);
    v = Math.floor(v / 128);
  }
  out.push(v);
  return new Uint8Array(out);
}

function concatBytes(...arrays) {
  const total = arrays.reduce((sum, a) => sum + a.length, 0);
  const out = new Uint8Array(total);
  let offset = 0;
  for (const a of arrays) {
    out.set(a, offset);
    offset += a.length;
  }
  return out;
}

function equalBytes(a, b) {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a[i] ^ b[i];
  return diff === 0;
}

/**
 * Computes the Monero cofactor-8 shared secret derivation `D = 8 * viewSec * txPubKey`.
 * @param {Uint8Array} viewSec32
 * @param {Uint8Array} txPubKey32
 */
export function computeKeyDerivation(viewSec32, txPubKey32) {
  const a = bytesToBigIntLE(viewSec32) % ED25519_L;
  const R = ed25519.Point.fromBytes(txPubKey32);
  // Multiply by (8 * a) mod L
  const k = (a * 8n) % ED25519_L;
  return R.multiply(k).toBytes();
}

/**
 * Computes the 1-byte Monero view tag (`keccak_256("view_tag" || D || varint(i))[0]`).
 * @param {Uint8Array} derivation32
 * @param {number} outputIndex
 */
export function computeViewTag(derivation32, outputIndex) {
  const idx = encodeVarint(outputIndex);
  return keccak_256(concatBytes(VIEW_TAG_DOMAIN, derivation32, idx))[0];
}

/**
 * Derives the expected one-time stealth public key `P' = Hs(D || varint(i))*G + B`.
 * @param {Uint8Array} derivation32
 * @param {number} outputIndex
 * @param {Uint8Array} spendPub32
 */
export function deriveOneTimePublicKey(derivation32, outputIndex, spendPub32) {
  const idx = encodeVarint(outputIndex);
  const hsBytes = keccak_256(concatBytes(derivation32, idx));
  const hs = bytesToBigIntLE(hsBytes) % ED25519_L;
  const B = ed25519.Point.fromBytes(spendPub32);
  const hsG = hs === 0n ? ed25519.Point.ZERO : ed25519.Point.BASE.multiply(hs);
  return hsG.add(B).toBytes();
}

/**
 * Checks whether a single on-chain output belongs to `(viewSec, spendPub)`.
 * Uses the 1-byte view tag fast-path to skip ~99.6% of heavy curve additions.
 * @param {{
 *   viewSec: Uint8Array,
 *   spendPub: Uint8Array,
 *   txPubKey: Uint8Array,
 *   outputIndex: number,
 *   outputPubKey?: Uint8Array,
 *   viewTag?: number,
 * }} params
 */
export function checkOutputOwnership({
  viewSec,
  spendPub,
  txPubKey,
  outputIndex,
  outputPubKey,
  viewTag,
}) {
  const derivation = computeKeyDerivation(viewSec, txPubKey);
  const expectedTag = computeViewTag(derivation, outputIndex);

  if (typeof viewTag === "number" && (viewTag & 0xff) !== expectedTag) {
    return { viewTagMatched: false, owned: false };
  }

  if (!outputPubKey) {
    return { viewTagMatched: true, owned: null };
  }

  const expectedPub = deriveOneTimePublicKey(derivation, outputIndex, spendPub);
  return {
    viewTagMatched: true,
    owned: equalBytes(expectedPub, outputPubKey),
  };
}

/**
 * Fast-scans a CVTS compact output batch locally for matching 1-byte view tags.
 * Only candidate matches (~1 in 256) need their full transaction fetched.
 * @param {Array<{ blockHeight: number, txIndex: number, txPubKey: Uint8Array, viewTag: number, globalOutputIndex: number }>} records
 * @param {{ viewSec: Uint8Array, spendPub: Uint8Array }} keys
 */
export function filterCvtsCandidates(records, keys) {
  const candidates = [];
  for (const rec of records) {
    const res = checkOutputOwnership({
      viewSec: keys.viewSec,
      spendPub: keys.spendPub,
      txPubKey: rec.txPubKey,
      outputIndex: rec.txIndex,
      viewTag: rec.viewTag,
    });
    if (res.viewTagMatched) {
      candidates.push(rec);
    }
  }
  return candidates;
}

