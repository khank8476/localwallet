import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

test("release: vercel.json and _headers enforce strict security headers", () => {
  const vercel = JSON.parse(fs.readFileSync(path.join(ROOT, "vercel.json"), "utf8"));
  const vercelHeaders = vercel.headers[0].headers;
  const getHeader = (name) => vercelHeaders.find((h) => h.key === name)?.value;

  assert.equal(getHeader("Content-Security-Policy"), "frame-ancestors 'none'");
  assert.equal(getHeader("X-Content-Type-Options"), "nosniff");
  assert.equal(getHeader("X-Frame-Options"), "DENY");
  assert.equal(getHeader("Referrer-Policy"), "no-referrer");

  const cfHeaders = fs.readFileSync(path.join(ROOT, "_headers"), "utf8");
  assert.ok(cfHeaders.includes("frame-ancestors 'none'"));
  assert.ok(cfHeaders.includes("X-Content-Type-Options: nosniff"));
  assert.ok(cfHeaders.includes("Referrer-Policy: no-referrer"));
});

test("hack: index.html has zero inline styles, zero inline scripts, zero external CDNs", () => {
  const html = fs.readFileSync(path.join(ROOT, "index.html"), "utf8");
  assert.equal(/\sstyle="/i.test(html), false, "Inline style attributes are forbidden");
  assert.equal(/frame-ancestors/i.test(html), false, "frame-ancestors belongs in HTTP header");
  assert.equal(/https?:\/\//i.test(html), false, "External CDN/URL links are forbidden");
  assert.equal(/<script(?![^>]*\bsrc=)[^>]*>/i.test(html), false, "Inline <script> is forbidden");
});

test("hack: src/main.js uses textContent only (no innerHTML XSS sinks)", () => {
  const mainJs = fs.readFileSync(path.join(ROOT, "src/main.js"), "utf8");
  assert.equal(mainJs.includes("innerHTML"), false, "innerHTML is forbidden");
  assert.equal(mainJs.includes("outerHTML"), false, "outerHTML is forbidden");
  assert.equal(mainJs.includes("eval("), false, "eval is forbidden");
});

test("release: dist/ contains all required static assets after build", () => {
  const required = ["index.html", "app.js", "styles/vintage.css", "assets/favicon.svg", "_headers"];
  for (const rel of required) {
    assert.ok(fs.existsSync(path.join(ROOT, "dist", rel)), `Missing dist/${rel}`);
  }
});

