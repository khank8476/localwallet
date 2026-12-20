/**
 * Zero-dependency local Nano Proof-of-Work (`work`) solver using Blake2b-64.
 * Allows receiving/opening Nano accounts on ANY public node even when
 * `work_generate` is disabled on the RPC.
 *
 * Nano thresholds (unsigned 64-bit little-endian digest):
 * - Receive / open: 0xfffffe0000000000 (~2M hashes avg, fast in browser)
 * - Send / change:  0xfffffff800000000
 */
import { blake2b } from "@noble/hashes/blake2.js";

export const NANO_WORK_THRESHOLD_RECEIVE = 0xfffffe0000000000n;
export const NANO_WORK_THRESHOLD_SEND = 0xfffffff800000000n;

function hexToBytes32(hex) {
  const clean = String(hex ?? "").trim();
  if (!/^[0-9a-fA-F]{64}$/.test(clean)) {
    throw new Error("Expected 64-char hex hash for Nano PoW.");
  }
  const out = new Uint8Array(32);
  for (let i = 0; i < 32; i++) out[i] = Number.parseInt(clean.slice(i * 2, i * 2 + 2), 16);
  return out;
}

function readUint64LE(bytes) {
  let v = 0n;
  for (let i = 7; i >= 0; i--) {
    v = (v << 8n) | BigInt(bytes[i]);
  }
  return v;
}

function workBytesLEToHexBE(workLE) {
  let hex = "";
  for (let i = 7; i >= 0; i--) {
    hex += workLE[i].toString(16).padStart(2, "0");
  }
  return hex.toUpperCase();
}

export function verifyNanoWork(hashHex, workHexBE, threshold = NANO_WORK_THRESHOLD_RECEIVE) {
  if (!/^[0-9a-fA-F]{16}$/.test(String(workHexBE ?? ""))) return false;
  const hashBytes = hexToBytes32(hashHex);
  const input = new Uint8Array(40);
  // Reverse BE work hex into LE bytes for Blake2b input
  for (let i = 0; i < 8; i++) {
    input[7 - i] = Number.parseInt(workHexBE.slice(i * 2, i * 2 + 2), 16);
  }
  input.set(hashBytes, 8);
  const digest = blake2b(input, { dkLen: 8 });
  return readUint64LE(digest) >= threshold;
}

/**
 * Generates a valid Nano PoW `work` nonce (16-char uppercase BE hex).
 * Yields to the browser event loop every chunk so UI stays responsive.
 */
export async function generateNanoWork(
  hashHex,
  { isReceive = true, maxIterations = 30_000_000, maxMs = 30_000 } = {}
) {
  const threshold = isReceive ? NANO_WORK_THRESHOLD_RECEIVE : NANO_WORK_THRESHOLD_SEND;
  const hashBytes = hexToBytes32(hashHex);
  const input = new Uint8Array(40);
  input.set(hashBytes, 8);

  // Start from random 8-byte seed
  globalThis.crypto.getRandomValues(input.subarray(0, 8));
  const dv = new DataView(input.buffer);
  let counter = dv.getUint32(0, true);
  const startedAt = Date.now();

  for (let i = 0; i < maxIterations; i++) {
    dv.setUint32(0, (counter + i) >>> 0, true);
    const digest = blake2b(input, { dkLen: 8 });
    if (readUint64LE(digest) >= threshold) {
      return workBytesLEToHexBE(input.subarray(0, 8));
    }
    if ((i & 0x3fff) === 0x3fff) {
      if (Date.now() - startedAt > maxMs) {
        throw new Error("Local Nano PoW timed out (30s safety cap) — please try again.");
      }
      // Yield to keep vintage UI smooth
      await new Promise((r) => setTimeout(r, 0));
    }
  }
  throw new Error("Local Nano PoW timed out — please try again.");
}

