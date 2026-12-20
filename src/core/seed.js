/**
 * Production-grade BIP-39 mnemonic helper powered by exact-pinned `@scure/bip39`.
 * Full 2048-word English wordlist + SHA-256 checksum validation.
 */
import * as bip39 from "@scure/bip39";
import { wordlist } from "@scure/bip39/wordlists/english.js";

export function normalizeMnemonic(phrase) {
  if (typeof phrase !== "string") return "";
  return phrase.trim().toLowerCase().replace(/\s+/g, " ");
}

/**
 * Generates a cryptographically secure BIP-39 mnemonic.
 * @param {128 | 256} [strength] 128 bits = 12 words (default), 256 bits = 24 words.
 */
export function generateMnemonic(strength = 128) {
  return bip39.generateMnemonic(wordlist, strength);
}

/**
 * Validates exact BIP-39 wordlist membership and checksum.
 * @param {string} phrase
 */
export function validateMnemonic(phrase) {
  const normalized = normalizeMnemonic(phrase);
  if (!normalized) return false;
  return bip39.validateMnemonic(normalized, wordlist);
}

/**
 * Derives the 64-byte BIP-39 binary seed asynchronously (never logs or stores).
 * @param {string} phrase
 * @param {string} [passphrase]
 */
export async function mnemonicToSeed(phrase, passphrase = "") {
  const normalized = normalizeMnemonic(phrase);
  if (!validateMnemonic(normalized)) {
    throw new Error("Invalid BIP-39 seed phrase (bad word or checksum).");
  }
  return bip39.mnemonicToSeed(normalized, passphrase);
}
