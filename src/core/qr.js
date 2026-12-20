/**
 * Zero-dependency ISO/IEC 18004 QR Code SVG generator (Byte mode, Error Correction L).
 * Supports Versions 1–6 (up to 134 bytes — covers BTC Bech32 and XMR 95-char addresses).
 * Runs 100% offline with zero external libraries or network calls.
 */

// [version, size, totalCodewords, dataCodewords, ecPerBlock, alignmentCenters]
const VERSIONS = [
  null,
  { v: 1, size: 21, total: 26, data: 19, ec: 7, blocks: 1, align: [] },
  { v: 2, size: 25, total: 44, data: 34, ec: 10, blocks: 1, align: [6, 18] },
  { v: 3, size: 29, total: 70, data: 55, ec: 15, blocks: 1, align: [6, 22] },
  { v: 4, size: 33, total: 100, data: 80, ec: 20, blocks: 1, align: [6, 26] },
  { v: 5, size: 37, total: 134, data: 108, ec: 26, blocks: 1, align: [6, 30] },
  { v: 6, size: 41, total: 172, data: 136, ec: 18, blocks: 2, align: [6, 34] },
];

// Format info (ECC L = 01, masks 0..7) precomputed with BCH(15,5) + mask 101010000010010
const FORMAT_INFO_L = [
  0x77c4, 0x72f3, 0x7daa, 0x789d, 0x662f, 0x6318, 0x6c41, 0x6976,
];

// GF(256) log/exp tables with primitive polynomial 0x11d
const GF_EXP = new Uint8Array(512);
const GF_LOG = new Uint8Array(256);
(() => {
  let x = 1;
  for (let i = 0; i < 255; i++) {
    GF_EXP[i] = x;
    GF_LOG[x] = i;
    x <<= 1;
    if (x & 0x100) x ^= 0x11d;
  }
  for (let i = 255; i < 512; i++) GF_EXP[i] = GF_EXP[i - 255];
})();

function gfMul(a, b) {
  if (a === 0 || b === 0) return 0;
  return GF_EXP[GF_LOG[a] + GF_LOG[b]];
}

function rsGenerator(degree) {
  let poly = [1];
  for (let i = 0; i < degree; i++) {
    const next = new Array(poly.length + 1).fill(0);
    for (let j = 0; j < poly.length; j++) {
      next[j] ^= poly[j];
      next[j + 1] ^= gfMul(poly[j], GF_EXP[i]);
    }
    poly = next;
  }
  return poly;
}

function rsEncode(data, ecCount) {
  const gen = rsGenerator(ecCount);
  const rem = new Uint8Array(data.length + ecCount);
  rem.set(data);
  for (let i = 0; i < data.length; i++) {
    const coef = rem[i];
    if (coef !== 0) {
      for (let j = 1; j < gen.length; j++) {
        rem[i + j] ^= gfMul(gen[j], coef);
      }
    }
  }
  return rem.slice(data.length);
}

function pickVersion(byteLen) {
  // Byte mode header: 4 bits mode + 8 bits len + data + 4 bits terminator -> +2 bytes overhead
  const needed = byteLen + 2;
  for (let v = 1; v < VERSIONS.length; v++) {
    if (VERSIONS[v].data >= needed) return VERSIONS[v];
  }
  throw new Error("Text too long for offline QR (max 134 bytes).");
}

function encodeDataCodewords(bytes, spec) {
  const bits = [];
  const pushBits = (val, len) => {
    for (let i = len - 1; i >= 0; i--) bits.push((val >>> i) & 1);
  };

  pushBits(0b0100, 4); // Byte mode
  pushBits(bytes.length, 8);
  for (const b of bytes) pushBits(b, 8);

  const maxBits = spec.data * 8;
  pushBits(0, Math.min(4, maxBits - bits.length));
  while (bits.length % 8 !== 0) bits.push(0);

  const codewords = [];
  for (let i = 0; i < bits.length; i += 8) {
    let byte = 0;
    for (let j = 0; j < 8; j++) byte = (byte << 1) | bits[i + j];
    codewords.push(byte);
  }

  let pad = 0xec;
  while (codewords.length < spec.data) {
    codewords.push(pad);
    pad = pad === 0xec ? 0x11 : 0xec;
  }

  return new Uint8Array(codewords);
}

function buildFinalCodewords(data, spec) {
  if (spec.blocks === 1) {
    const ec = rsEncode(data, spec.ec);
    const out = new Uint8Array(spec.total);
    out.set(data, 0);
    out.set(ec, data.length);
    return out;
  }

  const blockDataLen = spec.data / spec.blocks;
  const dataBlocks = [];
  const ecBlocks = [];
  for (let b = 0; b < spec.blocks; b++) {
    const slice = data.slice(b * blockDataLen, (b + 1) * blockDataLen);
    dataBlocks.push(slice);
    ecBlocks.push(rsEncode(slice, spec.ec));
  }

  const out = [];
  for (let i = 0; i < blockDataLen; i++) {
    for (const blk of dataBlocks) out.push(blk[i]);
  }
  for (let i = 0; i < spec.ec; i++) {
    for (const blk of ecBlocks) out.push(blk[i]);
  }
  return new Uint8Array(out);
}

function createMatrix(size) {
  return {
    size,
    modules: Array.from({ length: size }, () => new Uint8Array(size)),
    reserved: Array.from({ length: size }, () => new Uint8Array(size)),
  };
}

function setModule(mat, r, c, dark, reserve = true) {
  if (r < 0 || c < 0 || r >= mat.size || c >= mat.size) return;
  mat.modules[r][c] = dark ? 1 : 0;
  if (reserve) mat.reserved[r][c] = 1;
}

function placeFinder(mat, top, left) {
  for (let r = -1; r <= 7; r++) {
    for (let c = -1; c <= 7; c++) {
      const rr = top + r;
      const cc = left + c;
      if (rr < 0 || cc < 0 || rr >= mat.size || cc >= mat.size) continue;
      const inOuter = r >= 0 && r <= 6 && c >= 0 && c <= 6;
      const border = r === 0 || r === 6 || c === 0 || c === 6;
      const center = r >= 2 && r <= 4 && c >= 2 && c <= 4;
      setModule(mat, rr, cc, inOuter && (border || center), true);
    }
  }
}

function placeAlignment(mat, cr, cc) {
  for (let r = -2; r <= 2; r++) {
    for (let c = -2; c <= 2; c++) {
      const dark = Math.max(Math.abs(r), Math.abs(c)) !== 1;
      setModule(mat, cr + r, cc + c, dark, true);
    }
  }
}

function reserveFormatAndTiming(mat, spec) {
  const n = mat.size;
  placeFinder(mat, 0, 0);
  placeFinder(mat, 0, n - 7);
  placeFinder(mat, n - 7, 0);

  for (let i = 8; i < n - 8; i++) {
    setModule(mat, 6, i, i % 2 === 0, true);
    setModule(mat, i, 6, i % 2 === 0, true);
  }

  for (const r of spec.align) {
    for (const c of spec.align) {
      if ((r === 6 && c === 6) || (r === 6 && c === n - 7) || (r === n - 7 && c === 6)) continue;
      placeAlignment(mat, r, c);
    }
  }

  // Reserve format info cells
  for (let i = 0; i <= 8; i++) {
    if (i !== 6) {
      mat.reserved[8][i] = 1;
      mat.reserved[i][8] = 1;
    }
  }
  for (let i = 0; i < 8; i++) {
    mat.reserved[8][n - 1 - i] = 1;
    if (i < 7) mat.reserved[n - 1 - i][8] = 1;
  }
  // Dark module
  setModule(mat, 4 * spec.v + 9, 8, true, true);
}

function writeFormatInfo(mat, maskId) {
  const bits = FORMAT_INFO_L[maskId];
  const n = mat.size;
  for (let i = 0; i < 15; i++) {
    const dark = ((bits >>> i) & 1) === 1;
    if (i < 6) mat.modules[i][8] = dark ? 1 : 0;
    else if (i < 8) mat.modules[i + 1][8] = dark ? 1 : 0;
    else mat.modules[n - 15 + i][8] = dark ? 1 : 0;

    if (i < 8) mat.modules[8][n - i - 1] = dark ? 1 : 0;
    else if (i < 9) mat.modules[8][15 - i] = dark ? 1 : 0;
    else mat.modules[8][14 - i] = dark ? 1 : 0;
  }
}

function maskFn(id, r, c) {
  switch (id) {
    case 0: return (r + c) % 2 === 0;
    case 1: return r % 2 === 0;
    case 2: return c % 3 === 0;
    case 3: return (r + c) % 3 === 0;
    case 4: return (Math.floor(r / 2) + Math.floor(c / 3)) % 2 === 0;
    case 5: return ((r * c) % 2) + ((r * c) % 3) === 0;
    case 6: return (((r * c) % 2) + ((r * c) % 3)) % 2 === 0;
    default: return (((r + c) % 2) + ((r * c) % 3)) % 2 === 0;
  }
}

function placeData(mat, codewords, maskId) {
  const n = mat.size;
  let bitIdx = 0;
  const totalBits = codewords.length * 8;
  let upward = true;

  for (let col = n - 1; col >= 1; col -= 2) {
    if (col === 6) col--;
    for (let i = 0; i < n; i++) {
      const r = upward ? n - 1 - i : i;
      for (let dx = 0; dx < 2; dx++) {
        const c = col - dx;
        if (mat.reserved[r][c]) continue;
        let dark = false;
        if (bitIdx < totalBits) {
          dark = ((codewords[bitIdx >>> 3] >>> (7 - (bitIdx & 7))) & 1) === 1;
          bitIdx++;
        }
        if (maskFn(maskId, r, c)) dark = !dark;
        mat.modules[r][c] = dark ? 1 : 0;
      }
    }
    upward = !upward;
  }
}

/**
 * Encodes text into a QR boolean matrix.
 * @param {string} text
 * @returns {{ size: number, modules: Uint8Array[] }}
 */
export function encodeQrMatrix(text) {
  if (typeof text !== "string" || text.length === 0) {
    throw new Error("QR text cannot be empty.");
  }
  const bytes = new TextEncoder().encode(text);
  const spec = pickVersion(bytes.length);
  const data = encodeDataCodewords(bytes, spec);
  const finalCw = buildFinalCodewords(data, spec);

  const mat = createMatrix(spec.size);
  reserveFormatAndTiming(mat, spec);
  placeData(mat, finalCw, 0);
  writeFormatInfo(mat, 0);

  return { size: mat.size, modules: mat.modules };
}

/**
 * Renders text as a standalone calm-vintage SVG string (safe for data: URL `<img>`).
 * @param {string} text
 * @param {{ fg?: string, bg?: string, quietZone?: number }} [opts]
 */
export function renderQrSvg(text, opts = {}) {
  const { size, modules } = encodeQrMatrix(text);
  const fg = opts.fg ?? "#26201b";
  const bg = opts.bg ?? "#fffcf6";
  const qz = opts.quietZone ?? 4;
  const full = size + qz * 2;

  let path = "";
  for (let r = 0; r < size; r++) {
    for (let c = 0; c < size; c++) {
      if (modules[r][c]) {
        path += `M${c + qz},${r + qz}h1v1h-1z`;
      }
    }
  }

  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${full} ${full}" width="180" height="180" shape-rendering="crispEdges"><rect width="${full}" height="${full}" fill="${bg}"/><path d="${path}" fill="${fg}"/></svg>`;
}

export function renderQrDataUrl(text, opts) {
  const svg = renderQrSvg(text, opts);
  return `data:image/svg+xml;base64,${btoa(svg)}`;
}

