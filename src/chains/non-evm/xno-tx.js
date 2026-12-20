/**
 * Nano (`XNO`) state-block hash builder & Blake2b-512 Ed25519 signer.
 * Note: Broadcasting also requires a small anti-spam Proof-of-Work (`work` nonce).
 */
import { blake2b } from "@noble/hashes/blake2.js";
import { sha512 } from "@noble/hashes/sha2.js";
import { ed25519 } from "@noble/curves/ed25519.js";
import { mnemonicToSeed } from "../../core/seed.js";
import { deriveSlip10Ed25519, validateNonEvmAddress } from "./networks.js";

const STATE_PREAMBLE = new Uint8Array(32);
STATE_PREAMBLE[31] = 0x06; // Nano state block preamble (0x00...06)
const NANO_ALPHABET = "13456789abcdefghijkmnopqrstuwxyz";
const ED25519_L =
  7237005577332262213973186563042994240857116359379907606001950938285454250989n;

function bytesToHex(bytes) {
  return [...bytes].map((b) => b.toString(16).padStart(2, "0")).join("").toUpperCase();
}

function hexToBytes32(hex) {
  const clean = String(hex ?? "").trim();
  if (!/^[0-9a-fA-F]{64}$/.test(clean)) {
    throw new Error("Expected 64-char hex hash.");
  }
  const out = new Uint8Array(32);
  for (let i = 0; i < 32; i++) out[i] = Number.parseInt(clean.slice(i * 2, i * 2 + 2), 16);
  return out;
}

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

function bytesToBigIntLE(bytes) {
  let n = 0n;
  for (let i = bytes.length - 1; i >= 0; i--) n = (n << 8n) | BigInt(bytes[i]);
  return n;
}

function bigIntToBytesLE(num, len) {
  const out = new Uint8Array(len);
  let n = num;
  for (let i = 0; i < len; i++) {
    out[i] = Number(n & 0xffn);
    n >>= 8n;
  }
  return out;
}

function bigIntTo16BE(num) {
  const out = new Uint8Array(16);
  let n = BigInt(num);
  if (n < 0n) throw new Error("Negative Nano balance.");
  for (let i = 15; i >= 0; i--) {
    out[i] = Number(n & 0xffn);
    n >>= 8n;
  }
  return out;
}

export function decodeNanoAccountToPubKey(address) {
  const clean = validateNonEvmAddress("xno", address);
  const accountPart = clean.slice(5, 57); // 52 base32 chars
  const bits = [];
  for (const ch of accountPart) {
    const val = NANO_ALPHABET.indexOf(ch);
    for (let i = 4; i >= 0; i--) bits.push((val >> i) & 1);
  }
  const pubBits = bits.slice(4); // drop 4 leading zero pad bits -> 256 bits
  const out = new Uint8Array(32);
  for (let i = 0; i < 32; i++) {
    let b = 0;
    for (let j = 0; j < 8; j++) b = (b << 1) | pubBits[i * 8 + j];
    out[i] = b;
  }
  return out;
}

/**
 * Signs a 32-byte Nano block hash using the SLIP-0010 Ed25519 scalar (`sha512`)
 * with Nano's native Blake2b-512 signature challenge/nonce so the signature
 * verifies against the exact public key encoded in the `nano_...` address.
 */
export function signNanoHash(hash32, privKey32) {
  const h = sha512(privKey32);
  h[0] &= 248;
  h[31] &= 127;
  h[31] |= 64;
  const a = bytesToBigIntLE(h.slice(0, 32)) % ED25519_L;
  const pub = ed25519.Point.BASE.multiply(a).toBytes();

  const rBytes = blake2b(concatBytes(h.slice(32, 64), hash32), { dkLen: 64 });
  const r = bytesToBigIntLE(rBytes) % ED25519_L;
  const R = ed25519.Point.BASE.multiply(r).toBytes();

  const kBytes = blake2b(concatBytes(R, pub, hash32), { dkLen: 64 });
  const k = bytesToBigIntLE(kBytes) % ED25519_L;
  const S = (r + k * a) % ED25519_L;

  return {
    signature: concatBytes(R, bigIntToBytesLE(S, 32)),
    publicKey: pub,
  };
}

/**
 * Builds and signs a real Nano `state` block (ready to attach PoW `work` & publish).
 */
export async function buildAndSignNanoStateBlock({
  mnemonic,
  accountAddress,
  previousHash,
  representativeAddress,
  newBalanceRaw,
  linkAddress,
  linkHashHex,
}) {
  const prev = hexToBytes32(previousHash);
  const repPub = decodeNanoAccountToPubKey(representativeAddress);
  const linkBytes = linkHashHex
    ? hexToBytes32(linkHashHex)
    : decodeNanoAccountToPubKey(linkAddress);
  const balanceBytes = bigIntTo16BE(newBalanceRaw);

  const seed = await mnemonicToSeed(mnemonic);
  let privKey = null;

  try {
    const keys = deriveSlip10Ed25519(seed, [44, 165, 0]);
    privKey = keys.privateKey;
    const acctPub = keys.publicKey;

    const blockHash = blake2b(
      concatBytes(STATE_PREAMBLE, acctPub, prev, repPub, balanceBytes, linkBytes),
      { dkLen: 32 }
    );
    const { signature } = signNanoHash(blockHash, privKey);

    return {
      hash: bytesToHex(blockHash),
      signature: bytesToHex(signature),
      accountPubKey: bytesToHex(acctPub),
      block: {
        type: "state",
        account: accountAddress || undefined,
        previous: previousHash.toUpperCase(),
        representative: representativeAddress,
        balance: BigInt(newBalanceRaw).toString(),
        link: bytesToHex(linkBytes),
        signature: bytesToHex(signature),
      },
    };
  } finally {
    seed.fill(0);
    if (privKey) privKey.fill(0);
  }
}

