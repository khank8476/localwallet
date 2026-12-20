import assert from "node:assert/strict";
import test from "node:test";
import utxoHandler from "../api/utxo.js";
import { validateCashAddr } from "../src/chains/utxo/cashaddr.js";
import {
  createUtxoFamilyAdapters,
  validateP2pkhAddress,
} from "../src/chains/utxo/networks.js";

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

test("derives real Dogecoin (D...), BCH CashAddr (bitcoincash:q...), and Dash (X...)", async () => {
  const prod = Object.fromEntries(createUtxoFamilyAdapters("production").map((c) => [c.id, c]));
  const stage = Object.fromEntries(createUtxoFamilyAdapters("staging").map((c) => [c.id, c]));

  const dogeMain = await prod.doge.derivePreviewAddress(TEST_MNEMONIC);
  const bchMain = await prod.bch.derivePreviewAddress(TEST_MNEMONIC);
  const dashMain = await prod.dash.derivePreviewAddress(TEST_MNEMONIC);

  assert.ok(dogeMain.startsWith("D"), `Expected DOGE D..., got ${dogeMain}`);
  assert.ok(bchMain.startsWith("bitcoincash:q"), `Expected BCH CashAddr, got ${bchMain}`);
  assert.ok(dashMain.startsWith("X"), `Expected DASH X..., got ${dashMain}`);

  const dogeTest = await stage.doge.derivePreviewAddress(TEST_MNEMONIC);
  const bchTest = await stage.bch.derivePreviewAddress(TEST_MNEMONIC);
  const dashTest = await stage.dash.derivePreviewAddress(TEST_MNEMONIC);
  assert.ok(/^[mn]/.test(dogeTest), `Expected DOGE testnet m/n..., got ${dogeTest}`);
  assert.ok(bchTest.startsWith("bchtest:q"), `Expected bchtest:q..., got ${bchTest}`);
  assert.ok(dashTest.startsWith("y"), `Expected DASH testnet y..., got ${dashTest}`);

  assert.equal(validateP2pkhAddress(dogeMain, prod.doge.networkParams, "DOGE"), dogeMain);
  assert.equal(validateCashAddr(bchMain, "mainnet"), bchMain);
  assert.equal(validateCashAddr(bchTest, "testnet"), bchTest);
  assert.equal(validateP2pkhAddress(dashMain, prod.dash.networkParams, "DASH"), dashMain);
});

test("hack: rejects cross-network UTXO & CashAddr mixups and broken checksums", async () => {
  const prod = Object.fromEntries(createUtxoFamilyAdapters("production").map((c) => [c.id, c]));
  const stage = Object.fromEntries(createUtxoFamilyAdapters("staging").map((c) => [c.id, c]));
  const dogeMain = await prod.doge.derivePreviewAddress(TEST_MNEMONIC);
  const dashMain = await prod.dash.derivePreviewAddress(TEST_MNEMONIC);
  const bchMain = await prod.bch.derivePreviewAddress(TEST_MNEMONIC);
  const bchTest = await stage.bch.derivePreviewAddress(TEST_MNEMONIC);

  assert.throws(() => validateP2pkhAddress(dogeMain, prod.dash.networkParams, "DASH"));
  assert.throws(() => validateP2pkhAddress(dashMain, prod.doge.networkParams, "DOGE"));
  assert.throws(() => validateCashAddr(bchTest, "mainnet"));
  assert.throws(() => validateCashAddr(bchMain, "testnet"));

  const badBch = bchMain.slice(0, -1) + (bchMain.endsWith("q") ? "p" : "q");
  assert.throws(() => validateCashAddr(badBch, "mainnet"));
});

test("hack: /api/utxo blocks disallowed coins, networks, and malformed addresses", async () => {
  const r1 = makeMockRes();
  await utxoHandler({ query: { coin: "scam", net: "mainnet", address: "D" + "A".repeat(33) } }, r1);
  assert.equal(r1.statusCode, 400);

  const r2 = makeMockRes();
  await utxoHandler({ query: { coin: "doge", net: "regtest", address: "D" + "A".repeat(33) } }, r2);
  assert.equal(r2.statusCode, 400);

  const r3 = makeMockRes();
  await utxoHandler({ query: { coin: "doge", net: "mainnet", address: "../etc/passwd" } }, r3);
  assert.equal(r3.statusCode, 400);

  const r4 = makeMockRes();
  await utxoHandler({ query: { coin: "doge", net: "testnet", address: "n" + "A".repeat(33) } }, r4);
  assert.equal(r4.statusCode, 200);
  assert.equal(r4.body.balance, "0.00000000");
});
