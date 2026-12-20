/**
 * Encrypted Address Book helpers.
 * Entries live strictly inside the AES-GCM-256 vault payload (`vault.addressBook`).
 * Zero plaintext contacts or labels are ever written to localStorage.
 */
const MAX_LABEL_LEN = 40;
const MAX_ENTRIES = 100;

export function getEntriesForChain(vaultPayload, chainId) {
  const list = Array.isArray(vaultPayload?.addressBook) ? vaultPayload.addressBook : [];
  return list.filter((e) => e.chainId === chainId);
}

export function addAddressBookEntry(vaultPayload, { chainId, label, address }) {
  const cleanLabel = String(label ?? "").trim();
  const cleanAddr = String(address ?? "").trim();

  if (!chainId || typeof chainId !== "string") {
    throw new Error("Invalid chain ID.");
  }
  if (cleanLabel.length === 0 || cleanLabel.length > MAX_LABEL_LEN) {
    throw new Error(`Label must be 1 to ${MAX_LABEL_LEN} characters.`);
  }
  if (/[<>]/.test(cleanLabel)) {
    throw new Error("Label cannot contain < or > characters.");
  }
  if (cleanAddr.length < 10) {
    throw new Error("Address is too short.");
  }

  const existing = Array.isArray(vaultPayload?.addressBook) ? vaultPayload.addressBook : [];
  if (existing.length >= MAX_ENTRIES) {
    throw new Error(`Address book limit reached (${MAX_ENTRIES} entries).`);
  }
  if (existing.some((e) => e.chainId === chainId && e.address === cleanAddr)) {
    throw new Error("This address is already saved for this network.");
  }

  const entry = {
    id: `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
    chainId,
    label: cleanLabel,
    address: cleanAddr,
    createdAt: new Date().toISOString(),
  };

  return {
    ...vaultPayload,
    addressBook: [...existing, entry],
  };
}

export function removeAddressBookEntry(vaultPayload, entryId) {
  const existing = Array.isArray(vaultPayload?.addressBook) ? vaultPayload.addressBook : [];
  return {
    ...vaultPayload,
    addressBook: existing.filter((e) => e.id !== entryId),
  };
}

