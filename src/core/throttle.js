/**
 * Persistent unlock brute-force backoff throttle.
 * Escalates cooldown after 3 consecutive failed attempts (2s -> 4s -> 8s -> ... max 60s).
 */
const FREE_ATTEMPTS = 3;
const BASE_DELAY_MS = 2000;
const MAX_DELAY_MS = 60_000;

export function calculateBackoffMs(failedAttempts) {
  if (failedAttempts <= FREE_ATTEMPTS) return 0;
  const exp = failedAttempts - FREE_ATTEMPTS - 1;
  return Math.min(MAX_DELAY_MS, BASE_DELAY_MS * Math.pow(2, exp));
}

export function getLockoutRemainingMs(record, now = Date.now()) {
  if (!record || typeof record.lockedUntil !== "number") return 0;
  return Math.max(0, record.lockedUntil - now);
}

export function recordFailedAttempt(record, now = Date.now()) {
  const attempts = (record?.attempts ?? 0) + 1;
  const delayMs = calculateBackoffMs(attempts);
  return {
    attempts,
    lockedUntil: delayMs > 0 ? now + delayMs : 0,
  };
}

export function resetAttempts() {
  return { attempts: 0, lockedUntil: 0 };
}

export function loadThrottle(storageKey) {
  try {
    const raw = localStorage.getItem(storageKey);
    return raw ? JSON.parse(raw) : resetAttempts();
  } catch {
    return resetAttempts();
  }
}

export function saveThrottle(storageKey, record) {
  try {
    localStorage.setItem(storageKey, JSON.stringify(record));
  } catch {
    // Ignore storage quota errors in restricted browsers.
  }
}

