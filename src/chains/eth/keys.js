/**
 * Ethereum BIP-44 key derivation & EIP-55 mixed-case checksum address utilities.
 * Uses only already-installed audited `@scure/bip32`, `@noble/curves`, `@noble/hashes`.
 */
import { secp256k1 } from "@noble/curves/secp256k1.js";
import { keccak_256 } from "@noble/hashes/sha3.js";
import { HDKey } from "@scure/bip32";

function bytesToHex(bytes) {
  return [...bytes].map((b) => b.toString(16).padStart(2, "0")).join("");
}

/**
 * Encodes a 20-byte Ethereum address with EIP-55 mixed-case checksum.
 * @param {string} rawHexAddress
 */
export function toChecksumAddress(rawHexAddress) {
  const lower = rawHexAddress.toLowerCase().replace(/^0x/, "");
  if (!/^[0-9a-f]{40}$/.test(lower)) {
    throw new Error("Invalid Ethereum address hex.");
  }
  const hashHex = bytesToHex(keccak_256(new TextEncoder().encode(lower)));
  let out = "0x";
  for (let i = 0; i < 40; i++) {
    out += Number.parseInt(hashHex[i], 16) >= 8 ? lower[i].toUpperCase() : lower[i];
  }
  return out;
}

/**
 * Strictly validates an Ethereum address.
 * - Accepts all-lowercase or all-uppercase (valid non-checksummed hex).
 * - If mixed-case, REQUIRES exact EIP-55 checksum match (protects against typos!).
 * @param {string} address
 */
export function validateEthAddress(address) {
  if (typeof address !== "string") {
    throw new Error("Invalid Ethereum address.");
  }
  const clean = address.trim();
  if (!/^0x[0-9a-fA-F]{40}$/.test(clean)) {
    throw new Error("Ethereum address must start with 0x followed by 40 hex chars.");
  }
  const body = clean.slice(2);
  const isAllLower = body === body.toLowerCase();
  const isAllUpper = body === body.toUpperCase();
  if (!isAllLower && !isAllUpper) {
    const expected = toChecksumAddress(clean);
    if (clean !== expected) {
      throw new Error("Invalid EIP-55 Ethereum address checksum.");
    }
  }
  return toChecksumAddress(clean);
}

/**
 * Derives an Ethereum address & secp256k1 keypair from a BIP-39 binary seed.
 * Caller is responsible for wiping `privateKey` in `finally`.
 * @param {Uint8Array} bip39Seed
 * @param {string} [derivationPath]
 */
export function deriveEthKeyFromSeed(bip39Seed, derivationPath = "m/44'/60'/0'/0/0") {
  const hd = HDKey.fromMasterSeed(bip39Seed).derive(derivationPath);
  if (!hd.privateKey) {
    throw new Error("Failed to derive Ethereum private key.");
  }
  const uncompressedPub = secp256k1.getPublicKey(hd.privateKey, false); // 65 bytes (0x04 + X + Y)
  const addrBytes = keccak_256(uncompressedPub.slice(1)).slice(12); // last 20 bytes
  return {
    address: toChecksumAddress(bytesToHex(addrBytes)),
    privateKey: hd.privateKey,
  };
}

