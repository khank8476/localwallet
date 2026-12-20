import assert from "node:assert/strict";
import test from "node:test";
import { assessPinStrength, decryptVault, encryptVault } from "../src/core/vault.js";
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

test("chain registry starts on BTC and includes XMR", () => {
  assert.equal(CHAINS[0].id, "btc");
  assert.ok(CHAINS.some((c) => c.id === "xmr"));
});
