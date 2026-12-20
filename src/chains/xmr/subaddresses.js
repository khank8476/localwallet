/**
 * Feather-style encrypted Monero subaddress manager.
 *
 * Metadata (`{ index, label, used, createdAt }`) lives strictly inside the
 * encrypted AES-GCM-256 vault payload (`vault.xmrSubaddresses`).
 * Primary address (index 0) is intentionally hidden by default; subaddress #1
 * is always the default receiving address for privacy.
 */
const MAX_LABEL_LEN = 36;

export function getSubaddressMeta(vaultPayload) {
  const raw = Array.isArray(vaultPayload?.xmrSubaddresses)
    ? vaultPayload.xmrSubaddresses
    : [];
  const list = raw
    .filter((e) => Number.isInteger(e.index) && e.index >= 1)
    .sort((a, b) => a.index - b.index);

  if (!list.some((e) => e.index === 1)) {
    return [
      { index: 1, label: "Default", used: false, createdAt: null },
      ...list,
    ];
  }
  return list;
}

export function getNextUnusedIndex(vaultPayload) {
  const list = getSubaddressMeta(vaultPayload);
  const unused = list.find((e) => !e.used);
  return unused ? unused.index : list[list.length - 1].index;
}

function sanitizeLabel(label) {
  const clean = String(label ?? "").trim();
  if (clean.length > MAX_LABEL_LEN) {
    throw new Error(`Label must be at most ${MAX_LABEL_LEN} characters.`);
  }
  if (/[<>]/.test(clean)) {
    throw new Error("Label cannot contain < or > characters.");
  }
  return clean;
}

export function createNextSubaddress(vaultPayload, label = "") {
  const cleanLabel = sanitizeLabel(label);
  const list = getSubaddressMeta(vaultPayload);
  const nextIndex = list[list.length - 1].index + 1;
  const entry = {
    index: nextIndex,
    label: cleanLabel || `Subaddress #${nextIndex}`,
    used: false,
    createdAt: new Date().toISOString(),
  };
  return {
    index: nextIndex,
    payload: {
      ...vaultPayload,
      xmrSubaddresses: [...list, entry],
    },
  };
}

export function toggleSubaddressUsed(vaultPayload, index) {
  if (!Number.isInteger(index) || index < 1) {
    throw new Error("Only subaddresses (#1 and up) can be marked used.");
  }
  const list = getSubaddressMeta(vaultPayload);
  const exists = list.some((e) => e.index === index);
  if (!exists) {
    throw new Error(`Subaddress #${index} not found.`);
  }
  const updated = list.map((e) =>
    e.index === index ? { ...e, used: !e.used } : e
  );
  return {
    ...vaultPayload,
    xmrSubaddresses: updated,
  };
}

