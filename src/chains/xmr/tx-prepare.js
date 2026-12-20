/**
 * Monero RingCT input preparation & decoy-ring sampling utilities.
 * Zero new dependencies; uses Web Crypto CSPRNG for unbiased decoy selection.
 */

export const XMR_RING_SIZE = 16; // Current Monero consensus ring size (HF15+)
export const PICONERO_PER_XMR = 10n ** 12n;

/**
 * Parses a decimal XMR string into exact integer piconero (up to 12 decimals).
 */
export function parseXmrToPiconero(amountStr) {
  const clean = String(amountStr ?? "").trim();
  if (!/^\d+(\.\d{1,12})?$/.test(clean)) {
    throw new Error("Enter a valid positive XMR amount (up to 12 decimals).");
  }
  const [whole, frac = ""] = clean.split(".");
  const pico = BigInt(whole) * PICONERO_PER_XMR + BigInt(frac.padEnd(12, "0"));
  if (pico <= 0n) {
    throw new Error("Amount must be greater than zero.");
  }
  return pico;
}

function randomUint32() {
  const buf = new Uint32Array(1);
  globalThis.crypto.getRandomValues(buf);
  return buf[0];
}

/**
 * Selects a sorted, duplicate-free Monero decoy ring containing `realOutputIndex`.
 * Uses Web Crypto randomness.
 */
export function selectRingDecoys(
  realOutputIndex,
  totalOutputs,
  ringSize = XMR_RING_SIZE
) {
  if (!Number.isSafeInteger(realOutputIndex) || realOutputIndex < 0) {
    throw new Error("Invalid real output global index.");
  }
  if (!Number.isSafeInteger(totalOutputs) || totalOutputs < ringSize) {
    throw new Error("Insufficient global outputs to form a valid decoy ring.");
  }
  if (realOutputIndex >= totalOutputs) {
    throw new Error("Real output index exceeds total chain outputs.");
  }

  const chosen = new Set([realOutputIndex]);
  while (chosen.size < ringSize) {
    const candidate = randomUint32() % totalOutputs;
    chosen.add(candidate);
  }
  return Array.from(chosen).sort((a, b) => a - b);
}

/**
 * Builds the validated JSON request object expected by `xmr-wasm`'s `sign_ringct_tx`.
 */
export function prepareMoneroSignRequest({
  network,
  spendPubHex,
  spendKeyHex,
  viewKeyHex,
  destination,
  amountStr,
  feePerByte = 20000,
  inputs = [],
}) {
  const amountPico = parseXmrToPiconero(amountStr);
  if (network !== "mainnet" && network !== "stagenet") {
    throw new Error("Disallowed Monero network.");
  }
  return {
    network,
    spend_pub_hex: spendPubHex,
    spend_key_hex: spendKeyHex,
    view_key_hex: viewKeyHex,
    destination: String(destination ?? "").trim(),
    amount_piconero: amountPico.toString(),
    fee_per_byte: Number(feePerByte) || 20000,
    inputs_json: JSON.stringify(inputs),
  };
}
