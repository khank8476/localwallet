import assert from "node:assert/strict";
import test from "node:test";
import { encodeQrMatrix, renderQrDataUrl, renderQrSvg } from "../src/core/qr.js";

const BTC_ADDR = "bc1qcr8te4kr609gcawutmrza0j4xv80jy8z306fyu";
const XMR_ADDR = "4" + "A".repeat(94);

test("offline QR encodes BTC Bech32 and XMR 95-char addresses cleanly", () => {
  const btcMat = encodeQrMatrix(BTC_ADDR);
  assert.equal(btcMat.size, 29); // Version 3-L (42 bytes fits cleanly in 53-byte V3-L capacity)
  assert.equal(btcMat.modules[0][0], 1); // Top-left finder corner dark
  assert.equal(btcMat.modules[0][6], 1); // Finder border dark
  assert.equal(btcMat.modules[1][1], 0); // Finder inner ring light

  const xmrMat = encodeQrMatrix(XMR_ADDR);
  assert.equal(xmrMat.size, 37); // Version 5 (95 bytes <= 106 byte V5-L capacity)
});

test("offline QR produces valid SVG and CSP-safe base64 data URL", () => {
  const svg = renderQrSvg(BTC_ADDR);
  assert.ok(svg.startsWith("<svg "));
  assert.ok(svg.includes("viewBox="));
  assert.ok(svg.endsWith("</svg>"));

  const url = renderQrDataUrl(BTC_ADDR);
  assert.ok(url.startsWith("data:image/svg+xml;base64,"));
});

test("hack: offline QR rejects empty and oversized payloads", () => {
  assert.throws(() => encodeQrMatrix(""));
  assert.throws(() => encodeQrMatrix("A".repeat(200)));
});
