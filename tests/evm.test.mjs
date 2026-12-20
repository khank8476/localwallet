import assert from "node:assert/strict";
import test from "node:test";
import ethHandler from "../api/eth.js";
import { createEvmFamilyAdapters } from "../src/chains/evm/networks.js";

const TEST_MNEMONIC =
  "abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon about";
const EXPECTED_ADDR = "0x9858EfFD232B4033E47d90003D41EC34EcaEda94";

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

test("all 5 EVM family networks configure exact mainnet and testnet chainIds", () => {
  const prod = Object.fromEntries(createEvmFamilyAdapters("production").map((c) => [c.id, c]));
  const stage = Object.fromEntries(createEvmFamilyAdapters("staging").map((c) => [c.id, c]));

  assert.equal(prod.base.chainId, 8453);
  assert.equal(stage.base.chainId, 84532);

  assert.equal(prod.arbitrum.chainId, 42161);
  assert.equal(stage.arbitrum.chainId, 421614);

  assert.equal(prod.optimism.chainId, 10);
  assert.equal(stage.optimism.chainId, 11155420);

  assert.equal(prod.polygon.chainId, 137);
  assert.equal(stage.polygon.chainId, 80002);

  assert.equal(prod.gnosis.chainId, 100);
  assert.equal(stage.gnosis.chainId, 10200);
});

test("every EVM family adapter derives the official address and signs EIP-1559 tx", async () => {
  const adapters = createEvmFamilyAdapters("staging");
  for (const chain of adapters) {
    const addr = await chain.derivePreviewAddress(TEST_MNEMONIC);
    assert.equal(addr, EXPECTED_ADDR, `${chain.id} address mismatch`);

    const signed = await chain.buildSignedTx({
      mnemonic: TEST_MNEMONIC,
      toAddress: EXPECTED_ADDR,
      amountEth: "0.001",
      gasPriceWei: 1_000_000_000n,
      nonce: 0,
    });
    assert.ok(signed.rawHex.startsWith("0x02"), `${chain.id} must produce EIP-1559 tx`);
    assert.match(signed.txHash, /^0x[0-9a-f]{64}$/);
  }
});

test("hack: /api/eth blocks disallowed EVM networks and privileged methods", async () => {
  const badNet = makeMockRes();
  await ethHandler({ method: "POST", query: { net: "fake-l2" }, body: { method: "eth_blockNumber" } }, badNet);
  assert.equal(badNet.statusCode, 400);

  const badMethod = makeMockRes();
  await ethHandler({ method: "POST", query: { net: "base" }, body: { method: "debug_traceTransaction" } }, badMethod);
  assert.equal(badMethod.statusCode, 400);
});

