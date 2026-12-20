/**
 * Shared UTXO Legacy (P2PKH / Base58Check) family factory.
 * Reuses already-installed audited `@scure/bip32` + `@scure/btc-signer`.
 * Supports Dogecoin (`DOGE`), Bitcoin Cash (`BCH`), and Dash (`DASH`).
 */
import { HDKey } from "@scure/bip32";
import * as btc from "@scure/btc-signer";
import { detectEnvironment } from "../../core/env.js";
import { fetchJson } from "../../core/http.js";
import { mnemonicToSeed } from "../../core/seed.js";
import { encodeCashAddr, validateCashAddr } from "./cashaddr.js";
import { buildAndSignLegacyTx } from "./legacy-tx.js";

const UTXO_SPECS = [
  {
    id: "doge",
    name: "Dogecoin",
    symbol: "DOGE",
    accentColor: "#a88332",
    mainnet: {
      networkName: "mainnet",
      badge: "Mainnet",
      path: "m/44'/3'/0'/0/0",
      params: { pubKeyHash: 0x1e, scriptHash: 0x16, wif: 0x9e }, // D...
      placeholder: "D...",
    },
    staging: {
      networkName: "testnet",
      badge: "Testnet",
      path: "m/44'/1'/0'/0/0",
      params: { pubKeyHash: 0x71, scriptHash: 0xc4, wif: 0xf1 }, // n... / m...
      placeholder: "n... or m...",
    },
  },
  {
    id: "bch",
    name: "Bitcoin Cash",
    symbol: "BCH",
    accentColor: "#2f7a53",
    useCashAddr: true,
    mainnet: {
      networkName: "mainnet",
      badge: "Mainnet",
      path: "m/44'/145'/0'/0/0",
      params: { pubKeyHash: 0x00, scriptHash: 0x05, wif: 0x80 },
      placeholder: "bitcoincash:q...",
    },
    staging: {
      networkName: "testnet",
      badge: "Testnet",
      path: "m/44'/1'/0'/0/0",
      params: { pubKeyHash: 0x6f, scriptHash: 0xc4, wif: 0xef },
      placeholder: "bchtest:q...",
    },
  },
  {
    id: "dash",
    name: "Dash",
    symbol: "DASH",
    accentColor: "#2f6294",
    mainnet: {
      networkName: "mainnet",
      badge: "Mainnet",
      path: "m/44'/5'/0'/0/0",
      params: { pubKeyHash: 0x4c, scriptHash: 0x10, wif: 0xcc }, // X...
      placeholder: "X...",
    },
    staging: {
      networkName: "testnet",
      badge: "Testnet",
      path: "m/44'/1'/0'/0/0",
      params: { pubKeyHash: 0x8c, scriptHash: 0x13, wif: 0xef }, // y...
      placeholder: "y...",
    },
  },
];

/**
 * Validates a legacy Base58Check P2PKH/P2SH address against exact network version bytes.
 */
export function validateP2pkhAddress(address, networkParams, label = "address", useCashAddr = false, networkName = "mainnet") {
  if (useCashAddr) {
    return validateCashAddr(address, networkName);
  }
  if (typeof address !== "string" || address.trim().length < 25) {
    throw new Error(`Invalid ${label}.`);
  }
  const clean = address.trim();
  try {
    btc.Address(networkParams).decode(clean);
    return clean;
  } catch {
    throw new Error(`Invalid ${label} or wrong network checksum.`);
  }
}

export function createUtxoFamilyAdapters(env = detectEnvironment()) {
  const isProd = env === "production";

  return UTXO_SPECS.map((spec) => {
    const netCfg = isProd ? spec.mainnet : spec.staging;
    const proxyBase = `/api/utxo?coin=${spec.id}&net=${netCfg.networkName}`;

    return {
      id: spec.id,
      family: "utxo-legacy",
      name: spec.name,
      symbol: isProd ? spec.symbol : `t${spec.symbol}`,
      networkName: netCfg.networkName,
      networkParams: netCfg.params,
      useCashAddr: Boolean(spec.useCashAddr),
      standard: spec.useCashAddr
        ? `BIP-44 ${netCfg.badge} (CashAddr)`
        : `BIP-44 ${netCfg.badge} (P2PKH)`,
      accentColor: spec.accentColor,
      badgeText: netCfg.badge,
      proxyBase,
      derivationPath: netCfg.path,
      sendSubtitle: spec.useCashAddr
        ? `Validates ${spec.name} ${netCfg.networkName} CashAddr checksum.`
        : `Validates ${spec.name} ${netCfg.networkName} Base58Check address format.`,
      addressPlaceholder: netCfg.placeholder,
      amountLabel: `Amount (${isProd ? spec.symbol : `t${spec.symbol}`})`,
      amountPlaceholder: "e.g. 10",
      unitLabel: "satoshis",

      async derivePreviewAddress(mnemonic) {
        const seed = await mnemonicToSeed(mnemonic);
        try {
          const hd = HDKey.fromMasterSeed(seed).derive(netCfg.path);
          if (!hd.publicKey) {
            throw new Error(`Failed to derive ${spec.name} public key.`);
          }
          if (spec.useCashAddr) {
            const p2pkh = btc.p2pkh(hd.publicKey, netCfg.params);
            return encodeCashAddr(p2pkh.hash, netCfg.networkName);
          }
          return btc.p2pkh(hd.publicKey, netCfg.params).address;
        } finally {
          seed.fill(0);
        }
      },

      async fetchBalance(address) {
        try {
          const data = await fetchJson(
            `${proxyBase}&address=${encodeURIComponent(address)}`
          );
          const bal = data?.balance ?? "0.00000000";
          return {
            balance: String(bal),
            unit: isProd ? spec.symbol : `t${spec.symbol}`,
            confirmed: `Address balance (${netCfg.networkName})`,
            source: `${spec.name} proxy`,
          };
        } catch {
          return {
            balance: "0.00000000",
            unit: isProd ? spec.symbol : `t${spec.symbol}`,
            confirmed: `Offline (${netCfg.networkName})`,
            source: "Local derivation",
          };
        }
      },

      async estimateFee() {
        return { low: "—", normal: "—", priority: "—", source: "Offline" };
      },

      async fetchUtxos(address) {
        const data = await fetchJson(
          `${proxyBase}&mode=utxos&address=${encodeURIComponent(address)}`
        );
        return Array.isArray(data?.utxos) ? data.utxos : [];
      },

      async broadcastTx(hex) {
        const res = await fetch(proxyBase, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ hex }),
        });
        const text = await res.text();
        if (!res.ok) throw new Error(text || `Broadcast failed (HTTP ${res.status})`);
        try {
          const parsed = JSON.parse(text);
          return parsed?.data?.transaction_hash || text.trim();
        } catch {
          return text.trim();
        }
      },

      async buildSignedTx({ mnemonic, utxos, toAddress, amountSats, feeRateSatVb }) {
        return buildAndSignLegacyTx({
          coinId: spec.id,
          mnemonic,
          derivationPath: netCfg.path,
          networkParams: netCfg.params,
          utxos,
          toAddress,
          amountSats,
          feeRateSatVb,
          dustLimitSats: spec.id === "doge" ? 10_000 : 1000,
        });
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
  });
}

export const utxoFamilyAdapters = createUtxoFamilyAdapters();

