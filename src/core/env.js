/**
 * Strict environment separation (`staging` vs `production`).
 * Prevents staging vaults, backups, and throttle state from ever colliding
 * with or contaminating production data.
 */

export function detectEnvironment() {
  if (typeof window === "undefined" || !window.location) {
    return "staging";
  }
  const host = window.location.hostname;
  const params = new URLSearchParams(window.location.search);
  if (params.get("env") === "staging") return "staging";
  if (params.get("env") === "production") return "production";
  if (
    host === "localhost" ||
    host === "127.0.0.1" ||
    host === "[::1]" ||
    host.endsWith(".local") ||
    host.includes("staging") ||
    host.includes("-git-") // Vercel preview deployments
  ) {
    return "staging";
  }
  return "production";
}

export function getStorageKey(baseName, env = detectEnvironment()) {
  const safeEnv = env === "production" ? "production" : "staging";
  return `localwallet_${baseName}_${safeEnv}`;
}

export function getEnvironmentConfig(env = detectEnvironment()) {
  const safeEnv = env === "production" ? "production" : "staging";
  return {
    env: safeEnv,
    isStaging: safeEnv === "staging",
    label: safeEnv === "staging" ? "STAGING" : "PRODUCTION",
    vaultStorageKey: getStorageKey("vault_v1", safeEnv),
    throttleStorageKey: getStorageKey("throttle_v1", safeEnv),
    minImportIterations: safeEnv === "production" ? 100_000 : 10_000,
  };
}

