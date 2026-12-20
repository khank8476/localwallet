/**
 * Bitcoin Cash (`BCH`) P2PKH transaction signer with BIP-143 `SIGHASH_FORKID` (0x41).
 * Uses only already-installed audited `@noble/curves`, `@noble/hashes`, and `@scure/bip32`.
 */
import { secp256k1 } from "@noble/curves/secp256k1.js";
import { sha256 } from "@noble/hashes/sha2.js";
import { ripemd160 } from "@noble/hashes/legacy.js";
import { HDKey } from "@scure/bip32";
import { mnemonicToSeed } from "../../core/seed.js";
import { validateCashAddr } from "./cashaddr.js";

const SIGHASH_ALL_FORKID = 0x41;
const CHARSET = "qpzry9x8gf2tvdw0s3jn54khce6mua7l";

function hash256(bytes) {
  return sha256(sha256(bytes));
}

function hash160(bytes) {
  return ripemd160(sha256(bytes));
}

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

function u32LE(n) {
  const b = new Uint8Array(4);
  new DataView(b.buffer).setUint32(0, n >>> 0, true);
  return b;
}

function u64LE(n) {
  const b = new Uint8Array(8);
  new DataView(b.buffer).setBigUint64(0, BigInt(n), true);
  return b;
}

function hexToBytes(hex) {
  const clean = String(hex ?? "").trim().replace(/^0x/, "");
  const out = new Uint8Array(clean.length / 2);
  for (let i = 0; i < out.length; i++) out[i] = Number.parseInt(clean.slice(i * 2, i * 2 + 2), 16);
  return out;
}

function bytesToHex(bytes) {
  return [...bytes].map((b) => b.toString(16).padStart(2, "0")).join("");
}

function varInt(n) {
  if (n < 0xfd) return new Uint8Array([n]);
  const b = new Uint8Array(3);
  b[0] = 0xfd;
  new DataView(b.buffer).setUint16(1, n, true);
  return b;
}

function pushData(data) {
  return concatBytes(varInt(data.length), data);
}

function p2pkhScript(h160) {
  // OP_DUP OP_HASH160 <20> <h160> OP_EQUALVERIFY OP_CHECKSIG
  return concatBytes(new Uint8Array([0x76, 0xa9, 0x14]), h160, new Uint8Array([0x88, 0xac]));
}

/**
 * Decodes a validated CashAddr (`bitcoincash:q...` or `bchtest:q...`) into its 20-byte hash160.
 */
export function decodeCashAddrToHash160(address, networkName = "mainnet") {
  const valid = validateCashAddr(address, networkName);
  const dataPart = valid.slice(valid.indexOf(":") + 1, -8); // strip 8-char checksum
  let acc = 0;
  let bits = 0;
  const bytes = [];
  for (const ch of dataPart) {
    acc = (acc << 5) | CHARSET.indexOf(ch);
    bits += 5;
    if (bits >= 8) {
      bits -= 8;
      bytes.push((acc >> bits) & 0xff);
    }
  }
  return new Uint8Array(bytes.slice(1, 21)); // skip version byte 0x00
}

function reverseBytes(bytes) {
  return new Uint8Array(bytes).reverse();
}

/**
 * Builds and signs a real Bitcoin Cash (`BCH`) P2PKH transaction with `SIGHASH_FORKID` (0x41).
 */
export async function buildAndSignBchTx({
  mnemonic,
  derivationPath = "m/44'/145'/0'/0/0",
  networkName = "mainnet",
  utxos,
  toAddress,
  amountSats,
  feeRateSatVb = 1,
}) {
  const toHash160 = decodeCashAddrToHash160(toAddress, networkName);
  if (!Number.isSafeInteger(amountSats) || amountSats < 546) {
    throw new Error("BCH amount must be an integer >= 546 satoshis.");
  }
  if (!Array.isArray(utxos) || utxos.length === 0) {
    throw new Error("No spendable BCH UTXOs available.");
  }

  const sorted = [...utxos].sort((a, b) => b.value - a.value);
  const selected = [];
  let totalIn = 0;
  let feeSats = 0;
  let changeSats = 0;

  for (const u of sorted) {
    selected.push(u);
    totalIn += u.value;
    const estWithChange = Math.ceil((10 + selected.length * 148 + 2 * 34) * feeRateSatVb);
    if (totalIn >= amountSats + estWithChange + 546) {
      feeSats = estWithChange;
      changeSats = totalIn - amountSats - feeSats;
      break;
    }
    const estNoChange = Math.ceil((10 + selected.length * 148 + 34) * feeRateSatVb);
    if (totalIn >= amountSats + estNoChange) {
      feeSats = totalIn - amountSats;
      changeSats = 0;
      break;
    }
  }
  if (feeSats === 0) throw new Error("Insufficient BCH balance.");

  const seed = await mnemonicToSeed(mnemonic);
  let privKey = null;

  try {
    const hd = HDKey.fromMasterSeed(seed).derive(derivationPath);
    if (!hd.privateKey || !hd.publicKey) throw new Error("Failed to derive BCH key.");
    privKey = hd.privateKey;
    const myPub = hd.publicKey;
    const myHash160 = hash160(myPub);
    const myScript = p2pkhScript(myHash160);

    const outputs = [{ value: amountSats, script: p2pkhScript(toHash160) }];
    if (changeSats >= 546) outputs.push({ value: changeSats, script: myScript });

    const outpoints = selected.map((u) => concatBytes(reverseBytes(hexToBytes(u.txid)), u32LE(u.vout)));
    const hashPrevouts = hash256(concatBytes(...outpoints));
    const hashSequence = hash256(concatBytes(...selected.map(() => u32LE(0xffffffff))));
    const serializedOutputs = outputs.map((o) => concatBytes(u64LE(o.value), pushData(o.script)));
    const hashOutputs = hash256(concatBytes(...serializedOutputs));

    const signedInputs = selected.map((u, idx) => {
      const preimage = concatBytes(
        u32LE(2), // nVersion
        hashPrevouts,
        hashSequence,
        outpoints[idx],
        pushData(myScript), // scriptCode
        u64LE(u.value),
        u32LE(0xffffffff), // nSequence
        hashOutputs,
        u32LE(0), // nLocktime
        u32LE(SIGHASH_ALL_FORKID)
      );
      const sighash = hash256(preimage);
      const derSig = secp256k1.sign(sighash, privKey, { prehash: false, format: "der" });
      const sigWithType = concatBytes(derSig, new Uint8Array([SIGHASH_ALL_FORKID]));
      const scriptSig = concatBytes(
        new Uint8Array([sigWithType.length]),
        sigWithType,
        new Uint8Array([myPub.length]),
        myPub
      );
      return concatBytes(outpoints[idx], pushData(scriptSig), u32LE(0xffffffff));
    });

    const rawTx = concatBytes(
      u32LE(2),
      varInt(signedInputs.length),
      ...signedInputs,
      varInt(serializedOutputs.length),
      ...serializedOutputs,
      u32LE(0)
    );
    const txid = bytesToHex(reverseBytes(hash256(rawTx)));

    return {
      txid,
      hex: bytesToHex(rawTx),
      feeSats,
      changeSats,
      inputsUsed: selected.length,
    };
  } finally {
    seed.fill(0);
    if (privKey) privKey.fill(0);
  }
}

