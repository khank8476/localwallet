/**
 * Compact View-Tag Stream (CVTS) binary record parser.
 *
 * Fixed 45-byte record format (little-endian):
 *   [4B block_height][4B tx_index][32B tx_pub_key][1B view_tag][4B output_global_index]
 *
 * Strips ~95%+ of RingCT/Bulletproofs+ proof bytes so a browser/WASM client
 * can scan 1 week of Monero outputs in megabytes without sharing its view key.
 */
export const CVTS_RECORD_BYTES = 45;
export const MAX_CVTS_BATCH_RECORDS = 100_000; // ~4.5 MB cap against memory DoS

/**
 * Parses a raw binary CVTS buffer into compact output records.
 * @param {Uint8Array} bytes
 */
export function parseCvtsBatch(bytes) {
  if (!(bytes instanceof Uint8Array)) {
    throw new Error("CVTS batch must be a Uint8Array.");
  }
  if (bytes.byteLength === 0) {
    return [];
  }
  if (bytes.byteLength % CVTS_RECORD_BYTES !== 0) {
    throw new Error(`Invalid CVTS batch length (not a multiple of ${CVTS_RECORD_BYTES} bytes).`);
  }

  const count = bytes.byteLength / CVTS_RECORD_BYTES;
  if (count > MAX_CVTS_BATCH_RECORDS) {
    throw new Error(`CVTS batch exceeds ${MAX_CVTS_BATCH_RECORDS} record limit.`);
  }

  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const records = new Array(count);

  for (let i = 0; i < count; i++) {
    const offset = i * CVTS_RECORD_BYTES;
    records[i] = {
      blockHeight: view.getUint32(offset, true),
      txIndex: view.getUint32(offset + 4, true),
      txPubKey: bytes.slice(offset + 8, offset + 40),
      viewTag: bytes[offset + 40],
      globalOutputIndex: view.getUint32(offset + 41, true),
    };
  }

  return records;
}

/**
 * Encodes compact output records into a binary CVTS buffer (used by tests & indexer tooling).
 * @param {Array<{ blockHeight: number, txIndex: number, txPubKey: Uint8Array, viewTag: number, globalOutputIndex: number }>} records
 */
export function encodeCvtsBatch(records) {
  const out = new Uint8Array(records.length * CVTS_RECORD_BYTES);
  const view = new DataView(out.buffer);

  for (let i = 0; i < records.length; i++) {
    const rec = records[i];
    if (!(rec.txPubKey instanceof Uint8Array) || rec.txPubKey.length !== 32) {
      throw new Error("txPubKey must be exactly 32 bytes.");
    }
    const offset = i * CVTS_RECORD_BYTES;
    view.setUint32(offset, rec.blockHeight >>> 0, true);
    view.setUint32(offset + 4, rec.txIndex >>> 0, true);
    out.set(rec.txPubKey, offset + 8);
    out[offset + 40] = rec.viewTag & 0xff;
    view.setUint32(offset + 41, rec.globalOutputIndex >>> 0, true);
  }

  return out;
}

