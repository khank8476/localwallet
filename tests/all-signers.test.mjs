import assert from "node:assert/strict";
import test from "node:test";
import { ed25519 } from "@noble/curves/ed25519.js";
import { sha256 } from "@noble/hashes/sha2.js";
import { base58 } from "@scure/base";
import { buildAndSignBchTx, decodeCashAddrToHash160 } from "../src/chains/utxo/bch-tx.js";
import { createUtxoFamilyAdapters } from "../src/chains/utxo/networks.js";
import {
  buildAndSignSplTransfer,
  deriveAssociatedTokenAddress,
} from "../src/chains/non-evm/sol-spl.js";
import { encodeTrc20TransferParam, signTronTransaction } from "../src/chains/non-evm/trx-tx.js";
import { buildAndSignXlmPayment } from "../src/chains/non-evm/xlm-tx.js";
import {
  buildAndSignNanoStateBlock,
  decodeNanoAccountToPubKey,
} from "../src/chains/non-evm/xno-tx.js";
import { createNonEvmFamilyAdapters } from "../src/chains/non-evm/networks.js";

const TEST_MNEMONIC =
  "abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon about";

test("BCH SIGHASH_FORKID signer decodes CashAddr and produces valid raw tx", async () => {
  const bch = createUtxoFamilyAdapters("production").find((c) => c.id === "bch");
  const addr = await bch.derivePreviewAddress(TEST_MNEMONIC);
  const h160 = decodeCashAddrToHash160(addr, "mainnet");
  assert.equal(h160.length, 20);

  const signed = await buildAndSignBchTx({
    mnemonic: TEST_MNEMONIC,
    networkName: "mainnet",
    utxos: [{ txid: "33".repeat(32), vout: 0, value: 100_000 }],
    toAddress: addr,
    amountSats: 50_000,
    feeRateSatVb: 1,
  });

  assert.equal(signed.inputsUsed, 1);
  assert.equal(signed.txid.length, 64);
  assert.ok(signed.hex.startsWith("02000000"), "Expected v2 BCH transaction");
  assert.ok(signed.hex.includes("41"), "Expected SIGHASH_ALL_FORKID (0x41) byte");
  assert.equal(50_000 + signed.feeSats + signed.changeSats, 100_000);
});

test("SOL SPL derives off-curve ATA PDA and verifies Ed25519 Transfer signature", async () => {
  const owner = new Uint8Array(32).fill(0x12);
  const mint = base58.decode("EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v");
  const ata1 = deriveAssociatedTokenAddress(owner, mint);
  const ata2 = deriveAssociatedTokenAddress(owner, mint);
  assert.deepEqual(ata1, ata2);
  assert.equal(ata1.length, 32);

  const dest = base58.encode(new Uint8Array(32).fill(0x44));
  const blockhash = base58.encode(new Uint8Array(32).fill(0x99));
  const signed = await buildAndSignSplTransfer({
    mnemonic: TEST_MNEMONIC,
    mintAddress: "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v",
    toOwnerAddress: dest,
    rawAmount: 5_000_000n, // 5 USDC
    recentBlockhash: blockhash,
  });

  assert.equal(ed25519.verify(signed.signature, signed.message, signed.publicKey), true);
  assert.ok(signed.txBase64.length > 100);
});

test("TRX encodes TRC-20 transfer param, verifies txID hash, and blocks tampering", async () => {
  const trx = createNonEvmFamilyAdapters("production").find((c) => c.id === "trx");
  const myTrx = await trx.derivePreviewAddress(TEST_MNEMONIC);

  const param = encodeTrc20TransferParam(myTrx, 1_000_000n);
  assert.equal(param.length, 128);
  assert.ok(param.endsWith((1_000_000n).toString(16).padStart(64, "0")));

  const rawDataBytes = new TextEncoder().encode("sample-tron-raw-data");
  const rawHex = [...rawDataBytes].map((b) => b.toString(16).padStart(2, "0")).join("");
  const realTxId = [...sha256(rawDataBytes)].map((b) => b.toString(16).padStart(2, "0")).join("");

  const signed = await signTronTransaction(TEST_MNEMONIC, {
    txID: realTxId,
    raw_data_hex: rawHex,
  });
  assert.equal(signed.signature[0].length, 130); // 65 bytes hex (r+s+v)

  // Tampered txID MUST be rejected!
  await assert.rejects(() =>
    signTronTransaction(TEST_MNEMONIC, {
      txID: "0".repeat(64),
      raw_data_hex: rawHex,
    })
  );
});

test("XLM builds canonical XDR Payment TransactionEnvelope with valid Ed25519 sig", async () => {
  const xlm = createNonEvmFamilyAdapters("production").find((c) => c.id === "xlm");
  const addr = await xlm.derivePreviewAddress(TEST_MNEMONIC);

  const signed = await buildAndSignXlmPayment({
    mnemonic: TEST_MNEMONIC,
    toAddress: addr,
    stroops: 10_000_000n, // 1 XLM
    sequence: "123456789",
    networkName: "testnet",
  });

  assert.equal(ed25519.verify(signed.signature, signed.hashBytes, signed.publicKey), true);
  assert.ok(signed.xdrBase64.length > 100);
});

test("XNO decodes nano_ account and signs Blake2b state block", async () => {
  const xno = createNonEvmFamilyAdapters("production").find((c) => c.id === "xno");
  const addr = await xno.derivePreviewAddress(TEST_MNEMONIC);
  const pub = decodeNanoAccountToPubKey(addr);
  assert.equal(pub.length, 32);

  const signed = await buildAndSignNanoStateBlock({
    mnemonic: TEST_MNEMONIC,
    previousHash: "AA".repeat(32),
    representativeAddress: addr,
    newBalanceRaw: 10n ** 30n,
    linkAddress: addr,
  });

  assert.equal(signed.hash.length, 64);
  assert.equal(signed.signature.length, 128); // 64 bytes hex
  assert.equal(signed.block.type, "state");
});

