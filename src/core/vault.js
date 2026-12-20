/**
 * Zero-dependency WebCrypto Vault (Phase 1 Hardened).
 *
 * Security model ("assume the encrypted vault file is leaked"):
 * - Fresh 32-byte (256-bit) CSPRNG salt per vault.
 * - PBKDF2-SHA256 at 600,000 iterations (OWASP baseline).
 * - Fresh 12-byte (96-bit) CSPRNG IV/nonce per encryption.
 * - AES-GCM-256 with { v, kdf, env, iterations, salt } bound as AAD so an
 *   attacker cannot downgrade iterations or replay a staging vault into production.
 * - Strict envelope validation blocks malformed JSON, prototype pollution keys,
 *   oversized blobs, and low-iteration downgrade attacks.
 */

export const VAULT_VERSION = 1;
export const DEFAULT_ITERATIONS = 600_000;
export const MIN_PROD_ITERATIONS = 100_000;
export const MIN_PIN_LENGTH = 6;
export const MAX_ENVELOPE_BYTES = 64 * 1024; // 64 KB hard cap

const ALLOWED_ENVS = new Set(["staging", "production"]);
const FORBIDDEN_KEYS = new Set(["__proto__", "constructor", "prototype"]);
const BASE64_RE = /^[A-Za-z0-9+/]+={0,2}$/;

const encoder = new TextEncoder();
const decoder = new TextDecoder();

function getCrypto() {
  if (!globalThis.crypto?.subtle) {
    throw new Error("WebCrypto API is unavailable in this environment.");
  }
  return globalThis.crypto;
}

function bytesToBase64(bytes) {
  let binary = "";
  for (let i = 0; i < bytes.length; i++) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary);
}

function base64ToBytes(b64) {
  const binary = atob(b64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

function buildAad(version, kdf, env, iterations, saltB64) {
  return encoder.encode(JSON.stringify({ v: version, kdf, env, iterations, salt: saltB64 }));
}

async function deriveAesKey(pin, saltBytes, iterations) {
  const crypto = getCrypto();
  const keyMaterial = await crypto.subtle.importKey(
    "raw",
    encoder.encode(pin),
    "PBKDF2",
    false,
    ["deriveKey"]
  );
  return crypto.subtle.deriveKey(
    {
      name: "PBKDF2",
      salt: saltBytes,
      iterations,
      hash: "SHA-256",
    },
    keyMaterial,
    { name: "AES-GCM", length: 256 },
    false, // non-extractable: JS cannot read raw key bytes
    ["encrypt", "decrypt"]
  );
}

/**
 * Re-encrypts an updated vault payload using an in-memory non-extractable CryptoKey
 * bound to the existing envelope's `{ v, kdf, env, iterations, salt }` AAD.
 * Generates a fresh 12-byte random IV on every write so no PIN prompt is needed
 * while unlocked, and no plaintext PIN is ever retained in memory.
 */
export async function reencryptVaultWithSessionKey(payload, existingEnvelope, sessionKey) {
  if (!sessionKey) {
    throw new Error("Vault is locked. Please unlock again.");
  }
  const crypto = getCrypto();
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const aad = buildAad(
    existingEnvelope.v,
    existingEnvelope.kdf,
    existingEnvelope.env,
    existingEnvelope.iterations,
    existingEnvelope.salt
  );

  const plaintext = encoder.encode(JSON.stringify(payload));
  const ciphertextBuf = await crypto.subtle.encrypt(
    { name: "AES-GCM", iv, additionalData: aad },
    sessionKey,
    plaintext
  );
  plaintext.fill(0);

  return {
    v: existingEnvelope.v,
    kdf: existingEnvelope.kdf,
    env: existingEnvelope.env,
    iterations: existingEnvelope.iterations,
    salt: existingEnvelope.salt,
    iv: bytesToBase64(iv),
    ciphertext: bytesToBase64(new Uint8Array(ciphertextBuf)),
    createdAt: existingEnvelope.createdAt,
  };
}

/**
 * Rates a PIN/passphrase honestly for brute-force resistance.
 * @param {string} pin
 */
export function assessPinStrength(pin) {
  const len = pin.trim().length;
  if (len < MIN_PIN_LENGTH) {
    return { ok: false, label: "Too short (min 6 characters)", score: 0 };
  }
  const hasLetters = /[a-zA-Z]/.test(pin);
  const hasDigits = /\d/.test(pin);
  const hasSymbols = /[^a-zA-Z0-9]/.test(pin);
  const variety = [hasLetters, hasDigits, hasSymbols].filter(Boolean).length;

  if (len >= 12 && variety >= 2) {
    return { ok: true, label: "Strong passphrase", score: 3 };
  }
  if (len >= 8 && variety >= 2) {
    return { ok: true, label: "Good protection", score: 2 };
  }
  return { ok: true, label: "Fair (8+ chars with letters recommended)", score: 1 };
}

/**
 * Strictly validates an untrusted vault envelope (e.g. imported backup JSON).
 * Throws a clear Error on tampering, downgrade, cross-env mismatch, or pollution.
 * @param {unknown} envelope
 * @param {{ expectedEnv?: string, minIterations?: number }} [options]
 */
export function validateVaultEnvelope(envelope, options = {}) {
  const minIterations = options.minIterations ?? MIN_PROD_ITERATIONS;
  const expectedEnv = options.expectedEnv;

  if (!envelope || typeof envelope !== "object" || Array.isArray(envelope)) {
    throw new Error("Vault backup must be a JSON object.");
  }

  for (const key of Object.keys(envelope)) {
    if (FORBIDDEN_KEYS.has(key)) {
      throw new Error("Rejected unsafe property in vault backup.");
    }
  }

  if (envelope.v !== VAULT_VERSION) {
    throw new Error("Unsupported vault version.");
  }
  if (envelope.kdf !== "PBKDF2-SHA256") {
    throw new Error("Unsupported vault KDF.");
  }
  if (!ALLOWED_ENVS.has(envelope.env)) {
    throw new Error("Vault environment tag is missing or invalid.");
  }
  if (expectedEnv && envelope.env !== expectedEnv) {
    throw new Error(
      `Environment mismatch: cannot load a ${envelope.env} vault inside ${expectedEnv}.`
    );
  }
  if (
    !Number.isInteger(envelope.iterations) ||
    envelope.iterations < minIterations ||
    envelope.iterations > 10_000_000
  ) {
    throw new Error(
      `Rejected unsafe KDF iteration count (minimum ${minIterations.toLocaleString()}).`
    );
  }

  for (const field of ["salt", "iv", "ciphertext"]) {
    const val = envelope[field];
    if (typeof val !== "string" || val.length === 0 || !BASE64_RE.test(val)) {
      throw new Error(`Invalid or corrupted base64 field: ${field}.`);
    }
  }

  const saltLen = base64ToBytes(envelope.salt).length;
  const ivLen = base64ToBytes(envelope.iv).length;
  if (saltLen !== 32) {
    throw new Error("Invalid salt length (expected 32 bytes).");
  }
  if (ivLen !== 12) {
    throw new Error("Invalid IV length (expected 12 bytes).");
  }

  return envelope;
}

/**
 * Safely parses raw JSON text for an imported backup, checking byte limit
 * and rejecting raw prototype-pollution keys before returning.
 * @param {string} rawText
 * @param {{ expectedEnv?: string, minIterations?: number }} [options]
 */
export function parseImportedVaultJson(rawText, options = {}) {
  if (typeof rawText !== "string" || encoder.encode(rawText).length > MAX_ENVELOPE_BYTES) {
    throw new Error("Vault backup file is invalid or exceeds 64 KB limit.");
  }
  if (rawText.includes('"__proto__"') || rawText.includes('"constructor"')) {
    throw new Error("Rejected unsafe JSON keys in vault backup.");
  }
  let parsed;
  try {
    parsed = JSON.parse(rawText);
  } catch {
    throw new Error("Vault backup is not valid JSON.");
  }
  return validateVaultEnvelope(parsed, options);
}

/**
 * Encrypts a JSON-serializable wallet payload using PIN + random salt + random IV.
 * @param {object} payload
 * @param {string} pin
 * @param {{ iterations?: number, env?: "staging" | "production" }} [options]
 */
export async function encryptVaultWithSessionKey(payload, pin, options = {}) {
  if (typeof pin !== "string" || pin.length < MIN_PIN_LENGTH) {
    throw new Error(`PIN/passphrase must be at least ${MIN_PIN_LENGTH} characters.`);
  }

  const env = options.env ?? "staging";
  if (!ALLOWED_ENVS.has(env)) {
    throw new Error("Invalid vault environment.");
  }

  const crypto = getCrypto();
  const iterations = options.iterations ?? DEFAULT_ITERATIONS;
  const kdf = "PBKDF2-SHA256";
  const salt = crypto.getRandomValues(new Uint8Array(32));
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const saltB64 = bytesToBase64(salt);
  const ivB64 = bytesToBase64(iv);
  const aad = buildAad(VAULT_VERSION, kdf, env, iterations, saltB64);

  const key = await deriveAesKey(pin, salt, iterations);
  const plaintext = encoder.encode(JSON.stringify(payload));
  const ciphertextBuf = await crypto.subtle.encrypt(
    { name: "AES-GCM", iv, additionalData: aad },
    key,
    plaintext
  );
  plaintext.fill(0);

  return {
    sessionKey: key,
    envelope: {
      v: VAULT_VERSION,
      kdf,
      env,
      iterations,
      salt: saltB64,
      iv: ivB64,
      ciphertext: bytesToBase64(new Uint8Array(ciphertextBuf)),
      createdAt: new Date().toISOString(),
    },
  };
}

export async function encryptVault(payload, pin, options = {}) {
  const { envelope } = await encryptVaultWithSessionKey(payload, pin, options);
  return envelope;
}

/**
 * Decrypts a vault envelope and optionally returns the non-extractable session CryptoKey
 * so metadata updates (subaddresses, contacts) save instantly without storing the PIN.
 * @param {object} envelope
 * @param {string} pin
 * @param {{ expectedEnv?: string, minIterations?: number }} [options]
 */
export async function decryptVaultWithSessionKey(envelope, pin, options = {}) {
  validateVaultEnvelope(envelope, {
    expectedEnv: options.expectedEnv,
    minIterations: options.minIterations ?? MIN_PROD_ITERATIONS,
  });

  const crypto = getCrypto();
  const salt = base64ToBytes(envelope.salt);
  const iv = base64ToBytes(envelope.iv);
  const ciphertext = base64ToBytes(envelope.ciphertext);
  const aad = buildAad(envelope.v, envelope.kdf, envelope.env, envelope.iterations, envelope.salt);

  const key = await deriveAesKey(pin, salt, envelope.iterations);
  try {
    const plaintextBuf = await crypto.subtle.decrypt(
      { name: "AES-GCM", iv, additionalData: aad },
      key,
      ciphertext
    );
    const json = decoder.decode(plaintextBuf);
    new Uint8Array(plaintextBuf).fill(0);
    return { payload: JSON.parse(json), sessionKey: key };
  } catch {
    throw new Error("Incorrect PIN/passphrase or tampered vault.");
  }
}

export async function decryptVault(envelope, pin, options = {}) {
  const { payload } = await decryptVaultWithSessionKey(envelope, pin, options);
  return payload;
}

/**
 * Generates a deterministic SHA-256 fingerprint (non-reversible) for preview/UI labeling.
 * @param {string} input
 */
export async function sha256Hex(input) {
  const crypto = getCrypto();
  const digest = await crypto.subtle.digest("SHA-256", encoder.encode(input));
  return [...new Uint8Array(digest)]
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
}
