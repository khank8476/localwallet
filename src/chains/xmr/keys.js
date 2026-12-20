/**
 * Real Monero Ed25519 keypair & CryptoNote Base58 standard address derivation.
 * Uses only already-installed audited `@noble/curves` & `@noble/hashes` (zero new deps).
 *
 * Produces real, mathematically valid 95-character Monero addresses:
 * - Mainnet  (network byte 0x12 / 18) -> starts with `4`
 * - Stagenet (network byte 0x18 / 24) -> starts with `5`
 */
import { ed25519 } from "@noble/curves/ed25519.js";
import { keccak_256 } from "@noble/hashes/sha3.js";

// Ed25519 group order L
const ED25519_L =
  7237005577332262213973186563042994240857116359379907606001950938285454250989n;

// Monero's block-based Base58 encoding
const BASE58_ALPHABET = "123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz";
const ENCODED_BLOCK_SIZES = [0, 2, 3, 5, 6, 7, 9, 10, 11];
const FULL_BLOCK_SIZE = 8;

function bytesToBigIntLE(bytes) {
  let result = 0n;
  for (let i = bytes.length - 1; i >= 0; i--) {
    result = (result << 8n) | BigInt(bytes[i]);
  }
  return result;
}

function bigIntToBytesLE(num, length) {
  const out = new Uint8Array(length);
  let n = num;
  for (let i = 0; i < length; i++) {
    out[i] = Number(n & 0xffn);
    n >>= 8n;
  }
  return out;
}

function reduceScalarModL(bytes) {
  const scalar = bytesToBigIntLE(bytes) % ED25519_L;
  return bigIntToBytesLE(scalar === 0n ? 1n : scalar, 32);
}

function encodeBase58Block(block) {
  let num = 0n;
  for (let i = 0; i < block.length; i++) {
    num = (num << 8n) | BigInt(block[i]);
  }
  const encodedLen = ENCODED_BLOCK_SIZES[block.length];
  const chars = new Array(encodedLen).fill("1");
  for (let i = encodedLen - 1; i >= 0; i--) {
    const rem = Number(num % 58n);
    num /= 58n;
    chars[i] = BASE58_ALPHABET[rem];
  }
  return chars.join("");
}

export function encodeMoneroBase58(bytes) {
  let out = "";
  const fullBlocks = Math.floor(bytes.length / FULL_BLOCK_SIZE);
  for (let i = 0; i < fullBlocks; i++) {
    out += encodeBase58Block(bytes.slice(i * FULL_BLOCK_SIZE, (i + 1) * FULL_BLOCK_SIZE));
  }
  const rem = bytes.length % FULL_BLOCK_SIZE;
  if (rem > 0) {
    out += encodeBase58Block(bytes.slice(fullBlocks * FULL_BLOCK_SIZE));
  }
  return out;
}

function scalarToPublicKey(secBytesLE) {
  const scalar = bytesToBigIntLE(secBytesLE) % ED25519_L;
  return ed25519.Point.BASE.multiply(scalar).toBytes();
}

/**
 * Derives a real Monero keypair and standard 95-char address from a 32-byte seed.
 * Zeroes temporary buffers inside callers as needed.
 * @param {Uint8Array} seed32
 * @param {"mainnet" | "stagenet"} [networkName]
 */
export function deriveMoneroKeysFromSeed(seed32, networkName = "mainnet") {
  if (!(seed32 instanceof Uint8Array) || seed32.length < 32) {
    throw new Error("Monero seed must be at least 32 bytes.");
  }

  const spendSec = reduceScalarModL(seed32.slice(0, 32));
  const viewSec = reduceScalarModL(keccak_256(spendSec));

  const spendPub = scalarToPublicKey(spendSec);
  const viewPub = scalarToPublicKey(viewSec);

  const netByte = networkName === "mainnet" ? 0x12 : 0x18;
  const payload = new Uint8Array(65);
  payload[0] = netByte;
  payload.set(spendPub, 1);
  payload.set(viewPub, 33);

  const checksum = keccak_256(payload).slice(0, 4);
  const full = new Uint8Array(69);
  full.set(payload, 0);
  full.set(checksum, 65);

  return {
    address: encodeMoneroBase58(full),
    spendPub,
    viewPub,
    spendSec,
    viewSec,
  };
}

/**
 * Derives a real Monero subaddress `(major, minor)` per the CryptoNote specification:
 *   - (0, 0) returns the standard primary address (`4...` mainnet / `5...` stagenet).
 *   - Any other (major, minor) derives:
 *       m = Hs("SubAddr\0" || viewSec || uint32LE(major) || uint32LE(minor))
 *       D = B + m * G
 *       C = viewSec * D
 *     with network byte 0x2A (42 -> `8...`) on mainnet or 0x3F (63 -> `7...`) on stagenet.
 * @param {ReturnType<typeof deriveMoneroKeysFromSeed>} keys
 * @param {number} major
 * @param {number} minor
 * @param {"mainnet" | "stagenet"} [networkName]
 */
export function deriveMoneroSubaddress(keys, major, minor, networkName = "mainnet") {
  if (!Number.isInteger(major) || major < 0 || !Number.isInteger(minor) || minor < 0) {
    throw new Error("Subaddress indices must be non-negative integers.");
  }
  if (major === 0 && minor === 0) {
    return keys.address;
  }

  // "SubAddr\0" (8 bytes) + viewSec (32B) + major (4B LE) + minor (4B LE) = 48 bytes
  const buf = new Uint8Array(48);
  const prefix = new TextEncoder().encode("SubAddr");
  buf.set(prefix, 0);
  buf[7] = 0x00;
  buf.set(keys.viewSec, 8);

  const dv = new DataView(buf.buffer);
  dv.setUint32(40, major >>> 0, true);
  dv.setUint32(44, minor >>> 0, true);

  const m = bytesToBigIntLE(keccak_256(buf)) % ED25519_L;
  buf.fill(0);

  const B = ed25519.Point.fromBytes(keys.spendPub);
  const mG = m === 0n ? ed25519.Point.ZERO : ed25519.Point.BASE.multiply(m);
  const D = B.add(mG);

  const a = bytesToBigIntLE(keys.viewSec) % ED25519_L;
  const C = D.multiply(a);

  const netByte = networkName === "mainnet" ? 0x2a : 0x24;
  const payload = new Uint8Array(65);
  payload[0] = netByte;
  payload.set(D.toBytes(), 1);
  payload.set(C.toBytes(), 33);

  const checksum = keccak_256(payload).slice(0, 4);
  const full = new Uint8Array(69);
  full.set(payload, 0);
  full.set(checksum, 65);

  return encodeMoneroBase58(full);
}

/**
 * Deterministically derives a domain-separated 32-byte Monero seed from a BIP-39 binary seed.
 * @param {Uint8Array} bip39Seed
 * @param {string} derivationPath
 * @param {"mainnet" | "stagenet"} networkName
 */
export function bip39SeedToXmrSeed32(bip39Seed, derivationPath, networkName) {
  const tag = new TextEncoder().encode(`localwallet:xmr:${networkName}:${derivationPath}:`);
  const buf = new Uint8Array(tag.length + bip39Seed.length);
  buf.set(tag, 0);
  buf.set(bip39Seed, tag.length);
  const digest = keccak_256(buf);
  buf.fill(0);
  return digest;
}

