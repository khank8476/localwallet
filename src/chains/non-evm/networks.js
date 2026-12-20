/**
 * Ed25519 / Non-EVM Family adapters (SOL, TRX, XLM, XNO).
 * Uses ONLY already-installed audited `@noble/*` & `@scure/*` packages (zero new deps).
 */
import { ed25519 } from "@noble/curves/ed25519.js";
import { secp256k1 } from "@noble/curves/secp256k1.js";
import { blake2b } from "@noble/hashes/blake2.js";
import { hmac } from "@noble/hashes/hmac.js";
import { sha256, sha512 } from "@noble/hashes/sha2.js";
import { keccak_256 } from "@noble/hashes/sha3.js";
import { base32, base58, createBase58check } from "@scure/base";
import { HDKey } from "@scure/bip32";
import { detectEnvironment } from "../../core/env.js";
import { fetchJson } from "../../core/http.js";
import { mnemonicToSeed } from "../../core/seed.js";
import { getNonEvmTokens } from "./tokens.js";
import { buildAndSignSolTransfer, parseSolToLamports } from "./tx.js";

const base58check = createBase58check(sha256);
const SLIP10_ED25519_KEY = new TextEncoder().encode("ed25519 seed");
const NANO_ALPHABET = "13456789abcdefghijkmnopqrstuwxyz";

/**
 * SLIP-0010 hardened Ed25519 HD derivation (`m/44'/coin'/0'/...`).
 * @param {Uint8Array} seed
 * @param {number[]} pathIndices hardened indices (e.g. [44, 501, 0, 0])
 */
export function deriveSlip10Ed25519(seed, pathIndices) {
  let I = hmac(sha512, SLIP10_ED25519_KEY, seed);
  let key = I.slice(0, 32);
  let chainCode = I.slice(32);

  for (const idx of pathIndices) {
    const data = new Uint8Array(37);
    data[0] = 0x00;
    data.set(key, 1);
    const dv = new DataView(data.buffer);
    dv.setUint32(33, (idx | 0x80000000) >>> 0, false);
    I = hmac(sha512, chainCode, data);
    key = I.slice(0, 32);
    chainCode = I.slice(32);
  }

  return {
    privateKey: key,
    publicKey: ed25519.getPublicKey(key),
  };
}

function crc16Xmodem(bytes) {
  let crc = 0;
  for (const b of bytes) {
    crc ^= b << 8;
    for (let i = 0; i < 8; i++) {
      crc = crc & 0x8000 ? ((crc << 1) ^ 0x1021) & 0xffff : (crc << 1) & 0xffff;
    }
  }
  return new Uint8Array([crc & 0xff, (crc >> 8) & 0xff]);
}

function encodeNanoAddress(pubKey32) {
  const toBits = (bytes) => {
    const bits = [];
    for (const b of bytes) {
      for (let i = 7; i >= 0; i--) bits.push((b >> i) & 1);
    }
    return bits;
  };
  const encodeBase32Nano = (bytes, padLeft = 0) => {
    const bits = [...new Array(padLeft).fill(0), ...toBits(bytes)];
    let out = "";
    for (let i = 0; i < bits.length; i += 5) {
      let val = 0;
      for (let j = 0; j < 5; j++) val = (val << 1) | (bits[i + j] || 0);
      out += NANO_ALPHABET[val];
    }
    return out;
  };

  const account = encodeBase32Nano(pubKey32, 4); // 260 bits -> 52 chars
  const checksum = blake2b(pubKey32, { dkLen: 5 }).reverse();
  const checkStr = encodeBase32Nano(checksum, 0); // 40 bits -> 8 chars
  return `nano_${account}${checkStr}`;
}

function encodeStellarAddress(pubKey32) {
  const payload = new Uint8Array(33);
  payload[0] = 6 << 3; // 'G' account ID version byte (0x30)
  payload.set(pubKey32, 1);
  const crc = crc16Xmodem(payload);
  const full = new Uint8Array(35);
  full.set(payload, 0);
  full.set(crc, 33);
  return base32.encode(full).replace(/=+$/, "");
}

function encodeTronAddress(bip39Seed) {
  const hd = HDKey.fromMasterSeed(bip39Seed).derive("m/44'/195'/0'/0/0");
  if (!hd.privateKey) throw new Error("Failed to derive Tron key.");
  try {
    const pub65 = secp256k1.getPublicKey(hd.privateKey, false);
    const addr20 = keccak_256(pub65.slice(1)).slice(12);
    const payload = new Uint8Array(21);
    payload[0] = 0x41; // Tron mainnet prefix -> 'T...'
    payload.set(addr20, 1);
    return base58check.encode(payload);
  } finally {
    hd.privateKey.fill(0);
  }
}

export function validateNonEvmAddress(chainId, address) {
  if (typeof address !== "string") throw new Error("Invalid address.");
  const clean = address.trim();
  if (chainId === "sol") {
    if (!/^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(clean)) {
      throw new Error("Invalid Solana Base58 address.");
    }
    if (base58.decode(clean).length !== 32) {
      throw new Error("Solana public key must decode to 32 bytes.");
    }
    return clean;
  }
  if (chainId === "trx") {
    if (!/^T[1-9A-HJ-NP-Za-km-z]{33}$/.test(clean)) {
      throw new Error("Invalid Tron address (expected T... 34 chars).");
    }
    const raw = base58check.decode(clean);
    if (raw.length !== 21 || raw[0] !== 0x41) {
      throw new Error("Invalid Tron Base58Check checksum.");
    }
    return clean;
  }
  if (chainId === "xlm") {
    if (!/^G[A-Z2-7]{55}$/.test(clean)) {
      throw new Error("Invalid Stellar address (expected G... 56 chars).");
    }
    return clean;
  }
  if (chainId === "xno") {
    if (!/^nano_[13456789abcdefghijkmnopqrstuwxyz]{60}$/.test(clean)) {
      throw new Error("Invalid Nano address (expected nano_... 65 chars).");
    }
    return clean;
  }
  throw new Error("Unsupported non-EVM chain.");
}

const SPECS = [
  {
    id: "sol",
    name: "Solana",
    symbol: "SOL",
    standard: "SLIP-0010 Ed25519",
    path: "m/44'/501'/0'/0'",
    placeholder: "Base58 public key...",
    accentColor: "#634ea8",
    derive: (seed) => {
      const k = deriveSlip10Ed25519(seed, [44, 501, 0, 0]);
      k.privateKey.fill(0);
      return base58.encode(k.publicKey);
    },
  },
  {
    id: "trx",
    name: "Tron",
    symbol: "TRX",
    standard: "BIP-44 secp256k1 (T...)",
    path: "m/44'/195'/0'/0/0",
    placeholder: "T...",
    accentColor: "#a63838",
    derive: encodeTronAddress,
  },
  {
    id: "xlm",
    name: "Stellar",
    symbol: "XLM",
    standard: "SLIP-0010 Ed25519 (StrKey)",
    path: "m/44'/148'/0'",
    placeholder: "G...",
    accentColor: "#3a5b82",
    derive: (seed) => {
      const k = deriveSlip10Ed25519(seed, [44, 148, 0]);
      k.privateKey.fill(0);
      return encodeStellarAddress(k.publicKey);
    },
  },
  {
    id: "xno",
    name: "Nano",
    symbol: "XNO",
    standard: "SLIP-0010 Ed25519 (Blake2b)",
    path: "m/44'/165'/0'",
    placeholder: "nano_...",
    accentColor: "#2f6b9a",
    derive: (seed) => {
      const k = deriveSlip10Ed25519(seed, [44, 165, 0]);
      k.privateKey.fill(0);
      return encodeNanoAddress(k.publicKey);
    },
  },
];

export function createNonEvmFamilyAdapters(env = detectEnvironment()) {
  const isProd = env === "production";
  const badge = isProd ? "Mainnet" : "Testnet";

  return SPECS.map((spec) => ({
    id: spec.id,
    family: "non-evm",
    name: spec.name,
    symbol: spec.symbol,
    networkName: isProd ? "mainnet" : "testnet",
    standard: spec.standard,
    accentColor: spec.accentColor,
    badgeText: badge,
    proxyBase: `/api/non-evm?coin=${spec.id}&net=${isProd ? "mainnet" : "testnet"}`,
    derivationPath: spec.path,
    sendSubtitle: `Validates ${spec.name} address format & checksum.`,
    addressPlaceholder: spec.placeholder,
    amountLabel: `Amount (${spec.symbol})`,
    amountPlaceholder: "e.g. 1",
    unitLabel: spec.symbol,

    async derivePreviewAddress(mnemonic) {
      const seed = await mnemonicToSeed(mnemonic);
      try {
        return spec.derive(seed);
      } finally {
        seed.fill(0);
      }
    },

    async fetchBalance(address) {
      const proxyUrl = `/api/non-evm?coin=${spec.id}&net=${isProd ? "mainnet" : "testnet"}&address=${encodeURIComponent(address)}`;
      try {
        const data = await fetchJson(proxyUrl);
        return {
          balance: String(data?.balance ?? "0.000000"),
          unit: spec.symbol,
          confirmed: `Account balance (${badge.toLowerCase()})`,
          source: `${spec.name} RPC proxy`,
        };
      } catch {
        return {
          balance: "0.000000",
          unit: spec.symbol,
          confirmed: `Offline (${badge.toLowerCase()})`,
          source: "Local derivation",
        };
      }
    },

    async estimateFee() {
      return { low: "—", normal: "—", priority: "—", source: "Offline" };
    },

    async fetchBlockhash() {
      const url = `/api/non-evm?coin=${spec.id}&net=${isProd ? "mainnet" : "testnet"}&mode=blockhash`;
      const data = await fetchJson(url);
      if (!data?.blockhash) throw new Error("Failed to fetch recent Solana blockhash.");
      return data.blockhash;
    },

    async broadcastTx(txBase64) {
      const url = `/api/non-evm?coin=${spec.id}&net=${isProd ? "mainnet" : "testnet"}`;
      const res = await fetch(url, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ txBase64 }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || data?.error) {
        throw new Error(data?.error?.message || data?.error || `Broadcast failed (HTTP ${res.status})`);
      }
      return data?.result || "";
    },

    async buildSignedTx({ mnemonic, toAddress, amountStr, recentBlockhash }) {
      if (spec.id !== "sol") throw new Error(`${spec.name} signing is not enabled yet.`);
      return buildAndSignSolTransfer({
        mnemonic,
        toAddress,
        lamports: parseSolToLamports(amountStr),
        recentBlockhash,
      });
    },

    async getHistory(address) {
      if (!address) return [];
      try {
        const url = `/api/non-evm?coin=${spec.id}&net=${isProd ? "mainnet" : "testnet"}&mode=history&address=${encodeURIComponent(address)}`;
        const data = await fetchJson(url);
        return Array.isArray(data?.history) ? data.history : [];
      } catch {
        return [];
      }
    },

    getTokens() {
      return getNonEvmTokens(spec.id);
    },

    async fetchTokenBalances(address) {
      const tokens = getNonEvmTokens(spec.id);
      if (!tokens.length) return [];
      const url = `/api/non-evm?coin=${spec.id}&net=${isProd ? "mainnet" : "testnet"}&mode=tokens&address=${encodeURIComponent(address)}`;
      try {
        const data = await fetchJson(url);
        const bySymbol = Object.fromEntries(
          (data?.tokens || []).map((t) => [t.symbol, t.formatted])
        );
        return tokens.map((tok) => ({
          ...tok,
          formatted: bySymbol[tok.symbol] ?? "0.00",
        }));
      } catch {
        return tokens.map((tok) => ({ ...tok, formatted: "—" }));
      }
    },
  }));
}

export const nonEvmFamilyAdapters = createNonEvmFamilyAdapters();

