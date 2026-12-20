import assert from "node:assert/strict";
import test from "node:test";
import { ed25519 } from "@noble/curves/ed25519.js";
import { HDKey } from "@scure/bip32";
import { base58 } from "@scure/base";
import * as btc from "@scure/btc-signer";
import nonEvmHandler from "../api/non-evm.js";
import utxoHandler from "../api/utxo.js";
import {
  buildAndSignSolTransfer,
  parseSolToLamports,
  parseTrxToSun,
  parseXlmToStroops,
  parseXnoToRaw,
} from "../src/chains/non-evm/tx.js";
import { buildAndSignLegacyTx } from "../src/chains/utxo/legacy-tx.js";
import { createUtxoFamilyAdapters } from "../src/chains/utxo/networks.js";
import { mnemonicToSeed } from "../src/core/seed.js";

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

/** Creates a realistic raw funding transaction hex paying `amountSats` to `destAddr`. */
function buildFundingTxHex(destAddr, networkParams, amountSats) {
  const tx = new btc.Transaction({ allowUnknownInputs: true });
  tx.addInput({ txid: "aa".repeat(32), index: 0 });
  tx.addOutputAddress(destAddr, BigInt(amountSats), networkParams);
  return { txid: tx.id, hex: tx.hex };
}

test("builds and signs a real legacy P2PKH Dogecoin transaction with nonWitnessUtxo", async () => {
  const doge = createUtxoFamilyAdapters("production").find((c) => c.id === "doge");
  const myAddr = await doge.derivePreviewAddress(TEST_MNEMONIC);
  const funding = buildFundingTxHex(myAddr, doge.networkParams, 500_000);

  const signed = await buildAndSignLegacyTx({
    coinId: "doge",
    mnemonic: TEST_MNEMONIC,
    derivationPath: doge.derivationPath,
    networkParams: doge.networkParams,
    utxos: [{ txid: funding.txid, vout: 0, value: 500_000, nonWitnessUtxoHex: funding.hex }],
    toAddress: myAddr,
    amountSats: 200_000,
    feeRateSatVb: 2,
    dustLimitSats: 1000,
  });

  assert.equal(signed.inputsUsed, 1);
  assert.equal(signed.txid.length, 64);
  assert.ok(signed.hex.length > 200);
  assert.equal(200_000 + signed.feeSats + signed.changeSats, 500_000);
});

test("hack: legacy UTXO signer rejects missing nonWitnessUtxo and BCH FORKID", async () => {
  const prod = Object.fromEntries(createUtxoFamilyAdapters("production").map((c) => [c.id, c]));
  const dogeAddr = await prod.doge.derivePreviewAddress(TEST_MNEMONIC);

  await assert.rejects(() =>
    buildAndSignLegacyTx({
      coinId: "doge",
      mnemonic: TEST_MNEMONIC,
      derivationPath: prod.doge.derivationPath,
      networkParams: prod.doge.networkParams,
      utxos: [{ txid: "11".repeat(32), vout: 0, value: 500_000 }], // missing nonWitnessUtxoHex!
      toAddress: dogeAddr,
      amountSats: 100_000,
      feeRateSatVb: 2,
    })
  );

  await assert.rejects(() =>
    buildAndSignLegacyTx({
      coinId: "bch",
      mnemonic: TEST_MNEMONIC,
      derivationPath: prod.bch.derivationPath,
      networkParams: prod.bch.networkParams,
      utxos: [],
      toAddress: "bitcoincash:qqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqfnhks603",
      amountSats: 100_000,
      feeRateSatVb: 2,
    })
  );
});

test("builds, signs, and cryptographically verifies a real Solana SystemProgram::Transfer", async () => {
  const blockhash = base58.encode(new Uint8Array(32).fill(0x42));
  const dest = base58.encode(new Uint8Array(32).fill(0x11));

  const signed = await buildAndSignSolTransfer({
    mnemonic: TEST_MNEMONIC,
    toAddress: dest,
    lamports: 1_500_000n,
    recentBlockhash: blockhash,
  });

  assert.equal(signed.signature.length, 64);
  assert.ok(signed.txBase64.length > 100);
  // Cryptographic verification of the Ed25519 signature over the exact Solana wire message!
  assert.equal(ed25519.verify(signed.signature, signed.message, signed.publicKey), true);
});

test("exact BigInt decimal parsers work for SOL, TRX, XLM, XNO and reject bad inputs", () => {
  assert.equal(parseSolToLamports("1.5"), 1_500_000_000n);
  assert.equal(parseTrxToSun("2.25"), 2_250_000n);
  assert.equal(parseXlmToStroops("3.1"), 31_000_000n);
  assert.equal(parseXnoToRaw("1"), 10n ** 30n);

  assert.throws(() => parseSolToLamports("0"));
  assert.throws(() => parseTrxToSun("-1"));
  assert.throws(() => parseXlmToStroops("1.12345678")); // > 7 decimals
  assert.throws(() => parseXnoToRaw("abc"));
});

test("hack: /api/utxo and /api/non-evm POST reject malformed tx payloads", async () => {
  const r1 = makeMockRes();
  await utxoHandler({ method: "POST", query: { coin: "doge", net: "mainnet" }, body: { hex: "bad" } }, r1);
  assert.equal(r1.statusCode, 400);

  const r2 = makeMockRes();
  await nonEvmHandler({ method: "POST", query: { coin: "trx", net: "mainnet" }, body: { txBase64: "abc" } }, r2);
  assert.equal(r2.statusCode, 400);

  const r3 = makeMockRes();
  await nonEvmHandler({ method: "POST", query: { coin: "sol", net: "mainnet" }, body: { txBase64: "!!" } }, r3);
  assert.equal(r3.statusCode, 400);
});

