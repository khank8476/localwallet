import assert from "node:assert/strict";
import test from "node:test";
import nonEvmHandler from "../api/non-evm.js";
import { validateNonEvmAddress } from "../src/chains/non-evm/networks.js";
import { getNonEvmTokens, NON_EVM_TOKENS } from "../src/chains/non-evm/tokens.js";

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

test("all registered SPL mints and TRC-20 contracts pass strict validation", () => {
  for (const tok of NON_EVM_TOKENS.sol) {
    assert.equal(tok.standard, "SPL");
    assert.equal(validateNonEvmAddress("sol", tok.address), tok.address);
    assert.equal(tok.decimals, 6);
  }
  for (const tok of NON_EVM_TOKENS.trx) {
    assert.equal(tok.standard, "TRC-20");
    assert.equal(validateNonEvmAddress("trx", tok.address), tok.address);
    assert.equal(tok.decimals, 6);
  }
  assert.deepEqual(getNonEvmTokens("xlm"), []);
});

test("hack: /api/non-evm mode=tokens blocks unsupported coins and returns safe empty testnet", async () => {
  const bad = makeMockRes();
  await nonEvmHandler({ query: { coin: "xlm", net: "mainnet", mode: "tokens", address: "G" + "A".repeat(55) } }, bad);
  assert.equal(bad.statusCode, 400);

  const solTest = makeMockRes();
  await nonEvmHandler({ query: { coin: "sol", net: "testnet", mode: "tokens", address: "1".repeat(44) } }, solTest);
  assert.equal(solTest.statusCode, 200);
  assert.deepEqual(solTest.body.tokens, []);

  const trxTest = makeMockRes();
  await nonEvmHandler({ query: { coin: "trx", net: "testnet", mode: "tokens", address: "T" + "A".repeat(33) } }, trxTest);
  assert.equal(trxTest.statusCode, 200);
  assert.deepEqual(trxTest.body.tokens, []);
});

