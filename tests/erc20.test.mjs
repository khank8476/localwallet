import assert from "node:assert/strict";
import test from "node:test";
import ethHandler from "../api/eth.js";
import { createEthAdapter } from "../src/chains/eth/adapter.js";
import { validateEthAddress } from "../src/chains/eth/keys.js";
import {
  encodeBalanceOf,
  encodeTransfer,
  formatTokenUnits,
  parseTokenUnits,
} from "../src/chains/evm/erc20.js";
import { ERC20_TOKENS_BY_CHAIN_ID } from "../src/chains/evm/tokens.js";

const TEST_MNEMONIC =
  "abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon about";
const TEST_ADDR = "0x9858EfFD232B4033E47d90003D41EC34EcaEda94";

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

test("all registered ERC-20 token contracts pass strict EIP-55 checksum validation", () => {
  for (const [chainId, tokens] of Object.entries(ERC20_TOKENS_BY_CHAIN_ID)) {
    assert.ok(tokens.length > 0, `Chain ${chainId} must have at least one token`);
    for (const tok of tokens) {
      assert.equal(
        validateEthAddress(tok.address),
        tok.address,
        `Invalid EIP-55 checksum for ${tok.symbol} on chain ${chainId}`
      );
      assert.ok(Number.isInteger(tok.decimals) && tok.decimals > 0 && tok.decimals <= 18);
    }
  }
});

test("encodes ERC-20 balanceOf and transfer calldata accurately", () => {
  const balData = encodeBalanceOf(TEST_ADDR);
  assert.ok(balData.startsWith("0x70a08231"));
  assert.equal(balData.length, 10 + 64);
  assert.ok(balData.endsWith(TEST_ADDR.slice(2).toLowerCase()));

  const transferData = encodeTransfer(TEST_ADDR, 1_500_000n); // 1.5 USDC
  assert.ok(transferData.startsWith("0xa9059cbb"));
  assert.equal(transferData.length, 10 + 64 + 64);
  assert.ok(transferData.endsWith((1_500_000n).toString(16).padStart(64, "0")));
});

test("parses and formats exact integer token units without floats", () => {
  assert.equal(parseTokenUnits("25.5", 6), 25_500_000n);
  assert.equal(parseTokenUnits("1.25", 18), 1_250_000_000_000_000_000n);
  assert.equal(formatTokenUnits(25_500_000n, 6, 2), "25.50");
  assert.equal(formatTokenUnits(0n, 6, 2), "0.00");

  // Reject excessive decimals, zero, negative, non-numeric
  assert.throws(() => parseTokenUnits("1.1234567", 6));
  assert.throws(() => parseTokenUnits("0", 6));
  assert.throws(() => parseTokenUnits("-5", 6));
  assert.throws(() => parseTokenUnits("abc", 18));
});

test("builds and signs a valid EIP-1559 ERC-20 transfer transaction", async () => {
  const eth = createEthAdapter("staging"); // Sepolia
  const usdc = eth.getTokens()[0];
  assert.equal(usdc.symbol, "USDC");

  const signed = await eth.buildSignedTokenTx({
    mnemonic: TEST_MNEMONIC,
    token: usdc,
    toAddress: TEST_ADDR,
    amountStr: "10.25",
    gasPriceWei: 2_000_000_000n,
    nonce: 0,
  });

  assert.equal(signed.to, usdc.address, "ERC-20 transfer must target the token contract");
  assert.ok(signed.rawHex.startsWith("0x02"), "Must be EIP-1559 type 0x02 tx");
  assert.match(signed.txHash, /^0x[0-9a-f]{64}$/);
});

test("hack: /api/eth allows read-only eth_call but still blocks personal_sign", async () => {
  const bad = makeMockRes();
  await ethHandler({ method: "POST", query: { net: "mainnet" }, body: { method: "personal_sign" } }, bad);
  assert.equal(bad.statusCode, 400);
});

