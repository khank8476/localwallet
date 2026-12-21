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

function randomFloat01() {
  return randomUint32() / 0x100000000;
}

/**
 * Selects a sorted, duplicate-free Monero decoy ring containing `realOutputIndex`.
 * Uses a tip-skewed distribution (median in top ~6% of chain outputs) so the ring
 * resembles real Monero spends and passes `monerod` `tx_sanity_check`.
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

  // Avoid picking outputs near the tip that may still be inside the 10-block lock window.
  const upperBound =
    totalOutputs > 200 ? Math.max(realOutputIndex, totalOutputs - 120) : totalOutputs - 1;
  const span = upperBound + 1;

  const chosen = new Set([realOutputIndex]);
  let attempts = 0;
  while (chosen.size < ringSize) {
    attempts += 1;
    let candidate;
    if (attempts < ringSize * 20) {
      // Tip-skewed age offset (u^4 keeps median ring member in the top ~6% of outputs).
      const u = randomFloat01();
      const offset = Math.floor(span * Math.pow(u, 4));
      candidate = upperBound - offset;
    } else {
      candidate = randomUint32() % span;
    }
    if (candidate >= 0 && candidate < totalOutputs) {
      chosen.add(candidate);
    }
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
  latestHeight = 0,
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
    latest_height: Number(latestHeight) || 0,
    inputs_json: JSON.stringify(inputs),
  };
}
