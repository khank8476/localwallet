import assert from "node:assert/strict";
import test from "node:test";
import ltcHandler from "../api/ltc.js";
import { createLtcAdapter, validateLtcAddress } from "../src/chains/ltc/adapter.js";
import { CHAINS } from "../src/chains/registry.js";

const TEST_MNEMONIC =
  "abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon about";

function makeMockRes() {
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

test("derives real Litecoin BIP-84 mainnet (ltc1q) and testnet (tltc1q) addresses", async () => {
  const prod = createLtcAdapter("production");
  const staging = createLtcAdapter("staging");

  const mainAddr = await prod.derivePreviewAddress(TEST_MNEMONIC);
  const testAddr = await staging.derivePreviewAddress(TEST_MNEMONIC);

  assert.ok(mainAddr.startsWith("ltc1q"), `Expected ltc1q..., got ${mainAddr}`);
  assert.ok(testAddr.startsWith("tltc1q"), `Expected tltc1q..., got ${testAddr}`);
  assert.notEqual(mainAddr, testAddr);

  assert.equal(validateLtcAddress(mainAddr, "mainnet"), mainAddr);
  assert.equal(validateLtcAddress(testAddr, "testnet"), testAddr);
});

test("builds and signs a valid Litecoin BIP-84 SegWit transaction locally", async () => {
  const prod = createLtcAdapter("production");
  const mainAddr = await prod.derivePreviewAddress(TEST_MNEMONIC);

  const signed = await prod.buildSignedTx({
    mnemonic: TEST_MNEMONIC,
    utxos: [{ txid: "22".repeat(32), vout: 0, value: 200_000 }],
    toAddress: mainAddr,
    amountSats: 100_000,
    feeRateSatVb: 2,
  });

  assert.equal(signed.inputsUsed, 1);
  assert.equal(signed.txid.length, 64);
  assert.ok(signed.hex.startsWith("020000000001"));
  assert.equal(signed.feeSats + signed.changeSats + 100_000, 200_000);
});

test("hack: blocks cross-network LTC address mixups", async () => {
  const mainAddr = await createLtcAdapter("production").derivePreviewAddress(TEST_MNEMONIC);
  const testAddr = await createLtcAdapter("staging").derivePreviewAddress(TEST_MNEMONIC);

  assert.throws(() => validateLtcAddress(testAddr, "mainnet"));
  assert.throws(() => validateLtcAddress(mainAddr, "testnet"));
  assert.throws(() => validateLtcAddress("bc1qcr8te4kr609gcawutmrza0j4xv80jy8z306fyu", "mainnet"));
});

test("hack: /api/ltc blocks SSRF, disallowed networks, and invalid tx hex", async () => {
  const r1 = makeMockRes();
  await ltcHandler({ query: { net: "mainnet", path: "/../../etc/passwd" } }, r1);
  assert.equal(r1.statusCode, 400);

  const r2 = makeMockRes();
  await ltcHandler({ query: { net: "regtest", path: "/v1/fees/recommended" } }, r2);
  assert.equal(r2.statusCode, 400);

  const r3 = makeMockRes();
  await ltcHandler({ method: "POST", query: { net: "mainnet", path: "/tx" }, body: { hex: "bad!" } }, r3);
  assert.equal(r3.statusCode, 400);
});

test("curated tab copy is set for every chain and distinct across families", () => {
  for (const c of CHAINS) {
    assert.ok(c.addressPlaceholder && c.addressPlaceholder.length > 0);
    assert.ok(c.amountLabel && c.amountLabel.length > 0);
    assert.ok(c.sendSubtitle && c.sendSubtitle.length > 0);
  }
  const byId = Object.fromEntries(CHAINS.map((c) => [c.id, c]));
  assert.notEqual(byId.btc.addressPlaceholder, byId.xmr.addressPlaceholder);
  assert.notEqual(byId.btc.addressPlaceholder, byId.ltc.addressPlaceholder);
  assert.notEqual(byId.btc.addressPlaceholder, byId.eth.addressPlaceholder);
});
