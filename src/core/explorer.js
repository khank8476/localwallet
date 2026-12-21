/**
 * Safe, stable block explorer transaction URL builder for all 17 blockchains.
 * Strictly returns `https://` URLs (or `null` when missing/invalid).
 */
export function getTxExplorerUrl(chainId, networkName, txId) {
  const id = String(txId ?? "").trim();
  if (!/^[A-Za-z0-9+/=_-]{16,120}$/.test(id)) return null;
  const enc = encodeURIComponent(id);
  const net = String(networkName || "mainnet").toLowerCase();
  const isMain = net === "mainnet";

  switch (chainId) {
    case "btc":
      return isMain
        ? `https://mempool.space/tx/${enc}`
        : `https://mempool.space/testnet/tx/${enc}`;
    case "ltc":
      return isMain
        ? `https://litecoinspace.org/tx/${enc}`
        : `https://litecoinspace.org/testnet/tx/${enc}`;
    case "eth":
      return isMain
        ? `https://eth.blockscout.com/tx/${enc}`
        : `https://eth-sepolia.blockscout.com/tx/${enc}`;
    case "base":
      return isMain
        ? `https://base.blockscout.com/tx/${enc}`
        : `https://base-sepolia.blockscout.com/tx/${enc}`;
    case "arbitrum":
      return isMain
        ? `https://arbitrum.blockscout.com/tx/${enc}`
        : `https://arbitrum-sepolia.blockscout.com/tx/${enc}`;
    case "optimism":
      return isMain
        ? `https://optimism.blockscout.com/tx/${enc}`
        : `https://optimism-sepolia.blockscout.com/tx/${enc}`;
    case "polygon":
      return isMain
        ? `https://polygon.blockscout.com/tx/${enc}`
        : `https://amoy.polygonscan.com/tx/${enc}`;
    case "gnosis":
      return isMain
        ? `https://gnosis.blockscout.com/tx/${enc}`
        : `https://gnosis-chiado.blockscout.com/tx/${enc}`;
    case "doge":
      return isMain ? `https://blockchair.com/dogecoin/transaction/${enc}` : null;
    case "dash":
      return isMain ? `https://blockchair.com/dash/transaction/${enc}` : null;
    case "bch":
      return isMain
        ? `https://blockchair.com/bitcoin-cash/transaction/${enc}`
        : `https://www.blockchain.com/bch-testnet/tx/${enc}`;
    case "sol":
      return isMain
        ? `https://explorer.solana.com/tx/${enc}`
        : `https://explorer.solana.com/tx/${enc}?cluster=devnet`;
    case "trx":
      return isMain
        ? `https://tronscan.org/#/transaction/${enc}`
        : `https://nile.tronscan.org/#/transaction/${enc}`;
    case "xlm":
      return isMain
        ? `https://stellar.expert/explorer/public/tx/${enc}`
        : `https://stellar.expert/explorer/testnet/tx/${enc}`;
    case "xno":
      return `https://nanexplorer.com/nano/block/${enc}`;
    case "ton": {
      // Tonviewer accepts hex hash (convert base64 hashes returned by Toncenter v2)
      let tonHash = id;
      if (!/^[0-9a-fA-F]{64}$/.test(tonHash)) {
        try {
          const bin = atob(tonHash.replace(/-/g, "+").replace(/_/g, "/"));
          if (bin.length === 32) {
            tonHash = Array.from(bin, (c) => c.charCodeAt(0).toString(16).padStart(2, "0")).join("");
          }
        } catch {
          // Keep original encoded id
        }
      }
      const encTon = encodeURIComponent(tonHash);
      return isMain
        ? `https://tonviewer.com/transaction/${encTon}`
        : `https://testnet.tonviewer.com/transaction/${encTon}`;
    }
    case "xmr":
      return isMain
        ? `https://xmrchain.net/tx/${enc}`
        : `https://explorer-stage.xmr-tw.org/tx/${enc}`;
    default:
      return null;
  }
}
