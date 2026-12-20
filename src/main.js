import { validateBtcAddress, validateBtcSendAmount } from "./chains/btc/adapter.js";
import { buildAndSignBtcTx } from "./chains/btc/tx.js";
import { validateLtcAddress } from "./chains/ltc/adapter.js";
import { validateXmrAddress } from "./chains/xmr/adapter.js";
import { getXmrConfig } from "./chains/xmr/config.js";
import { bip39SeedToXmrSeed32, deriveMoneroKeysFromSeed } from "./chains/xmr/keys.js";
import { CHAINS, getChainById } from "./chains/registry.js";
import { renderQrDataUrl } from "./core/qr.js";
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
  encryptVault,
  parseImportedVaultJson,
} from "./core/vault.js";

const $ = (id) => document.getElementById(id);
let seedHideTimer = null;
let xmrSubaddrIndex = 0;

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

function renderHistory(items, chainName) {
  const container = $("history-list");
  container.textContent = "";
  $("history-title").textContent = `${chainName} Activity`;
  $("history-count").textContent = String(items.length);

  if (!items.length) {
    container.textContent = `No ${chainName} transactions yet.`;
    return;
  }

  for (const tx of items) {
    const row = document.createElement("div");
    row.className = "tx-row";

    const idSpan = document.createElement("span");
    idSpan.textContent = tx.id;
    const statusSpan = document.createElement("span");
    statusSpan.textContent = tx.status;
    const feeSpan = document.createElement("span");
    feeSpan.textContent = tx.fee;

    row.append(idSpan, statusSpan, feeSpan);
    container.appendChild(row);
  }
}

function curateTabsForChain(chain) {
  // Send tab — strictly tailored copy & placeholders per blockchain
  $("send-title").textContent = `Send ${chain.name}`;
  $("send-subtitle").textContent = chain.sendSubtitle || "";
  $("send-to").placeholder = chain.addressPlaceholder || "";
  $("send-to").value = "";
  $("send-amount-label").textContent = chain.amountLabel || "Amount";
  $("send-amount").placeholder = chain.amountPlaceholder || "";
  $("send-amount").value = "";
  $("send-result").classList.add("hidden");
  $("send-result").textContent = "";
  $("send-broadcast-btn").classList.toggle("hidden", chain.id === "xmr");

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
  $("chain-fees").textContent = "—";
  $("chain-source").textContent = chain.proxyBase;
  $("new-subaddr-btn").classList.toggle("hidden", chain.id !== "xmr");

  const address =
    chain.id === "xmr" && xmrSubaddrIndex > 0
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

  const [bal, fees, history] = await Promise.all([
    chain.fetchBalance(address),
    chain.estimateFee(),
    chain.getHistory(address),
  ]);

  $("chain-balance").textContent = `${bal.balance} ${bal.unit}`;
  $("chain-sub").textContent = bal.confirmed;
  $("chain-fees").textContent = `${fees.low} / ${fees.normal} / ${fees.priority}`;
  $("chain-source").textContent = `${bal.source} · ${fees.source}`;
  renderHistory(history, chain.name);
}

function handleAutoLock() {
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
      const envelope = await encryptVault(payload, pin, { env: envConfig.env });
      saveEnvelope(envelope);
      saveThrottle(envConfig.throttleStorageKey, resetAttempts());
      setUnlockedVault(payload, handleAutoLock);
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

  $("unlock-btn").addEventListener("click", async () => {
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
      const payload = await decryptVault(state.encryptedEnvelope, pin, {
        expectedEnv: envConfig.env,
        minIterations: envConfig.minImportIterations,
      });
      saveThrottle(envConfig.throttleStorageKey, resetAttempts());
      setUnlockedVault(payload, handleAutoLock);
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

  $("new-subaddr-btn").addEventListener("click", async () => {
    const chain = getChainById(state.activeChainId);
    if (chain.id !== "xmr") return;
    xmrSubaddrIndex += 1;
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

  $("send-broadcast-btn").addEventListener("click", async () => {
    const out = $("send-result");
    out.classList.remove("hidden");
    const chain = getChainById(state.activeChainId);
    if (chain.id !== "btc" && chain.id !== "ltc") {
      out.textContent = "Monero sending is not enabled yet. Export your keys under Backup to spend in Feather Wallet.";
      return;
    }

    const to = $("send-to").value;
    const rawAmount = Number($("send-amount").value);
    $("send-broadcast-btn").disabled = true;
    out.textContent = "Fetching UTXOs and fee rate…";
    try {
      const cleanAddr =
        chain.id === "btc"
          ? validateBtcAddress(to, chain.networkName)
          : validateLtcAddress(to, chain.networkName);
      const amountInt = validateBtcSendAmount(rawAmount, chain.dustLimitSats);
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

      const ok = window.confirm(
        `Broadcast ${chain.name} ${chain.networkName} transaction?\n\n` +
          `To: ${cleanAddr}\n` +
          `Amount: ${amountInt.toLocaleString()} ${chain.unitLabel}\n` +
          `Network fee: ${signed.feeSats.toLocaleString()} ${chain.unitLabel}\n` +
          `Change: ${signed.changeSats.toLocaleString()} ${chain.unitLabel}`
      );
      if (!ok) {
        out.textContent = "Cancelled — transaction was NOT broadcast.";
        return;
      }

      const txid = await chain.broadcastTx(signed.hex);
      out.textContent = `Broadcasted!\nTXID: ${txid}\nFee: ${signed.feeSats.toLocaleString()} ${chain.unitLabel}`;
      await renderActiveChain();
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
        const sats = validateBtcSendAmount(rawAmount, chain.dustLimitSats);
        out.textContent =
          `Valid ${chain.networkName} destination\n` +
          `To: ${cleanAddr}\n` +
          `Amount: ${sats.toLocaleString()} sats (${(sats / 1e8).toFixed(8)} ${chain.symbol})\n` +
          `Status: Ready for PSBT signing.`;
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

bindEvents();
setupSectionTabs();
attachDragAndWheelScroll($("chain-tabs"));
if (envConfig.isStaging) {
  $("env-badge").classList.remove("hidden");
  $("env-badge").textContent = envConfig.label;
}
showView(state.encryptedEnvelope ? "view-unlock" : "view-setup");
