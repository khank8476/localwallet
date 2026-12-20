/**
 * Minimal pure zero-dependency TON Cell & Bag-of-Cells (BoC, magic 0xB5EE9C72) serializer.
 * Supports bit-accurate TVM storage, cell SHA-256 representation hashing, and DAG serialization.
 */
import { sha256 } from "@noble/hashes/sha2.js";

const BOC_GENERIC_MAGIC = new Uint8Array([0xb5, 0xee, 0x9c, 0x72]);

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

export function bytesToBase64(bytes) {
  let bin = "";
  for (let i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i]);
  return btoa(bin);
}

export function base64ToBytes(str) {
  const clean = String(str ?? "").trim().replace(/-/g, "+").replace(/_/g, "/");
  if (!clean || !/^[A-Za-z0-9+/]+=*$/.test(clean)) {
    throw new Error("Invalid base64 BoC string.");
  }
  const padded = clean.padEnd(Math.ceil(clean.length / 4) * 4, "=");
  const bin = atob(padded);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

/**
 * Bit-level builder for TON Cells (max 1023 bits, max 4 refs).
 */
export class CellBuilder {
  constructor() {
    this.bits = [];
    this.refs = [];
  }

  storeBit(b) {
    if (this.bits.length >= 1023) throw new Error("Cell bit overflow (> 1023 bits).");
    this.bits.push(b ? 1 : 0);
    return this;
  }

  storeUint(value, bitLength) {
    const v = BigInt(value);
    if (v < 0n) throw new Error("storeUint requires non-negative value.");
    for (let i = bitLength - 1; i >= 0; i--) {
      this.storeBit(Number((v >> BigInt(i)) & 1n));
    }
    return this;
  }

  storeInt(value, bitLength) {
    const mask = (1n << BigInt(bitLength)) - 1n;
    return this.storeUint(BigInt(value) & mask, bitLength);
  }

  storeBytes(bytes) {
    for (const b of bytes) {
      this.storeUint(b, 8);
    }
    return this;
  }

  storeCoins(amount) {
    const v = BigInt(amount);
    if (v < 0n) throw new Error("Coin amount cannot be negative.");
    if (v === 0n) {
      return this.storeUint(0, 4);
    }
    let hex = v.toString(16);
    if (hex.length % 2 !== 0) hex = `0${hex}`;
    const lenBytes = hex.length / 2;
    this.storeUint(lenBytes, 4);
    for (let i = 0; i < lenBytes; i++) {
      this.storeUint(Number.parseInt(hex.slice(i * 2, i * 2 + 2), 16), 8);
    }
    return this;
  }

  storeAddress(workchain, hash32) {
    if (!hash32) {
      return this.storeUint(0, 2); // addr_none$00
    }
    this.storeUint(2, 2); // addr_std$10
    this.storeBit(0); // anycast = 0
    this.storeInt(workchain, 8);
    this.storeBytes(hash32);
    return this;
  }

  storeRef(cell) {
    if (this.refs.length >= 4) throw new Error("Cell ref overflow (> 4 refs).");
    this.refs.push(cell);
    return this;
  }

  build() {
    return new Cell(this.bits, this.refs);
  }
}

export class Cell {
  constructor(bits = [], refs = []) {
    this.bits = bits;
    this.refs = refs;
  }

  getDescriptors() {
    const d1 = this.refs.length; // ordinary cell, level 0
    const d2 = Math.floor(this.bits.length / 8) + Math.ceil(this.bits.length / 8);
    return [d1, d2];
  }

  getAugmentedData() {
    const bitLen = this.bits.length;
    const byteLen = Math.ceil(bitLen / 8);
    const out = new Uint8Array(byteLen);
    for (let i = 0; i < bitLen; i++) {
      if (this.bits[i]) {
        out[i >> 3] |= 1 << (7 - (i & 7));
      }
    }
    if (bitLen % 8 !== 0) {
      // Completion tag: single 1 bit followed by trailing 0 bits
      out[bitLen >> 3] |= 1 << (7 - (bitLen & 7));
    }
    return out;
  }

  depth() {
    if (this.refs.length === 0) return 0;
    return 1 + Math.max(...this.refs.map((r) => r.depth()));
  }

  representation() {
    const [d1, d2] = this.getDescriptors();
    const data = this.getAugmentedData();
    const depths = this.refs.map((r) => {
      const d = r.depth();
      return new Uint8Array([(d >> 8) & 0xff, d & 0xff]);
    });
    const hashes = this.refs.map((r) => r.hash());
    return concatBytes(new Uint8Array([d1, d2]), data, ...depths, ...hashes);
  }

  hash() {
    return sha256(this.representation());
  }
}

/**
 * Serializes a root Cell into canonical TON Bag-of-Cells (BoC) bytes.
 */
export function serializeBoc(rootCell) {
  const order = [];
  const indexByCell = new Map();

  function visit(cell) {
    if (indexByCell.has(cell)) return;
    indexByCell.set(cell, order.length);
    order.push(cell);
    for (const ref of cell.refs) visit(ref);
  }
  visit(rootCell);

  const cellChunks = order.map((cell) => {
    const [d1, d2] = cell.getDescriptors();
    const data = cell.getAugmentedData();
    const refIndices = new Uint8Array(cell.refs.map((r) => indexByCell.get(r)));
    return concatBytes(new Uint8Array([d1, d2]), data, refIndices);
  });

  const cellsData = concatBytes(...cellChunks);
  const sizeBytes = order.length < 256 ? 1 : 2;
  const offBytes = cellsData.length < 256 ? 1 : 2;

  const encodeInt = (val, bytes) => {
    const out = new Uint8Array(bytes);
    for (let i = bytes - 1; i >= 0; i--) {
      out[i] = val & 0xff;
      val >>= 8;
    }
    return out;
  };

  // flags = 0 (no index, no crc32c), size_bytes = 1 (or 2)
  const flags = sizeBytes;
  return concatBytes(
    BOC_GENERIC_MAGIC,
    new Uint8Array([flags, offBytes]),
    encodeInt(order.length, sizeBytes), // cells count
    encodeInt(1, sizeBytes), // roots count
    encodeInt(0, sizeBytes), // absent count
    encodeInt(cellsData.length, offBytes), // total cell data bytes
    encodeInt(0, sizeBytes), // root index 0
    cellsData
  );
}

/**
 * Minimal bounds-checked TON Bag-of-Cells (BoC) deserializer.
 * Supports generic magic 0xB5EE9C72, optional index & crc32c trailer, and ordinary cells.
 */
export function parseBoc(input) {
  const bytes = input instanceof Uint8Array ? input : base64ToBytes(input);
  if (bytes.length < 10) throw new Error("BoC too short.");
  if (bytes.length > 262_144) throw new Error("BoC exceeds max safe size (256 KB).");
  if (
    bytes[0] !== 0xb5 ||
    bytes[1] !== 0xee ||
    bytes[2] !== 0x9c ||
    bytes[3] !== 0x72
  ) {
    throw new Error("Invalid BoC magic header (expected 0xB5EE9C72).");
  }

  let off = 4;
  const readUint = (n) => {
    if (off + n > bytes.length) throw new Error("Truncated BoC header.");
    let v = 0;
    for (let i = 0; i < n; i++) v = v * 256 + bytes[off++];
    return v;
  };

  const flags = readUint(1);
  const hasIdx = (flags & 0x80) !== 0;
  const hasCrc32c = (flags & 0x40) !== 0;
  const sizeBytes = flags & 0x07;
  if (sizeBytes < 1 || sizeBytes > 4) throw new Error("Invalid BoC size_bytes.");

  const offBytes = readUint(1);
  if (offBytes < 1 || offBytes > 4) throw new Error("Invalid BoC off_bytes.");

  const cellsCount = readUint(sizeBytes);
  const rootsCount = readUint(sizeBytes);
  const absentCount = readUint(sizeBytes);
  const totalCellSize = readUint(offBytes);

  if (cellsCount < 1 || cellsCount > 4096) throw new Error("Unsupported BoC cell count.");
  if (rootsCount !== 1) throw new Error("Only single-root BoCs are supported.");
  if (absentCount !== 0) throw new Error("Absent cells are not supported.");

  const rootIndex = readUint(sizeBytes);
  if (rootIndex >= cellsCount) throw new Error("Invalid BoC root index.");

  if (hasIdx) {
    const idxLen = cellsCount * offBytes;
    if (off + idxLen > bytes.length) throw new Error("Truncated BoC index table.");
    off += idxLen;
  }

  const endData = off + totalCellSize;
  const expectedTrailer = hasCrc32c ? 4 : 0;
  if (endData + expectedTrailer > bytes.length) {
    throw new Error("Truncated BoC cell data.");
  }

  const rawCells = [];
  for (let i = 0; i < cellsCount; i++) {
    if (off + 2 > endData) throw new Error("Truncated cell descriptor.");
    const d1 = bytes[off++];
    const d2 = bytes[off++];
    const refCount = d1 & 0x07;
    const isExotic = (d1 & 0x08) !== 0;
    const hasHashes = (d1 & 0x10) !== 0;
    if (isExotic) throw new Error("Exotic cells are not supported.");
    if (hasHashes) throw new Error("Precomputed cell hashes are not supported.");
    if (refCount > 4) throw new Error("Cell ref count exceeds 4.");

    const byteLen = Math.ceil(d2 / 2);
    const isAligned = d2 % 2 === 0;
    if (off + byteLen + refCount * sizeBytes > endData) {
      throw new Error("Truncated cell payload.");
    }

    const dataSlice = bytes.subarray(off, off + byteLen);
    off += byteLen;

    const refIndices = [];
    for (let r = 0; r < refCount; r++) {
      let idx = 0;
      for (let b = 0; b < sizeBytes; b++) idx = idx * 256 + bytes[off++];
      if (idx >= cellsCount) throw new Error("BoC cell ref index out of bounds.");
      refIndices.push(idx);
    }

    // Extract exact bits (strip completion tag when unaligned)
    let bitLen = byteLen * 8;
    if (!isAligned && byteLen > 0) {
      const lastByte = dataSlice[byteLen - 1];
      let trailingZeros = 0;
      for (let k = 0; k < 8; k++) {
        if ((lastByte >> k) & 1) break;
        trailingZeros++;
      }
      bitLen -= trailingZeros + 1;
    }

    const bits = [];
    for (let b = 0; b < bitLen; b++) {
      bits.push((dataSlice[b >> 3] >> (7 - (b & 7))) & 1);
    }
    rawCells.push({ bits, refIndices });
  }

  const built = new Array(cellsCount).fill(null);
  const visiting = new Array(cellsCount).fill(false);

  const buildCell = (idx) => {
    if (built[idx]) return built[idx];
    if (visiting[idx]) throw new Error("Cycle detected in BoC cell DAG.");
    visiting[idx] = true;
    const raw = rawCells[idx];
    const refs = raw.refIndices.map((r) => buildCell(r));
    const cell = new Cell(raw.bits, refs);
    built[idx] = cell;
    visiting[idx] = false;
    return cell;
  };

  return buildCell(rootIndex);
}

