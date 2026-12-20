/**
 * Pure zero-dependency ERC-20 ABI encoder & exact decimal math utilities.
 * Zero floating-point arithmetic anywhere.
 */
import { validateEthAddress } from "../eth/keys.js";

const SELECTOR_BALANCE_OF = "0x70a08231";
const SELECTOR_TRANSFER = "0xa9059cbb";
export const ERC20_TRANSFER_GAS_LIMIT = 65_000n;

function pad32(hexNoPrefix) {
  if (hexNoPrefix.length > 64) {
    throw new Error("ABI word overflow (> 32 bytes).");
  }
  return hexNoPrefix.padStart(64, "0");
}

/**
 * Encodes `balanceOf(address)` calldata.
 * @param {string} ownerAddress
 */
export function encodeBalanceOf(ownerAddress) {
  const clean = validateEthAddress(ownerAddress);
  return `${SELECTOR_BALANCE_OF}${pad32(clean.slice(2).toLowerCase())}`;
}

/**
 * Encodes `transfer(address,uint256)` calldata.
 * @param {string} toAddress
 * @param {bigint} rawAmount
 */
export function encodeTransfer(toAddress, rawAmount) {
  const clean = validateEthAddress(toAddress);
  if (typeof rawAmount !== "bigint" || rawAmount <= 0n) {
    throw new Error("Token transfer amount must be positive integer units.");
  }
  return `${SELECTOR_TRANSFER}${pad32(clean.slice(2).toLowerCase())}${pad32(rawAmount.toString(16))}`;
}

/**
 * Parses a decimal string (e.g. "25.5") into exact integer base units for `decimals`.
 * @param {string | number} amountStr
 * @param {number} decimals
 */
export function parseTokenUnits(amountStr, decimals) {
  if (!Number.isInteger(decimals) || decimals < 0 || decimals > 18) {
    throw new Error("Invalid token decimals.");
  }
  const clean = String(amountStr ?? "").trim();
  const pattern = decimals === 0 ? /^\d+$/ : new RegExp(`^\\d+(\\.\\d{1,${decimals}})?$`);
  if (!pattern.test(clean)) {
    throw new Error(`Enter a valid positive amount (up to ${decimals} decimals).`);
  }
  const [whole, frac = ""] = clean.split(".");
  const base = 10n ** BigInt(decimals);
  const raw = BigInt(whole) * base + BigInt(frac.padEnd(decimals, "0") || "0");
  if (raw <= 0n) {
    throw new Error("Amount must be greater than zero.");
  }
  return raw;
}

/**
 * Formats exact integer base units into a clean human-readable decimal string.
 * @param {bigint} rawAmount
 * @param {number} decimals
 * @param {number} [displayDecimals]
 */
export function formatTokenUnits(rawAmount, decimals, displayDecimals = 2) {
  const base = 10n ** BigInt(decimals);
  const whole = rawAmount / base;
  const fracFull = (rawAmount % base).toString().padStart(decimals, "0");
  const keep = Math.min(decimals, displayDecimals);
  return keep > 0 ? `${whole}.${fracFull.slice(0, keep)}` : `${whole}`;
}

