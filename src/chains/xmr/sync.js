/**
 * Local Monero Restore-Height Scanner & RingCT v2 Encrypted Amount Decoder.
 *
 * Privacy guarantee:
 * - Private view key `a` and spend key `b` NEVER leave your browser.
 * - Only public block headers, tx batches, and optional key images hit `/api/xmr`
 *   (or your own local `xmr-fastsync-proxy` configured under Nodes — opt-in only).
 */
import { ed25519 } from "@noble/curves/ed25519.js";
import { keccak_256 } from "@noble/hashes/sha3.js";
import { computeKeyDerivation, computeViewTag } from "./scanner.js";
import { PICONERO_PER_XMR } from "./tx-prepare.js";

const AMOUNT_DOMAIN = new TextEncoder().encode("amount");
const TX_EXTRA_PUBKEY_TAG = 0x01;
const ED25519_L =
  7237005577332262213973186563042994240857116359379907606001950938285454250989n;

function hexToBytes(hex) {
  const clean = String(hex ?? "").trim();
  if (!/^[0-9a-fA-F]*$/.test(clean) || clean.length % 2 !== 0) {
    throw new Error("Invalid hex string.");
  }
  const out = new Uint8Array(clean.length / 2);
  for (let i = 0; i < out.length; i++) {
    out[i] = Number.parseInt(clean.slice(i * 2, i * 2 + 2), 16);
  }
  return out;
}

function bytesToBigIntLE(bytes) {
  let result = 0n;
  for (let i = bytes.length - 1; i >= 0; i--) {
    result = (result << 8n) | BigInt(bytes[i]);
  }
  return result;
}

function bigIntToBytes32LE(val) {
  const out = new Uint8Array(32);
  let n = val % ED25519_L;
  for (let i = 0; i < 32; i++) {
    out[i] = Number(n & 0xffn);
    n >>= 8n;
  }
  return out;
}

function encodeVarint(n) {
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
  const total = arrays.reduce((s, a) => s + a.length, 0);
  const out = new Uint8Array(total);
  let off = 0;
  for (const a of arrays) {
    out.set(a, off);
    off += a.length;
  }
  return out;
}

/**
 * Formats integer piconero as a human-readable 12-decimal XMR string without floats.
 */
export function formatPiconero(pico) {
  const v = BigInt(pico || 0);
  const neg = v < 0n;
  const abs = neg ? -v : v;
  const whole = abs / PICONERO_PER_XMR;
  const frac = (abs % PICONERO_PER_XMR).toString().padStart(12, "0");
  return `${neg ? "-" : ""}${whole}.${frac}`;
}

/**
 * Extracts the 32-byte primary transaction public key `R` from `tx.extra`.
 */
export function extractTxPubKeyFromExtra(extraBytes) {
  if (!Array.isArray(extraBytes) && !(extraBytes instanceof Uint8Array)) return null;
  for (let i = 0; i + 32 < extraBytes.length; i++) {
    if (extraBytes[i] === TX_EXTRA_PUBKEY_TAG && i + 33 <= extraBytes.length) {
      return Uint8Array.from(extraBytes.slice(i + 1, i + 33));
    }
  }
  return null;
}

/**
 * Decodes a Monero RingCT v2 (`Bulletproof2` / `BulletproofPlus`) 8-byte encrypted amount.
 * Exact consensus math:
 *   Hs = keccak_256(D || varint(i)) mod L
 *   mask = keccak_256("amount" || Hs)[0..8]
 *   amount = readUint64LE(encrypted8 XOR mask)
 */
export function decodeEcdhAmountV2(encrypted8Bytes, derivation32, outputIndex) {
  if (!(encrypted8Bytes instanceof Uint8Array) || encrypted8Bytes.length !== 8) {
    throw new Error("Encrypted amount must be exactly 8 bytes.");
  }
  const hsRaw = keccak_256(concatBytes(derivation32, encodeVarint(outputIndex)));
  const hsScalar = bigIntToBytes32LE(bytesToBigIntLE(hsRaw));
  const mask = keccak_256(concatBytes(AMOUNT_DOMAIN, hsScalar));
  const plain = new Uint8Array(8);
  for (let i = 0; i < 8; i++) plain[i] = encrypted8Bytes[i] ^ mask[i];
  return bytesToBigIntLE(plain);
}

/**
 * Inverse helper used by unit tests to verify `decodeEcdhAmountV2` round-trip.
 */
export function encodeEcdhAmountV2(amountPiconero, derivation32, outputIndex) {
  const hsRaw = keccak_256(concatBytes(derivation32, encodeVarint(outputIndex)));
  const hsScalar = bigIntToBytes32LE(bytesToBigIntLE(hsRaw));
  const mask = keccak_256(concatBytes(AMOUNT_DOMAIN, hsScalar));
  let n = BigInt(amountPiconero);
  const out = new Uint8Array(8);
  for (let i = 0; i < 8; i++) {
    out[i] = Number(n & 0xffn) ^ mask[i];
    n >>= 8n;
  }
  return out;
}

function bytesToHex(bytes) {
  return Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
}

/**
 * Builds an O(1) lookup table mapping hex public spend keys `B_i` -> `{ major, minor }`
 * for primary `(0,0)` and subaddresses `(0,1)..(0,maxMinor)`.
 * Exact CryptoNote formula: `B_i = B + Hs("SubAddr\0" || viewSec || major || minor) * G`.
 */
export function buildSubaddressSpendPubMap({ viewSec, spendPub }, maxMinor = 20, major = 0) {
  const map = new Map();
  map.set(bytesToHex(spendPub), { major: 0, minor: 0 });

  const B = ed25519.Point.fromBytes(spendPub);
  const prefix = new TextEncoder().encode("SubAddr");
  const buf = new Uint8Array(48);
  buf.set(prefix, 0);
  buf[7] = 0x00;
  buf.set(viewSec, 8);
  const dv = new DataView(buf.buffer);
  dv.setUint32(40, major >>> 0, true);

  for (let minor = 1; minor <= maxMinor; minor++) {
    dv.setUint32(44, minor >>> 0, true);
    const m = bytesToBigIntLE(keccak_256(buf)) % ED25519_L;
    const mG = m === 0n ? ed25519.Point.ZERO : ed25519.Point.BASE.multiply(m);
    const Bi = B.add(mG);
    map.set(bytesToHex(Bi.toBytes()), { major, minor });
  }
  buf.fill(0);
  return map;
}

/**
 * Scans decoded Monero daemon transactions locally for owned outputs across
 * primary `(0,0)` AND subaddresses `(0,1)..(0,maxMinor)`.
 * Uses the 1-byte view-tag fast path and O(1) `P - Hs*G` subaddress table lookup.
 */
export function scanDecodedTransactions(
  decodedTxs,
  { viewSec, spendPub, maxMinor = 20, subaddrMap }
) {
  const table = subaddrMap || buildSubaddressSpendPubMap({ viewSec, spendPub }, maxMinor);
  const found = [];

  for (const entry of decodedTxs || []) {
    let txJson;
    try {
      txJson = typeof entry.as_json === "string" ? JSON.parse(entry.as_json) : entry.as_json;
    } catch {
      continue;
    }
    if (!txJson) continue;
    const txPubKey = extractTxPubKeyFromExtra(txJson.extra);
    if (!txPubKey) continue;

    let derivation;
    try {
      derivation = computeKeyDerivation(viewSec, txPubKey);
    } catch {
      continue;
    }

    const vouts = Array.isArray(txJson.vout) ? txJson.vout : [];
    const ecdhInfo = txJson.rct_signatures?.ecdhInfo || [];
    const outputIndices = Array.isArray(entry.output_indices) ? entry.output_indices : [];

    for (let i = 0; i < vouts.length; i++) {
      const target = vouts[i]?.target;
      const taggedKey = target?.tagged_key;
      const keyHex = taggedKey?.key || target?.key;
      if (typeof keyHex !== "string" || keyHex.length !== 64) continue;

      if (typeof taggedKey?.view_tag === "string") {
        const expectedTag = computeViewTag(derivation, i);
        const actualTag = Number.parseInt(taggedKey.view_tag, 16) & 0xff;
        if (actualTag !== expectedTag) continue;
      }

      let candidateSubaddr = null;
      try {
        const outputPubKey = hexToBytes(keyHex);
        const P = ed25519.Point.fromBytes(outputPubKey);
        const hsBytes = keccak_256(concatBytes(derivation, encodeVarint(i)));
        const hs = bytesToBigIntLE(hsBytes) % ED25519_L;
        const hsG = hs === 0n ? ed25519.Point.ZERO : ed25519.Point.BASE.multiply(hs);
        const Q = P.subtract(hsG);
        candidateSubaddr = table.get(bytesToHex(Q.toBytes())) || null;
      } catch {
        continue;
      }

      if (!candidateSubaddr) continue;

      let amountPico = BigInt(vouts[i]?.amount || 0);
      if (amountPico === 0n && ecdhInfo[i]?.amount) {
        try {
          const encBytes = hexToBytes(ecdhInfo[i].amount);
          if (encBytes.length === 8) {
            amountPico = decodeEcdhAmountV2(encBytes, derivation, i);
          }
        } catch {
          amountPico = 0n;
        }
      }

      found.push({
        txHash: String(entry.tx_hash || ""),
        asHex: String(entry.as_hex || ""),
        outputIndex: i,
        globalOutputIndex: Number(outputIndices[i] ?? 0),
        subaddress: candidateSubaddr,
        amountPico,
        amountXmr: formatPiconero(amountPico),
        blockHeight: Number(entry.block_height || 0),
        timestamp: Number(entry.block_timestamp || 0),
        inPool: Boolean(entry.in_pool),
      });
    }
  }
  return found;
}

/**
 * Validates and clamps a Monero restore height.
 */
export function validateRestoreHeight(rawHeight, tipHeight = 0) {
  const h = Number(rawHeight);
  if (!Number.isSafeInteger(h) || h < 0) {
    throw new Error("Restore height must be a non-negative integer.");
  }
  if (tipHeight > 0 && h > tipHeight) {
    throw new Error(`Restore height cannot exceed network tip #${tipHeight}.`);
  }
  return h;
}

const MAX_STORED_XMR_HISTORY = 200;

/**
 * Reads Monero sync state from the decrypted in-memory vault payload.
 * Never reads plaintext transaction hashes or amounts from localStorage.
 */
export function getXmrVaultState(unlockedVault) {
  const s = unlockedVault?.xmrSync;
  if (!s || typeof s !== "object") {
    return {
      restoreHeight: null,
      lastScannedHeight: null,
      outputs: [],
      history: [],
    };
  }
  return {
    restoreHeight:
      Number.isSafeInteger(s.restoreHeight) && s.restoreHeight > 0 ? s.restoreHeight : null,
    lastScannedHeight:
      Number.isSafeInteger(s.lastScannedHeight) && s.lastScannedHeight > 0
        ? s.lastScannedHeight
        : null,
    outputs: Array.isArray(s.outputs) ? s.outputs : [],
    history: Array.isArray(s.history) ? s.history : [],
  };
}

/**
 * Returns an updated vault payload containing encrypted Monero sync state
 * while preserving seed phrase, address book, and subaddresses untouched.
 */
export function withUpdatedXmrVaultState(unlockedVault, nextSyncState) {
  const restoreHeight =
    Number.isSafeInteger(nextSyncState?.restoreHeight) && nextSyncState.restoreHeight > 0
      ? nextSyncState.restoreHeight
      : null;
  const lastScannedHeight =
    Number.isSafeInteger(nextSyncState?.lastScannedHeight) && nextSyncState.lastScannedHeight > 0
      ? nextSyncState.lastScannedHeight
      : null;

  return {
    ...unlockedVault,
    xmrSync: {
      restoreHeight,
      lastScannedHeight,
      outputs: (nextSyncState?.outputs || []).map((o) => ({
        ...o,
        amountPico: String(o.amountPico ?? "0"),
      })),
      history: (nextSyncState?.history || []).slice(0, MAX_STORED_XMR_HISTORY),
    },
  };
}

export const XMR_UNLOCK_CONFIRMATIONS = 10;

/**
 * Splits unspent Monero outputs into spendable (unlocked, >=10 confs) and locked
 * balances, matching Feather Wallet's UX. Never mutates input objects.
 */
export function summarizeXmrBalances(outputs, tipHeight = 0) {
  let unlockedPico = 0n;
  let lockedPico = 0n;
  let minBlocksToUnlock = 0;
  const tip = Number(tipHeight || 0);
  const unlockedOutputs = [];
  const lockedOutputs = [];

  for (const o of outputs || []) {
    if (o.spent) continue;
    const amt = BigInt(o.amountPico || "0");
    const blk = Number(o.blockHeight || 0);
    const inPool = Boolean(o.inPool) || blk <= 0;
    const confs = !inPool && tip > 0 ? Math.max(0, tip - blk) : 0;
    const isUnlocked = !inPool && (tip <= 0 || confs >= XMR_UNLOCK_CONFIRMATIONS);

    if (isUnlocked) {
      unlockedPico += amt;
      unlockedOutputs.push(o);
    } else {
      lockedPico += amt;
      lockedOutputs.push(o);
      const remaining = inPool
        ? XMR_UNLOCK_CONFIRMATIONS
        : Math.max(1, XMR_UNLOCK_CONFIRMATIONS - confs);
      if (minBlocksToUnlock === 0 || remaining < minBlocksToUnlock) {
        minBlocksToUnlock = remaining;
      }
    }
  }

  const totalPico = unlockedPico + lockedPico;
  return {
    unlockedPico,
    lockedPico,
    totalPico,
    unlockedXmr: formatPiconero(unlockedPico),
    lockedXmr: formatPiconero(lockedPico),
    totalXmr: formatPiconero(totalPico),
    minBlocksToUnlock,
    unlockedOutputs,
    lockedOutputs,
  };
}

export function mergeXmrScanResults(prev, next) {
  const byKey = new Map();
  for (const o of [...(prev?.outputs || []), ...(next?.outputs || [])]) {
    if (!o.txHash) continue;
    const key = `${o.txHash}:${o.outputIndex}`;
    const existing = byKey.get(key);
    const spent = Boolean(existing?.spent || o.spent);
    const spentTxHash = existing?.spentTxHash || o.spentTxHash || null;
    byKey.set(key, {
      ...existing,
      ...o,
      amountPico: String(o.amountPico ?? existing?.amountPico ?? "0"),
      spent,
      ...(spentTxHash ? { spentTxHash } : {}),
    });
  }
  const outputs = Array.from(byKey.values());

  // Collapse duplicate rows cleanly (including legacy entries saved before `dedupeKey` existed).
  const byHistKey = new Map();
  const seenTxAmt = new Set();
  for (const h of [...(next?.history || []), ...(prev?.history || [])]) {
    const idKey = h.fullId || h.id;
    if (!idKey) continue;
    const txAmtKey = `${idKey}:${h.direction || ""}:${h.amount || ""}`;
    const primaryKey = h.dedupeKey || txAmtKey;

    if (byHistKey.has(primaryKey)) continue;
    // If we already kept an entry with the same txHash+direction+amount (e.g. legacy vs new), skip duplicate.
    if (seenTxAmt.has(txAmtKey)) continue;

    byHistKey.set(primaryKey, h);
    seenTxAmt.add(txAmtKey);
  }
  const history = Array.from(byHistKey.values()).sort((a, b) => {
    const heightOf = (entry) => {
      const m = String(entry.status || "").match(/#(\d+)/);
      return m ? Number(m[1]) : Number.MAX_SAFE_INTEGER;
    };
    const ha = heightOf(a);
    const hb = heightOf(b);
    if (ha !== hb) return hb - ha; // newest / pending first
    return String(b.amount || "").localeCompare(String(a.amount || ""));
  });

  // Only count UNSPENT outputs in the spendable balance.
  const totalPico = outputs
    .filter((o) => !o.spent)
    .reduce((sum, o) => sum + BigInt(o.amountPico || "0"), 0n);
  const lastScannedHeight = Math.max(
    Number(prev?.lastScannedHeight || 0),
    Number(next?.scannedToHeight || 0)
  );
  // Keep restoreHeight equal to lastScannedHeight (never tip + 1!)
  const restoreHeight =
    lastScannedHeight > 0 ? lastScannedHeight : prev?.restoreHeight ?? null;

  return {
    outputs,
    history: history.slice(0, MAX_STORED_XMR_HISTORY),
    balancePico: totalPico.toString(),
    balanceXmr: formatPiconero(totalPico),
    lastScannedHeight: lastScannedHeight > 0 ? lastScannedHeight : null,
    restoreHeight,
  };
}

/**
 * One-time safe migration: imports any legacy plaintext XMR keys from localStorage
 * into the encrypted vault payload and immediately deletes the plaintext keys.
 */
export function migrateAndScrubPlaintextXmrStorage(env, unlockedVault, storage = globalThis.localStorage) {
  if (!storage) return { migrated: false, payload: unlockedVault };
  const restoreKey = `localwallet_xmr_restore_${env}`;
  const stateKey = `localwallet_xmr_state_${env}`;
  let rawRestore = null;
  let rawState = null;

  try {
    rawRestore = storage.getItem(restoreKey);
    rawState = storage.getItem(stateKey);
  } catch {
    return { migrated: false, payload: unlockedVault };
  }

  if (rawRestore === null && rawState === null) {
    return { migrated: false, payload: unlockedVault };
  }

  const current = getXmrVaultState(unlockedVault);
  let legacyOutputs = [];
  let legacyHistory = [];
  let legacyLastHeight = null;
  let legacyRestore = null;

  try {
    const parsedRestore = Number(rawRestore);
    if (Number.isSafeInteger(parsedRestore) && parsedRestore > 0) {
      legacyRestore = parsedRestore;
    }
  } catch {
    // Ignore malformed legacy value
  }

  try {
    if (rawState) {
      const parsed = JSON.parse(rawState);
      if (Array.isArray(parsed?.outputs)) legacyOutputs = parsed.outputs;
      if (Array.isArray(parsed?.history)) legacyHistory = parsed.history;
      if (Number.isSafeInteger(parsed?.lastScannedHeight) && parsed.lastScannedHeight > 0) {
        legacyLastHeight = parsed.lastScannedHeight;
      }
    }
  } catch {
    // Ignore malformed legacy value
  }

  const merged = mergeXmrScanResults(current, {
    outputs: legacyOutputs,
    history: legacyHistory,
    scannedToHeight: legacyLastHeight || 0,
  });
  if (!merged.restoreHeight && legacyRestore) {
    merged.restoreHeight = legacyRestore;
  }

  try {
    storage.removeItem(restoreKey);
    storage.removeItem(stateKey);
  } catch {
    // Ignore storage removal errors
  }

  return {
    migrated: true,
    payload: withUpdatedXmrVaultState(unlockedVault, merged),
  };
}

