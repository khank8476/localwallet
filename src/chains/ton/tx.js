/**
 * TON `wallet v4r2` external message builder & Ed25519 signer.
 * Supports both native TON transfers and USDT Jetton transfers (`op 0x0f8a7ea5`).
 */
import { ed25519 } from "@noble/curves/ed25519.js";
import { mnemonicToSeed } from "../../core/seed.js";
import { bytesToBase64, CellBuilder, serializeBoc } from "./boc.js";
import { deriveTonAccountFromSeed, validateTonAddress } from "./ton.js";
import { DEFAULT_SUBWALLET_ID } from "./v4r2-code.js";

const JETTON_TRANSFER_OP = 0x0f8a7ea5;

function base64UrlToBytes(str) {
  const std = str.replace(/-/g, "+").replace(/_/g, "/");
  const padded = std.padEnd(Math.ceil(std.length / 4) * 4, "=");
  const bin = atob(padded);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

export function decodeTonFriendlyAddress(address) {
  const rawMatch = /^(-?\d+):([0-9a-fA-F]{64})$/.exec(String(address ?? "").trim());
  if (rawMatch) {
    const workchain = Number.parseInt(rawMatch[1], 10);
    if (workchain !== 0 && workchain !== -1) {
      throw new Error("Unsupported TON workchain.");
    }
    const hex = rawMatch[2];
    const hash = new Uint8Array(32);
    for (let i = 0; i < 32; i++) {
      hash[i] = Number.parseInt(hex.slice(i * 2, i * 2 + 2), 16);
    }
    return { workchain, hash, bounceable: true };
  }
  const clean = validateTonAddress(address);
  const raw = base64UrlToBytes(clean);
  const tag = raw[0];
  const bounceable = (tag & 0x40) === 0;
  const workchain = (raw[1] << 24) >> 24;
  const hash = raw.slice(2, 34);
  return { workchain, hash, bounceable };
}

export function parseTonToNanoton(amountStr) {
  const clean = String(amountStr ?? "").trim();
  if (!/^\d+(\.\d{1,9})?$/.test(clean)) {
    throw new Error("Enter a valid positive TON amount (up to 9 decimals).");
  }
  const [whole, frac = ""] = clean.split(".");
  const nano = BigInt(whole) * 10n ** 9n + BigInt(frac.padEnd(9, "0"));
  if (nano <= 0n) throw new Error("Amount must be greater than zero.");
  return nano;
}

/**
 * Builds an official TEP-74 Jetton `transfer` body cell (`op = 0x0f8a7ea5`).
 */
export function buildJettonTransferBody({ rawAmount, toAddress, responseAddress }) {
  const dest = decodeTonFriendlyAddress(toAddress);
  const resp = decodeTonFriendlyAddress(responseAddress);
  return new CellBuilder()
    .storeUint(JETTON_TRANSFER_OP, 32)
    .storeUint(0, 64) // query_id
    .storeCoins(rawAmount)
    .storeAddress(dest.workchain, dest.hash)
    .storeAddress(resp.workchain, resp.hash)
    .storeBit(0) // custom_payload = null
    .storeCoins(1n) // forward_ton_amount = 1 nanoton (notify recipient)
    .storeBit(0) // forward_payload = empty inline
    .build();
}

/**
 * Builds and signs a TON `wallet v4r2` external message (native TON or Jetton transfer).
 */
export async function buildAndSignTonTransfer({
  mnemonic,
  toAddress,
  amountNanoton,
  seqno = 0,
  testnet = false,
  bodyCell = null,
  bounce = false,
  codeCell,
  validUntilSec = Math.floor(Date.now() / 1000) + 120,
}) {
  const dest = decodeTonFriendlyAddress(toAddress);
  if (typeof amountNanoton !== "bigint" || amountNanoton <= 0n) {
    throw new Error("TON amount must be positive nanotons.");
  }

  const seed = await mnemonicToSeed(mnemonic);
  let privKey = null;

  try {
    const acct = deriveTonAccountFromSeed(seed, { testnet, codeCell });
    privKey = acct.privateKey;
    const selfParsed = decodeTonFriendlyAddress(acct.address);

    // Internal transfer message
    const internalBuilder = new CellBuilder()
      .storeBit(0) // int_msg_info$0
      .storeBit(1) // ihr_disabled = 1
      .storeBit(bounce ? 1 : 0)
      .storeBit(0) // bounced = 0
      .storeAddress(0, null) // src = addr_none
      .storeAddress(dest.workchain, dest.hash)
      .storeCoins(amountNanoton)
      .storeBit(0) // ExtraCurrencyCollection = empty
      .storeCoins(0n) // ihr_fee
      .storeCoins(0n) // fwd_fee
      .storeUint(0, 64) // created_lt
      .storeUint(0, 32) // created_at
      .storeBit(0); // init = empty

    if (bodyCell) {
      internalBuilder.storeBit(1).storeRef(bodyCell); // body in ref
    } else {
      internalBuilder.storeBit(0); // empty inline body
    }
    const internalMsg = internalBuilder.build();

    // v4r2 signing body
    const signingBody = new CellBuilder()
      .storeUint(DEFAULT_SUBWALLET_ID, 32)
      .storeUint(validUntilSec, 32)
      .storeUint(seqno, 32)
      .storeUint(0, 8) // op = 0 (simple send)
      .storeUint(3, 8) // send_mode = PAY_GAS_SEPARATELY | IGNORE_ERRORS
      .storeRef(internalMsg)
      .build();

    const signingHash = signingBody.hash();
    const signature = ed25519.sign(signingHash, privKey);

    // Signed body: 512-bit signature followed by v4r2 signing body
    const signedBody = new CellBuilder()
      .storeBytes(signature)
      .storeUint(DEFAULT_SUBWALLET_ID, 32)
      .storeUint(validUntilSec, 32)
      .storeUint(seqno, 32)
      .storeUint(0, 8)
      .storeUint(3, 8)
      .storeRef(internalMsg)
      .build();

    // External-in message envelope (attaches StateInit automatically when deploying seqno === 0)
    const extBuilder = new CellBuilder()
      .storeUint(2, 2) // ext_in_msg_info$10
      .storeAddress(0, null) // src = addr_none
      .storeAddress(selfParsed.workchain, selfParsed.hash)
      .storeCoins(0n); // import_fee = 0

    const attachInit = seqno === 0 && Boolean(acct.stateInit);
    if (attachInit) {
      extBuilder.storeBit(1).storeBit(1).storeRef(acct.stateInit); // init: Just (Right StateInit)
    } else {
      extBuilder.storeBit(0); // init = none
    }
    const extMsg = extBuilder
      .storeBit(1) // body in ref
      .storeRef(signedBody)
      .build();

    const bocBytes = serializeBoc(extMsg);
    return {
      from: acct.address,
      to: toAddress,
      bocBase64: bytesToBase64(bocBytes),
      signingHash,
      signature,
      publicKey: acct.publicKey,
      attachedStateInit: attachInit,
      isCanonicalV4R2: acct.isCanonicalV4R2,
    };
  } finally {
    seed.fill(0);
    if (privKey) privKey.fill(0);
  }
}

