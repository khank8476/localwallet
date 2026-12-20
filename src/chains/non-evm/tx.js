/**
 * Non-EVM native amount parsers & real Solana (`SOL`) Ed25519 transaction signer.
 * Uses only already-installed audited `@noble/curves` & `@scure/base`.
 */
import { ed25519 } from "@noble/curves/ed25519.js";
import { base58 } from "@scure/base";
import { mnemonicToSeed } from "../../core/seed.js";
import { deriveSlip10Ed25519, validateNonEvmAddress } from "./networks.js";

function parseExactDecimals(amountStr, decimals, symbol) {
  const clean = String(amountStr ?? "").trim();
  const re = new RegExp(`^\\d+(\\.\\d{1,${decimals}})?$`);
  if (!re.test(clean)) {
    throw new Error(`Enter a valid positive ${symbol} amount (up to ${decimals} decimals).`);
  }
  const [whole, frac = ""] = clean.split(".");
  const raw = BigInt(whole) * 10n ** BigInt(decimals) + BigInt(frac.padEnd(decimals, "0"));
  if (raw <= 0n) {
    throw new Error("Amount must be greater than zero.");
  }
  return raw;
}

export const parseSolToLamports = (s) => parseExactDecimals(s, 9, "SOL");
export const parseTrxToSun = (s) => parseExactDecimals(s, 6, "TRX");
export const parseXlmToStroops = (s) => parseExactDecimals(s, 7, "XLM");
export const parseXnoToRaw = (s) => parseExactDecimals(s, 30, "XNO");

function compactU16(val) {
  const out = [];
  let v = val;
  while (true) {
    let elem = v & 0x7f;
    v >>= 7;
    if (v === 0) {
      out.push(elem);
      break;
    }
    out.push(elem | 0x80);
  }
  return new Uint8Array(out);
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

function bytesToBase64(bytes) {
  let bin = "";
  for (let i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i]);
  return btoa(bin);
}

/**
 * Builds and signs a real Solana legacy `SystemProgram::Transfer` transaction.
 * @param {{
 *   mnemonic: string,
 *   toAddress: string,
 *   lamports: bigint,
 *   recentBlockhash: string,
 * }} params
 */
export async function buildAndSignSolTransfer({
  mnemonic,
  toAddress,
  lamports,
  recentBlockhash,
}) {
  const cleanTo = validateNonEvmAddress("sol", toAddress);
  if (typeof lamports !== "bigint" || lamports <= 0n) {
    throw new Error("Lamports must be a positive BigInt.");
  }
  const blockhashBytes = base58.decode(String(recentBlockhash ?? "").trim());
  if (blockhashBytes.length !== 32) {
    throw new Error("Invalid Solana recentBlockhash (must decode to 32 bytes).");
  }
  const toPub = base58.decode(cleanTo);
  const systemProgramId = new Uint8Array(32); // All zeros = SystemProgram

  const seed = await mnemonicToSeed(mnemonic);
  let privKey = null;

  try {
    const keys = deriveSlip10Ed25519(seed, [44, 501, 0, 0]);
    privKey = keys.privateKey;
    const fromPub = keys.publicKey;

    // Instruction data: u32LE(2 = Transfer) + u64LE(lamports)
    const ixData = new Uint8Array(12);
    const dv = new DataView(ixData.buffer);
    dv.setUint32(0, 2, true);
    dv.setBigUint64(4, lamports, true);

    const header = new Uint8Array([1, 0, 1]); // 1 signer, 0 readonly signed, 1 readonly unsigned
    const message = concatBytes(
      header,
      compactU16(3),
      fromPub,
      toPub,
      systemProgramId,
      blockhashBytes,
      compactU16(1), // 1 instruction
      new Uint8Array([2]), // programIdIndex = SystemProgram
      compactU16(2), // 2 account indices
      new Uint8Array([0, 1]), // from, to
      compactU16(ixData.length),
      ixData
    );

    const signature = ed25519.sign(message, privKey);
    const txBytes = concatBytes(compactU16(1), signature, message);

    return {
      from: base58.encode(fromPub),
      to: cleanTo,
      signatureBase58: base58.encode(signature),
      txBase64: bytesToBase64(txBytes),
      message,
      signature,
      publicKey: fromPub,
    };
  } finally {
    seed.fill(0);
    if (privKey) privKey.fill(0);
  }
}

