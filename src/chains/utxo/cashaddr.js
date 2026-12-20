/**
 * Pure zero-dependency Bitcoin Cash CashAddr encoder (bitcoincash:q... / bchtest:q...).
 * Encodes a 20-byte P2PKH hash160 with the official BCH 40-bit polymod checksum.
 */
const CHARSET = "qpzry9x8gf2tvdw0s3jn54khce6mua7l";

function polymod(values) {
  let c = 1n;
  const generators = [
    0x98f2bc8e61n,
    0x79b76d99e2n,
    0xf33e5fb3c4n,
    0xae2eabe2a8n,
    0x1e4f43e470n,
  ];
  for (const d of values) {
    const c0 = c >> 35n;
    c = ((c & 0x07ffffffffn) << 5n) ^ BigInt(d);
    for (let i = 0; i < 5; i++) {
      if ((c0 >> BigInt(i)) & 1n) c ^= generators[i];
    }
  }
  return c ^ 1n;
}

function prefixExpand(prefix) {
  const out = [];
  for (let i = 0; i < prefix.length; i++) {
    out.push(prefix.charCodeAt(i) & 0x1f);
  }
  out.push(0);
  return out;
}

function to5Bit(bytes) {
  let acc = 0;
  let bits = 0;
  const out = [];
  for (const b of bytes) {
    acc = (acc << 8) | b;
    bits += 8;
    while (bits >= 5) {
      bits -= 5;
      out.push((acc >> bits) & 0x1f);
    }
  }
  if (bits > 0) {
    out.push((acc << (5 - bits)) & 0x1f);
  }
  return out;
}

/**
 * Encodes a 20-byte P2PKH hash160 into a CashAddr string.
 * @param {Uint8Array} hash160
 * @param {"mainnet" | "testnet"} [networkName]
 */
export function encodeCashAddr(hash160, networkName = "mainnet") {
  if (!(hash160 instanceof Uint8Array) || hash160.length !== 20) {
    throw new Error("hash160 must be exactly 20 bytes.");
  }
  const prefix = networkName === "mainnet" ? "bitcoincash" : "bchtest";
  const versionByte = 0x00; // P2PKH, 160-bit hash
  const payload = new Uint8Array(21);
  payload[0] = versionByte;
  payload.set(hash160, 1);

  const data5 = to5Bit(payload);
  const checksumInput = [...prefixExpand(prefix), ...data5, 0, 0, 0, 0, 0, 0, 0, 0];
  const chk = polymod(checksumInput);
  const checksum5 = [];
  for (let i = 7; i >= 0; i--) {
    checksum5.push(Number((chk >> BigInt(i * 5)) & 0x1fn));
  }

  return `${prefix}:${[...data5, ...checksum5].map((d) => CHARSET[d]).join("")}`;
}

/**
 * Validates a Bitcoin Cash CashAddr (`bitcoincash:q...` or `bchtest:q...`).
 */
export function validateCashAddr(address, networkName = "mainnet") {
  if (typeof address !== "string") throw new Error("Invalid CashAddr.");
  const lower = address.trim().toLowerCase();
  const prefix = networkName === "mainnet" ? "bitcoincash" : "bchtest";
  if (!lower.startsWith(`${prefix}:`)) {
    throw new Error(`Expected ${prefix}: CashAddr prefix.`);
  }
  const dataPart = lower.slice(prefix.length + 1);
  if (dataPart.length !== 42) {
    throw new Error("Invalid CashAddr length.");
  }
  const data5 = [];
  for (const ch of dataPart) {
    const idx = CHARSET.indexOf(ch);
    if (idx === -1) throw new Error("Invalid CashAddr character.");
    data5.push(idx);
  }
  const chk = polymod([...prefixExpand(prefix), ...data5]);
  if (chk !== 0n) {
    throw new Error("Invalid CashAddr checksum.");
  }
  return lower;
}

