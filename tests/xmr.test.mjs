import assert from "node:assert/strict";
import test from "node:test";
import { createXmrAdapter, validateXmrAddress } from "../src/chains/xmr/adapter.js";
import {
  CVTS_RECORD_BYTES,
  encodeCvtsBatch,
  MAX_CVTS_BATCH_RECORDS,
  parseCvtsBatch,
} from "../src/chains/xmr/cvts.js";
import {
  bip39SeedToXmrSeed32,
  deriveMoneroKeysFromSeed,
  deriveMoneroSubaddress,
} from "../src/chains/xmr/keys.js";
import { isXmrWasmReady, signMoneroRingCtTx } from "../src/chains/xmr/wasm-bridge.js";
import {
  checkOutputOwnership,
  computeKeyDerivation,
  computeViewTag,
  deriveOneTimePublicKey,
  filterCvtsCandidates,
} from "../src/chains/xmr/scanner.js";
import { mnemonicToSeed } from "../src/core/seed.js";

const TEST_MNEMONIC =
  "abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon about";

const FAKE_MAINNET_STD = "4" + "A".repeat(94);
const FAKE_MAINNET_SUB = "8" + "B".repeat(94);
const FAKE_STAGENET_STD = "5" + "C".repeat(94);
const FAKE_STAGENET_SUB = "7" + "D".repeat(94);

test("derives real 95-char Monero Ed25519 mainnet (4...) and stagenet (5...) addresses", async () => {
  const staging = createXmrAdapter("staging");
  const prod = createXmrAdapter("production");
  const stageAddr = await staging.derivePreviewAddress(TEST_MNEMONIC);
  const prodAddr = await prod.derivePreviewAddress(TEST_MNEMONIC);

  assert.equal(stageAddr.length, 95);
  assert.equal(prodAddr.length, 95);
  assert.ok(stageAddr.startsWith("5"), `Expected stagenet 5..., got ${stageAddr}`);
  assert.ok(prodAddr.startsWith("4"), `Expected mainnet 4..., got ${prodAddr}`);
  assert.notEqual(stageAddr, prodAddr);

  // Must pass strict Monero Base58 & network validation
  assert.equal(validateXmrAddress(prodAddr, "mainnet"), prodAddr);
  assert.equal(validateXmrAddress(stageAddr, "stagenet"), stageAddr);
});

test("Monero key derivation is deterministic and distinct across networks", async () => {
  const bip39 = await mnemonicToSeed(TEST_MNEMONIC);
  const s1 = bip39SeedToXmrSeed32(bip39, "m/44'/128'/0'/0/0", "mainnet");
  const s2 = bip39SeedToXmrSeed32(bip39, "m/44'/128'/0'/0/0", "mainnet");
  const s3 = bip39SeedToXmrSeed32(bip39, "m/44'/1'/0'/0/0", "stagenet");

  assert.deepEqual(s1, s2);
  assert.notDeepEqual(s1, s3);

  const k1 = deriveMoneroKeysFromSeed(s1, "mainnet");
  const k2 = deriveMoneroKeysFromSeed(s2, "mainnet");
  assert.equal(k1.address, k2.address);
  assert.equal(k1.spendPub.length, 32);
  assert.equal(k1.viewPub.length, 32);
});

test("hack: validates XMR addresses and blocks cross-network mixups & bad Base58", () => {
  assert.equal(validateXmrAddress(FAKE_MAINNET_STD, "mainnet"), FAKE_MAINNET_STD);
  assert.equal(validateXmrAddress(FAKE_MAINNET_SUB, "mainnet"), FAKE_MAINNET_SUB);
  assert.equal(validateXmrAddress(FAKE_STAGENET_STD, "stagenet"), FAKE_STAGENET_STD);
  assert.equal(validateXmrAddress(FAKE_STAGENET_SUB, "stagenet"), FAKE_STAGENET_SUB);

  assert.throws(() => validateXmrAddress(FAKE_STAGENET_STD, "mainnet"));
  assert.throws(() => validateXmrAddress(FAKE_MAINNET_STD, "stagenet"));
  assert.throws(() => validateXmrAddress("4" + "A".repeat(50), "mainnet"));
  assert.throws(() => validateXmrAddress("4" + "0".repeat(94), "mainnet"));
  assert.throws(() => validateXmrAddress("4" + "O".repeat(94), "mainnet"));
  assert.throws(() => validateXmrAddress("4" + "I".repeat(94), "mainnet"));
  assert.throws(() => validateXmrAddress("4" + "l".repeat(94), "mainnet"));
});

test("CVTS binary batch encodes and decodes 45-byte records accurately", () => {
  const pub = new Uint8Array(32);
  pub.fill(0xab);

  const raw = encodeCvtsBatch([
    {
      blockHeight: 3_300_123,
      txIndex: 7,
      txPubKey: pub,
      viewTag: 0x4f,
      globalOutputIndex: 99_123_456,
    },
  ]);
  assert.equal(raw.byteLength, CVTS_RECORD_BYTES);

  const decoded = parseCvtsBatch(raw);
  assert.equal(decoded.length, 1);
  assert.equal(decoded[0].blockHeight, 3_300_123);
  assert.equal(decoded[0].txIndex, 7);
  assert.equal(decoded[0].viewTag, 0x4f);
  assert.equal(decoded[0].globalOutputIndex, 99_123_456);
  assert.deepEqual(decoded[0].txPubKey, pub);
});

test("hack: CVTS parser rejects truncated buffers and oversized DoS batches", () => {
  assert.throws(() => parseCvtsBatch(new Uint8Array(10)));
  assert.throws(() =>
    parseCvtsBatch(new Uint8Array((MAX_CVTS_BATCH_RECORDS + 1) * CVTS_RECORD_BYTES))
  );
  assert.deepEqual(parseCvtsBatch(new Uint8Array(0)), []);
});

test("real Monero stealth-address & 1-byte view-tag scanner detects owned outputs", () => {
  // Receiver keys
  const receiverSeed = new Uint8Array(32).fill(0x22);
  const receiver = deriveMoneroKeysFromSeed(receiverSeed, "mainnet");

  // Unrelated stranger keys
  const strangerSeed = new Uint8Array(32).fill(0x77);
  const stranger = deriveMoneroKeysFromSeed(strangerSeed, "mainnet");

  // Simulated sender creates a one-time tx keypair (r, R = r*G)
  const senderSeed = new Uint8Array(32).fill(0x55);
  const sender = deriveMoneroKeysFromSeed(senderSeed, "mainnet");
  const txPubKey = sender.spendPub; // R

  // Sender computes shared secret D = 8 * r * A_receiver and output key P
  const senderDerivation = computeKeyDerivation(sender.spendSec, receiver.viewPub);
  const outputIndex = 0;
  const viewTag = computeViewTag(senderDerivation, outputIndex);
  const outputPubKey = deriveOneTimePublicKey(senderDerivation, outputIndex, receiver.spendPub);

  // Receiver MUST detect ownership via DH symmetry (8*a*R == 8*r*A)
  const ownedCheck = checkOutputOwnership({
    viewSec: receiver.viewSec,
    spendPub: receiver.spendPub,
    txPubKey,
    outputIndex,
    outputPubKey,
    viewTag,
  });
  assert.equal(ownedCheck.viewTagMatched, true);
  assert.equal(ownedCheck.owned, true);

  // Wrong view tag must short-circuit to NOT owned
  const badTag = checkOutputOwnership({
    viewSec: receiver.viewSec,
    spendPub: receiver.spendPub,
    txPubKey,
    outputIndex,
    outputPubKey,
    viewTag: (viewTag + 1) & 0xff,
  });
  assert.equal(badTag.viewTagMatched, false);
  assert.equal(badTag.owned, false);

  // Stranger MUST NOT detect ownership
  const strangerCheck = checkOutputOwnership({
    viewSec: stranger.viewSec,
    spendPub: stranger.spendPub,
    txPubKey,
    outputIndex,
    outputPubKey,
  });
  assert.equal(strangerCheck.owned, false);

  // CVTS batch filter returns only matching candidate
  const matches = filterCvtsCandidates(
    [
      { blockHeight: 100, txIndex: 0, txPubKey, viewTag, globalOutputIndex: 1 },
      { blockHeight: 100, txIndex: 1, txPubKey, viewTag: (viewTag + 7) & 0xff, globalOutputIndex: 2 },
    ],
    { viewSec: receiver.viewSec, spendPub: receiver.spendPub }
  );
  assert.equal(matches.length, 1);
  assert.equal(matches[0].globalOutputIndex, 1);
});

test("derives real 95-char Monero subaddresses (8... mainnet / 7... stagenet)", async () => {
  const mainnet = createXmrAdapter("production");
  const stagenet = createXmrAdapter("staging");

  const primaryMain = await mainnet.deriveSubaddress(TEST_MNEMONIC, 0, 0);
  const subMain1 = await mainnet.deriveSubaddress(TEST_MNEMONIC, 0, 1);
  const subMain2 = await mainnet.deriveSubaddress(TEST_MNEMONIC, 0, 2);
  const subStage1 = await stagenet.deriveSubaddress(TEST_MNEMONIC, 0, 1);

  assert.ok(primaryMain.startsWith("4"));
  assert.ok(subMain1.startsWith("8"), `Expected 8..., got ${subMain1}`);
  assert.ok(subMain2.startsWith("8"), `Expected 8..., got ${subMain2}`);
  assert.ok(subStage1.startsWith("7"), `Expected 7..., got ${subStage1}`);
  assert.notEqual(subMain1, subMain2);
  assert.equal(validateXmrAddress(subMain1, "mainnet"), subMain1);
  assert.equal(validateXmrAddress(subStage1, "stagenet"), subStage1);

  // Deterministic check
  const bip39 = await mnemonicToSeed(TEST_MNEMONIC);
  const seed32 = bip39SeedToXmrSeed32(bip39, "m/44'/128'/0'/0/0", "mainnet");
  const keys = deriveMoneroKeysFromSeed(seed32, "mainnet");
  assert.equal(deriveMoneroSubaddress(keys, 0, 1, "mainnet"), subMain1);
});

test("hack: XMR WASM bridge fails cleanly when RingCT module is not loaded", async () => {
  assert.equal(isXmrWasmReady(), false);
  await assert.rejects(() => signMoneroRingCtTx({}));
});
