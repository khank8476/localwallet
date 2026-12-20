import { fetchJson } from "../../core/http.js";
import { mnemonicToSeed } from "../../core/seed.js";
import {
  encodeBalanceOf,
  encodeTransfer,
  ERC20_TRANSFER_GAS_LIMIT,
  formatTokenUnits,
  parseTokenUnits,
} from "../evm/erc20.js";
import { getTokensForChainId } from "../evm/tokens.js";
import { getEthConfig } from "./config.js";
import { deriveEthKeyFromSeed, validateEthAddress } from "./keys.js";
import { buildAndSignEthTx, parseEthToWei } from "./tx.js";

function formatWeiToEth(weiBigInt) {
  const whole = weiBigInt / 10n ** 18n;
  const frac = (weiBigInt % 10n ** 18n).toString().padStart(18, "0").slice(0, 6);
  return `${whole}.${frac}`;
}

export function createEvmAdapter(cfg) {
  async function rpc(method, params = []) {
    const data = await fetchJson(cfg.proxyBase, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
    });
    if (data?.error) {
      throw new Error(data.error.message || `${cfg.name} RPC error`);
    }
    return data?.result;
  }

  return {
    ...cfg,
    family: "evm",

    async derivePreviewAddress(mnemonic) {
      const seed = await mnemonicToSeed(mnemonic);
      let privKey = null;
      try {
        const keys = deriveEthKeyFromSeed(seed, cfg.derivationPath);
        privKey = keys.privateKey;
        return keys.address;
      } finally {
        seed.fill(0);
        if (privKey) privKey.fill(0);
      }
    },

    async fetchBalance(address) {
      try {
        const hex = await rpc("eth_getBalance", [address, "latest"]);
        const wei = BigInt(hex || "0x0");
        return {
          balance: formatWeiToEth(wei),
          unit: cfg.symbol,
          confirmed: `${wei.toLocaleString()} wei (${cfg.networkName})`,
          source: `${cfg.name} ${cfg.networkName} RPC proxy`,
        };
      } catch {
        return {
          balance: "0.000000",
          unit: cfg.symbol,
          confirmed: `Offline (${cfg.networkName})`,
          source: "Local derivation",
        };
      }
    },

    async estimateFee() {
      try {
        const gasHex = await rpc("eth_gasPrice", []);
        const gwei = Number(BigInt(gasHex || "0x0")) / 1e9;
        const fmt = (n) => `${n.toFixed(n < 1 ? 3 : 1)} gwei`;
        return {
          low: fmt(gwei * 0.9),
          normal: fmt(gwei),
          priority: fmt(gwei * 1.25),
          source: `Live ${cfg.networkName} gas`,
        };
      } catch {
        return {
          low: "—",
          normal: "—",
          priority: "—",
          source: "Offline",
        };
      }
    },

    async fetchNonce(address) {
      const hex = await rpc("eth_getTransactionCount", [address, "pending"]);
      return Number(BigInt(hex || "0x0"));
    },

    async broadcastTx(rawHex) {
      return rpc("eth_sendRawTransaction", [rawHex]);
    },

    async buildSignedTx({ mnemonic, toAddress, amountEth, gasPriceWei, nonce }) {
      const cleanTo = validateEthAddress(toAddress);
      const valueWei = parseEthToWei(amountEth);
      const priorityWei = gasPriceWei < 1_500_000_000n ? gasPriceWei : 1_500_000_000n;
      const maxFeeWei = gasPriceWei > priorityWei ? gasPriceWei * 2n : priorityWei * 2n;
      return buildAndSignEthTx({
        mnemonic,
        derivationPath: cfg.derivationPath,
        chainId: cfg.chainId,
        nonce,
        toAddress: cleanTo,
        valueWei,
        maxPriorityFeePerGasWei: priorityWei,
        maxFeePerGasWei: maxFeeWei,
      });
    },

    async getHistory(address) {
      if (!address) return [];
      try {
        const data = await fetchJson(
          `${cfg.proxyBase}&mode=history&address=${encodeURIComponent(address)}`
        );
        return Array.isArray(data?.history) ? data.history : [];
      } catch {
        return [];
      }
    },

    getTokens() {
      return getTokensForChainId(cfg.chainId);
    },

    async fetchTokenBalances(ownerAddress) {
      const tokens = getTokensForChainId(cfg.chainId);
      if (!tokens.length) return [];
      const dataHex = encodeBalanceOf(ownerAddress);
      return Promise.all(
        tokens.map(async (tok) => {
          try {
            const hex = await rpc("eth_call", [{ to: tok.address, data: dataHex }, "latest"]);
            const raw = BigInt(hex && hex !== "0x" ? hex : "0x0");
            return {
              ...tok,
              raw,
              formatted: formatTokenUnits(raw, tok.decimals, 2),
            };
          } catch {
            return { ...tok, raw: 0n, formatted: "—" };
          }
        })
      );
    },

    async buildSignedTokenTx({ mnemonic, token, toAddress, amountStr, gasPriceWei, nonce }) {
      const rawAmount = parseTokenUnits(amountStr, token.decimals);
      const dataHex = encodeTransfer(toAddress, rawAmount);
      const priorityWei = gasPriceWei < 1_500_000_000n ? gasPriceWei : 1_500_000_000n;
      const maxFeeWei = gasPriceWei > priorityWei ? gasPriceWei * 2n : priorityWei * 2n;
      return buildAndSignEthTx({
        mnemonic,
        derivationPath: cfg.derivationPath,
        chainId: cfg.chainId,
        nonce,
        toAddress: token.address,
        valueWei: 0n,
        maxPriorityFeePerGasWei: priorityWei,
        maxFeePerGasWei: maxFeeWei,
        gasLimit: ERC20_TRANSFER_GAS_LIMIT,
        dataHex,
      });
    },
  };
}

export function createEthAdapter(env) {
  return createEvmAdapter(getEthConfig(env));
}

export const ethAdapter = createEthAdapter();

