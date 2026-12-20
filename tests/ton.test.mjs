import assert from "node:assert/strict";
import test from "node:test";
import tonHandler from "../api/ton.js";
import { createTonAdapter } from "../src/chains/ton/adapter.js";
import { validateTonAddress } from "../src/chains/ton/ton.js";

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

test("derives real 48-char TON mainnet (UQ...) and testnet (0Q...) friendly addresses", async () => {
  const mainnet = createTonAdapter("production");
  const testnet = createTonAdapter("staging");

  const mainAddr = await mainnet.derivePreviewAddress(TEST_MNEMONIC);
  const testAddr = await testnet.derivePreviewAddress(TEST_MNEMONIC);

  assert.equal(mainAddr.length, 48);
  assert.equal(testAddr.length, 48);
  assert.ok(mainAddr.startsWith("UQ"), `Expected UQ..., got ${mainAddr}`);
  assert.ok(testAddr.startsWith("0Q"), `Expected 0Q..., got ${testAddr}`);
  assert.equal(validateTonAddress(mainAddr), mainAddr);
  assert.equal(validateTonAddress(testAddr), testAddr);
});

test("hack: rejects corrupted TON CRC16 checksum and malformed addresses", async () => {
  const mainAddr = await createTonAdapter("production").derivePreviewAddress(TEST_MNEMONIC);
  const last = mainAddr.slice(-1);
  const tampered = mainAddr.slice(0, -1) + (last === "A" ? "B" : "A");

  assert.throws(() => validateTonAddress(tampered));
  assert.throws(() => validateTonAddress("short"));
  assert.throws(() => validateTonAddress("bc1qcr8te4kr609gcawutmrza0j4xv80jy8z306fyu"));
});

test("hack: /api/ton blocks disallowed networks, bad addresses, and invalid BoC POST", async () => {
  const r1 = makeMockRes();
  await tonHandler({ query: { net: "evil", address: "A".repeat(48) } }, r1);
  assert.equal(r1.statusCode, 400);

  const r2 = makeMockRes();
  await tonHandler({ query: { net: "mainnet", address: "../admin" } }, r2);
  assert.equal(r2.statusCode, 400);

  const r3 = makeMockRes();
  await tonHandler({ method: "POST", query: { net: "mainnet" }, body: { boc: "bad!" } }, r3);
  assert.equal(r3.statusCode, 400);
});

