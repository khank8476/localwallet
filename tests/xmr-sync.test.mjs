import assert from "node:assert/strict";
import test from "node:test";
import { ed25519 } from "@noble/curves/ed25519.js";
import xmrHandler from "../api/xmr.js";
import {
  computeKeyDerivation,
  computeViewTag,
  deriveOneTimePublicKey,
} from "../src/chains/xmr/scanner.js";
import {
  buildSubaddressSpendPubMap,
  decodeEcdhAmountV2,
  encodeEcdhAmountV2,
  extractTxPubKeyFromExtra,
  formatPiconero,
  getXmrVaultState,
  mergeXmrScanResults,
  migrateAndScrubPlaintextXmrStorage,
  scanDecodedTransactions,
  summarizeXmrBalances,
  validateRestoreHeight,
  withUpdatedXmrVaultState,
} from "../src/chains/xmr/sync.js";

function toHex(bytes) {
  return Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
}

function mockRes() {
  return {
    statusCode: 200,
    headers: {},
    body: null,
    setHeader(k, v) { this.headers[k] = v; },
    status(c) { this.statusCode = c; return this; },
    json(p) { this.body = p; return this; },
    send(p) { this.body = p; return this; },
  };
}

test("decodeEcdhAmountV2 round-trips exact piconero amount", () => {
  const derivation = new Uint8Array(32).fill(0x42);
  const amount = 123_456_789_012n; // 0.123456789012 XMR
  const encrypted = encodeEcdhAmountV2(amount, derivation, 0);
  const decoded = decodeEcdhAmountV2(encrypted, derivation, 0);
  assert.equal(decoded, amount);
  assert.equal(formatPiconero(decoded), "0.123456789012");
});

test("extractTxPubKeyFromExtra finds 32-byte key after tag 0x01", () => {
  const txPub = new Uint8Array(32).fill(0x77);
  const extra = [0x02, 0x01, ...txPub];
  assert.deepEqual(extractTxPubKeyFromExtra(extra.slice(1)), txPub);
  assert.equal(extractTxPubKeyFromExtra([0x02, 0x03]), null);
});

test("scanDecodedTransactions finds owned output and decodes RingCT v2 amount", () => {
  const viewSec = new Uint8Array(32).fill(0x03);
  const spendSec = new Uint8Array(32).fill(0x05);
  const spendPub = ed25519.Point.BASE.multiply(5n).toBytes();
  const txPub = ed25519.Point.BASE.multiply(7n).toBytes();
  const derivation = computeKeyDerivation(viewSec, txPub);
  const viewTag = computeViewTag(derivation, 0);
  const oneTimePub = deriveOneTimePublicKey(derivation, 0, spendPub);
  const targetAmount = 50_000_000_000n; // 0.05 XMR
  const encAmount = encodeEcdhAmountV2(targetAmount, derivation, 0);

  const fakeTx = {
    tx_hash: "ab".repeat(32),
    block_height: 1750000,
    block_timestamp: 1700000000,
    output_indices: [999],
    as_json: JSON.stringify({
      extra: [0x01, ...txPub],
      vout: [
        {
          amount: 0,
          target: {
            tagged_key: {
              key: toHex(oneTimePub),
              view_tag: viewTag.toString(16).padStart(2, "0"),
            },
          },
        },
      ],
      rct_signatures: {
        ecdhInfo: [{ amount: toHex(encAmount) }],
      },
    }),
  };

  const hits = scanDecodedTransactions([fakeTx], { viewSec, spendPub });
  assert.equal(hits.length, 1);
  assert.equal(hits[0].amountPico, targetAmount);
  assert.equal(hits[0].amountXmr, "0.050000000000");
  assert.equal(hits[0].globalOutputIndex, 999);
  assert.ok(spendSec.length === 32);
});

test("validateRestoreHeight rejects negative, float, and above-tip heights", () => {
  assert.equal(validateRestoreHeight(100, 200), 100);
  assert.throws(() => validateRestoreHeight(-1, 200));
  assert.throws(() => validateRestoreHeight(12.5, 200));
  assert.throws(() => validateRestoreHeight(250, 200));
});

test("hack: /api/xmr enforces bounds on get_block and is_key_image_spent", async () => {
  const r1 = mockRes();
  await xmrHandler({ method: "POST", query: { net: "stagenet" }, body: { method: "get_block", params: { height: -5 } } }, r1);
  assert.equal(r1.statusCode, 400);

  const r2 = mockRes();
  await xmrHandler({ method: "POST", query: { net: "stagenet" }, body: { method: "is_key_image_spent", key_images: [] } }, r2);
  assert.equal(r2.statusCode, 400);

  const r3 = mockRes();
  await xmrHandler({ method: "POST", query: { net: "stagenet" }, body: { method: "is_key_image_spent", key_images: ["bad-hex"] } }, r3);
  assert.equal(r3.statusCode, 400);
});

test("scanDecodedTransactions detects subaddress #1 (7.../8...) outputs in O(1)", () => {
  const viewSec = new Uint8Array(32).fill(0x03);
  const spendPub = ed25519.Point.BASE.multiply(5n).toBytes();
  const map = buildSubaddressSpendPubMap({ viewSec, spendPub }, 5);
  assert.equal(map.size, 6); // #0 primary + #1..#5 subaddresses

  // Extract B_1 (subaddress #1 public spend key)
  const sub1Hex = [...map.entries()].find(([, idx]) => idx.minor === 1)[0];
  const sub1Pub = Uint8Array.from(Buffer.from(sub1Hex, "hex"));

  // Sender picks random r=9, sets R = r * B_1 (Monero subaddress tx pubkey rule)
  const r = 9n;
  const txPub = ed25519.Point.fromBytes(sub1Pub).multiply(r).toBytes();
  const derivation = computeKeyDerivation(viewSec, txPub);
  const viewTag = computeViewTag(derivation, 0);
  const oneTimePub = deriveOneTimePublicKey(derivation, 0, sub1Pub);
  const targetAmount = 250_000_000_000n; // 0.25 sXMR
  const encAmount = encodeEcdhAmountV2(targetAmount, derivation, 0);

  const fakeTx = {
    tx_hash: "cd".repeat(32),
    block_height: 1800001,
    block_timestamp: 1700001000,
    output_indices: [1234],
    as_json: JSON.stringify({
      extra: [0x01, ...txPub],
      vout: [
        {
          amount: 0,
          target: {
            tagged_key: {
              key: toHex(oneTimePub),
              view_tag: viewTag.toString(16).padStart(2, "0"),
            },
          },
        },
      ],
      rct_signatures: { ecdhInfo: [{ amount: toHex(encAmount) }] },
    }),
  };

  const hits = scanDecodedTransactions([fakeTx], { viewSec, spendPub, subaddrMap: map });
  assert.equal(hits.length, 1);
  assert.deepEqual(hits[0].subaddress, { major: 0, minor: 1 });
  assert.equal(hits[0].amountPico, targetAmount);
  assert.equal(hits[0].amountXmr, "0.250000000000");
});

test("migrateAndScrubPlaintextXmrStorage moves XMR state into vault and deletes plaintext keys", () => {
  const mem = new Map([
    ["localwallet_xmr_restore_staging", "2276594"],
    [
      "localwallet_xmr_state_staging",
      JSON.stringify({
        lastScannedHeight: 2276593,
        outputs: [{ txHash: "aa".repeat(32), outputIndex: 0, amountPico: "50000000000" }],
        history: [{ id: "aaa…aaa", fullId: "aa".repeat(32), amount: "+0.050000000000 tXMR" }],
      }),
    ],
  ]);
  const mockStorage = {
    getItem: (k) => (mem.has(k) ? mem.get(k) : null),
    setItem: (k, v) => mem.set(k, v),
    removeItem: (k) => mem.delete(k),
  };
  const vault = { mnemonic: "test seed", addressBook: [{ label: "Alice" }], xmrSubaddresses: [] };

  const res = migrateAndScrubPlaintextXmrStorage("staging", vault, mockStorage);
  assert.equal(res.migrated, true);
  assert.equal(mem.has("localwallet_xmr_restore_staging"), false);
  assert.equal(mem.has("localwallet_xmr_state_staging"), false);

  assert.equal(res.payload.mnemonic, "test seed");
  assert.deepEqual(res.payload.addressBook, [{ label: "Alice" }]);

  const st = getXmrVaultState(res.payload);
  assert.equal(st.lastScannedHeight, 2276593);
  assert.equal(st.restoreHeight, 2276593);
  assert.equal(st.outputs.length, 1);
  assert.equal(st.history.length, 1);

  // Deduplication check
  const merged = mergeXmrScanResults(st, {
    scannedToHeight: 2276595,
    outputs: [{ txHash: "aa".repeat(32), outputIndex: 0, amountPico: "50000000000" }],
    history: [{ id: "aaa…aaa", fullId: "aa".repeat(32), amount: "+0.050000000000 tXMR" }],
  });
  assert.equal(merged.outputs.length, 1);
  assert.equal(merged.history.length, 1);
  assert.equal(merged.lastScannedHeight, 2276595);

  const updated = withUpdatedXmrVaultState(res.payload, merged);
  assert.equal(updated.xmrSync.restoreHeight, 2276595);
});

test("summarizeXmrBalances splits unlocked, locked (10-block), and spent outputs", () => {
  const outputs = [
    { txHash: "11".repeat(32), outputIndex: 0, amountPico: "100000000000", blockHeight: 2276600 }, // 15 confs -> unlocked
    { txHash: "22".repeat(32), outputIndex: 0, amountPico: "50000000000", blockHeight: 2276610 },  // 5 confs -> locked (5 left)
    { txHash: "33".repeat(32), outputIndex: 0, amountPico: "20000000000", blockHeight: 0, inPool: true }, // mempool -> locked (10 left)
    { txHash: "44".repeat(32), outputIndex: 0, amountPico: "99999999999", blockHeight: 2276500, spent: true }, // spent -> ignored
  ];
  const s = summarizeXmrBalances(outputs, 2276615);
  assert.equal(s.unlockedXmr, "0.100000000000");
  assert.equal(s.lockedXmr, "0.070000000000");
  assert.equal(s.totalXmr, "0.170000000000");
  assert.equal(s.minBlocksToUnlock, 5);
  assert.equal(s.unlockedOutputs.length, 1);
  assert.equal(s.lockedOutputs.length, 2);
});

test("mergeXmrScanResults collapses legacy + new duplicate history entries and sorts newest first", () => {
  const prev = {
    outputs: [],
    history: [
      { id: "old1", fullId: "aa".repeat(32), direction: "in", amount: "+0.100000000000 tXMR", status: "Confirmed (#2276592) · Subaddr #1" },
      { id: "old2", fullId: "bb".repeat(32), direction: "in", amount: "+0.010000000000 tXMR", status: "Confirmed (#2276627) · Subaddr #2" },
    ],
  };
  const next = {
    outputs: [],
    history: [
      { id: "new1", fullId: "aa".repeat(32), dedupeKey: `${"aa".repeat(32)}:in:0`, direction: "in", amount: "+0.100000000000 tXMR", status: "Confirmed (#2276592) · Subaddr #1" },
      { id: "new2", fullId: "bb".repeat(32), dedupeKey: `${"bb".repeat(32)}:in:0`, direction: "in", amount: "+0.010000000000 tXMR", status: "Confirmed (#2276627) · Subaddr #2" },
      { id: "new3", fullId: "bb".repeat(32), dedupeKey: `${"bb".repeat(32)}:in:1`, direction: "in", amount: "+0.199941840000 tXMR", status: "Confirmed (#2276627) · Primary #0" },
    ],
    scannedToHeight: 2276627,
  };
  const merged = mergeXmrScanResults(prev, next);
  assert.equal(merged.history.length, 3);
  assert.equal(merged.history[0].status.includes("#2276627"), true);
  assert.equal(merged.history[2].status.includes("#2276592"), true);
});

