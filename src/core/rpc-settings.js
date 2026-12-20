/**
 * Custom RPC / Node URL overrides (persisted per environment).
 * Security rule: allow ONLY `https://` URLs or local loopback (`http://127.0.0.1` / `http://localhost`).
 * Blocks `javascript:`, `file:`, `data:`, and insecure remote `http://` MITM URLs.
 */
import { getStorageKey } from "./env.js";

export function validateRpcUrl(rawUrl) {
  const clean = String(rawUrl ?? "").trim();
  if (!clean) return ""; // Empty resets to built-in proxy

  let parsed;
  try {
    parsed = new URL(clean);
  } catch {
    throw new Error("Enter a valid URL (e.g. https://... or http://127.0.0.1:18081).");
  }

  const isHttps = parsed.protocol === "https:";
  const isLocalHttp =
    parsed.protocol === "http:" &&
    (parsed.hostname === "127.0.0.1" || parsed.hostname === "localhost" || parsed.hostname === "[::1]");

  if (!isHttps && !isLocalHttp) {
    throw new Error("Only https:// or local http://127.0.0.1 / localhost nodes are allowed.");
  }

  return clean.replace(/\/+$/, "");
}

export function loadRpcOverrides(env) {
  try {
    const raw = localStorage.getItem(getStorageKey("rpc_v1", env));
    return raw ? JSON.parse(raw) : {};
  } catch {
    return {};
  }
}

export function saveRpcOverrides(overrides, env) {
  try {
    localStorage.setItem(getStorageKey("rpc_v1", env), JSON.stringify(overrides));
  } catch {
    // Ignore storage quota errors
  }
}

export function getEffectiveRpcLabel(chain, overrides) {
  const custom = overrides?.[chain.id];
  return custom ? `Custom: ${custom}` : chain.proxyBase;
}

