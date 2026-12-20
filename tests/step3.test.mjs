import assert from "node:assert/strict";
import test from "node:test";
import nonEvmHandler from "../api/non-evm.js";
import {
  addAddressBookEntry,
  getEntriesForChain,
  removeAddressBookEntry,
} from "../src/core/addressbook.js";
import { validateRpcUrl } from "../src/core/rpc-settings.js";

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

test("hack: /api/non-evm blocks unknown coins, networks, and malformed addresses", async () => {
  const r1 = makeMockRes();
  await nonEvmHandler({ query: { coin: "fake", net: "mainnet", address: "abc" } }, r1);
  assert.equal(r1.statusCode, 400);

  const r2 = makeMockRes();
  await nonEvmHandler({ query: { coin: "sol", net: "evilnet", address: "1".repeat(44) } }, r2);
  assert.equal(r2.statusCode, 400);

  const r3 = makeMockRes();
  await nonEvmHandler({ query: { coin: "trx", net: "mainnet", address: "../admin" } }, r3);
  assert.equal(r3.statusCode, 400);

  const r4 = makeMockRes();
  await nonEvmHandler({ query: { coin: "xno", net: "testnet", address: "nano_" + "1".repeat(60) } }, r4);
  assert.equal(r4.statusCode, 200);
  assert.equal(r4.body.balance, "0.000000");
});

test("encrypted address book adds, filters by chain, deduplicates, and removes cleanly", () => {
  let payload = { mnemonic: "test seed" };
  payload = addAddressBookEntry(payload, {
    chainId: "btc",
    label: "Hardware Vault",
    address: "bc1qcr8te4kr609gcawutmrza0j4xv80jy8z306fyu",
  });
  payload = addAddressBookEntry(payload, {
    chainId: "eth",
    label: "Cold ETH",
    address: "0x9858EfFD232B4033E47d90003D41EC34EcaEda94",
  });

  assert.equal(getEntriesForChain(payload, "btc").length, 1);
  assert.equal(getEntriesForChain(payload, "eth").length, 1);
  assert.equal(getEntriesForChain(payload, "xmr").length, 0);

  // Duplicate blocked
  assert.throws(() =>
    addAddressBookEntry(payload, {
      chainId: "btc",
      label: "Dup",
      address: "bc1qcr8te4kr609gcawutmrza0j4xv80jy8z306fyu",
    })
  );

  // HTML/XSS chars in label blocked
  assert.throws(() =>
    addAddressBookEntry(payload, {
      chainId: "xmr",
      label: "<script>alert(1)</script>",
      address: "4" + "A".repeat(94),
    })
  );

  const idToRemove = getEntriesForChain(payload, "btc")[0].id;
  payload = removeAddressBookEntry(payload, idToRemove);
  assert.equal(getEntriesForChain(payload, "btc").length, 0);
});

test("hack: custom RPC validator allows HTTPS & localhost but blocks MITM/XSS schemes", () => {
  assert.equal(validateRpcUrl(""), "");
  assert.equal(validateRpcUrl("https://eth.example.com/"), "https://eth.example.com");
  assert.equal(validateRpcUrl("http://127.0.0.1:18081/"), "http://127.0.0.1:18081");
  assert.equal(validateRpcUrl("http://localhost:8545"), "http://localhost:8545");

  assert.throws(() => validateRpcUrl("javascript:alert(1)"));
  assert.throws(() => validateRpcUrl("file:///etc/passwd"));
  assert.throws(() => validateRpcUrl("http://insecure-remote-node.com:8545"));
  assert.throws(() => validateRpcUrl("not a url"));
});

