/**
 * Official TON `wallet v4r2` contract metadata & StateInit builder.
 *
 * Verified against official TON docs (https://docs.ton.org):
 * - Code hash (hex):    feb5ff6820e2ff0d9483e7e0d62c817d846789fb4ae580c878866d959dabd5c0
 * - Code hash (base64): /rX/aCDi/w2Ug+fg1iyBfYRniftK5YDIeIZtlZ2r1cA=
 * - Default subwallet:  698983191 (0x29a9a317)
 *
 * Security guarantee: Any code BoC supplied via `WALLET_V4R2_CODE_BOC` or
 * `registerWalletV4R2CodeBoc()` is rejected unless its computed cell SHA-256 hash
 * matches `WALLET_V4R2_CODE_HASH` bit-for-bit.
 */
import { CellBuilder, parseBoc } from "./boc.js";

export const WALLET_V4R2_CODE_HASH =
  "feb5ff6820e2ff0d9483e7e0d62c817d846789fb4ae580c878866d959dabd5c0";
export const DEFAULT_SUBWALLET_ID = 698983191;

/**
 * Paste the official compiled `wallet_v4r2` code BoC (base64) here to enable
 * canonical mainnet `StateInit` addresses & first-tx deployment offline.
 * It is SHA-256 verified against `WALLET_V4R2_CODE_HASH` on load.
 */
export const WALLET_V4R2_CODE_BOC =
  "te6ccgECFAEAAtQAART/APSkE/S88sgLAQIBIAIDAgFIBAUE+PKDCNcYINMf0x/THwL4I7vyZO1E0NMf0x/T//QE0VFDuvKhUVG68qIF+QFUEGT5EPKj+AAkpMjLH1JAyx9SMMv/UhD0AMntVPgPAdMHIcAAn2xRkyDXSpbTB9QC+wDoMOAhwAHjACHAAuMAAcADkTDjDQOkyMsfEssfy/8QERITAubQAdDTAyFxsJJfBOAi10nBIJJfBOAC0x8hghBwbHVnvSKCEGRzdHK9sJJfBeAD+kAwIPpEAcjKB8v/ydDtRNCBAUDXIfQEMFyBAQj0Cm+hMbOSXwfgBdM/yCWCEHBsdWe6kjgw4w0DghBkc3RyupJfBuMNBgcCASAICQB4AfoA9AQw+CdvIjBQCqEhvvLgUIIQcGx1Z4MesXCAGFAEywUmzxZY+gIZ9ADLaRfLH1Jgyz8gyYBA+wAGAIpQBIEBCPRZMO1E0IEBQNcgyAHPFvQAye1UAXKwjiOCEGRzdHKDHrFwgBhQBcsFUAPPFiP6AhPLassfyz/JgED7AJJfA+ICASAKCwBZvSQrb2omhAgKBrkPoCGEcNQICEekk30pkQzmkD6f+YN4EoAbeBAUiYcVnzGEAgFYDA0AEbjJftRNDXCx+AA9sp37UTQgQFA1yH0BDACyMoHy//J0AGBAQj0Cm+hMYAIBIA4PABmtznaiaEAga5Drhf/AABmvHfaiaEAQa5DrhY/AAG7SB/oA1NQi+QAFyMoHFcv/ydB3dIAYyMsFywIizxZQBfoCFMtrEszMyXP7AMhAFIEBCPRR8qcCAHCBAQjXGPoA0z/IVCBHgQEI9FHyp4IQbm90ZXB0gBjIywXLAlAGzxZQBPoCFMtqEssfyz/Jc/sAAgBsgQEI1xj6ANM/MFIkgQEI9Fnyp4IQZHN0cnB0gBjIywXLAlAFzxZQA/oCE8tqyx8Syz/Jc/sAAAr0AMntVA==";

let cachedCodeCell = null;

function bytesToHex(bytes) {
  let hex = "";
  for (let i = 0; i < bytes.length; i++) {
    hex += bytes[i].toString(16).padStart(2, "0");
  }
  return hex;
}

/**
 * Parses and cryptographically verifies a `wallet v4r2` code BoC against
 * `WALLET_V4R2_CODE_HASH`. Throws on any mismatch.
 */
export function registerWalletV4R2CodeBoc(bocBase64) {
  const cell = parseBoc(bocBase64);
  const actualHash = bytesToHex(cell.hash());
  if (actualHash !== WALLET_V4R2_CODE_HASH) {
    throw new Error(
      `TON v4r2 code hash mismatch: expected ${WALLET_V4R2_CODE_HASH}, got ${actualHash}.`
    );
  }
  cachedCodeCell = cell;
  return cell;
}

/**
 * Returns the verified `wallet v4r2` code Cell if loaded, otherwise `null`.
 */
export function getWalletV4R2CodeCell() {
  if (cachedCodeCell) return cachedCodeCell;
  if (WALLET_V4R2_CODE_BOC) {
    return registerWalletV4R2CodeBoc(WALLET_V4R2_CODE_BOC);
  }
  return null;
}

/**
 * Builds the canonical initial storage Cell for TON `wallet v4r2`:
 * `seqno:uint32(0) | subwallet_id:uint32 | public_key:uint256 | plugins:uint1(0)`
 */
export function buildWalletV4R2DataCell(publicKey32, subwalletId = DEFAULT_SUBWALLET_ID) {
  if (!(publicKey32 instanceof Uint8Array) || publicKey32.length !== 32) {
    throw new Error("TON public key must be 32 bytes.");
  }
  return new CellBuilder()
    .storeUint(0, 32) // seqno = 0
    .storeUint(subwalletId, 32) // wallet_id = 698983191
    .storeBytes(publicKey32) // Ed25519 public key (256 bits)
    .storeBit(0) // plugins dict = empty
    .build();
}

/**
 * Builds the canonical `StateInit` Cell (`split_depth:0 | special:0 | code:1 | data:1 | library:0`).
 */
export function buildWalletV4R2StateInit(
  publicKey32,
  codeCell = getWalletV4R2CodeCell(),
  subwalletId = DEFAULT_SUBWALLET_ID
) {
  if (!codeCell) {
    throw new Error(
      "Official wallet v4r2 code BoC is not loaded yet. Call registerWalletV4R2CodeBoc(bocBase64)."
    );
  }
  const dataCell = buildWalletV4R2DataCell(publicKey32, subwalletId);
  return new CellBuilder()
    .storeBit(0) // split_depth = none
    .storeBit(0) // special = none
    .storeBit(1) // code present
    .storeBit(1) // data present
    .storeBit(0) // library = none
    .storeRef(codeCell)
    .storeRef(dataCell)
    .build();
}

/**
 * Computes the canonical 32-byte TON account hash (`StateInit.hash()`).
 */
export function deriveV4R2AccountHash(
  publicKey32,
  codeCell = getWalletV4R2CodeCell(),
  subwalletId = DEFAULT_SUBWALLET_ID
) {
  return buildWalletV4R2StateInit(publicKey32, codeCell, subwalletId).hash();
}

