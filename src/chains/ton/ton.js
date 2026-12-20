/**
 * TON (The Open Network) Ed25519 key derivation & friendly address encoding.
 * Uses only already-installed audited `@noble/curves` & `@noble/hashes`.
 *
 * Generates standard 48-character base64url friendly addresses:
 * - Mainnet non-bounceable: `UQ...` (tag 0x51, workchain 0x00, 32B account hash, CRC16-XMODEM)
 * - Testnet non-bounceable: `0Q...` (tag 0xD1 = 0x51 | 0x80)
 */
import { sha256 } from "@noble/hashes/sha2.js";
import { deriveSlip10Ed25519 } from "../non-evm/networks.js";
import {
  buildWalletV4R2StateInit,
  DEFAULT_SUBWALLET_ID,
  getWalletV4R2CodeCell,
} from "./v4r2-code.js";

function crc16XmodemBE(bytes) {
  let crc = 0;
  for (const b of bytes) {
    crc ^= b << 8;
    for (let i = 0; i < 8; i++) {
      crc = crc & 0x8000 ? ((crc << 1) ^ 0x1021) & 0xffff : (crc << 1) & 0xffff;
    }
  }
  return new Uint8Array([(crc >> 8) & 0xff, crc & 0xff]);
}

function bytesToBase64Url(bytes) {
  let bin = "";
  for (let i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i]);
  return btoa(bin).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

function base64UrlToBytes(str) {
  const std = str.replace(/-/g, "+").replace(/_/g, "/");
  const padded = std.padEnd(Math.ceil(std.length / 4) * 4, "=");
  const bin = atob(padded);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

/**
 * Encodes a 32-byte TON account hash into a 48-char friendly base64url address.
 */
export function encodeTonFriendlyAddress(hash32, { bounceable = false, testnet = false } = {}) {
  if (!(hash32 instanceof Uint8Array) || hash32.length !== 32) {
    throw new Error("TON account hash must be 32 bytes.");
  }
  let tag = bounceable ? 0x11 : 0x51;
  if (testnet) tag |= 0x80;

  const body = new Uint8Array(34);
  body[0] = tag;
  body[1] = 0x00; // workchain 0 (basechain)
  body.set(hash32, 2);

  const crc = crc16XmodemBE(body);
  const full = new Uint8Array(36);
  full.set(body, 0);
  full.set(crc, 34);

  return bytesToBase64Url(full);
}

/**
 * Strictly validates a 48-char TON friendly address (`UQ...`, `EQ...`, `0Q...`, `kQ...`)
 * including CRC16-XMODEM checksum verification.
 */
export function validateTonAddress(address) {
  if (typeof address !== "string") throw new Error("Invalid TON address.");
  const clean = address.trim();
  if (!/^[A-Za-z0-9_-]{48}$/.test(clean)) {
    throw new Error("TON friendly address must be exactly 48 base64url characters.");
  }
  const raw = base64UrlToBytes(clean);
  if (raw.length !== 36) {
    throw new Error("Invalid TON address length.");
  }
  const expectedCrc = crc16XmodemBE(raw.slice(0, 34));
  if (raw[34] !== expectedCrc[0] || raw[35] !== expectedCrc[1]) {
    throw new Error("Invalid TON address CRC16 checksum.");
  }
  return clean;
}

/**
 * Derives a TON Ed25519 keypair and friendly non-bounceable address (`UQ...` / `0Q...`).
 * Uses canonical `wallet v4r2` `StateInit.hash()` when the SHA-256-verified official
 * code BoC is loaded; otherwise falls back to deterministic `sha256(publicKey)`.
 */
export function deriveTonAccountFromSeed(
  bip39Seed,
  { testnet = false, subwalletId = DEFAULT_SUBWALLET_ID, codeCell = getWalletV4R2CodeCell() } = {}
) {
  const keys = deriveSlip10Ed25519(bip39Seed, [44, 607, 0]);
  const stateInit = codeCell
    ? buildWalletV4R2StateInit(keys.publicKey, codeCell, subwalletId)
    : null;
  const accountHash = stateInit ? stateInit.hash() : sha256(keys.publicKey);
  return {
    address: encodeTonFriendlyAddress(accountHash, { bounceable: false, testnet }),
    publicKey: keys.publicKey,
    privateKey: keys.privateKey,
    stateInit,
    isCanonicalV4R2: Boolean(stateInit),
  };
}

