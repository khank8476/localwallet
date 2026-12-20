import assert from "node:assert/strict";
import test from "node:test";
import streamHandler, { ALLOWED_CHAINS } from "../api/stream.js";
import { getTxExplorerUrl } from "../src/core/explorer.js";
import { detectIncomingActivity } from "../src/core/live-monitor.js";

function mockSseRes() {
  return {
    statusCode: 200,
    headers: {},
    chunks: [],
    ended: false,
    body: null,
    setHeader(k, v) {
      this.headers[k] = v;
    },
    status(c) {
      this.statusCode = c;
      return this;
    },
    json(p) {
      this.body = p;
      this.ended = true;
      return this;
    },
    write(chunk) {
      this.chunks.push(String(chunk));
    },
    end() {
      this.ended = true;
    },
    flushHeaders() {},
  };
}

test("ALLOWED_CHAINS covers all 17 supported blockchains", () => {
  assert.equal(ALLOWED_CHAINS.size, 17);
  for (const id of [
    "btc", "ltc", "eth", "base", "arbitrum", "optimism", "polygon", "gnosis",
    "doge", "dash", "bch", "sol", "trx", "xlm", "xno", "ton", "xmr",
  ]) {
    assert.ok(ALLOWED_CHAINS.has(id), `Missing chain ${id}`);
  }
});

test("hack: /api/stream rejects non-GET, disallowed chains, and bad addresses", async () => {
  const r1 = mockSseRes();
  await streamHandler({ method: "POST", query: { chain: "btc", address: "tb1q" + "a".repeat(38) } }, r1);
  assert.equal(r1.statusCode, 405);

  const r2 = mockSseRes();
  await streamHandler({ method: "GET", query: { chain: "evil", address: "a".repeat(34) } }, r2);
  assert.equal(r2.statusCode, 400);

  const r3 = mockSseRes();
  await streamHandler({ method: "GET", query: { chain: "btc", address: "short" } }, r3);
  assert.equal(r3.statusCode, 400);

  const r4 = mockSseRes();
  await streamHandler({ method: "GET", query: { chain: "btc", net: "../bad", address: "a".repeat(34) } }, r4);
  assert.equal(r4.statusCode, 400);
});

test("/api/stream emits valid text/event-stream headers and ready event", async () => {
  const res = mockSseRes();
  await streamHandler(
    {
      method: "GET",
      query: {
        chain: "btc",
        net: "testnet",
        address: "tb1qcr8te4kr609gcawutmrza0j4xv80jy8z306fyu",
        oneshot: "1",
      },
    },
    res
  );
  assert.equal(res.statusCode, 200);
  assert.equal(res.headers["Content-Type"], "text/event-stream; charset=utf-8");
  assert.equal(res.headers["Cache-Control"], "no-cache, no-transform");
  const payload = res.chunks.join("");
  assert.ok(payload.includes("retry: 3000"));
  assert.ok(payload.includes("event: ready"));
  assert.ok(payload.includes('"status":"live"'));
  assert.equal(res.ended, true);
});

test("detectIncomingActivity ignores baseline/identical snapshots and catches real updates", () => {
  const base = {
    chain: "btc",
    net: "testnet",
    balance: "10000",
    txCount: 1,
    latestTxId: "tx1",
    pendingCount: 0,
  };
  assert.equal(detectIncomingActivity(null, base), null);
  assert.equal(detectIncomingActivity(base, { ...base }), null);
  assert.equal(detectIncomingActivity(base, { ...base, chain: "eth" }), null);

  const incoming = detectIncomingActivity(base, {
    ...base,
    balance: "25000",
    txCount: 2,
    latestTxId: "tx2",
    pendingCount: 1,
  });
  assert.ok(incoming);
  assert.equal(incoming.newTx, true);
  assert.equal(incoming.balanceChanged, true);
  assert.equal(incoming.pendingCount, 1);
  assert.equal(incoming.latestTxId, "tx2");
});

test("getTxExplorerUrl builds safe https links for all chains and blocks bad IDs", () => {
  const sampleHex = "a".repeat(64);
  assert.equal(getTxExplorerUrl("btc", "testnet", sampleHex), `https://mempool.space/testnet/tx/${sampleHex}`);
  assert.equal(getTxExplorerUrl("sol", "devnet", sampleHex), `https://explorer.solana.com/tx/${sampleHex}?cluster=devnet`);
  assert.equal(getTxExplorerUrl("ton", "testnet", sampleHex), `https://testnet.tonviewer.com/transaction/${sampleHex}`);
  assert.equal(getTxExplorerUrl("eth", "sepolia", `0x${sampleHex}`), `https://eth-sepolia.blockscout.com/tx/0x${sampleHex}`);
  assert.equal(getTxExplorerUrl("btc", "mainnet", "short"), null);
  assert.equal(getTxExplorerUrl("btc", "mainnet", "javascript:alert(1)//"), null);
  for (const id of ALLOWED_CHAINS) {
    const url = getTxExplorerUrl(id, "mainnet", sampleHex);
    assert.ok(url && url.startsWith("https://"), `Expected https explorer URL for ${id}, got ${url}`);
  }
});

