import { parseCoinsToSats, validateBtcAddress, validateBtcSendAmount } from "./chains/btc/adapter.js";
import { buildAndSignBtcTx } from "./chains/btc/tx.js";
import { validateEthAddress } from "./chains/eth/keys.js";
import { parseEthToWei } from "./chains/eth/tx.js";
import { parseTokenUnits } from "./chains/evm/erc20.js";
import { validateLtcAddress } from "./chains/ltc/adapter.js";
import { validateNonEvmAddress } from "./chains/non-evm/networks.js";
import { validateP2pkhAddress } from "./chains/utxo/networks.js";
import { buildAndSignBchTx } from "./chains/utxo/bch-tx.js";
import { buildAndSignSplTransfer } from "./chains/non-evm/sol-spl.js";
import { parseSolToLamports, parseTrxToSun, parseXlmToStroops, parseXnoToRaw } from "./chains/non-evm/tx.js";
import { encodeTrc20TransferParam, signTronTransaction } from "./chains/non-evm/trx-tx.js";
import { buildAndSignXlmPayment } from "./chains/non-evm/xlm-tx.js";
import { buildAndSignNanoStateBlock } from "./chains/non-evm/xno-tx.js";
import { generateNanoWork } from "./chains/non-evm/xno-pow.js";
import { validateTonAddress } from "./chains/ton/ton.js";
import { validateXmrAddress } from "./chains/xmr/adapter.js";
import { getXmrConfig } from "./chains/xmr/config.js";
import {
  formatPiconero,
  getXmrVaultState,
  mergeXmrScanResults,
  migrateAndScrubPlaintextXmrStorage,
  summarizeXmrBalances,
  withUpdatedXmrVaultState,
} from "./chains/xmr/sync.js";
import { parseXmrToPiconero } from "./chains/xmr/tx-prepare.js";
import { ensureXmrWasmLoaded } from "./chains/xmr/wasm-bridge.js";
import { bip39SeedToXmrSeed32, deriveMoneroKeysFromSeed } from "./chains/xmr/keys.js";
import {
  createNextSubaddress,
  getNextUnusedIndex,
  getSubaddressMeta,
  toggleSubaddressUsed,
} from "./chains/xmr/subaddresses.js";
import { CHAINS, getChainById } from "./chains/registry.js";
import {
  addAddressBookEntry,
  getEntriesForChain,
} from "./core/addressbook.js";
import { renderQrDataUrl } from "./core/qr.js";
import { getTxExplorerUrl } from "./core/explorer.js";
import { startLiveMonitor, stopLiveMonitor } from "./core/live-monitor.js";
import {
  getEffectiveRpcLabel,
  loadRpcOverrides,
  saveRpcOverrides,
  validateRpcUrl,
} from "./core/rpc-settings.js";
import { generateMnemonic, mnemonicToSeed, normalizeMnemonic, validateMnemonic } from "./core/seed.js";
import {
  clearEnvelope,
  envConfig,
  lockVault,
  resetAutoLock,
  saveEnvelope,
  setUnlockedVault,
  state,
} from "./core/store.js";
import {
  getLockoutRemainingMs,
  loadThrottle,
  recordFailedAttempt,
  resetAttempts,
  saveThrottle,
} from "./core/throttle.js";
import {
  assessPinStrength,
  decryptVault,
  decryptVaultWithSessionKey,
  encryptVaultWithSessionKey,
  parseImportedVaultJson,
  reencryptVaultWithSessionKey,
} from "./core/vault.js";

const $ = (id) => document.getElementById(id);

/**
 * Vintage parchment confirmation modal replacing browser `window.confirm()`.
 * Escapes all values safely via `textContent`.
 */
function showVintageConfirm({
  title = "Confirm Transaction",
  subtitle = "",
  rows = [],
  confirmLabel = "Broadcast",
  cancelLabel = "Cancel",
} = {}) {
  const modal = $("confirm-modal");
  if (!modal) {
    return Promise.resolve(
      window.confirm(`${title}\n\n${subtitle}\n${rows.map(([k, v]) => `${k}: ${v}`).join("\n")}`)
    );
  }
  $("confirm-title").textContent = title;
  $("confirm-subtitle").textContent = subtitle;
  const list = $("confirm-rows");
  list.textContent = "";
  for (const [label, value] of rows) {
    const row = document.createElement("div");
    row.className = "detail-row";
    const k = document.createElement("span");
    k.className = "muted";
    k.textContent = label;
    const v = document.createElement("span");
    v.className = "mono";
    v.textContent = value;
    row.append(k, v);
    list.append(row);
  }
  const okBtn = $("confirm-ok-btn");
  const cancelBtn = $("confirm-cancel-btn");
  okBtn.textContent = confirmLabel;
  cancelBtn.textContent = cancelLabel;
  modal.classList.remove("hidden");

  return new Promise((resolve) => {
    const cleanup = (result) => {
      modal.classList.add("hidden");
      okBtn.removeEventListener("click", onOk);
      cancelBtn.removeEventListener("click", onCancel);
      modal.removeEventListener("click", onBackdrop);
      document.removeEventListener("keydown", onKey);
      resolve(result);
    };
    const onOk = () => cleanup(true);
    const onCancel = () => cleanup(false);
    const onBackdrop = (e) => {
      if (e.target === modal) cleanup(false);
    };
    const onKey = (e) => {
      if (e.key === "Escape") cleanup(false);
    };
    okBtn.addEventListener("click", onOk);
    cancelBtn.addEventListener("click", onCancel);
    modal.addEventListener("click", onBackdrop);
    document.addEventListener("keydown", onKey);
    cancelBtn.focus();
  });
}

/**
 * Unified post-broadcast UX for all 17 blockchains:
 * refreshes balance/activity FIRST, then renders a persistent confirmation banner
 * with a clickable `https://` explorer link + subtle toast notification.
 */
async function showBroadcastSuccess(out, { chain, txId, idLabel = "TX Hash", amount = "", fee = "" }) {
  await renderActiveChain();
  out.textContent = "";
  out.classList.remove("hidden");

  const header = document.createElement("div");
  header.textContent = `Broadcasted to ${chain.name} (${chain.networkName})!`;
  out.append(header);

  if (amount) {
    const amtEl = document.createElement("div");
    amtEl.textContent = `Amount: ${amount}`;
    out.append(amtEl);
  }
  if (fee) {
    const feeEl = document.createElement("div");
    feeEl.textContent = `Fee: ${fee}`;
    out.append(feeEl);
  }

  const idEl = document.createElement("div");
  idEl.textContent = `${idLabel}: ${txId}`;
  out.append(idEl);

  const explorerUrl = getTxExplorerUrl(chain.id, chain.networkName, txId);
  if (explorerUrl) {
    const link = document.createElement("a");
    link.href = explorerUrl;
    link.target = "_blank";
    link.rel = "noopener noreferrer";
    link.className = "activity-tx-link";
    link.textContent = "View on Explorer ↗";
    out.append(link);
  }

  const toast = $("live-toast");
  if (toast) {
    toast.textContent = `${chain.name} transaction broadcasted — pending confirmation.`;
    toast.classList.remove("hidden");
    setTimeout(() => toast.classList.add("hidden"), 6000);
  }

  // Trigger one quick follow-up refresh so fast chains (SOL, TON, XLM, XNO, L2s)
  // reflect the new balance & activity right after confirmation without waiting 12s for SSE.
  const sentChainId = chain.id;
  if (sentChainId === "xmr") return;
  setTimeout(async () => {
    if (!state.unlockedVault || state.activeChainId !== sentChainId) return;
    try {
      const activeAddr = $("chain-address")?.textContent;
      if (!activeAddr || activeAddr === "—") return;
      const [freshBal, freshHist] = await Promise.all([
        chain.fetchBalance(activeAddr),
        chain.getHistory(activeAddr),
      ]);
      if (state.activeChainId !== sentChainId) return;
      if (freshBal && !String(freshBal.confirmed || "").startsWith("Offline")) {
        $("chain-balance").textContent = `${freshBal.balance} ${freshBal.unit}`;
        $("chain-sub").textContent = freshBal.confirmed;
      }
      renderHistory(freshHist, chain.name, `${chain.id}:${activeAddr}`);
    } catch {
      // Non-fatal; SSE monitor will keep watching
    }
  }, 3000);
}
let seedHideTimer = null;
let xmrSubaddrIndex = 1; // Privacy default: subaddress #1 (never primary #0)
let xmrShowPrimary = false;
let lastXmrTipHeight = 0;
const historyCache = new Map(); // Prevents Activity list blinking on transient API glitches

function updateXmrScanControls() {
  const input = $("xmr-restore-height");
  const countSel = $("xmr-scan-count");
  const btn = $("xmr-scan-btn");
  if (!input || !countSel || !btn) return;
  const raw = input.value.trim();
  const hasHeight = raw !== "" && raw !== "0";
  // Only show "Last N blocks" dropdown when Restore Height is empty
  countSel.classList.toggle("hidden", hasHeight);
  if (hasHeight && lastXmrTipHeight > 0) {
    const val = Number(raw);
    btn.disabled = Number.isFinite(val) && val >= lastXmrTipHeight;
  } else {
    btn.disabled = false;
  }
}

function hideSeedBox() {
  if (seedHideTimer) {
    clearTimeout(seedHideTimer);
    seedHideTimer = null;
  }
  const box = $("seed-box");
  box.textContent = "";
  box.classList.add("hidden");
  $("reveal-pin").value = "";
  $("reveal-error").textContent = "";
  $("reveal-pin-box").classList.add("hidden");
  $("toggle-seed-btn").textContent = "Reveal Keys";
}

function showView(viewId) {
  ["view-setup", "view-unlock", "view-wallet"].forEach((id) => {
    $(id).classList.toggle("hidden", id !== viewId);
  });
  $("lock-btn").classList.toggle("hidden", viewId !== "view-wallet");
  $("nodes-btn").classList.toggle("hidden", viewId !== "view-wallet");
  if (viewId === "view-unlock") {
    requestAnimationFrame(() => $("unlock-pin")?.focus());
  }
}

function renderChainTabs() {
  const container = $("chain-tabs");
  container.textContent = "";
  const buttons = [];

  for (const chain of CHAINS) {
    const isActive = chain.id === state.activeChainId;
    const btn = document.createElement("button");
    btn.type = "button";
    btn.setAttribute("role", "tab");
    btn.setAttribute("aria-selected", String(isActive));
    btn.tabIndex = isActive ? 0 : -1;
    btn.className = `chain-tab${isActive ? " active" : ""}`;
    btn.textContent = `${chain.name} (${chain.symbol})`;
    btn.addEventListener("click", async () => {
      state.activeChainId = chain.id;
      try {
        history.replaceState(null, "", `#${chain.id}`);
      } catch {
        // Ignore in restricted environments
      }
      $("send-result").classList.add("hidden");
      renderChainTabs();
      await renderActiveChain();
      resetAutoLock(handleAutoLock);
    });
    buttons.push(btn);
    container.appendChild(btn);
  }

  attachArrowNav(buttons);
}

function attachArrowNav(buttons) {
  buttons.forEach((btn, idx) => {
    btn.addEventListener("keydown", (e) => {
      let nextIdx = -1;
      if (e.key === "ArrowRight") nextIdx = (idx + 1) % buttons.length;
      else if (e.key === "ArrowLeft") nextIdx = (idx - 1 + buttons.length) % buttons.length;
      else if (e.key === "Home") nextIdx = 0;
      else if (e.key === "End") nextIdx = buttons.length - 1;
      if (nextIdx >= 0) {
        e.preventDefault();
        buttons[nextIdx].focus();
        buttons[nextIdx].click();
      }
    });
  });
}

function bytesToHex(bytes) {
  return [...bytes].map((b) => b.toString(16).padStart(2, "0")).join("");
}

function attachDragAndWheelScroll(container) {
  let isDown = false;
  let moved = false;
  let startX = 0;
  let startScrollLeft = 0;

  container.addEventListener("pointerdown", (e) => {
    if (e.pointerType !== "mouse" || e.button !== 0) return;
    isDown = true;
    moved = false;
    startX = e.clientX;
    startScrollLeft = container.scrollLeft;
    container.classList.add("dragging");
  });

  window.addEventListener("pointermove", (e) => {
    if (!isDown) return;
    const dx = e.clientX - startX;
    if (Math.abs(dx) > 5) moved = true;
    if (moved) {
      container.scrollLeft = startScrollLeft - dx;
    }
  });

  window.addEventListener("pointerup", () => {
    if (!isDown) return;
    isDown = false;
    container.classList.remove("dragging");
  });

  // Prevent accidental tab click when finishing a drag
  container.addEventListener(
    "click",
    (e) => {
      if (moved) {
        e.preventDefault();
        e.stopPropagation();
        moved = false;
      }
    },
    true
  );

  // Convert vertical mouse wheel into smooth horizontal scroll
  container.addEventListener(
    "wheel",
    (e) => {
      if (Math.abs(e.deltaY) > Math.abs(e.deltaX)) {
        e.preventDefault();
        container.scrollLeft += e.deltaY;
      }
    },
    { passive: false }
  );
}

function renderPickerGrid(filterText = "") {
  const grid = $("picker-grid");
  grid.textContent = "";
  const q = filterText.trim().toLowerCase();
  const matches = CHAINS.filter(
    (c) => !q || c.name.toLowerCase().includes(q) || c.symbol.toLowerCase().includes(q) || c.id.includes(q)
  );
  for (const chain of matches) {
    const item = document.createElement("button");
    item.type = "button";
    item.className = `picker-item${chain.id === state.activeChainId ? " active" : ""}`;
    item.textContent = `${chain.name} (${chain.symbol})`;
    item.addEventListener("click", async () => {
      state.activeChainId = chain.id;
      try {
        history.replaceState(null, "", `#${chain.id}`);
      } catch {
        // Ignore in restricted environments
      }
      $("network-picker-modal").classList.add("hidden");
      renderChainTabs();
      await renderActiveChain();
      resetAutoLock(handleAutoLock);
    });
    grid.appendChild(item);
  }
}

function setupNetworkPicker() {
  $("open-picker-btn").textContent = `All (${CHAINS.length})`;
  const openModal = () => {
    $("picker-search").value = "";
    renderPickerGrid("");
    $("network-picker-modal").classList.remove("hidden");
    $("picker-search").focus();
  };
  const closeModal = () => {
    $("network-picker-modal").classList.add("hidden");
  };

  $("open-picker-btn").addEventListener("click", openModal);
  $("close-picker-btn").addEventListener("click", closeModal);
  $("network-picker-modal").addEventListener("click", (e) => {
    if (e.target === $("network-picker-modal")) closeModal();
  });
  $("picker-search").addEventListener("input", (e) => renderPickerGrid(e.target.value));
  document.addEventListener("keydown", (e) => {
    if (e.key === "Escape" && !$("network-picker-modal").classList.contains("hidden")) {
      closeModal();
    }
  });
}

function setupSectionTabs() {
  const tabs = [...document.querySelectorAll(".section-tab")];
  const panels = tabs.map((t) => $(t.dataset.panel));

  tabs.forEach((tab) => {
    tab.addEventListener("click", () => {
      const targetId = tab.dataset.panel;
      tabs.forEach((t, i) => {
        const active = t === tab;
        t.classList.toggle("active", active);
        t.setAttribute("aria-selected", String(active));
        t.tabIndex = active ? 0 : -1;
        panels[i].classList.toggle("hidden", t.dataset.panel !== targetId);
      });
      if (targetId !== "panel-backup") {
        hideSeedBox();
      }
      resetAutoLock(handleAutoLock);
    });
  });

  attachArrowNav(tabs);
}

function renderHistory(items, chainName, cacheKey = "") {
  const container = $("history-list");
  let list = items;
  if (!Array.isArray(list)) {
    // Transient upstream failure — keep last known rows instead of blinking empty
    list = (cacheKey && historyCache.get(cacheKey)) || [];
  } else if (cacheKey) {
    const cached = historyCache.get(cacheKey);
    if (list.length > 0) {
      historyCache.set(cacheKey, list);
    } else if (Array.isArray(cached) && cached.length > 0) {
      // Never wipe previously loaded Activity on a transient empty upstream response
      list = cached;
    } else if (!historyCache.has(cacheKey)) {
      historyCache.set(cacheKey, list);
    }
  }

  container.textContent = "";
  $("history-title").textContent = `${chainName} Activity`;
  $("history-count").textContent = String(list.length);

  if (!list.length) {
    container.textContent = `No ${chainName} transactions yet.`;
    return;
  }

  for (const tx of list) {
    const row = document.createElement("div");
    row.className = "tx-row tx-row-rich";

    const top = document.createElement("div");
    top.className = "tx-row-top";

    const chain = getChainById(state.activeChainId);
    const explorerUrl = getTxExplorerUrl(chain.id, chain.networkName, tx.fullId);
    let idNode;
    if (explorerUrl) {
      idNode = document.createElement("a");
      idNode.href = explorerUrl;
      idNode.target = "_blank";
      idNode.rel = "noopener noreferrer";
      idNode.className = "tx-id tx-link";
      idNode.textContent = `${tx.id} ↗`;
      idNode.title = `View on explorer: ${tx.fullId}`;
    } else {
      idNode = document.createElement("span");
      idNode.className = "tx-id";
      idNode.textContent = tx.id;
      if (tx.fullId) idNode.title = tx.fullId;
    }

    const rightSpan = document.createElement("span");
    rightSpan.className = `tx-amount ${tx.direction === "in" ? "tx-in" : tx.direction === "out" ? "tx-out" : ""}`;
    rightSpan.textContent = tx.amount || tx.fee || "—";

    top.append(idNode, rightSpan);

    const meta = document.createElement("div");
    meta.className = "tx-row-meta";

    const statusSpan = document.createElement("span");
    statusSpan.className = `pill ${tx.confirmed === false ? "tx-pending" : "tx-confirmed"}`;
    statusSpan.textContent = tx.status;

    const detailSpan = document.createElement("span");
    detailSpan.className = "muted";
    detailSpan.textContent = [tx.time, tx.fee ? `Fee: ${tx.fee}` : ""].filter(Boolean).join(" · ");

    meta.append(statusSpan, detailSpan);
    row.append(top, meta);
    container.appendChild(row);
  }
}

async function persistUpdatedVault(updatedPayload, msgEl, successText) {
  const newEnv = await reencryptVaultWithSessionKey(
    updatedPayload,
    state.encryptedEnvelope,
    state.sessionKey
  );
  saveEnvelope(newEnv);
  setUnlockedVault(updatedPayload, handleAutoLock, state.sessionKey);
  if (msgEl) msgEl.textContent = successText;
  return true;
}

async function renderXmrSubaddresses(chain) {
  const listEl = $("xmr-subaddr-list");
  listEl.textContent = "";
  const meta = getSubaddressMeta(state.unlockedVault);
  const rowsToShow = xmrShowPrimary
    ? [{ index: 0, label: "Primary (hidden by default)", used: false }, ...meta]
    : meta;

  $("xmr-toggle-primary-btn").textContent = xmrShowPrimary
    ? "Hide Primary (#0)"
    : "Show Primary (#0)";

  for (const item of rowsToShow) {
    const addr = await chain.deriveSubaddress(state.unlockedVault.mnemonic, 0, item.index);
    const row = document.createElement("div");
    row.className = `subaddr-row${item.index === xmrSubaddrIndex ? " active" : ""}`;

    const info = document.createElement("div");
    info.className = "subaddr-meta";
    const title = document.createElement("div");
    title.textContent = `#${item.index} · ${item.label}`;
    const addrEl = document.createElement("div");
    addrEl.className = "subaddr-addr";
    addrEl.textContent = `${addr.slice(0, 10)}…${addr.slice(-8)}`;
    info.append(title, addrEl);

    const actions = document.createElement("div");
    actions.className = "subaddr-actions";

    if (item.index >= 1) {
      const markBtn = document.createElement("button");
      markBtn.type = "button";
      markBtn.className = `pill btn-sm ${item.used ? "status-pill-used" : "status-pill-unused"}`;
      markBtn.textContent = item.used ? "Used" : "Unused";
      markBtn.addEventListener("click", async () => {
        try {
          const updated = toggleSubaddressUsed(state.unlockedVault, item.index);
          const ok = await persistUpdatedVault(
            updated,
            $("xmr-subaddr-msg"),
            `Marked subaddress #${item.index} as ${item.used ? "Unused" : "Used"} (encrypted).`
          );
          if (ok) await renderXmrSubaddresses(chain);
        } catch (err) {
          $("xmr-subaddr-msg").textContent = err.message;
        }
      });
      actions.appendChild(markBtn);
    }

    const useBtn = document.createElement("button");
    useBtn.type = "button";
    useBtn.className = "btn-secondary btn-sm";
    useBtn.textContent = item.index === xmrSubaddrIndex ? "Active" : "Use";
    useBtn.addEventListener("click", async () => {
      xmrSubaddrIndex = item.index;
      await renderActiveChain();
      resetAutoLock(handleAutoLock);
    });
    actions.appendChild(useBtn);

    row.append(info, actions);
    listEl.appendChild(row);
  }
}

function renderSavedAddresses(chain) {
  const wrap = $("saved-addr-wrap");
  const sel = $("saved-addr-select");
  sel.textContent = "";
  const entries = getEntriesForChain(state.unlockedVault, chain.id);
  if (!entries.length) {
    wrap.classList.add("hidden");
    return;
  }
  const placeholder = document.createElement("option");
  placeholder.value = "";
  placeholder.textContent = `Choose saved ${chain.name} contact…`;
  sel.appendChild(placeholder);
  for (const e of entries) {
    const opt = document.createElement("option");
    opt.value = e.address;
    opt.textContent = `${e.label} (${e.address.slice(0, 8)}…${e.address.slice(-6)})`;
    sel.appendChild(opt);
  }
  wrap.classList.remove("hidden");
}

function curateTabsForChain(chain) {
  // Send tab — strictly tailored copy & placeholders per blockchain
  $("send-title").textContent = `Send ${chain.name}`;
  $("send-subtitle").textContent = chain.sendSubtitle || "";
  $("send-to").placeholder = chain.addressPlaceholder || "";
  $("send-to").value = "";
  $("book-label-input").value = "";
  $("book-msg").textContent = "";
  $("send-amount-label").textContent = chain.amountLabel || "Amount";
  $("send-amount").placeholder = chain.amountPlaceholder || "";
  $("send-amount").value = "";
  $("send-result").classList.add("hidden");
  $("send-result").textContent = "";
  renderSavedAddresses(chain);
  $("send-broadcast-btn").classList.remove("hidden");

  // Asset selector (native vs official ERC-20 / SPL / TRC-20 tokens on this chain)
  const assetWrap = $("send-asset-wrap");
  const assetSel = $("send-asset");
  assetSel.textContent = "";
  const tokens = chain.getTokens ? chain.getTokens() : [];
  if (tokens.length > 0) {
    const nativeOpt = document.createElement("option");
    nativeOpt.value = "native";
    nativeOpt.textContent = `${chain.symbol} (Native)`;
    assetSel.appendChild(nativeOpt);
    for (const tok of tokens) {
      const opt = document.createElement("option");
      opt.value = tok.symbol;
      const std = tok.standard || "ERC-20";
      opt.textContent = `${tok.symbol} — ${tok.name} (${std})`;
      assetSel.appendChild(opt);
    }
    assetWrap.classList.remove("hidden");
  } else {
    assetWrap.classList.add("hidden");
    $("token-section").classList.add("hidden");
    $("token-list").textContent = "";
  }

  // Backup tab — curated title per chain & hide any previously revealed keys
  $("backup-title").textContent = `${chain.name} Backup & Recovery`;
  $("backup-subtitle").textContent =
    chain.id === "xmr"
      ? "Reveals your shared BIP-39 seed plus Monero spend & view keys after PIN verification."
      : `Reveals your shared BIP-39 seed and ${chain.name} derivation path after PIN verification.`;
  hideSeedBox();
}

async function renderActiveChain() {
  if (!state.unlockedVault) return;
  const chain = getChainById(state.activeChainId);

  curateTabsForChain(chain);
  $("chain-title").textContent = chain.name;
  $("chain-badge").textContent = chain.badgeText;
  $("chain-standard").textContent = chain.standard;
  $("chain-balance").textContent = `Loading ${chain.symbol}…`;
  $("chain-sub").textContent = "Checking stateless proxy…";
  $("fee-low").textContent = "—";
  $("fee-normal").textContent = "—";
  $("fee-fast").textContent = "—";
  const rpcOverrides = loadRpcOverrides(envConfig.env);
  $("chain-source").textContent = getEffectiveRpcLabel(chain, rpcOverrides);
  $("new-subaddr-btn").classList.toggle("hidden", chain.id !== "xmr");
  $("xmr-subaddr-section").classList.toggle("hidden", chain.id !== "xmr");
  $("xmr-sync-section").classList.toggle("hidden", chain.id !== "xmr");
  if (chain.id === "xmr") {
    const mig = migrateAndScrubPlaintextXmrStorage(envConfig.env, state.unlockedVault);
    if (mig.migrated) {
      await persistUpdatedVault(mig.payload);
    }
    const xmrState = getXmrVaultState(state.unlockedVault);
    if (xmrState.restoreHeight !== null && !$("xmr-restore-height").value) {
      $("xmr-restore-height").value = String(xmrState.restoreHeight);
    }
  }

  if (chain.id === "xmr" && !xmrShowPrimary && xmrSubaddrIndex === 0) {
    xmrSubaddrIndex = getNextUnusedIndex(state.unlockedVault);
  }

  const address =
    chain.id === "xmr"
      ? await chain.deriveSubaddress(state.unlockedVault.mnemonic, 0, xmrSubaddrIndex)
      : await chain.derivePreviewAddress(state.unlockedVault.mnemonic);
  $("chain-address").textContent = address;
  if (chain.networkName === "coming-soon") {
    $("chain-qr").classList.add("hidden");
  } else {
    try {
      $("chain-qr").src = renderQrDataUrl(address);
      $("chain-qr").classList.remove("hidden");
    } catch {
      $("chain-qr").classList.add("hidden");
    }
  }

  const cacheKey = `${chain.id}:${address}`;
  const [bal, fees, history] = await Promise.all([
    chain.fetchBalance(address),
    chain.estimateFee(),
    chain.getHistory(address),
  ]);

  if (chain.id === "xmr") {
    const xmrState = getXmrVaultState(state.unlockedVault);
    $("xmr-restore-height").value = xmrState.restoreHeight ? String(xmrState.restoreHeight) : "";
    updateXmrScanControls();
    if (xmrState.outputs.length > 0 || xmrState.history.length > 0) {
      const xmrBal = summarizeXmrBalances(xmrState.outputs, lastXmrTipHeight);
      $("chain-balance").textContent = `${xmrBal.totalXmr} ${chain.symbol}`;
      if (xmrBal.lockedPico > 0n) {
        const blkWord = xmrBal.minBlocksToUnlock === 1 ? "block" : "blocks";
        $("chain-sub").textContent =
          `Spendable: ${xmrBal.unlockedXmr} · Locked: ${xmrBal.lockedXmr} (${xmrBal.minBlocksToUnlock} ${blkWord} to unlock)`;
      } else {
        $("chain-sub").textContent = xmrState.lastScannedHeight
          ? `Spendable: ${xmrBal.unlockedXmr} · Scanned to #${xmrState.lastScannedHeight}`
          : bal.confirmed;
      }
      renderHistory(xmrState.history, chain.name, cacheKey);
    } else {
      $("chain-balance").textContent = `${bal.balance} ${bal.unit}`;
      $("chain-sub").textContent = bal.confirmed;
      renderHistory([], chain.name, cacheKey);
    }
  } else {
    $("chain-balance").textContent = `${bal.balance} ${bal.unit}`;
    $("chain-sub").textContent = bal.confirmed;
    renderHistory(history, chain.name, cacheKey);
  }
  $("fee-low").textContent = fees.low;
  $("fee-normal").textContent = fees.normal;
  $("fee-fast").textContent = fees.priority;
  $("chain-source").textContent = `${bal.source} · ${getEffectiveRpcLabel(chain, rpcOverrides)}`;

  if (chain.id === "xmr") {
    await renderXmrSubaddresses(chain);
  }

  if (chain.id === "xno" && chain.networkName === "mainnet") {
    await checkXnoReceivable(chain, address);
  } else {
    $("xno-pocket-banner").classList.add("hidden");
  }

  if (chain.fetchTokenBalances) {
    const tokenBalances = await chain.fetchTokenBalances(address);
    const list = $("token-list");
    list.textContent = "";
    if (tokenBalances.length > 0) {
      for (const tok of tokenBalances) {
        const row = document.createElement("div");
        row.className = "token-row";
        const left = document.createElement("span");
        left.textContent = `${tok.symbol} · ${tok.name}`;
        const right = document.createElement("span");
        right.className = "token-bal";
        right.textContent = `${tok.formatted} ${tok.symbol}`;
        row.append(left, right);
        list.appendChild(row);
      }
      $("token-section").classList.remove("hidden");
    } else {
      $("token-section").classList.add("hidden");
    }
  }

  startLiveMonitor({
    chain,
    address,
    onStatus(status) {
      const pill = $("live-status-pill");
      if (!pill) return;
      pill.classList.remove("is-live", "is-offline");
      if (status === "live") {
        pill.textContent = "Live";
        pill.classList.add("is-live");
      } else if (status === "connecting") {
        pill.textContent = "Connecting…";
      } else {
        pill.textContent = "Offline";
        pill.classList.add("is-offline");
      }
    },
    async onUpdate(diff) {
      if (state.unlockedVault && state.activeChainId === chain.id && diff.isMempoolBlock && chain.scanBlocks) {
        if (!diff.balanceChanged && !diff.newTx) return;
        // Hybrid XMR SSE: re-check lastScannedHeight through tip-1 to avoid propagation gaps
        const prev = getXmrVaultState(state.unlockedVault);
        const startHeight = prev.lastScannedHeight ? Math.max(0, prev.lastScannedHeight - 1) : null;
        try {
          const result = await chain.scanBlocks({
            mnemonic: state.unlockedVault.mnemonic,
            startHeight,
            maxBlocks: 5,
          });
          lastXmrTipHeight = result.tipHeight;
          const prevCount = prev.outputs.length;
          const merged = mergeXmrScanResults(prev, result);
          const updatedPayload = withUpdatedXmrVaultState(state.unlockedVault, merged);
          await persistUpdatedVault(updatedPayload);
          $("xmr-restore-height").value = merged.lastScannedHeight ? String(merged.lastScannedHeight) : "";
          updateXmrScanControls();
          $("chain-balance").textContent = `${merged.balanceXmr} ${chain.symbol}`;
          $("chain-sub").textContent = `Scanned to #${merged.lastScannedHeight || result.scannedToHeight} (tip #${result.tipHeight})`;
          renderHistory(merged.history, chain.name, cacheKey);
          const toast = $("live-toast");
          if (toast && merged.outputs.length > prevCount) {
            const added = merged.outputs.length - prevCount;
            toast.textContent = `New ${chain.name} deposit detected (${added} output${added === 1 ? "" : "s"}) — updated.`;
            toast.classList.remove("hidden");
            setTimeout(() => toast.classList.add("hidden"), 6000);
          }
        } catch {
          // Non-fatal; manual Scan remains available
        }
        return;
      }

      const toast = $("live-toast");
      if (toast) {
        toast.textContent = diff.isMempoolBlock
          ? `New ${chain.name} block detected — refreshing…`
          : diff.newTx
          ? `New ${chain.name} transaction detected${diff.pendingCount ? ` (${diff.pendingCount} pending)` : ""} — updated.`
          : `${chain.name} balance updated.`;
        toast.classList.remove("hidden");
        setTimeout(() => toast.classList.add("hidden"), 6000);
      }
      if (state.unlockedVault && state.activeChainId === chain.id) {
        const [freshBal, freshHistory] = await Promise.all([
          chain.fetchBalance(address),
          chain.getHistory(address),
        ]);
        if (freshBal && !String(freshBal.confirmed || "").startsWith("Offline")) {
          $("chain-balance").textContent = `${freshBal.balance} ${freshBal.unit}`;
          $("chain-sub").textContent = freshBal.confirmed;
        }
        renderHistory(freshHistory, chain.name, cacheKey);
      }
    },
  });
}

let pendingXnoBlocks = [];

async function checkXnoReceivable(chain, address) {
  const banner = $("xno-pocket-banner");
  const summary = $("xno-pocket-summary");
  const msg = $("xno-pocket-msg");
  try {
    const res = await fetch(
      `/api/non-evm?coin=xno&net=${chain.networkName}&mode=receivable&address=${encodeURIComponent(address)}`
    );
    const data = await res.json();
    pendingXnoBlocks = Array.isArray(data?.blocks) ? data.blocks : [];
    if (pendingXnoBlocks.length === 0) {
      banner.classList.add("hidden");
      return;
    }
    const totalRaw = pendingXnoBlocks.reduce((s, b) => s + BigInt(b.amountRaw || "0"), 0n);
    const whole = totalRaw / 10n ** 30n;
    const frac = (totalRaw % 10n ** 30n).toString().padStart(30, "0").slice(0, 6);
    summary.textContent = `${whole}.${frac} XNO (${pendingXnoBlocks.length} block${pendingXnoBlocks.length > 1 ? "s" : ""})`;
    msg.textContent = "";
    banner.classList.remove("hidden");
  } catch {
    banner.classList.add("hidden");
  }
}

function handleAutoLock() {
  stopLiveMonitor();
  hideSeedBox();
  showView(state.encryptedEnvelope ? "view-unlock" : "view-setup");
}

function bindEvents() {
  $("setup-pin").addEventListener("input", (e) => {
    const rating = assessPinStrength(e.target.value);
    $("pin-strength").textContent = rating.label;
  });

  $("create-vault-btn").addEventListener("click", async () => {
    const errEl = $("setup-error");
    errEl.textContent = "";
    const pin = $("setup-pin").value;
    const strength = assessPinStrength(pin);
    if (!strength.ok) {
      errEl.textContent = strength.label;
      return;
    }

    const rawMnemonic = $("setup-mnemonic").value;
    let mnemonic;
    if (rawMnemonic.trim()) {
      mnemonic = normalizeMnemonic(rawMnemonic);
      if (!validateMnemonic(mnemonic)) {
        errEl.textContent = "Invalid BIP-39 seed phrase (check spelling and checksum).";
        return;
      }
    } else {
      mnemonic = generateMnemonic(128);
    }

    $("create-vault-btn").disabled = true;
    $("create-vault-btn").textContent = "Encrypting (600k PBKDF2)…";
    try {
      const payload = { mnemonic, createdAt: new Date().toISOString() };
      const { envelope, sessionKey } = await encryptVaultWithSessionKey(payload, pin, {
        env: envConfig.env,
      });
      saveEnvelope(envelope);
      saveThrottle(envConfig.throttleStorageKey, resetAttempts());
      setUnlockedVault(payload, handleAutoLock, sessionKey);
      $("setup-pin").value = "";
      $("setup-mnemonic").value = "";
      renderChainTabs();
      showView("view-wallet");
      await renderActiveChain();
    } catch (err) {
      errEl.textContent = err.message;
    } finally {
      $("create-vault-btn").disabled = false;
      $("create-vault-btn").textContent = "Create Vault";
    }
  });

  $("unlock-form").addEventListener("submit", async (e) => {
    e.preventDefault();
    const errEl = $("unlock-error");
    errEl.textContent = "";

    const throttle = loadThrottle(envConfig.throttleStorageKey);
    const waitMs = getLockoutRemainingMs(throttle);
    if (waitMs > 0) {
      errEl.textContent = `Too many failed attempts. Try again in ${Math.ceil(waitMs / 1000)}s.`;
      return;
    }

    const pin = $("unlock-pin").value;
    if (!pin) {
      errEl.textContent = "Enter your PIN or passphrase.";
      return;
    }

    $("unlock-btn").disabled = true;
    $("unlock-btn").textContent = "Decrypting…";
    try {
      const { payload, sessionKey } = await decryptVaultWithSessionKey(
        state.encryptedEnvelope,
        pin,
        {
          expectedEnv: envConfig.env,
          minIterations: envConfig.minImportIterations,
        }
      );
      saveThrottle(envConfig.throttleStorageKey, resetAttempts());
      setUnlockedVault(payload, handleAutoLock, sessionKey);
      $("unlock-pin").value = "";
      renderChainTabs();
      showView("view-wallet");
      await renderActiveChain();
    } catch (err) {
      const next = recordFailedAttempt(throttle);
      saveThrottle(envConfig.throttleStorageKey, next);
      const nextWait = getLockoutRemainingMs(next);
      errEl.textContent =
        nextWait > 0
          ? `${err.message} Locked for ${Math.ceil(nextWait / 1000)}s.`
          : err.message;
    } finally {
      $("unlock-btn").disabled = false;
      $("unlock-btn").textContent = "Unlock";
    }
  });

  $("lock-btn").addEventListener("click", () => {
    lockVault();
    handleAutoLock();
  });

  $("wipe-btn").addEventListener("click", () => {
    clearEnvelope();
    saveThrottle(envConfig.throttleStorageKey, resetAttempts());
    showView("view-setup");
  });

  $("import-vault-btn").addEventListener("click", () => {
    $("import-file-input").click();
  });

  $("import-file-input").addEventListener("change", async (e) => {
    const errEl = $("setup-error");
    errEl.textContent = "";
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const raw = await file.text();
      const envelope = parseImportedVaultJson(raw, {
        expectedEnv: envConfig.env,
        minIterations: envConfig.minImportIterations,
      });
      saveEnvelope(envelope);
      saveThrottle(envConfig.throttleStorageKey, resetAttempts());
      showView("view-unlock");
    } catch (err) {
      errEl.textContent = err.message;
    } finally {
      e.target.value = "";
    }
  });

  $("export-vault-btn").addEventListener("click", () => {
    if (!state.encryptedEnvelope) return;
    const blob = new Blob([JSON.stringify(state.encryptedEnvelope, null, 2)], {
      type: "application/json",
    });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `localwallet-vault-${envConfig.env}.json`;
    a.click();
    URL.revokeObjectURL(url);
    resetAutoLock(handleAutoLock);
  });

  $("refresh-btn").addEventListener("click", async () => {
    resetAutoLock(handleAutoLock);
    await renderActiveChain();
  });

  $("xmr-restore-height").addEventListener("input", updateXmrScanControls);

  $("xmr-scan-btn").addEventListener("click", async () => {
    const chain = getChainById(state.activeChainId);
    if (chain.id !== "xmr" || !chain.scanBlocks) return;
    const btn = $("xmr-scan-btn");
    const msg = $("xmr-scan-msg");
    const rawHeight = $("xmr-restore-height").value.trim();
    const startHeight = rawHeight === "" || rawHeight === "0" ? null : Number(rawHeight);
    const maxBlocks = Math.min(100, Math.max(1, Number($("xmr-scan-count").value || 15)));

    btn.disabled = true;
    btn.textContent = "Scanning…";
    msg.textContent = "Fetching Monero network tip…";
    try {
      const result = await chain.scanBlocks({
        mnemonic: state.unlockedVault.mnemonic,
        startHeight,
        maxBlocks,
        onProgress({ current, end, found }) {
          msg.textContent = `Scanning block #${current} / #${end} (${found} owned output${found === 1 ? "" : "s"})…`;
        },
      });
      lastXmrTipHeight = result.tipHeight;
      const prev = getXmrVaultState(state.unlockedVault);
      const merged = mergeXmrScanResults(prev, result);
      try {
        const reconciled = await chain.reconcileSpentOutputs({
          mnemonic: state.unlockedVault.mnemonic,
          outputs: merged.outputs,
        });
        if (reconciled !== merged.outputs) {
          merged.outputs = reconciled;
          const post = summarizeXmrBalances(reconciled, lastXmrTipHeight);
          merged.balancePico = post.totalPico.toString();
          merged.balanceXmr = post.totalXmr;
        }
      } catch {
        // Non-fatal: falls back to local spent markers if key-image RPC is unavailable
      }
      const updatedPayload = withUpdatedXmrVaultState(state.unlockedVault, merged);
      await persistUpdatedVault(updatedPayload);
      $("xmr-restore-height").value = merged.lastScannedHeight ? String(merged.lastScannedHeight) : "";
      $("chain-balance").textContent = `${merged.balanceXmr} ${chain.symbol}`;
      $("chain-sub").textContent = `Scanned #${result.startHeight}–#${result.scannedToHeight} (tip #${result.tipHeight})`;
      const addr = $("chain-address").textContent;
      renderHistory(merged.history, chain.name, `${chain.id}:${addr}`);
      msg.textContent = `Done! Scanned ${result.scannedCount} blocks (#${result.startHeight}–#${result.scannedToHeight}). Encrypted inside vault (${merged.outputs.length} output${merged.outputs.length === 1 ? "" : "s"}).`;
    } catch (err) {
      msg.textContent = `Scan failed: ${err.message}`;
    } finally {
      btn.textContent = "Scan";
      updateXmrScanControls();
    }
    resetAutoLock(handleAutoLock);
  });

  $("xno-pocket-btn").addEventListener("click", async () => {
    const btn = $("xno-pocket-btn");
    const msg = $("xno-pocket-msg");
    const chain = getChainById(state.activeChainId);
    if (chain.id !== "xno" || !pendingXnoBlocks.length) return;

    btn.disabled = true;
    btn.textContent = "Receiving…";
    msg.textContent = "Signing Nano receive state block…";
    try {
      const owner = await chain.derivePreviewAddress(state.unlockedVault.mnemonic);
      const infoRes = await fetch(
        `/api/non-evm?coin=xno&net=${chain.networkName}&mode=account_info&address=${encodeURIComponent(owner)}`
      );
      const info = await infoRes.json();
      let frontier = info?.frontier || "0".repeat(64);
      let balanceRaw = BigInt(info?.balance || "0");
      const rep = info?.representative || owner;
      const zeroHash = "0".repeat(64);

      let receivedCount = 0;
      for (const blk of pendingXnoBlocks) {
        const isOpen = frontier === zeroHash;
        const newBal = balanceRaw + BigInt(blk.amountRaw || "0");
        const signed = await buildAndSignNanoStateBlock({
          mnemonic: state.unlockedVault.mnemonic,
          accountAddress: owner,
          previousHash: frontier,
          representativeAddress: rep,
          newBalanceRaw: newBal,
          linkHashHex: blk.hash,
        });
        msg.textContent = "Computing local Nano PoW (1–2s)…";
        const workTarget = isOpen ? signed.accountPubKey : frontier;
        const work = await generateNanoWork(workTarget, { isReceive: true });
        msg.textContent = "Publishing receive block…";
        const pubRes = await fetch(`/api/non-evm?coin=xno&net=${chain.networkName}`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            subtype: isOpen ? "open" : "receive",
            workHash: signed.accountPubKey,
            block: { ...signed.block, work },
          }),
        });
        const pubData = await pubRes.json();
        if (!pubRes.ok || pubData?.error) {
          throw new Error(pubData?.error || "Failed to publish Nano receive block.");
        }
        frontier = pubData?.hash || signed.hash;
        balanceRaw = newBal;
        receivedCount += 1;
      }
      msg.textContent = `Received ${receivedCount} pending block${receivedCount > 1 ? "s" : ""} (0 fee)!`;
      pendingXnoBlocks = [];
      await renderActiveChain();
    } catch (err) {
      msg.textContent = `Receive failed: ${err.message}`;
    } finally {
      btn.disabled = false;
      btn.textContent = "Receive Pending";
    }
    resetAutoLock(handleAutoLock);
  });

  $("new-subaddr-btn").addEventListener("click", async () => {
    const chain = getChainById(state.activeChainId);
    if (chain.id !== "xmr") return;
    try {
      const { index, payload } = createNextSubaddress(state.unlockedVault, "");
      const ok = await persistUpdatedVault(
        payload,
        $("xmr-subaddr-msg"),
        `Created encrypted subaddress #${index}.`
      );
      if (ok) {
        xmrSubaddrIndex = index;
        await renderActiveChain();
      }
    } catch (err) {
      $("xmr-subaddr-msg").textContent = err.message;
    }
    resetAutoLock(handleAutoLock);
  });

  $("xmr-add-subaddr-btn").addEventListener("click", async () => {
    const chain = getChainById(state.activeChainId);
    if (chain.id !== "xmr") return;
    try {
      const label = $("xmr-subaddr-label").value;
      const { index, payload } = createNextSubaddress(state.unlockedVault, label);
      const ok = await persistUpdatedVault(
        payload,
        $("xmr-subaddr-msg"),
        `Saved encrypted subaddress #${index}.`
      );
      if (ok) {
        $("xmr-subaddr-label").value = "";
        xmrSubaddrIndex = index;
        await renderActiveChain();
      }
    } catch (err) {
      $("xmr-subaddr-msg").textContent = err.message;
    }
    resetAutoLock(handleAutoLock);
  });

  $("xmr-toggle-primary-btn").addEventListener("click", async () => {
    xmrShowPrimary = !xmrShowPrimary;
    if (!xmrShowPrimary && xmrSubaddrIndex === 0) {
      xmrSubaddrIndex = getNextUnusedIndex(state.unlockedVault);
    }
    await renderActiveChain();
    resetAutoLock(handleAutoLock);
  });

  $("copy-addr-btn").addEventListener("click", async () => {
    const addr = $("chain-address").textContent;
    if (!addr || addr === "—") return;
    try {
      await navigator.clipboard.writeText(addr);
      $("copy-addr-btn").textContent = "Copied!";
      setTimeout(() => ($("copy-addr-btn").textContent = "Copy Address"), 1500);
    } catch {
      $("copy-addr-btn").textContent = "Select & copy";
    }
  });

  // PIN re-authentication gate before revealing seed phrase
  $("toggle-seed-btn").addEventListener("click", () => {
    const seedVisible = !$("seed-box").classList.contains("hidden");
    if (seedVisible) {
      hideSeedBox();
      return;
    }
    const promptOpen = !$("reveal-pin-box").classList.contains("hidden");
    if (promptOpen) {
      hideSeedBox();
    } else {
      $("reveal-pin-box").classList.remove("hidden");
      $("reveal-pin").focus();
      resetAutoLock(handleAutoLock);
    }
  });

  $("reveal-pin").addEventListener("keydown", (e) => {
    if (e.key === "Enter") {
      e.preventDefault();
      $("confirm-reveal-btn").click();
    }
  });

  $("confirm-reveal-btn").addEventListener("click", async () => {
    const errEl = $("reveal-error");
    errEl.textContent = "";

    const throttle = loadThrottle(envConfig.throttleStorageKey);
    const waitMs = getLockoutRemainingMs(throttle);
    if (waitMs > 0) {
      errEl.textContent = `Locked for ${Math.ceil(waitMs / 1000)}s.`;
      return;
    }

    const pin = $("reveal-pin").value;
    if (!pin) {
      errEl.textContent = "Enter your vault PIN.";
      return;
    }

    $("confirm-reveal-btn").disabled = true;
    try {
      const verified = await decryptVault(state.encryptedEnvelope, pin, {
        expectedEnv: envConfig.env,
        minIterations: envConfig.minImportIterations,
      });
      saveThrottle(envConfig.throttleStorageKey, resetAttempts());
      const chain = getChainById(state.activeChainId);
      let detail = `BIP-39 Seed Phrase:\n${verified.mnemonic}\n\n`;

      if (chain.id === "xmr") {
        const bip39Seed = await mnemonicToSeed(verified.mnemonic);
        const xmrCfg = getXmrConfig(envConfig.env);
        const xmrSeed = bip39SeedToXmrSeed32(bip39Seed, xmrCfg.derivationPath, xmrCfg.networkName);
        bip39Seed.fill(0);
        const xmrKeys = deriveMoneroKeysFromSeed(xmrSeed, xmrCfg.networkName);
        xmrSeed.fill(0);
        const spendHex = bytesToHex(xmrKeys.spendSec);
        const viewHex = bytesToHex(xmrKeys.viewSec);
        xmrKeys.spendSec.fill(0);
        xmrKeys.viewSec.fill(0);
        detail +=
          `Monero (${xmrCfg.networkName}) Recovery Keys:\n` +
          `Primary Address: ${xmrKeys.address}\n` +
          `Private Spend Key: ${spendHex}\n` +
          `Private View Key:  ${viewHex}`;
      } else {
        detail += `${chain.name} (${chain.networkName}) Standard:\nPath: ${chain.derivationPath}\nStandard: ${chain.standard}`;
      }

      $("reveal-pin").value = "";
      $("reveal-pin-box").classList.add("hidden");
      $("seed-box").textContent = detail;
      $("seed-box").classList.remove("hidden");
      $("toggle-seed-btn").textContent = "Hide Keys (30s)";
      if (seedHideTimer) clearTimeout(seedHideTimer);
      seedHideTimer = setTimeout(hideSeedBox, 30_000);
      resetAutoLock(handleAutoLock);
    } catch {
      const next = recordFailedAttempt(throttle);
      saveThrottle(envConfig.throttleStorageKey, next);
      errEl.textContent = "Incorrect PIN.";
    } finally {
      $("confirm-reveal-btn").disabled = false;
    }
  });

  $("saved-addr-select").addEventListener("change", (e) => {
    if (e.target.value) {
      $("send-to").value = e.target.value;
    }
  });

  $("book-save-btn").addEventListener("click", async () => {
    const msg = $("book-msg");
    msg.textContent = "";
    const chain = getChainById(state.activeChainId);
    const label = $("book-label-input").value;
    const address = $("send-to").value;

    try {
      const updated = addAddressBookEntry(state.unlockedVault, {
        chainId: chain.id,
        label,
        address,
      });
      await persistUpdatedVault(
        updated,
        msg,
        `Saved "${label.trim()}" inside your encrypted vault.`
      );
      $("book-label-input").value = "";
      renderSavedAddresses(chain);
    } catch (err) {
      msg.textContent = err.message;
    }
  });

  $("send-asset").addEventListener("change", () => {
    const chain = getChainById(state.activeChainId);
    const selected = $("send-asset").value;
    if (selected === "native" || !selected) {
      $("send-amount-label").textContent = chain.amountLabel || "Amount";
    } else {
      $("send-amount-label").textContent = `Amount (${selected})`;
    }
    $("send-result").classList.add("hidden");
  });

  $("send-broadcast-btn").addEventListener("click", async () => {
    const out = $("send-result");
    out.classList.remove("hidden");
    const chain = getChainById(state.activeChainId);
    if (chain.family === "evm") {
      const to = $("send-to").value;
      const amountStr = $("send-amount").value;
      const selectedAsset = $("send-asset").value || "native";
      const token =
        selectedAsset !== "native" && chain.getTokens
          ? chain.getTokens().find((t) => t.symbol === selectedAsset)
          : null;

      $("send-broadcast-btn").disabled = true;
      out.textContent = "Fetching nonce and gas price…";
      try {
        const cleanAddr = validateEthAddress(to);
        const fromAddr = await chain.derivePreviewAddress(state.unlockedVault.mnemonic);
        const [nonce, fees] = await Promise.all([
          chain.fetchNonce(fromAddr),
          chain.estimateFee(),
        ]);
        const gwei = Number.parseFloat(String(fees.normal));
        const gasPriceWei =
          Number.isFinite(gwei) && gwei > 0 ? BigInt(Math.ceil(gwei * 1e9)) : 2_000_000_000n;

        const signed = token
          ? await chain.buildSignedTokenTx({
              mnemonic: state.unlockedVault.mnemonic,
              token,
              toAddress: cleanAddr,
              amountStr,
              gasPriceWei,
              nonce,
            })
          : await chain.buildSignedTx({
              mnemonic: state.unlockedVault.mnemonic,
              toAddress: cleanAddr,
              amountEth: amountStr,
              gasPriceWei,
              nonce,
            });

        const assetLabel = token ? token.symbol : chain.symbol;
        const ok = await showVintageConfirm({
          title: `Confirm ${chain.name} Send`,
          subtitle: `Signed locally (${chain.networkName}). Review before broadcasting.`,
          rows: [
            ["To", `${cleanAddr.slice(0, 10)}…${cleanAddr.slice(-8)}`],
            ["Amount", `${amountStr} ${assetLabel}`],
            ["Max Gas Fee", `${(Number(signed.maxFeeWei) / 1e18).toFixed(6)} ${chain.symbol}`],
            ["Network", chain.networkName],
          ],
        });
        if (!ok) {
          out.textContent = "Cancelled — transaction was NOT broadcast.";
          return;
        }
        const txHash = await chain.broadcastTx(signed.rawHex);
        await showBroadcastSuccess(out, {
          chain,
          txId: txHash,
          idLabel: "TX Hash",
          amount: `${amountStr} ${assetLabel}`,
        });
      } catch (err) {
        out.textContent = `Send failed: ${err?.message || String(err)}`;
      } finally {
        $("send-broadcast-btn").disabled = false;
      }
      resetAutoLock(handleAutoLock);
      return;
    }

    if (chain.id === "sol") {
      const to = $("send-to").value;
      const amountStr = $("send-amount").value;
      const selectedAsset = $("send-asset").value || "native";
      const token =
        selectedAsset !== "native" && chain.getTokens
          ? chain.getTokens().find((t) => t.symbol === selectedAsset)
          : null;

      $("send-broadcast-btn").disabled = true;
      out.textContent = "Fetching recent Solana blockhash…";
      try {
        const cleanAddr = validateNonEvmAddress("sol", to);
        const recentBlockhash = await chain.fetchBlockhash();
        const signed = token
          ? await buildAndSignSplTransfer({
              mnemonic: state.unlockedVault.mnemonic,
              mintAddress: token.address,
              toOwnerAddress: cleanAddr,
              rawAmount: parseTokenUnits(amountStr, token.decimals),
              recentBlockhash,
            })
          : await chain.buildSignedTx({
              mnemonic: state.unlockedVault.mnemonic,
              toAddress: cleanAddr,
              amountStr,
              recentBlockhash,
            });
        const label = token ? `${token.symbol} (SPL)` : "SOL";
        const ok = await showVintageConfirm({
          title: "Confirm Solana Send",
          subtitle: `Signed locally (${chain.networkName}). Review before broadcasting.`,
          rows: [
            ["To", `${cleanAddr.slice(0, 10)}…${cleanAddr.slice(-8)}`],
            ["Amount", `${amountStr} ${label}`],
            ["Network", chain.networkName],
          ],
        });
        if (!ok) {
          out.textContent = "Cancelled — transaction was NOT broadcast.";
          return;
        }
        const sig = await chain.broadcastTx(signed.txBase64);
        await showBroadcastSuccess(out, {
          chain,
          txId: sig,
          idLabel: "Signature",
          amount: `${amountStr} ${label}`,
        });
      } catch (err) {
        out.textContent = `Send failed: ${err?.message || String(err)}`;
      } finally {
        $("send-broadcast-btn").disabled = false;
      }
      resetAutoLock(handleAutoLock);
      return;
    }

    if (chain.id === "bch") {
      const to = $("send-to").value;
      const amountSats = Math.round(Number($("send-amount").value) * 1e8);
      $("send-broadcast-btn").disabled = true;
      out.textContent = "Fetching Bitcoin Cash UTXOs…";
      try {
        const cleanAddr = validateP2pkhAddress(to, chain.networkParams, "BCH address", true, chain.networkName);
        const fromAddr = await chain.derivePreviewAddress(state.unlockedVault.mnemonic);
        const utxos = await chain.fetchUtxos(fromAddr);
        const signed = await buildAndSignBchTx({
          mnemonic: state.unlockedVault.mnemonic,
          derivationPath: chain.derivationPath,
          networkName: chain.networkName,
          utxos,
          toAddress: cleanAddr,
          amountSats,
          feeRateSatVb: 1,
        });
        const ok = await showVintageConfirm({
          title: "Confirm Bitcoin Cash Send",
          subtitle: `Signed locally (${chain.networkName}). Review before broadcasting.`,
          rows: [
            ["To", `${cleanAddr.slice(0, 14)}…${cleanAddr.slice(-8)}`],
            ["Amount", `${(amountSats / 1e8).toFixed(8)} BCH`],
            ["Fee", `${signed.feeSats} sats`],
            ["Network", chain.networkName],
          ],
        });
        if (!ok) {
          out.textContent = "Cancelled — transaction was NOT broadcast.";
          return;
        }
        const txid = await chain.broadcastTx(signed.hex);
        await showBroadcastSuccess(out, {
          chain,
          txId: txid,
          idLabel: "TXID",
          amount: `${(amountSats / 1e8).toFixed(8)} ${chain.symbol}`,
          fee: `${(signed.feeSats / 1e8).toFixed(8)} ${chain.symbol}`,
        });
      } catch (err) {
        out.textContent = `Send failed: ${err?.message || String(err)}`;
      } finally {
        $("send-broadcast-btn").disabled = false;
      }
      resetAutoLock(handleAutoLock);
      return;
    }

    if (chain.id === "trx") {
      const to = $("send-to").value;
      const amountStr = $("send-amount").value;
      const selectedAsset = $("send-asset").value || "native";
      const token =
        selectedAsset !== "native" && chain.getTokens
          ? chain.getTokens().find((t) => t.symbol === selectedAsset)
          : null;

      $("send-broadcast-btn").disabled = true;
      out.textContent = "Building unsigned Tron transaction…";
      try {
        const cleanTo = validateNonEvmAddress("trx", to);
        const owner = await chain.derivePreviewAddress(state.unlockedVault.mnemonic);
        const buildBody = token
          ? {
              owner_address: owner,
              to_address: cleanTo,
              contract_address: token.address,
              parameter: encodeTrc20TransferParam(cleanTo, parseTokenUnits(amountStr, token.decimals)),
            }
          : {
              owner_address: owner,
              to_address: cleanTo,
              amount: Number(parseTrxToSun(amountStr)),
            };
        const buildRes = await fetch(`/api/non-evm?coin=trx&net=${chain.networkName}&mode=trx_build`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(buildBody),
        });
        const unsignedTx = await buildRes.json();
        if (!buildRes.ok || !unsignedTx?.txID) {
          throw new Error(unsignedTx?.Error || unsignedTx?.error || "Failed to build Tron tx.");
        }
        const signedTx = await signTronTransaction(state.unlockedVault.mnemonic, unsignedTx);
        const label = token ? `${token.symbol} (TRC-20)` : "TRX";
        const ok = await showVintageConfirm({
          title: "Confirm Tron Send",
          subtitle: `Signed locally (${chain.networkName}). Review before broadcasting.`,
          rows: [
            ["To", `${cleanTo.slice(0, 10)}…${cleanTo.slice(-8)}`],
            ["Amount", `${amountStr} ${label}`],
            ["Network", chain.networkName],
          ],
        });
        if (!ok) {
          out.textContent = "Cancelled — transaction was NOT broadcast.";
          return;
        }
        const bRes = await fetch(`/api/non-evm?coin=trx&net=${chain.networkName}`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ signedTx }),
        });
        const bData = await bRes.json();
        if (!bRes.ok || !bData?.result) throw new Error(bData?.message || "Tron broadcast failed.");
        await showBroadcastSuccess(out, {
          chain,
          txId: signedTx.txID,
          idLabel: "TXID",
          amount: `${amountStr} ${label}`,
        });
      } catch (err) {
        out.textContent = `Send failed: ${err?.message || String(err)}`;
      } finally {
        $("send-broadcast-btn").disabled = false;
      }
      resetAutoLock(handleAutoLock);
      return;
    }

    if (chain.id === "xlm") {
      const to = $("send-to").value;
      const amountStr = $("send-amount").value;
      $("send-broadcast-btn").disabled = true;
      out.textContent = "Fetching Stellar account sequence…";
      try {
        const cleanTo = validateNonEvmAddress("xlm", to);
        const owner = await chain.derivePreviewAddress(state.unlockedVault.mnemonic);
        const seqRes = await fetch(
          `/api/non-evm?coin=xlm&net=${chain.networkName}&mode=sequence&address=${encodeURIComponent(owner)}`
        );
        const seqData = await seqRes.json();
        if (!seqRes.ok || !seqData?.sequence) throw new Error(seqData?.error || "Account not funded.");
        const signed = await buildAndSignXlmPayment({
          mnemonic: state.unlockedVault.mnemonic,
          toAddress: cleanTo,
          stroops: parseXlmToStroops(amountStr),
          sequence: seqData.sequence,
          networkName: chain.networkName,
        });
        const ok = await showVintageConfirm({
          title: "Confirm Stellar Payment",
          subtitle: `Signed locally (${chain.networkName}). Review before broadcasting.`,
          rows: [
            ["To", `${cleanTo.slice(0, 10)}…${cleanTo.slice(-8)}`],
            ["Amount", `${amountStr} XLM`],
            ["Fee", "100 stroops"],
            ["Network", chain.networkName],
          ],
        });
        if (!ok) {
          out.textContent = "Cancelled — transaction was NOT broadcast.";
          return;
        }
        const bRes = await fetch(`/api/non-evm?coin=xlm&net=${chain.networkName}`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ xdrBase64: signed.xdrBase64 }),
        });
        const bData = await bRes.json();
        if (!bRes.ok || bData?.status >= 400) throw new Error(bData?.title || "Horizon broadcast failed.");
        await showBroadcastSuccess(out, {
          chain,
          txId: bData?.hash || signed.txHash,
          idLabel: "Hash",
          amount: `${amountStr} XLM`,
          fee: "100 stroops",
        });
      } catch (err) {
        out.textContent = `Send failed: ${err?.message || String(err)}`;
      } finally {
        $("send-broadcast-btn").disabled = false;
      }
      resetAutoLock(handleAutoLock);
      return;
    }

    if (chain.id === "xno") {
      const to = $("send-to").value;
      const amountStr = $("send-amount").value;
      $("send-broadcast-btn").disabled = true;
      out.textContent = "Fetching Nano account frontier…";
      try {
        const cleanTo = validateNonEvmAddress("xno", to);
        const owner = await chain.derivePreviewAddress(state.unlockedVault.mnemonic);
        const infoRes = await fetch(
          `/api/non-evm?coin=xno&net=${chain.networkName}&mode=account_info&address=${encodeURIComponent(owner)}`
        );
        const info = await infoRes.json();
        if (!infoRes.ok || !info?.frontier) throw new Error(info?.error || "Nano account not opened yet.");
        const sendRaw = parseXnoToRaw(amountStr);
        const currentRaw = BigInt(info.balance || "0");
        if (sendRaw > currentRaw) throw new Error("Insufficient Nano balance.");
        const signed = await buildAndSignNanoStateBlock({
          mnemonic: state.unlockedVault.mnemonic,
          accountAddress: owner,
          previousHash: info.frontier,
          representativeAddress: info.representative || owner,
          newBalanceRaw: currentRaw - sendRaw,
          linkAddress: cleanTo,
        });
        const ok = await showVintageConfirm({
          title: "Confirm Nano Send",
          subtitle: "Signed locally (zero fees). Review before broadcasting.",
          rows: [
            ["To", `${cleanTo.slice(0, 12)}…${cleanTo.slice(-8)}`],
            ["Amount", `${amountStr} XNO`],
            ["Fee", "0 XNO"],
            ["Network", "mainnet"],
          ],
        });
        if (!ok) {
          out.textContent = "Cancelled — transaction was NOT broadcast.";
          return;
        }
        const bRes = await fetch(`/api/non-evm?coin=xno&net=${chain.networkName}`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ block: signed.block }),
        });
        const bData = await bRes.json();
        if (!bRes.ok || bData?.error) throw new Error(bData?.error || "Nano publish failed.");
        await showBroadcastSuccess(out, {
          chain,
          txId: bData?.hash || signed.hash,
          idLabel: "Hash",
          amount: `${amountStr} XNO`,
          fee: "0 XNO",
        });
      } catch (err) {
        out.textContent = `Send failed: ${err?.message || String(err)}`;
      } finally {
        $("send-broadcast-btn").disabled = false;
      }
      resetAutoLock(handleAutoLock);
      return;
    }

    if (chain.family === "ton") {
      const to = $("send-to").value;
      const amountStr = $("send-amount").value;
      const selectedAsset = $("send-asset").value || "native";
      const token =
        selectedAsset !== "native" && chain.getTokens
          ? chain.getTokens().find((t) => t.symbol === selectedAsset)
          : null;

      $("send-broadcast-btn").disabled = true;
      out.textContent = "Fetching TON wallet seqno…";
      try {
        const cleanTo = validateTonAddress(to);
        const owner = await chain.derivePreviewAddress(state.unlockedVault.mnemonic);
        const seqno = await chain.fetchSeqno(owner);

        let signed;
        if (token) {
          const tokenBalances = await chain.fetchTokenBalances(owner);
          const match = tokenBalances.find((t) => t.symbol === token.symbol);
          if (!match?.jettonWalletAddress) {
            throw new Error(
              `No ${token.symbol} Jetton wallet found for this address yet.`
            );
          }
          signed = await chain.buildSignedJettonTx({
            mnemonic: state.unlockedVault.mnemonic,
            token,
            toAddress: cleanTo,
            amountStr,
            seqno,
            jettonWalletAddress: match.jettonWalletAddress,
          });
        } else {
          signed = await chain.buildSignedTx({
            mnemonic: state.unlockedVault.mnemonic,
            toAddress: cleanTo,
            amountTon: amountStr,
            seqno,
          });
        }

        const label = token ? `${token.symbol} (Jetton)` : "TON";
        const ok = await showVintageConfirm({
          title: "Confirm TON Send",
          subtitle: `Signed locally (${chain.networkName}). Review before broadcasting.`,
          rows: [
            ["To", `${cleanTo.slice(0, 10)}…${cleanTo.slice(-8)}`],
            ["Amount", `${amountStr} ${label}`],
            ["Seqno", String(seqno)],
            ["Network", chain.networkName],
          ],
        });
        if (!ok) {
          out.textContent = "Cancelled — transaction was NOT broadcast.";
          return;
        }
        const txHash = await chain.broadcastBoc(signed.bocBase64);
        await showBroadcastSuccess(out, {
          chain,
          txId: txHash,
          idLabel: "Hash",
          amount: `${amountStr} ${label}`,
        });
      } catch (err) {
        out.textContent = `Send failed: ${err?.message || String(err)}`;
      } finally {
        $("send-broadcast-btn").disabled = false;
      }
      resetAutoLock(handleAutoLock);
      return;
    }

    if (chain.id === "doge" || chain.id === "dash") {
      const to = $("send-to").value;
      const amountSats = Math.round(Number($("send-amount").value) * 1e8);
      $("send-broadcast-btn").disabled = true;
      out.textContent = `Fetching ${chain.name} UTXOs and previous tx data…`;
      try {
        const cleanAddr = validateP2pkhAddress(to, chain.networkParams, `${chain.name} address`);
        const fromAddr = await chain.derivePreviewAddress(state.unlockedVault.mnemonic);
        const utxos = await chain.fetchUtxos(fromAddr);
        const signed = await chain.buildSignedTx({
          mnemonic: state.unlockedVault.mnemonic,
          utxos,
          toAddress: cleanAddr,
          amountSats,
          feeRateSatVb: chain.id === "doge" ? 10 : 2,
        });
        const ok = await showVintageConfirm({
          title: `Confirm ${chain.name} Send`,
          subtitle: `Signed locally (${chain.networkName}). Review before broadcasting.`,
          rows: [
            ["To", `${cleanAddr.slice(0, 10)}…${cleanAddr.slice(-8)}`],
            ["Amount", `${(amountSats / 1e8).toFixed(8)} ${chain.symbol}`],
            ["Fee", `${(signed.feeSats / 1e8).toFixed(8)} ${chain.symbol}`],
            ["Network", chain.networkName],
          ],
        });
        if (!ok) {
          out.textContent = "Cancelled — transaction was NOT broadcast.";
          return;
        }
        const txid = await chain.broadcastTx(signed.hex);
        await showBroadcastSuccess(out, {
          chain,
          txId: txid,
          idLabel: "TXID",
          amount: `${(amountSats / 1e8).toFixed(8)} ${chain.symbol}`,
          fee: `${(signed.feeSats / 1e8).toFixed(8)} ${chain.symbol}`,
        });
      } catch (err) {
        out.textContent = `Send failed: ${err?.message || String(err)}`;
      } finally {
        $("send-broadcast-btn").disabled = false;
      }
      resetAutoLock(handleAutoLock);
      return;
    }

    if (chain.id === "xmr") {
      const to = $("send-to").value;
      const amountStr = $("send-amount").value;
      $("send-broadcast-btn").disabled = true;
      out.textContent = "Validating Monero destination & loading WASM signer…";
      try {
        const cleanTo = validateXmrAddress(to, chain.networkName);
        const amountPico = parseXmrToPiconero(amountStr);
        const xmrState = getXmrVaultState(state.unlockedVault);
        const xmrBal = summarizeXmrBalances(xmrState.outputs, lastXmrTipHeight);
        const spendableOutputs = xmrBal.unlockedOutputs;
        if (!spendableOutputs.length) {
          if (xmrBal.lockedPico > 0n) {
            const blkWord = xmrBal.minBlocksToUnlock === 1 ? "block" : "blocks";
            throw new Error(
              `Funds are locked (${xmrBal.lockedXmr} ${chain.symbol} unlocks in ${xmrBal.minBlocksToUnlock} ${blkWord}).`
            );
          }
          throw new Error("No unspent Monero outputs available. Run Local Scanner first.");
        }
        if (amountPico > xmrBal.unlockedPico) {
          const lockNote =
            xmrBal.lockedPico > 0n
              ? `, ${xmrBal.lockedXmr} locked for ${xmrBal.minBlocksToUnlock} blocks`
              : "";
          throw new Error(
            `Insufficient spendable ${chain.symbol} (${xmrBal.unlockedXmr} unlocked${lockNote}).`
          );
        }
        await ensureXmrWasmLoaded();
        const fees = await chain.estimateFee();
        const parsedFee = Number.parseFloat(String(fees.normal));
        const feePerByte = Number.isFinite(parsedFee) && parsedFee > 0 ? Math.ceil(parsedFee) : 20000;

        out.textContent = "Fetching decoy rings & signing RingCT transaction locally…";
        const signed = await chain.prepareAndSignTx({
          mnemonic: state.unlockedVault.mnemonic,
          destination: cleanTo,
          amountStr,
          feePerByte,
          scannedOutputs: spendableOutputs,
          totalChainOutputs: Math.max(...spendableOutputs.map((o) => Number(o.globalOutputIndex || 0))) + 100,
        });
        const ok = await showVintageConfirm({
          title: `Confirm Monero ${chain.networkName} Send`,
          subtitle: "Signed locally with RingCT / Bulletproofs+. Review before broadcasting.",
          rows: [
            ["To", `${cleanTo.slice(0, 14)}…${cleanTo.slice(-8)}`],
            ["Amount", `${amountStr} ${chain.symbol}`],
            ["Fee", `${formatPiconero(signed.fee_piconero)} ${chain.symbol}`],
            ["Network", chain.networkName],
          ],
          confirmLabel: "Broadcast",
          cancelLabel: "Cancel",
        });
        if (!ok) {
          out.textContent = "Cancelled — transaction was NOT broadcast.";
          return;
        }
        await chain.broadcastTx(signed.tx_as_hex);
        const spentKeys = new Set(spendableOutputs.map((o) => `${o.txHash}:${o.outputIndex}`));
        const markedOutputs = xmrState.outputs.map((o) =>
          spentKeys.has(`${o.txHash}:${o.outputIndex}`)
            ? { ...o, spent: true, spentTxHash: signed.tx_hash }
            : o
        );
        const outgoingEntry = {
          id: `${signed.tx_hash.slice(0, 10)}…${signed.tx_hash.slice(-6)}`,
          fullId: signed.tx_hash,
          dedupeKey: `${signed.tx_hash}:out`,
          direction: "out",
          amount: `-${amountStr} ${chain.symbol}`,
          status: "Pending · Mempool",
          confirmed: false,
          time: new Date().toLocaleString(),
          fee: `${formatPiconero(signed.fee_piconero)} ${chain.symbol}`,
        };
        const mergedOut = mergeXmrScanResults(
          { ...xmrState, outputs: markedOutputs },
          {
            outputs: [],
            history: [outgoingEntry],
            scannedToHeight: 0,
          }
        );
        await persistUpdatedVault(withUpdatedXmrVaultState(state.unlockedVault, mergedOut));
        await showBroadcastSuccess(out, {
          chain,
          txId: signed.tx_hash,
          idLabel: "TX Hash",
          amount: `${amountStr} ${chain.symbol}`,
          fee: `${formatPiconero(signed.fee_piconero)} ${chain.symbol}`,
        });
      } catch (err) {
        out.textContent = `Send failed: ${err?.message || String(err)}`;
      } finally {
        $("send-broadcast-btn").disabled = false;
      }
      resetAutoLock(handleAutoLock);
      return;
    }

    if (chain.id !== "btc" && chain.id !== "ltc") {
      out.textContent = "Sending is not enabled for this chain yet.";
      return;
    }

    const to = $("send-to").value;
    const rawAmountStr = $("send-amount").value;
    $("send-broadcast-btn").disabled = true;
    out.textContent = "Fetching UTXOs and fee rate…";
    try {
      const cleanAddr =
        chain.id === "btc"
          ? validateBtcAddress(to, chain.networkName)
          : validateLtcAddress(to, chain.networkName);
      const amountInt = parseCoinsToSats(rawAmountStr, chain.dustLimitSats, chain.symbol);
      const fromAddr = await chain.derivePreviewAddress(state.unlockedVault.mnemonic);
      const [utxos, fees] = await Promise.all([
        chain.fetchUtxos(fromAddr),
        chain.estimateFee(),
      ]);
      const parsedFee = Number.parseFloat(String(fees.normal));
      const feeRate = Number.isFinite(parsedFee) && parsedFee > 0 ? parsedFee : 2;

      const signed =
        chain.id === "btc"
          ? await buildAndSignBtcTx({
              mnemonic: state.unlockedVault.mnemonic,
              derivationPath: chain.derivationPath,
              networkName: chain.networkName,
              utxos,
              toAddress: cleanAddr,
              amountSats: amountInt,
              feeRateSatVb: feeRate,
            })
          : await chain.buildSignedTx({
              mnemonic: state.unlockedVault.mnemonic,
              utxos,
              toAddress: cleanAddr,
              amountSats: amountInt,
              feeRateSatVb: feeRate,
            });

      const ok = await showVintageConfirm({
        title: `Confirm ${chain.name} Send`,
        subtitle: `Signed locally (${chain.networkName}). Review before broadcasting.`,
        rows: [
          ["To", `${cleanAddr.slice(0, 12)}…${cleanAddr.slice(-8)}`],
          ["Amount", `${(amountInt / 1e8).toFixed(8)} ${chain.symbol}`],
          ["Fee", `${(signed.feeSats / 1e8).toFixed(8)} ${chain.symbol}`],
          ["Change", `${(signed.changeSats / 1e8).toFixed(8)} ${chain.symbol}`],
          ["Network", chain.networkName],
        ],
      });
      if (!ok) {
        out.textContent = "Cancelled — transaction was NOT broadcast.";
        return;
      }

      const txid = await chain.broadcastTx(signed.hex);
      await showBroadcastSuccess(out, {
        chain,
        txId: txid,
        idLabel: "TXID",
        amount: `${(amountInt / 1e8).toFixed(8)} ${chain.symbol}`,
        fee: `${(signed.feeSats / 1e8).toFixed(8)} ${chain.symbol}`,
      });
    } catch (err) {
      out.textContent = `Send failed: ${err.message}`;
    } finally {
      $("send-broadcast-btn").disabled = false;
    }
    resetAutoLock(handleAutoLock);
  });

  $("send-validate-btn").addEventListener("click", () => {
    const out = $("send-result");
    out.classList.remove("hidden");
    const chain = getChainById(state.activeChainId);
    const to = $("send-to").value;
    const rawAmount = Number($("send-amount").value);

    try {
      if (chain.id === "btc") {
        const cleanAddr = validateBtcAddress(to, chain.networkName);
        const sats = parseCoinsToSats($("send-amount").value, chain.dustLimitSats, chain.symbol);
        out.textContent =
          `Valid ${chain.networkName} destination\n` +
          `To: ${cleanAddr}\n` +
          `Amount: ${(sats / 1e8).toFixed(8)} ${chain.symbol} (${sats.toLocaleString()} sats)\n` +
          `Status: Ready for PSBT signing.`;
      } else if (chain.family === "evm") {
        const cleanAddr = validateEthAddress(to);
        const selectedAsset = $("send-asset").value || "native";
        const token =
          selectedAsset !== "native" && chain.getTokens
            ? chain.getTokens().find((t) => t.symbol === selectedAsset)
            : null;
        if (token) {
          const raw = parseTokenUnits($("send-amount").value, token.decimals);
          out.textContent =
            `Valid ${chain.name} ${token.symbol} (ERC-20) transfer\n` +
            `To: ${cleanAddr}\n` +
            `Contract: ${token.address}\n` +
            `Raw units: ${raw.toString()}`;
        } else {
          const wei = parseEthToWei($("send-amount").value);
          out.textContent =
            `Valid ${chain.name} ${chain.networkName} address (EIP-55)\n` +
            `To: ${cleanAddr}\n` +
            `Amount: ${wei.toString()} wei`;
        }
      } else if (chain.family === "utxo-legacy") {
        const cleanAddr = validateP2pkhAddress(
          to,
          chain.networkParams,
          `${chain.name} address`,
          chain.useCashAddr,
          chain.networkName
        );
        out.textContent =
          `Valid ${chain.name} ${chain.networkName} address\n` +
          `To: ${cleanAddr}`;
      } else if (chain.family === "ton") {
        const cleanAddr = validateTonAddress(to);
        const selectedAsset = $("send-asset").value || "native";
        const token =
          selectedAsset !== "native" && chain.getTokens
            ? chain.getTokens().find((t) => t.symbol === selectedAsset)
            : null;
        if (token) {
          const raw = parseTokenUnits($("send-amount").value, token.decimals);
          out.textContent =
            `Valid TON ${token.symbol} (Jetton) transfer\n` +
            `To: ${cleanAddr}\n` +
            `Master: ${token.address}\n` +
            `Raw units: ${raw.toString()}`;
        } else {
          out.textContent = `Valid TON ${chain.networkName} address (CRC16 OK)\nTo: ${cleanAddr}`;
        }
      } else if (chain.family === "non-evm") {
        const cleanAddr = validateNonEvmAddress(chain.id, to);
        const selectedAsset = $("send-asset").value || "native";
        const token =
          selectedAsset !== "native" && chain.getTokens
            ? chain.getTokens().find((t) => t.symbol === selectedAsset)
            : null;
        if (token) {
          const raw = parseTokenUnits($("send-amount").value, token.decimals);
          out.textContent =
            `Valid ${chain.name} ${token.symbol} (${token.standard}) transfer\n` +
            `To: ${cleanAddr}\n` +
            `Mint/Contract: ${token.address}\n` +
            `Raw units: ${raw.toString()}`;
        } else {
          out.textContent =
            `Valid ${chain.name} address\n` +
            `To: ${cleanAddr}`;
        }
      } else if (chain.id === "ltc") {
        const cleanAddr = validateLtcAddress(to, chain.networkName);
        out.textContent =
          `Valid Litecoin ${chain.networkName} address\n` +
          `To: ${cleanAddr}`;
      } else {
        const cleanAddr = validateXmrAddress(to, chain.networkName);
        out.textContent =
          `Valid Monero ${chain.networkName} address\n` +
          `To: ${cleanAddr.slice(0, 14)}…${cleanAddr.slice(-8)}`;
      }
    } catch (err) {
      out.textContent = `Blocked: ${err.message}`;
    }
    resetAutoLock(handleAutoLock);
  });
}

function setupNodesModal() {
  const modal = $("nodes-modal");
  const open = () => {
    const chain = getChainById(state.activeChainId);
    const overrides = loadRpcOverrides(envConfig.env);
    $("nodes-chain-label").textContent = `${chain.name} Custom RPC URL`;
    $("nodes-url-input").value = overrides[chain.id] || "";
    $("nodes-msg").textContent = "";
    modal.classList.remove("hidden");
    $("nodes-url-input").focus();
  };
  const close = () => modal.classList.add("hidden");

  $("nodes-btn").addEventListener("click", open);
  $("close-nodes-btn").addEventListener("click", close);
  modal.addEventListener("click", (e) => {
    if (e.target === modal) close();
  });
  $("nodes-save-btn").addEventListener("click", async () => {
    const msg = $("nodes-msg");
    msg.textContent = "";
    try {
      const chain = getChainById(state.activeChainId);
      const clean = validateRpcUrl($("nodes-url-input").value);
      const overrides = loadRpcOverrides(envConfig.env);
      if (clean) overrides[chain.id] = clean;
      else delete overrides[chain.id];
      saveRpcOverrides(overrides, envConfig.env);
      close();
      await renderActiveChain();
    } catch (err) {
      msg.textContent = err.message;
    }
  });
  $("nodes-reset-btn").addEventListener("click", async () => {
    const chain = getChainById(state.activeChainId);
    const overrides = loadRpcOverrides(envConfig.env);
    delete overrides[chain.id];
    saveRpcOverrides(overrides, envConfig.env);
    $("nodes-url-input").value = "";
    close();
    await renderActiveChain();
  });
}

// Restore active blockchain from URL hash (e.g. #xmr, #ton, #sol) — stays 100% local (never sent in HTTP)
const initialHashChain = String(window.location.hash || "").replace(/^#/, "").toLowerCase();
if (initialHashChain && CHAINS.some((c) => c.id === initialHashChain)) {
  state.activeChainId = initialHashChain;
}

bindEvents();
setupSectionTabs();
setupNetworkPicker();
setupNodesModal();
attachDragAndWheelScroll($("chain-tabs"));
if (envConfig.isStaging) {
  $("env-badge").classList.remove("hidden");
  $("env-badge").textContent = envConfig.label;
}
showView(state.encryptedEnvelope ? "view-unlock" : "view-setup");
