import assert from "node:assert/strict";
import test from "node:test";
import btcHandler from "../api/btc.js";
import xmrHandler from "../api/xmr.js";
import swapHandler from "../api/swap.js";
import { getEnvironmentConfig, getStorageKey } from "../src/core/env.js";
import {
  calculateBackoffMs,
  getLockoutRemainingMs,
  recordFailedAttempt,
  resetAttempts,
} from "../src/core/throttle.js";
import {
  decryptVault,
  encryptVault,
  parseImportedVaultJson,
} from "../src/core/vault.js";

function flipFirstByteBase64(b64) {
  const buf = Buffer.from(b64, "base64");
  buf[0] ^= 0x01;
  return buf.toString("base64");
}

function makeMockRes() {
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

test("hack: 1-bit flip in ciphertext, IV, or salt breaks decryption", async () => {
  const env = await encryptVault({ mnemonic: "sage river lantern" }, "strong-pass-9", {
    iterations: 10_000,
    env: "staging",
  });

  for (const field of ["ciphertext", "iv", "salt"]) {
    const tampered = { ...env, [field]: flipFirstByteBase64(env[field]) };
    await assert.rejects(
      () => decryptVault(tampered, "strong-pass-9", { expectedEnv: "staging", minIterations: 10_000 }),
      `Expected ${field} tampering to fail`
    );
  }
});

test("hack: staging vault cannot be replayed into production (cross-env AAD guard)", async () => {
  const stagingVault = await encryptVault({ mnemonic: "cedar oak willow" }, "passphrase-42", {
    iterations: 100_000,
    env: "staging",
  });

  // Direct cross-env rejection
  await assert.rejects(() =>
    decryptVault(stagingVault, "passphrase-42", { expectedEnv: "production" })
  );

  // Even if attacker edits env field to "production", AAD tag fails!
  const spoofed = { ...stagingVault, env: "production" };
  await assert.rejects(() =>
    decryptVault(spoofed, "passphrase-42", { expectedEnv: "production" })
  );
});

test("hack: rejects prototype pollution, oversized JSON, and low-iteration backups", async () => {
  const valid = await encryptVault({ mnemonic: "pine stone" }, "passphrase-99", {
    iterations: 100_000,
    env: "production",
  });

  // Prototype pollution attempt
  const polluted = `{"__proto__":{"polluted":true},${JSON.stringify(valid).slice(1)}`;
  assert.throws(() => parseImportedVaultJson(polluted, { expectedEnv: "production" }));

  // Oversized backup bomb (>64 KB)
  const bomb = "a".repeat(70 * 1024);
  assert.throws(() => parseImportedVaultJson(bomb, { expectedEnv: "production" }));

  // Low-iteration downgrade on production import
  const weak = JSON.stringify({ ...valid, iterations: 500 });
  assert.throws(() => parseImportedVaultJson(weak, { expectedEnv: "production" }));

  // Legit production backup passes validation
  const ok = parseImportedVaultJson(JSON.stringify(valid), { expectedEnv: "production" });
  assert.equal(ok.env, "production");
});

test("hack: staging and production storage keys never collide", () => {
  assert.notEqual(
    getStorageKey("vault_v1", "staging"),
    getStorageKey("vault_v1", "production")
  );
  const stagingCfg = getEnvironmentConfig("staging");
  const prodCfg = getEnvironmentConfig("production");
  assert.notEqual(stagingCfg.vaultStorageKey, prodCfg.vaultStorageKey);
  assert.notEqual(stagingCfg.throttleStorageKey, prodCfg.throttleStorageKey);
  assert.equal(prodCfg.minImportIterations, 100_000);
});

test("hack: unlock throttle escalates backoff and resets on success", () => {
  let rec = resetAttempts();
  const t0 = 1_000_000;

  // First 3 attempts are free
  for (let i = 0; i < 3; i++) {
    rec = recordFailedAttempt(rec, t0);
    assert.equal(getLockoutRemainingMs(rec, t0), 0);
  }

  // 4th attempt -> 2s, 5th -> 4s, capped at 60s
  rec = recordFailedAttempt(rec, t0);
  assert.equal(getLockoutRemainingMs(rec, t0), 2000);
  rec = recordFailedAttempt(rec, t0);
  assert.equal(getLockoutRemainingMs(rec, t0), 4000);
  assert.equal(calculateBackoffMs(20), 60_000);

  rec = resetAttempts();
  assert.equal(getLockoutRemainingMs(rec, t0), 0);
});

test("hack: /api/btc blocks SSRF and path traversal", async () => {
  const maliciousPaths = [
    "/../../etc/passwd",
    "http://169.254.169.254/latest/meta-data",
    "/address/bc1qvalidaddress123/../../admin",
    "/v1/fees/recommended?evil=1",
  ];
  for (const path of maliciousPaths) {
    const res = makeMockRes();
    await btcHandler({ query: { path } }, res);
    assert.equal(res.statusCode, 400, `Expected 400 for path: ${path}`);
  }
});

test("hack: /api/xmr blocks non-POST, privileged RPC methods, and invalid tx hex", async () => {
  const getRes = makeMockRes();
  await xmrHandler({ method: "GET", body: {} }, getRes);
  assert.equal(getRes.statusCode, 405);

  for (const method of ["stop_daemon", "save_bc", "flush_txpool"]) {
    const res = makeMockRes();
    await xmrHandler({ method: "POST", body: { method } }, res);
    assert.equal(res.statusCode, 400, `Expected 400 for RPC method: ${method}`);
  }

  // Malformed or missing tx_as_hex on send_raw_transaction must be rejected
  const badHex = makeMockRes();
  await xmrHandler({ method: "POST", body: { method: "send_raw_transaction", tx_as_hex: "not-hex!!" } }, badHex);
  assert.equal(badHex.statusCode, 400);
});

test("hack: /api/swap blocks invalid pairs and malformed amounts", async () => {
  const badQueries = [
    { from: "BTC", to: "BTC", amount: "1" },
    { from: "DOGE", to: "XMR", amount: "10" },
    { from: "BTC", to: "XMR", amount: "-5" },
    { from: "BTC", to: "XMR", amount: "NaN" },
    { from: "BTC", to: "XMR", amount: "Infinity" },
  ];
  for (const query of badQueries) {
    const res = makeMockRes();
    await swapHandler({ query }, res);
    assert.equal(res.statusCode, 400, `Expected 400 for query: ${JSON.stringify(query)}`);
  }
});

