import assert from "node:assert/strict";
import test from "node:test";
import { ed25519 } from "@noble/curves/ed25519.js";
import tonHandler from "../api/ton.js";
import { bytesToBase64, CellBuilder, parseBoc, serializeBoc } from "../src/chains/ton/boc.js";
import { getTonJettons } from "../src/chains/ton/tokens.js";
import { validateTonAddress } from "../src/chains/ton/ton.js";
import {
  buildAndSignTonTransfer,
  buildJettonTransferBody,
  decodeTonFriendlyAddress,
  parseTonToNanoton,
} from "../src/chains/ton/tx.js";
import {
  buildWalletV4R2DataCell,
  buildWalletV4R2StateInit,
  registerWalletV4R2CodeBoc,
  WALLET_V4R2_CODE_HASH,
} from "../src/chains/ton/v4r2-code.js";

const TEST_MNEMONIC =
  "abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon about";

function mockRes() {
  return {
    statusCode: 200,
    headers: {},
    body: null,
    setHeader(k, v) {
      this.headers[k] = v;
    },
    status(code) {
      this.statusCode = code;
      return this;
    },
    json(payload) {
      this.body = payload;
      return this;
    },
    send(payload) {
      this.body = payload;
      return this;
    },
  };
}

test("serializeBoc emits official TON magic bytes 0xB5EE9C72", () => {
  const cell = new CellBuilder().storeUint(0xdeadbeef, 32).build();
  const boc = serializeBoc(cell);
  assert.equal(boc[0], 0xb5);
  assert.equal(boc[1], 0xee);
  assert.equal(boc[2], 0x9c);
  assert.equal(boc[3], 0x72);
});

test("official USDT Jetton Master passes validateTonAddress", () => {
  const jettons = getTonJettons("mainnet");
  assert.equal(jettons.length, 1);
  assert.equal(jettons[0].symbol, "USDT");
  assert.equal(jettons[0].decimals, 6);
  const valid = validateTonAddress(jettons[0].address);
  assert.equal(valid, jettons[0].address);
});

test("decodeTonFriendlyAddress handles both friendly and raw hex formats", () => {
  const usdt = getTonJettons("mainnet")[0].address;
  const fromFriendly = decodeTonFriendlyAddress(usdt);
  const hex = Array.from(fromFriendly.hash)
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
  const fromRaw = decodeTonFriendlyAddress(`${fromFriendly.workchain}:${hex}`);
  assert.equal(fromRaw.workchain, fromFriendly.workchain);
  assert.deepEqual(fromRaw.hash, fromFriendly.hash);
});

test("parseTonToNanoton validates strictly", () => {
  assert.equal(parseTonToNanoton("1"), 1_000_000_000n);
  assert.equal(parseTonToNanoton("0.000000001"), 1n);
  assert.equal(parseTonToNanoton("2.5"), 2_500_000_000n);
  assert.throws(() => parseTonToNanoton("0"));
  assert.throws(() => parseTonToNanoton("-1"));
  assert.throws(() => parseTonToNanoton("1.0000000001"));
  assert.throws(() => parseTonToNanoton("abc"));
});

test("buildAndSignTonTransfer produces verifiable Ed25519 signature and BoC", async () => {
  const usdtMaster = getTonJettons("mainnet")[0].address;
  const signed = await buildAndSignTonTransfer({
    mnemonic: TEST_MNEMONIC,
    toAddress: usdtMaster,
    amountNanoton: 1_000_000_000n,
    seqno: 3,
    testnet: false,
  });
  const ok = ed25519.verify(signed.signature, signed.signingHash, signed.publicKey);
  assert.equal(ok, true);
  const bocBytes = Uint8Array.from(Buffer.from(signed.bocBase64, "base64"));
  assert.deepEqual(Array.from(bocBytes.slice(0, 4)), [0xb5, 0xee, 0x9c, 0x72]);
});

test("buildJettonTransferBody encodes TEP-74 op 0x0f8a7ea5", () => {
  const usdtMaster = getTonJettons("mainnet")[0].address;
  const body = buildJettonTransferBody({
    rawAmount: 1_500_000n,
    toAddress: usdtMaster,
    responseAddress: usdtMaster,
  });
  const data = body.getAugmentedData();
  const op =
    ((data[0] << 24) | (data[1] << 16) | (data[2] << 8) | data[3]) >>> 0;
  assert.equal(op, 0x0f8a7ea5);
  assert.equal(body.hash().length, 32);
});

test("api/ton mode=tokens returns empty array on testnet and blocks invalid input", async () => {
  const usdtMaster = getTonJettons("mainnet")[0].address;
  const resTestnet = mockRes();
  await tonHandler({ method: "GET", query: { net: "testnet", mode: "tokens", address: usdtMaster } }, resTestnet);
  assert.equal(resTestnet.statusCode, 200);
  assert.deepEqual(resTestnet.body, { tokens: [] });

  const resBadNet = mockRes();
  await tonHandler({ method: "GET", query: { net: "evilnet", mode: "tokens", address: usdtMaster } }, resBadNet);
  assert.equal(resBadNet.statusCode, 400);

  const resBadAddr = mockRes();
  await tonHandler({ method: "GET", query: { net: "mainnet", mode: "tokens", address: "not-valid" } }, resBadAddr);
  assert.equal(resBadAddr.statusCode, 400);
});

test("parseBoc round-trips nested cells with unaligned bit lengths and rejects bad magic", () => {
  const child = new CellBuilder().storeUint(0b10101, 5).build();
  const root = new CellBuilder().storeUint(0x1234, 16).storeBit(1).storeRef(child).build();
  const boc = serializeBoc(root);
  const parsed = parseBoc(bytesToBase64(boc));
  assert.deepEqual(parsed.hash(), root.hash());
  assert.equal(parsed.bits.length, 17);
  assert.equal(parsed.refs.length, 1);
  assert.deepEqual(parsed.refs[0].bits, [1, 0, 1, 0, 1]);

  const bad = new Uint8Array(boc);
  bad[0] = 0x00;
  assert.throws(() => parseBoc(bad), /magic/i);
});

test("wallet v4r2 data/StateInit layout and SHA-256 code-hash tamper protection", () => {
  assert.equal(
    WALLET_V4R2_CODE_HASH,
    "feb5ff6820e2ff0d9483e7e0d62c817d846789fb4ae580c878866d959dabd5c0"
  );
  const pubKey = new Uint8Array(32).fill(0xab);
  const dataCell = buildWalletV4R2DataCell(pubKey);
  assert.equal(dataCell.bits.length, 321); // 32 seqno + 32 subwallet + 256 pubkey + 1 plugin bit

  const fakeCode = new CellBuilder().storeUint(0xdeadbeef, 32).build();
  const stateInit = buildWalletV4R2StateInit(pubKey, fakeCode);
  assert.deepEqual(stateInit.bits, [0, 0, 1, 1, 0]);
  assert.equal(stateInit.refs.length, 2);

  // Tampered/wrong code BoC must be strictly rejected
  const fakeBocB64 = bytesToBase64(serializeBoc(fakeCode));
  assert.throws(() => registerWalletV4R2CodeBoc(fakeBocB64), /code hash mismatch/i);
});

test("buildAndSignTonTransfer attaches StateInit only on first deploy (seqno === 0)", async () => {
  const usdtMaster = getTonJettons("mainnet")[0].address;
  const mockCode = new CellBuilder().storeUint(0xcafebabe, 32).build();

  const deployTx = await buildAndSignTonTransfer({
    mnemonic: TEST_MNEMONIC,
    toAddress: usdtMaster,
    amountNanoton: 500_000_000n,
    seqno: 0,
    codeCell: mockCode,
  });
  assert.equal(deployTx.attachedStateInit, true);
  assert.equal(deployTx.isCanonicalV4R2, true);

  const regularTx = await buildAndSignTonTransfer({
    mnemonic: TEST_MNEMONIC,
    toAddress: usdtMaster,
    amountNanoton: 500_000_000n,
    seqno: 1,
    codeCell: mockCode,
  });
  assert.equal(regularTx.attachedStateInit, false);
  assert.equal(regularTx.from, deployTx.from);
});
