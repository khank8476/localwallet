import { detectEnvironment } from "../../core/env.js";
import { fetchJson } from "../../core/http.js";
import { mnemonicToSeed } from "../../core/seed.js";
import { parseTokenUnits } from "../evm/erc20.js";
import { getTonJettons } from "./tokens.js";
import { deriveTonAccountFromSeed } from "./ton.js";
import {
  buildAndSignTonTransfer,
  buildJettonTransferBody,
  parseTonToNanoton,
} from "./tx.js";

const JETTON_ATTACH_NANOTON = 50_000_000n; // 0.05 TON gas attached for Jetton transfer

export function createTonAdapter(env = detectEnvironment()) {
  const isProd = env === "production";
  const net = isProd ? "mainnet" : "testnet";
  const badge = isProd ? "Mainnet" : "Testnet";
  const proxyBase = `/api/ton?net=${net}`;

  return {
    id: "ton",
    family: "ton",
    name: "TON",
    symbol: "TON",
    networkName: net,
    standard: `SLIP-0010 Ed25519 (${isProd ? "UQ" : "0Q"})`,
    accentColor: "#2673a6",
    badgeText: badge,
    proxyBase,
    derivationPath: "m/44'/607'/0'",
    sendSubtitle: `Validates TON ${net} friendly address & CRC16 checksum. Supports native TON & USDT (Jetton).`,
    addressPlaceholder: isProd ? "UQ... or EQ..." : "0Q... or kQ...",
    amountLabel: "Amount (TON)",
    amountPlaceholder: "e.g. 1.5",
    unitLabel: "nanoton",

    getTokens() {
      return getTonJettons(net);
    },

    async derivePreviewAddress(mnemonic) {
      const seed = await mnemonicToSeed(mnemonic);
      let privKey = null;
      try {
        const acct = deriveTonAccountFromSeed(seed, { testnet: !isProd });
        privKey = acct.privateKey;
        return acct.address;
      } finally {
        seed.fill(0);
        if (privKey) privKey.fill(0);
      }
    },

    async fetchBalance(address) {
      try {
        const data = await fetchJson(
          `${proxyBase}&mode=balance&address=${encodeURIComponent(address)}`
        );
        return {
          balance: String(data?.balance ?? "0.000000"),
          unit: "TON",
          confirmed: `Account balance (${net})`,
          source: `Toncenter ${net} proxy`,
        };
      } catch {
        return {
          balance: "0.000000",
          unit: "TON",
          confirmed: `Offline (${net})`,
          source: "Local derivation",
        };
      }
    },

    async fetchTokenBalances(address) {
      if (!address || net !== "mainnet") return [];
      try {
        const data = await fetchJson(
          `${proxyBase}&mode=tokens&address=${encodeURIComponent(address)}`
        );
        const list = Array.isArray(data?.tokens) ? data.tokens : [];
        return list.map((t) => ({
          ...t,
          formatted: String(t.balance ?? "0.000000"),
        }));
      } catch {
        return [];
      }
    },

    async fetchSeqno(address) {
      const data = await fetchJson(
        `${proxyBase}&mode=seqno&address=${encodeURIComponent(address)}`
      );
      return Number.isInteger(data?.seqno) && data.seqno >= 0 ? data.seqno : 0;
    },

    async buildSignedTx({ mnemonic, toAddress, amountTon, seqno = 0 }) {
      const amountNanoton = parseTonToNanoton(amountTon);
      return buildAndSignTonTransfer({
        mnemonic,
        toAddress,
        amountNanoton,
        seqno,
        testnet: !isProd,
      });
    },

    async buildSignedJettonTx({
      mnemonic,
      token,
      toAddress,
      amountStr,
      seqno = 0,
      jettonWalletAddress,
    }) {
      if (!token) throw new Error("Unsupported TON Jetton token.");
      const rawAmount = parseTokenUnits(amountStr, token.decimals);
      const fromOwner = await this.derivePreviewAddress(mnemonic);
      const bodyCell = buildJettonTransferBody({
        rawAmount,
        toAddress,
        responseAddress: fromOwner,
      });
      // For Jetton transfer, outer internal message goes to sender's Jetton wallet contract
      // (falls back to master contract only if caller didn't supply jettonWalletAddress)
      const targetWallet = jettonWalletAddress || token.address;
      return buildAndSignTonTransfer({
        mnemonic,
        toAddress: targetWallet,
        amountNanoton: JETTON_ATTACH_NANOTON,
        seqno,
        testnet: !isProd,
        bodyCell,
        bounce: true,
      });
    },

    async broadcastBoc(bocBase64) {
      const res = await fetch(proxyBase, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ boc: bocBase64 }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || data?.ok === false) {
        throw new Error(data?.error || data?.result || "TON broadcast failed.");
      }
      return data?.result?.hash || "sent";
    },

    async estimateFee() {
      return { low: "~0.005 TON", normal: "~0.005 TON", priority: "~0.01 TON", source: "Toncenter" };
    },

    async getHistory(address) {
      if (!address) return [];
      try {
        const data = await fetchJson(
          `${proxyBase}&mode=history&address=${encodeURIComponent(address)}`
        );
        return Array.isArray(data?.history) ? data.history : [];
      } catch {
        return [];
      }
    },
  };
}

export const tonAdapter = createTonAdapter();

