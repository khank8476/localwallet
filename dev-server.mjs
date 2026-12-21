/**
 * Zero-dependency local dev server for localwallet.
 * - Serves built static files from `dist/` with strict security headers.
 * - Executes local stateless proxies (`/api/btc`, `/api/xmr`, `/api/swap`) so
 *   localhost behaves identically to Vercel Serverless Functions.
 */
import http from "node:http";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import btcHandler from "./api/btc.js";
import ethHandler from "./api/eth.js";
import ltcHandler from "./api/ltc.js";
import nonEvmHandler from "./api/non-evm.js";
import streamHandler from "./api/stream.js";
import tonHandler from "./api/ton.js";
import utxoHandler from "./api/utxo.js";
import xmrHandler from "./api/xmr.js";
import swapHandler from "./api/swap.js";

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), "dist");
const PORT = Number(process.env.PORT || 3000);

// Load optional gitignored .env.local for local dev (never committed to git)
const envLocalPath = path.join(path.dirname(fileURLToPath(import.meta.url)), ".env.local");
if (fs.existsSync(envLocalPath)) {
  for (const line of fs.readFileSync(envLocalPath, "utf8").split(/\r?\n/)) {
    const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.+?)\s*$/);
    if (m && !process.env[m[1]]) process.env[m[1]] = m[2].replace(/^['"]|['"]$/g, "");
  }
}

const API_ROUTES = {
  "/api/btc": btcHandler,
  "/api/eth": ethHandler,
  "/api/ltc": ltcHandler,
  "/api/non-evm": nonEvmHandler,
  "/api/ton": tonHandler,
  "/api/utxo": utxoHandler,
  "/api/xmr": xmrHandler,
  "/api/swap": swapHandler,
};

const MIME = {
  ".html": "text/html; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".js": "application/javascript; charset=utf-8",
  ".mjs": "application/javascript; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".wasm": "application/wasm",
};

function readJsonBody(req) {
  return new Promise((resolve) => {
    const chunks = [];
    let size = 0;
    req.on("data", (c) => {
      size += c.length;
      if (size <= 64 * 1024) chunks.push(c);
    });
    req.on("end", () => {
      try {
        resolve(chunks.length ? JSON.parse(Buffer.concat(chunks).toString("utf8")) : {});
      } catch {
        resolve({});
      }
    });
    req.on("error", () => resolve({}));
  });
}

function adaptResponse(nodeRes) {
  return {
    setHeader(k, v) {
      nodeRes.setHeader(k, v);
    },
    status(code) {
      nodeRes.statusCode = code;
      return this;
    },
    json(obj) {
      nodeRes.setHeader("Content-Type", "application/json");
      nodeRes.end(JSON.stringify(obj));
      return this;
    },
    send(body) {
      nodeRes.end(body);
      return this;
    },
  };
}

const server = http.createServer(async (req, res) => {
  const parsedUrl = new URL(req.url || "/", `http://127.0.0.1:${PORT}`);
  const urlPath = parsedUrl.pathname;

  // Dedicated streaming route for Server-Sent Events (no response buffering)
  if (urlPath === "/api/stream") {
    const query = Object.fromEntries(parsedUrl.searchParams.entries());
    req.query = query;
    return streamHandler(req, res);
  }

  // Route local /api/* calls to the exact same handlers deployed on Vercel
  if (API_ROUTES[urlPath]) {
    const query = Object.fromEntries(parsedUrl.searchParams.entries());
    const body = req.method === "POST" ? await readJsonBody(req) : {};
    const fakeReq = { method: req.method, query, body };
    const fakeRes = adaptResponse(res);
    return API_ROUTES[urlPath](fakeReq, fakeRes);
  }

  let relPath = urlPath === "/" ? "index.html" : urlPath.replace(/^\/+/, "");
  if (relPath === "favicon.ico") {
    relPath = "assets/favicon.svg";
  }
  const fullPath = path.resolve(ROOT, relPath);

  if (!fullPath.startsWith(ROOT + path.sep) && fullPath !== path.join(ROOT, "index.html")) {
    res.writeHead(403, { "Content-Type": "text/plain" });
    return res.end("Forbidden");
  }

  fs.readFile(fullPath, (err, data) => {
    if (err) {
      res.writeHead(404, { "Content-Type": "text/plain" });
      return res.end("Not found");
    }
    const ext = path.extname(fullPath).toLowerCase();
    res.writeHead(200, {
      "Content-Type": MIME[ext] || "application/octet-stream",
      "Content-Security-Policy": "frame-ancestors 'none'",
      "X-Content-Type-Options": "nosniff",
      "X-Frame-Options": "DENY",
      "Referrer-Policy": "no-referrer",
      "Cache-Control": "no-store",
    });
    res.end(data);
  });
});

server.listen(PORT, "127.0.0.1", () => {
  console.log(`localwallet running at http://127.0.0.1:${PORT} (static dist/ + local /api/*)`);
});
