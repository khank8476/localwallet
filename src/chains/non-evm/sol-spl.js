/**
 * Pure zero-dependency Solana SPL Token (`USDC` / `USDT`) ATA PDA derivation
 * & `TokenProgram::Transfer` transaction signer.
 */
import { ed25519 } from "@noble/curves/ed25519.js";
import { sha256 } from "@noble/hashes/sha2.js";
import { base58 } from "@scure/base";
import { mnemonicToSeed } from "../../core/seed.js";
import { deriveSlip10Ed25519, validateNonEvmAddress } from "./networks.js";

export const TOKEN_PROGRAM_ID = base58.decode("TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA");
export const ASSOCIATED_TOKEN_PROGRAM_ID = base58.decode("ATokenGPvbdGVxr1b2hvZbsiqW5xWH25efTNsLJA8knL");
const PDA_MARKER = new TextEncoder().encode("ProgramDerivedAddress");

function concatBytes(...arrays) {
  const total = arrays.reduce((s, a) => s + a.length, 0);
  const out = new Uint8Array(total);
  let off = 0;
  for (const a of arrays) {
    out.set(a, off);
    off += a.length;
  }
  return out;
}

function isOnCurve(bytes32) {
  try {
    ed25519.Point.fromBytes(bytes32);
    return true;
  } catch {
    return false;
  }
}

/**
 * Derives the official Solana Associated Token Account (ATA) PDA for `(owner, mint)`.
 * @param {Uint8Array} ownerPub32
 * @param {Uint8Array} mintPub32
 */
export function deriveAssociatedTokenAddress(ownerPub32, mintPub32) {
  for (let nonce = 255; nonce >= 0; nonce--) {
    const hash = sha256(
      concatBytes(
        ownerPub32,
        TOKEN_PROGRAM_ID,
        mintPub32,
        new Uint8Array([nonce]),
        ASSOCIATED_TOKEN_PROGRAM_ID,
        PDA_MARKER
      )
    );
    if (!isOnCurve(hash)) {
      return hash;
    }
  }
  throw new Error("Unable to find off-curve ATA PDA.");
}

function compactU16(val) {
  const out = [];
  let v = val;
  while (true) {
    const elem = v & 0x7f;
    v >>= 7;
    if (v === 0) {
      out.push(elem);
      break;
    }
    out.push(elem | 0x80);
  }
  return new Uint8Array(out);
}

function bytesToBase64(bytes) {
  let bin = "";
  for (let i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i]);
  return btoa(bin);
}

/**
 * Builds and signs a real Solana SPL `TokenProgram::Transfer` transaction
 * between sender ATA and recipient ATA.
 */
export async function buildAndSignSplTransfer({
  mnemonic,
  mintAddress,
  toOwnerAddress,
  rawAmount,
  recentBlockhash,
}) {
  const cleanMint = validateNonEvmAddress("sol", mintAddress);
  const cleanTo = validateNonEvmAddress("sol", toOwnerAddress);
  if (typeof rawAmount !== "bigint" || rawAmount <= 0n) {
    throw new Error("SPL transfer amount must be positive integer units.");
  }
  const blockhashBytes = base58.decode(String(recentBlockhash ?? "").trim());
  if (blockhashBytes.length !== 32) throw new Error("Invalid Solana recentBlockhash.");

  const mintPub = base58.decode(cleanMint);
  const toOwnerPub = base58.decode(cleanTo);
  const seed = await mnemonicToSeed(mnemonic);
  let privKey = null;

  try {
    const keys = deriveSlip10Ed25519(seed, [44, 501, 0, 0]);
    privKey = keys.privateKey;
    const fromOwnerPub = keys.publicKey;
    const fromAta = deriveAssociatedTokenAddress(fromOwnerPub, mintPub);
    const toAta = deriveAssociatedTokenAddress(toOwnerPub, mintPub);

    // TokenProgram::Transfer instruction data: [0x03, u64LE(amount)]
    const ixData = new Uint8Array(9);
    ixData[0] = 3;
    new DataView(ixData.buffer).setBigUint64(1, rawAmount, true);

    // Accounts: [0: owner(signer,rw), 1: fromAta(rw), 2: toAta(rw), 3: tokenProgram(ro)]
    const message = concatBytes(
      new Uint8Array([1, 0, 1]),
      compactU16(4),
      fromOwnerPub,
      fromAta,
      toAta,
      TOKEN_PROGRAM_ID,
      blockhashBytes,
      compactU16(1), // 1 instruction
      new Uint8Array([3]), // TokenProgram index
      compactU16(3), // 3 accounts: fromAta, toAta, owner
      new Uint8Array([1, 2, 0]),
      compactU16(ixData.length),
      ixData
    );

    const signature = ed25519.sign(message, privKey);
    const txBytes = concatBytes(compactU16(1), signature, message);

    return {
      fromAta: base58.encode(fromAta),
      toAta: base58.encode(toAta),
      signature,
      message,
      publicKey: fromOwnerPub,
      txBase64: bytesToBase64(txBytes),
    };
  } finally {
    seed.fill(0);
    if (privKey) privKey.fill(0);
  }
}

