import assert from "node:assert/strict";
import test from "node:test";
import {
  createNonEvmFamilyAdapters,
  validateNonEvmAddress,
} from "../src/chains/non-evm/networks.js";

const TEST_MNEMONIC =
  "abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon about";

test("derives real SOL, TRX (T...), XLM (G...), and XNO (nano_...) addresses", async () => {
  const chains = Object.fromEntries(createNonEvmFamilyAdapters("production").map((c) => [c.id, c]));

  const sol = await chains.sol.derivePreviewAddress(TEST_MNEMONIC);
  const trx = await chains.trx.derivePreviewAddress(TEST_MNEMONIC);
  const xlm = await chains.xlm.derivePreviewAddress(TEST_MNEMONIC);
  const xno = await chains.xno.derivePreviewAddress(TEST_MNEMONIC);

  assert.equal(validateNonEvmAddress("sol", sol), sol);
  assert.ok(trx.startsWith("T") && trx.length === 34, `Unexpected TRX: ${trx}`);
  assert.equal(validateNonEvmAddress("trx", trx), trx);
  assert.ok(xlm.startsWith("G") && xlm.length === 56, `Unexpected XLM: ${xlm}`);
  assert.equal(validateNonEvmAddress("xlm", xlm), xlm);
  assert.ok(xno.startsWith("nano_") && xno.length === 65, `Unexpected XNO: ${xno}`);
  assert.equal(validateNonEvmAddress("xno", xno), xno);
});

test("hack: rejects malformed non-EVM addresses and bad Tron Base58Check", async () => {
  const chains = Object.fromEntries(createNonEvmFamilyAdapters("production").map((c) => [c.id, c]));
  const trx = await chains.trx.derivePreviewAddress(TEST_MNEMONIC);
  const badTrx = trx.slice(0, -1) + (trx.endsWith("1") ? "2" : "1");

  assert.throws(() => validateNonEvmAddress("trx", badTrx));
  assert.throws(() => validateNonEvmAddress("sol", "0OIl_invalid"));
  assert.throws(() => validateNonEvmAddress("xlm", "S" + "A".repeat(55))); // secret key prefix blocked
  assert.throws(() => validateNonEvmAddress("xno", "xrb_short"));
});

