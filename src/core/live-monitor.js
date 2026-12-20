/**
 * Zero-dependency browser SSE (EventSource) live mempool & incoming TX monitor.
 * Handles lifecycle cleanly: auto-closes on chain switch, lock, or offline mode.
 */

let activeSource = null;
let lastSnapshot = null;

/**
 * Pure diff helper detecting meaningful balance, mempool, or incoming tx changes.
 * Returns null on initial baseline snapshot or identical repeated snapshots.
 */
export function detectIncomingActivity(prev, next) {
  if (!prev || !next) return null;
  if (prev.chain !== next.chain || prev.net !== next.net) return null;

  const newTx =
    next.latestTxId && prev.latestTxId && next.latestTxId !== prev.latestTxId;
  const txAdded = Number(next.txCount || 0) > Number(prev.txCount || 0);
  const balanceChanged = prev.balance !== next.balance;
  const pendingChanged = Number(next.pendingCount || 0) !== Number(prev.pendingCount || 0);

  if (!newTx && !txAdded && !balanceChanged && !pendingChanged) {
    return null;
  }

  return {
    chain: next.chain,
    newTx: Boolean(newTx || txAdded),
    balanceChanged,
    pendingCount: Number(next.pendingCount || 0),
    latestTxId: next.latestTxId || null,
    isMempoolBlock: next.chain === "xmr",
  };
}

export function stopLiveMonitor() {
  if (activeSource) {
    activeSource.close();
    activeSource = null;
  }
  lastSnapshot = null;
}

export function startLiveMonitor({ chain, address, onUpdate, onStatus }) {
  stopLiveMonitor();
  if (
    !chain ||
    !address ||
    chain.networkName === "coming-soon" ||
    typeof globalThis.EventSource !== "function"
  ) {
    onStatus?.("offline");
    return;
  }

  onStatus?.("connecting");
  const url =
    `/api/stream?chain=${encodeURIComponent(chain.id)}` +
    `&net=${encodeURIComponent(chain.networkName)}` +
    `&address=${encodeURIComponent(address)}`;

  const source = new globalThis.EventSource(url);
  activeSource = source;
  let consecutiveErrors = 0;
  let recycling = false;

  source.addEventListener("ready", () => {
    if (activeSource !== source) return;
    consecutiveErrors = 0;
    recycling = false;
    onStatus?.("live");
  });

  source.addEventListener("recycle", () => {
    if (activeSource !== source) return;
    // Graceful serverless rotation — keep UI calmly Live during reconnect
    recycling = true;
  });

  source.addEventListener("update", (evt) => {
    if (activeSource !== source) return;
    try {
      const snap = JSON.parse(evt.data);
      const diff = detectIncomingActivity(lastSnapshot, snap);
      lastSnapshot = snap;
      consecutiveErrors = 0;
      recycling = false;
      onStatus?.("live");
      if (diff) {
        onUpdate?.(diff, snap);
      }
    } catch {
      // Ignore malformed event payloads safely
    }
  });

  source.addEventListener("heartbeat", (evt) => {
    if (activeSource !== source) return;
    try {
      const hb = JSON.parse(evt.data);
      if (hb?.status === "degraded") {
        consecutiveErrors += 1;
        if (consecutiveErrors >= 2) onStatus?.("offline");
      } else {
        consecutiveErrors = 0;
        onStatus?.("live");
      }
    } catch {
      onStatus?.("live");
    }
  });

  source.onerror = () => {
    if (activeSource !== source) return;
    if (recycling) {
      recycling = false;
      return;
    }
    consecutiveErrors += 1;
    if (consecutiveErrors >= 2) {
      onStatus?.("offline");
    }
  };
}

