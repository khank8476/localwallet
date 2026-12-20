/**
 * Minimal volatile in-memory state container with auto-lock timer and
 * strict staging/production localStorage isolation.
 */
import { getEnvironmentConfig } from "./env.js";

const AUTO_LOCK_MS = 5 * 60 * 1000;
export const envConfig = getEnvironmentConfig();

export const state = {
  env: envConfig.env,
  activeChainId: "btc",
  unlockedVault: null, // { mnemonic, createdAt, addressBook, xmrSubaddresses }
  sessionKey: null, // non-extractable CryptoKey, cleared immediately on lock
  encryptedEnvelope: loadEnvelope(),
  lockTimer: null,
};

export function loadEnvelope() {
  try {
    const raw = localStorage.getItem(envConfig.vaultStorageKey);
    return raw ? JSON.parse(raw) : null;
  } catch {
    return null;
  }
}

export function saveEnvelope(envelope) {
  state.encryptedEnvelope = envelope;
  localStorage.setItem(envConfig.vaultStorageKey, JSON.stringify(envelope));
}

export function clearEnvelope() {
  state.encryptedEnvelope = null;
  lockVault();
  localStorage.removeItem(envConfig.vaultStorageKey);
}

export function setUnlockedVault(payload, onAutoLock, sessionKey = state.sessionKey) {
  state.unlockedVault = payload;
  state.sessionKey = sessionKey || null;
  resetAutoLock(onAutoLock);
}

export function lockVault() {
  if (state.unlockedVault) {
    state.unlockedVault.mnemonic = "";
    state.unlockedVault = null;
  }
  state.sessionKey = null;
  if (state.lockTimer) {
    clearTimeout(state.lockTimer);
    state.lockTimer = null;
  }
}

export function resetAutoLock(onAutoLock) {
  if (state.lockTimer) clearTimeout(state.lockTimer);
  if (!state.unlockedVault) return;
  state.lockTimer = setTimeout(() => {
    lockVault();
    if (typeof onAutoLock === "function") onAutoLock();
  }, AUTO_LOCK_MS);
}
