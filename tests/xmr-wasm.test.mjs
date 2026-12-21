import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import xmrHandler from "../api/xmr.js";
import { mnemonicToSeed } from "../src/core/seed.js";
import {
  bip39SeedToXmrSeed32,
  deriveMoneroKeysFromSeed,
  deriveMoneroSubaddress,
} from "../src/chains/xmr/keys.js";
import {
  parseXmrToPiconero,
  prepareMoneroSignRequest,
  selectRingDecoys,
  XMR_RING_SIZE,
} from "../src/chains/xmr/tx-prepare.js";
import {
  createWebCryptoRngSeedHex,
  deriveXmrAddressWasm,
  isXmrWasmReady,
  registerXmrWasm,
  signMoneroRingCtTx,
  validateXmrAddressWasm,
} from "../src/chains/xmr/wasm-bridge.js";

function mockRes() {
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

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const WASM_JS = path.join(ROOT, "src/chains/xmr/wasm/localwallet_xmr_wasm.js");
const WASM_BIN = path.join(ROOT, "src/chains/xmr/wasm/localwallet_xmr_wasm_bg.wasm");

test("createWebCryptoRngSeedHex returns 64 random hex chars", () => {
  const a = createWebCryptoRngSeedHex();
  const b = createWebCryptoRngSeedHex();
  assert.equal(a.length, 64);
  assert.match(a, /^[0-9a-f]{64}$/);
  assert.notEqual(a, b);
});

test("compiled XMR WASM loads and validates requests safely", async (t) => {
  if (!fs.existsSync(WASM_JS) || !fs.existsSync(WASM_BIN)) {
    t.skip("XMR WASM not built yet — run wasm-pack build in xmr-wasm/.");
    return;
  }

  const wasmMod = await import(`file://${WASM_JS.replace(/\\/g, "/")}`);
  await wasmMod.default({ module_or_path: fs.readFileSync(WASM_BIN) });
  assert.equal(wasmMod.wasm_version(), "0.1.0");

  registerXmrWasm({
    signRingCtTx: (params) => JSON.parse(wasmMod.sign_ringct_tx(JSON.stringify(params))),
    validateAddress: wasmMod.validate_address,
    deriveAddress: wasmMod.derive_address,
  });
  assert.equal(isXmrWasmReady(), true);

  await assert.rejects(() => signMoneroRingCtTx({}));
  if (typeof wasmMod.validate_address === "function") {
    assert.throws(() => validateXmrAddressWasm("invalid", "mainnet"));
  }
  if (typeof wasmMod.derive_address === "function") {
    assert.throws(() => deriveXmrAddressWasm("bad", "bad", "mainnet", 0, 0));

    // Bit-for-bit cross-check: audited Rust monero-wallet v0.2.0 vs JS derivation
    const toHex = (b) => Array.from(b, (x) => x.toString(16).padStart(2, "0")).join("");
    const bip = await mnemonicToSeed(
      "abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon about"
    );
    for (const [net, derivPath] of [
      ["mainnet", "m/44'/128'/0'/0/0"],
      ["stagenet", "m/44'/1'/0'/0/0"],
    ]) {
      const xseed = bip39SeedToXmrSeed32(bip, derivPath, net);
      const keys = deriveMoneroKeysFromSeed(xseed, net);

      const rustPrimary = deriveXmrAddressWasm(toHex(keys.spendPub), toHex(keys.viewSec), net, 0, 0);
      assert.equal(rustPrimary, keys.address, `${net} primary address must match Rust monero-wallet bit-for-bit`);
      assert.equal(validateXmrAddressWasm(keys.address, net), keys.address);

      const jsSub1 = deriveMoneroSubaddress(keys, 0, 1, net);
      const rustSub1 = deriveXmrAddressWasm(toHex(keys.spendPub), toHex(keys.viewSec), net, 0, 1);
      assert.equal(rustSub1, jsSub1, `${net} subaddress #1 must match Rust monero-wallet bit-for-bit`);
      assert.equal(validateXmrAddressWasm(jsSub1, net), jsSub1);
    }
  }
});

test("parseXmrToPiconero parses exact 12 decimals and rejects bad inputs", () => {
  assert.equal(parseXmrToPiconero("1"), 1_000_000_000_000n);
  assert.equal(parseXmrToPiconero("0.000000000001"), 1n);
  assert.throws(() => parseXmrToPiconero("0"));
  assert.throws(() => parseXmrToPiconero("-0.1"));
  assert.throws(() => parseXmrToPiconero("1.0000000000001"));
  assert.throws(() => parseXmrToPiconero("abc"));
});

test("selectRingDecoys returns sorted unique ring containing real output", () => {
  const realIdx = 420;
  const ring = selectRingDecoys(realIdx, 1000, XMR_RING_SIZE);
  assert.equal(ring.length, 16);
  assert.equal(new Set(ring).size, 16);
  assert.ok(ring.includes(realIdx));
  for (let i = 1; i < ring.length; i++) {
    assert.ok(ring[i] > ring[i - 1], "Ring indices must be strictly sorted ascending");
  }
  assert.throws(() => selectRingDecoys(10, 5));
});

test("prepareMoneroSignRequest builds clean piconero payload", () => {
  const req = prepareMoneroSignRequest({
    network: "stagenet",
    spendPubHex: "aa".repeat(32),
    spendKeyHex: "bb".repeat(32),
    viewKeyHex: "cc".repeat(32),
    destination: "5" + "1".repeat(94),
    amountStr: "0.25",
    feePerByte: 20000,
    inputs: [{ globalOutputIndex: 55 }],
  });
  assert.equal(req.amount_piconero, "250000000000");
  assert.equal(req.network, "stagenet");
});

test("hack: /api/xmr validates bounds for get_outs, get_transactions, and block headers", async () => {
  const r1 = mockRes();
  await xmrHandler({ method: "POST", query: { net: "mainnet" }, body: { method: "get_outs", outputs: [] } }, r1);
  assert.equal(r1.statusCode, 400);

  const r2 = mockRes();
  await xmrHandler({ method: "POST", query: { net: "mainnet" }, body: { method: "get_transactions", txs_hashes: ["not-hex"] } }, r2);
  assert.equal(r2.statusCode, 400);

  const r3 = mockRes();
  await xmrHandler(
    { method: "POST", query: { net: "mainnet" }, body: { method: "get_block_headers_range", params: { start_height: 0, end_height: 500 } } },
    r3
  );
  assert.equal(r3.statusCode, 400);

  const r4 = mockRes();
  await xmrHandler({ method: "POST", query: { net: "mainnet" }, body: { method: "stop_daemon" } }, r4);
  assert.equal(r4.statusCode, 400);
});

