import assert from "node:assert/strict";
import test from "node:test";
import ethHandler from "../api/eth.js";
import { createEthAdapter } from "../src/chains/eth/adapter.js";
import { toChecksumAddress, validateEthAddress } from "../src/chains/eth/keys.js";
import { buildAndSignEthTx, parseEthToWei, rlpEncode } from "../src/chains/eth/tx.js";
import { CHAINS } from "../src/chains/registry.js";

// Official BIP-44 Ethereum test vector for "abandon ... about" at m/44'/60'/0'/0/0
const TEST_MNEMONIC =
  "abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon about";
const EXPECTED_ETH_ADDR = "0x9858EfFD232B4033E47d90003D41EC34EcaEda94";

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

test("BIP-44 Ethereum address matches official reference vector bit-for-bit", async () => {
  const prod = createEthAdapter("production");
  const addr = await prod.derivePreviewAddress(TEST_MNEMONIC);
  assert.equal(addr, EXPECTED_ETH_ADDR);
  assert.equal(toChecksumAddress(addr.toLowerCase()), EXPECTED_ETH_ADDR);
});

test("hack: rejects invalid EIP-55 checksums and malformed ETH addresses", () => {
  assert.equal(validateEthAddress(EXPECTED_ETH_ADDR), EXPECTED_ETH_ADDR);
  assert.equal(validateEthAddress(EXPECTED_ETH_ADDR.toLowerCase()), EXPECTED_ETH_ADDR);

  // Flip case of 'E' -> 'e' in mixed-case checksummed address
  const badChecksum = EXPECTED_ETH_ADDR.replace("EfFD", "efFD");
  assert.throws(() => validateEthAddress(badChecksum));
  assert.throws(() => validateEthAddress("0x1234"));
  assert.throws(() => validateEthAddress("bc1qcr8te4kr609gcawutmrza0j4xv80jy8z306fyu"));
});

test("RLP encodes bytes/lists canonically and parses ETH to exact integer wei", () => {
  assert.deepEqual(rlpEncode(new Uint8Array(0)), new Uint8Array([0x80]));
  assert.deepEqual(rlpEncode(new Uint8Array([0x0f])), new Uint8Array([0x0f]));
  assert.deepEqual(rlpEncode([]), new Uint8Array([0xc0]));

  assert.equal(parseEthToWei("1"), 10n ** 18n);
  assert.equal(parseEthToWei("0.015"), 15_000_000_000_000_000n);
  assert.throws(() => parseEthToWei("-1"));
  assert.throws(() => parseEthToWei("0"));
  assert.throws(() => parseEthToWei("abc"));
});

test("builds and signs a valid EIP-1559 (Type 2) Ethereum transaction", async () => {
  const signed = await buildAndSignEthTx({
    mnemonic: TEST_MNEMONIC,
    derivationPath: "m/44'/60'/0'/0/0",
    chainId: 11155111, // Sepolia
    nonce: 0,
    toAddress: EXPECTED_ETH_ADDR,
    valueWei: parseEthToWei("0.01"),
    maxPriorityFeePerGasWei: 1_500_000_000n,
    maxFeePerGasWei: 10_000_000_000n,
  });

  assert.equal(signed.from, EXPECTED_ETH_ADDR);
  assert.ok(signed.rawHex.startsWith("0x02"), "Expected EIP-1559 type 0x02 tx");
  assert.match(signed.txHash, /^0x[0-9a-f]{64}$/);
});

test("hack: /api/eth blocks non-POST, privileged RPC methods, and invalid raw tx hex", async () => {
  const getRes = makeMockRes();
  await ethHandler({ method: "GET", query: { net: "mainnet" }, body: {} }, getRes);
  assert.equal(getRes.statusCode, 405);

  for (const method of ["personal_unlockAccount", "eth_accounts", "admin_addPeer"]) {
    const res = makeMockRes();
    await ethHandler({ method: "POST", query: { net: "mainnet" }, body: { method } }, res);
    assert.equal(res.statusCode, 400);
  }

  const badNet = makeMockRes();
  await ethHandler({ method: "POST", query: { net: "evil" }, body: { method: "eth_blockNumber" } }, badNet);
  assert.equal(badNet.statusCode, 400);

  const badHex = makeMockRes();
  await ethHandler({ method: "POST", query: { net: "sepolia" }, body: { method: "eth_sendRawTransaction", params: ["not-hex"] } }, badHex);
  assert.equal(badHex.statusCode, 400);
});

test("all active EVM chains have valid chainId and sendSubtitle", () => {
  const evm = CHAINS.filter((c) => c.family === "evm");
  assert.ok(evm.length >= 6, `Expected at least 6 EVM chains, got ${evm.length}`);
  assert.equal(new Set(evm.map((c) => c.chainId)).size, evm.length, "Chain IDs must be unique");
  for (const c of evm) {
    assert.ok(c.sendSubtitle.includes(c.name) || c.sendSubtitle.includes("EIP-1559"));
  }
});

