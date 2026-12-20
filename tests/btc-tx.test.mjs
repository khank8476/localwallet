import assert from "node:assert/strict";
import test from "node:test";
import btcHandler from "../api/btc.js";
import { buildAndSignBtcTx, estimateP2wpkhFeeSats } from "../src/chains/btc/tx.js";

const TEST_MNEMONIC =
  "abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon about";
const MAINNET_DEST = "bc1qcr8te4kr609gcawutmrza0j4xv80jy8z306fyu";
const TESTNET_DEST = "tb1q6rz28mcfaxtmd6vspku9q9n3h9d8g92z86k8w8";

function fakeUtxo(value = 100_000, vout = 0) {
  return {
    txid: "11".repeat(32),
    vout,
    value,
  };
}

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

test("builds and signs a valid BIP-84 SegWit transaction with change", async () => {
  const signed = await buildAndSignBtcTx({
    mnemonic: TEST_MNEMONIC,
    derivationPath: "m/84'/0'/0'/0/0",
    networkName: "mainnet",
    utxos: [fakeUtxo(100_000)],
    toAddress: MAINNET_DEST,
    amountSats: 50_000,
    feeRateSatVb: 2,
  });

  const expectedFee = estimateP2wpkhFeeSats(1, 2, 2);
  assert.equal(signed.inputsUsed, 1);
  assert.equal(signed.feeSats, expectedFee);
  assert.equal(signed.changeSats, 100_000 - 50_000 - expectedFee);
  assert.equal(signed.txid.length, 64);
  assert.ok(signed.hex.startsWith("020000000001"), "Expected SegWit v2 tx with witness marker");
});

test("absorbs sub-dust change into fee instead of creating dust output", async () => {
  const feeNoChange = estimateP2wpkhFeeSats(1, 1, 2);
  const amount = 50_000;
  // Total = amount + feeNoChange + 200 sats (below 546 dust limit)
  const signed = await buildAndSignBtcTx({
    mnemonic: TEST_MNEMONIC,
    derivationPath: "m/84'/0'/0'/0/0",
    networkName: "mainnet",
    utxos: [fakeUtxo(amount + feeNoChange + 200)],
    toAddress: MAINNET_DEST,
    amountSats: amount,
    feeRateSatVb: 2,
  });

  assert.equal(signed.changeSats, 0);
  assert.equal(signed.feeSats, feeNoChange + 200);
});

test("hack: rejects insufficient balance, cross-network dest, and invalid fee rate", async () => {
  await assert.rejects(() =>
    buildAndSignBtcTx({
      mnemonic: TEST_MNEMONIC,
      derivationPath: "m/84'/0'/0'/0/0",
      networkName: "mainnet",
      utxos: [fakeUtxo(1_000)],
      toAddress: MAINNET_DEST,
      amountSats: 50_000,
      feeRateSatVb: 2,
    })
  );

  await assert.rejects(() =>
    buildAndSignBtcTx({
      mnemonic: TEST_MNEMONIC,
      derivationPath: "m/84'/0'/0'/0/0",
      networkName: "mainnet",
      utxos: [fakeUtxo(100_000)],
      toAddress: TESTNET_DEST,
      amountSats: 50_000,
      feeRateSatVb: 2,
    })
  );

  await assert.rejects(() =>
    buildAndSignBtcTx({
      mnemonic: TEST_MNEMONIC,
      derivationPath: "m/84'/0'/0'/0/0",
      networkName: "mainnet",
      utxos: [fakeUtxo(100_000)],
      toAddress: MAINNET_DEST,
      amountSats: 50_000,
      feeRateSatVb: -5,
    })
  );
});

test("hack: /api/btc POST blocks non-/tx paths and invalid hex payloads", async () => {
  const r1 = makeMockRes();
  await btcHandler({ method: "POST", query: { net: "mainnet", path: "/v1/fees" }, body: { hex: "ab".repeat(60) } }, r1);
  assert.equal(r1.statusCode, 400);

  const r2 = makeMockRes();
  await btcHandler({ method: "POST", query: { net: "mainnet", path: "/tx" }, body: { hex: "not-hex!!" } }, r2);
  assert.equal(r2.statusCode, 400);
});

