import assert from "node:assert/strict";
import test from "node:test";
import {
  createBtcAdapter,
  validateBtcAddress,
  validateBtcSendAmount,
} from "../src/chains/btc/adapter.js";
import { generateMnemonic, validateMnemonic } from "../src/core/seed.js";

// Official BIP-39 / BIP-84 reference test vector
const TEST_MNEMONIC =
  "abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon about";
const EXPECTED_MAINNET_BIP84_0 = "bc1qcr8te4kr609gcawutmrza0j4xv80jy8z306fyu";

test("BIP-39 generates valid 12-word and 24-word mnemonics", () => {
  const m12 = generateMnemonic(128);
  const m24 = generateMnemonic(256);
  assert.equal(m12.split(" ").length, 12);
  assert.equal(m24.split(" ").length, 24);
  assert.equal(validateMnemonic(m12), true);
  assert.equal(validateMnemonic(m24), true);
});

test("hack: rejects invalid BIP-39 wordlist words and bad checksums", () => {
  assert.equal(validateMnemonic("notarealword abandon abandon about"), false);
  // Flip last word to break SHA-256 checksum
  assert.equal(
    validateMnemonic(
      "abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon"
    ),
    false
  );
});

test("BIP-84 mainnet vector matches official reference address bit-for-bit", async () => {
  const mainnet = createBtcAdapter("production");
  const addr = await mainnet.derivePreviewAddress(TEST_MNEMONIC);
  assert.equal(addr, EXPECTED_MAINNET_BIP84_0);
});

test("hack: staging derives testnet tb1q and never matches mainnet bc1q", async () => {
  const staging = createBtcAdapter("staging");
  const mainnet = createBtcAdapter("production");
  const stagingAddr = await staging.derivePreviewAddress(TEST_MNEMONIC);
  const mainnetAddr = await mainnet.derivePreviewAddress(TEST_MNEMONIC);

  assert.ok(stagingAddr.startsWith("tb1q"), `Expected tb1q..., got ${stagingAddr}`);
  assert.ok(mainnetAddr.startsWith("bc1q"), `Expected bc1q..., got ${mainnetAddr}`);
  assert.notEqual(stagingAddr, mainnetAddr);
});

test("hack: blocks cross-network BTC address mixups", async () => {
  const stagingAddr = await createBtcAdapter("staging").derivePreviewAddress(TEST_MNEMONIC);
  const mainnetAddr = EXPECTED_MAINNET_BIP84_0;

  // Testnet address must fail on mainnet and vice versa
  assert.throws(() => validateBtcAddress(stagingAddr, "mainnet"));
  assert.throws(() => validateBtcAddress(mainnetAddr, "testnet"));

  // Valid pairs pass
  assert.equal(validateBtcAddress(mainnetAddr, "mainnet"), mainnetAddr);
  assert.equal(validateBtcAddress(stagingAddr, "testnet"), stagingAddr);
});

test("hack: rejects negative, zero, float, NaN, and dust BTC amounts", () => {
  assert.throws(() => validateBtcSendAmount(0));
  assert.throws(() => validateBtcSendAmount(-1000));
  assert.throws(() => validateBtcSendAmount(1.5));
  assert.throws(() => validateBtcSendAmount(Number.NaN));
  assert.throws(() => validateBtcSendAmount(545)); // below 546-sat dust limit
  assert.equal(validateBtcSendAmount(546), 546);
  assert.equal(validateBtcSendAmount(100_000), 100_000);
});

