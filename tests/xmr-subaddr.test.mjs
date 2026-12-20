import assert from "node:assert/strict";
import test from "node:test";
import {
  createNextSubaddress,
  getNextUnusedIndex,
  getSubaddressMeta,
  toggleSubaddressUsed,
} from "../src/chains/xmr/subaddresses.js";

test("defaults to subaddress #1 (primary #0 hidden by default)", () => {
  const payload = { mnemonic: "test" };
  const list = getSubaddressMeta(payload);
  assert.equal(list.length, 1);
  assert.equal(list[0].index, 1);
  assert.equal(list[0].used, false);
  assert.equal(getNextUnusedIndex(payload), 1);
});

test("creates sequential labeled subaddresses and tracks used markers", () => {
  let payload = { mnemonic: "test" };
  const r2 = createNextSubaddress(payload, "Exchange");
  payload = r2.payload;
  assert.equal(r2.index, 2);

  const r3 = createNextSubaddress(payload, "");
  payload = r3.payload;
  assert.equal(r3.index, 3);

  assert.equal(getSubaddressMeta(payload).length, 3);
  assert.equal(getSubaddressMeta(payload)[1].label, "Exchange");
  assert.equal(getSubaddressMeta(payload)[2].label, "Subaddress #3");

  // Marking #1 as Used shifts default unused pointer to #2
  payload = toggleSubaddressUsed(payload, 1);
  assert.equal(getSubaddressMeta(payload)[0].used, true);
  assert.equal(getNextUnusedIndex(payload), 2);

  // Toggling again marks it Unused
  payload = toggleSubaddressUsed(payload, 1);
  assert.equal(getSubaddressMeta(payload)[0].used, false);
  assert.equal(getNextUnusedIndex(payload), 1);
});

test("hack: rejects primary #0 toggle, XSS labels, and overlong labels", () => {
  const payload = { mnemonic: "test" };
  assert.throws(() => toggleSubaddressUsed(payload, 0));
  assert.throws(() => toggleSubaddressUsed(payload, -1));
  assert.throws(() => toggleSubaddressUsed(payload, 99));
  assert.throws(() => createNextSubaddress(payload, "<img src=x onerror=alert(1)>"));
  assert.throws(() => createNextSubaddress(payload, "A".repeat(40)));
});

