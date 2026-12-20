/**
 * Pure zero-dependency RLP encoder & EIP-1559 (Type 2) Ethereum transaction signer.
 * Uses only already-installed audited `@noble/curves/secp256k1` & `@noble/hashes/sha3`.
 */
import { secp256k1 } from "@noble/curves/secp256k1.js";
import { keccak_256 } from "@noble/hashes/sha3.js";
import { mnemonicToSeed } from "../../core/seed.js";
import { deriveEthKeyFromSeed, validateEthAddress } from "./keys.js";

function hexToBytes(hex) {
  const clean = hex.startsWith("0x") ? hex.slice(2) : hex;
  if (clean.length === 0) return new Uint8Array(0);
  const padded = clean.length % 2 === 0 ? clean : `0${clean}`;
  const out = new Uint8Array(padded.length / 2);
  for (let i = 0; i < out.length; i++) {
    out[i] = Number.parseInt(padded.slice(i * 2, i * 2 + 2), 16);
  }
  return out;
}

function bytesToHex(bytes) {
  return [...bytes].map((b) => b.toString(16).padStart(2, "0")).join("");
}

function bigintToMinBytes(value) {
  const v = BigInt(value);
  if (v < 0n) throw new Error("Negative integer not allowed in RLP.");
  if (v === 0n) return new Uint8Array(0);
  return hexToBytes(v.toString(16));
}

function concatBytes(...arrays) {
  const total = arrays.reduce((s, a) => s + a.length, 0);
  const out = new Uint8Array(total);
  let offset = 0;
  for (const a of arrays) {
    out.set(a, offset);
    offset += a.length;
  }
  return out;
}

function encodeLength(len, offset) {
  if (len < 56) return new Uint8Array([len + offset]);
  const lenBytes = hexToBytes(len.toString(16));
  return concatBytes(new Uint8Array([offset + 55 + lenBytes.length]), lenBytes);
}

/**
 * Minimal canonical RLP encoder (supports Uint8Array items and nested arrays).
 */
export function rlpEncode(input) {
  if (input instanceof Uint8Array) {
    if (input.length === 1 && input[0] < 0x80) return input;
    return concatBytes(encodeLength(input.length, 0x80), input);
  }
  if (Array.isArray(input)) {
    const encodedItems = input.map(rlpEncode);
    const body = concatBytes(...encodedItems);
    return concatBytes(encodeLength(body.length, 0xc0), body);
  }
  throw new Error("Unsupported RLP input type.");
}

/**
 * Parses a decimal ETH string (e.g. "0.015") into exact integer wei without floats.
 */
export function parseEthToWei(ethStr) {
  const clean = String(ethStr ?? "").trim();
  if (!/^\d+(\.\d{1,18})?$/.test(clean)) {
    throw new Error("Enter a valid positive ETH amount (up to 18 decimals).");
  }
  const [whole, frac = ""] = clean.split(".");
  const wei = BigInt(whole) * 10n ** 18n + BigInt(frac.padEnd(18, "0"));
  if (wei <= 0n) {
    throw new Error("Amount must be greater than zero.");
  }
  return wei;
}

/**
 * Builds and signs an EIP-1559 (Type 2) native ETH transfer locally.
 * @param {{
 *   mnemonic: string,
 *   derivationPath: string,
 *   chainId: number,
 *   nonce: number,
 *   toAddress: string,
 *   valueWei: bigint,
 *   maxPriorityFeePerGasWei: bigint,
 *   maxFeePerGasWei: bigint,
 *   gasLimit?: bigint,
 * }} params
 */
export async function buildAndSignEthTx({
  mnemonic,
  derivationPath,
  chainId,
  nonce,
  toAddress,
  valueWei,
  maxPriorityFeePerGasWei,
  maxFeePerGasWei,
  gasLimit = 21_000n,
  dataHex = "0x",
}) {
  const cleanTo = validateEthAddress(toAddress);
  if (!Number.isSafeInteger(nonce) || nonce < 0) {
    throw new Error("Invalid transaction nonce.");
  }
  if (typeof valueWei !== "bigint" || valueWei < 0n) {
    throw new Error("Transaction value must be non-negative wei.");
  }
  const dataBytes = hexToBytes(dataHex);
  if (valueWei === 0n && dataBytes.length === 0) {
    throw new Error("Transaction must transfer value or include contract calldata.");
  }
  if (maxFeePerGasWei <= 0n || maxPriorityFeePerGasWei < 0n || maxPriorityFeePerGasWei > maxFeePerGasWei) {
    throw new Error("Invalid EIP-1559 gas fee parameters.");
  }

  const unsignedFields = [
    bigintToMinBytes(chainId),
    bigintToMinBytes(nonce),
    bigintToMinBytes(maxPriorityFeePerGasWei),
    bigintToMinBytes(maxFeePerGasWei),
    bigintToMinBytes(gasLimit),
    hexToBytes(cleanTo),
    bigintToMinBytes(valueWei),
    dataBytes, // empty for native transfer, ABI calldata for ERC-20 transfer
    [], // accessList
  ];

  const unsignedPayload = concatBytes(new Uint8Array([0x02]), rlpEncode(unsignedFields));
  const msgHash = keccak_256(unsignedPayload);

  const seed = await mnemonicToSeed(mnemonic);
  let privKey = null;

  try {
    const keys = deriveEthKeyFromSeed(seed, derivationPath);
    privKey = keys.privateKey;
    const sig = secp256k1.sign(msgHash, privKey, { prehash: false, format: "recovered" });
    // recovered format: 65 bytes [recovery(1), r(32), s(32)]
    const yParity = sig[0];
    const r = sig.slice(1, 33);
    const s = sig.slice(33, 65);

    const signedFields = [
      ...unsignedFields,
      bigintToMinBytes(yParity),
      bigintToMinBytes(BigInt(`0x${bytesToHex(r)}`)),
      bigintToMinBytes(BigInt(`0x${bytesToHex(s)}`)),
    ];

    const rawTx = concatBytes(new Uint8Array([0x02]), rlpEncode(signedFields));
    const txHash = `0x${bytesToHex(keccak_256(rawTx))}`;

    return {
      txHash,
      rawHex: `0x${bytesToHex(rawTx)}`,
      from: keys.address,
      to: cleanTo,
      maxFeeWei: gasLimit * maxFeePerGasWei,
    };
  } finally {
    seed.fill(0);
    if (privKey) privKey.fill(0);
  }
}

