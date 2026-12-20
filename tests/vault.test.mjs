import assert from "node:assert/strict";
import test from "node:test";
import {
  assessPinStrength,
  decryptVault,
  decryptVaultWithSessionKey,
  encryptVault,
  encryptVaultWithSessionKey,
  reencryptVaultWithSessionKey,
} from "../src/core/vault.js";
import { CHAINS } from "../src/chains/registry.js";

test("encrypts and decrypts vault round-trip with random salt and IV", async () => {
  const payload = { mnemonic: "amber anchor atlas cedar cipher clover" };
  const e1 = await encryptVault(payload, "maple-8492", { iterations: 10_000, env: "staging" });
  const e2 = await encryptVault(payload, "maple-8492", { iterations: 10_000, env: "staging" });

  assert.notEqual(e1.salt, e2.salt, "salt must be unique per encryption");
  assert.notEqual(e1.iv, e2.iv, "IV must be unique per encryption");
  assert.equal(e1.env, "staging");

  const decrypted = await decryptVault(e1, "maple-8492", {
    expectedEnv: "staging",
    minIterations: 10_000,
  });
  assert.deepEqual(decrypted, payload);
});

test("rejects wrong PIN and tampered iteration downgrade (AAD protection)", async () => {
  const env = await encryptVault({ mnemonic: "oak pine sage" }, "secure-pass-1", {
    iterations: 10_000,
    env: "staging",
  });

  await assert.rejects(() =>
    decryptVault(env, "wrong-pass-1", { expectedEnv: "staging", minIterations: 10_000 })
  );

  const downgraded = { ...env, iterations: 1 };
  await assert.rejects(() =>
    decryptVault(downgraded, "secure-pass-1", { expectedEnv: "staging", minIterations: 1 })
  );
});

test("enforces minimum PIN strength", () => {
  assert.equal(assessPinStrength("1234").ok, false);
  assert.equal(assessPinStrength("123456").ok, true);
  assert.equal(assessPinStrength("maple-river-8492").score, 3);
});

test("session CryptoKey re-encrypts smoothly with fresh IV and blocks cross-vault injection", async () => {
  const { envelope: envA, sessionKey: keyA } = await encryptVaultWithSessionKey(
    { mnemonic: "alpha beta" },
    "pass-alpha-1",
    { iterations: 10_000, env: "staging" }
  );
  const envB = await encryptVault({ mnemonic: "gamma delta" }, "pass-beta-2", {
    iterations: 10_000,
    env: "staging",
  });

  // Same-vault update uses fresh IV & decrypts cleanly with original PIN
  const updated = await reencryptVaultWithSessionKey(
    { mnemonic: "alpha beta", xmrSubaddresses: [{ index: 1, label: "Main", used: true }] },
    envA,
    keyA
  );
  assert.notEqual(updated.iv, envA.iv);
  const dec = await decryptVault(updated, "pass-alpha-1", {
    expectedEnv: "staging",
    minIterations: 10_000,
  });
  assert.equal(dec.xmrSubaddresses[0].used, true);

  // Attempting to use keyA to overwrite envB MUST fail to decrypt with envB's PIN
  const crossAttempt = await reencryptVaultWithSessionKey({ mnemonic: "injected" }, envB, keyA);
  await assert.rejects(() =>
    decryptVaultWithSessionKey(crossAttempt, "pass-beta-2", {
      expectedEnv: "staging",
      minIterations: 10_000,
    })
  );
});
