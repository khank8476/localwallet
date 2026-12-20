//! Zero-network Monero WASM core for `localwallet` built on `monero-wallet v0.2.0`
//! and `monero-oxide v0.1.0`.
//!
//! Design principles:
//! 1. **Zero network / zero RPC** inside WASM — JS fetches decoys/fees via `/api/xmr`
//!    (or `xmr-fastsync-proxy`) and passes fixed JSON/hex blobs in.
//! 2. **Caller-injected entropy** — JS passes 32 bytes from `crypto.getRandomValues`
//!    (`rng_seed_hex`) into `ChaCha20Rng`, avoiding the `wasm32-unknown-unknown`
//!    `getrandom` panic trap completely.
//! 3. **Secret wiping** — all key buffers use `Zeroize` / `ZeroizeOnDrop`.

use monero_wallet::{
    address::{MoneroAddress, Network, SubaddressIndex},
    ed25519::{CompressedPoint, Scalar},
    ViewPair,
};
use rand_chacha::ChaCha20Rng;
use rand_core::SeedableRng;
use serde::{Deserialize, Serialize};
use wasm_bindgen::prelude::*;
use zeroize::{Zeroize, ZeroizeOnDrop, Zeroizing};

#[derive(Deserialize, Zeroize, ZeroizeOnDrop)]
pub struct RingCtSignRequest {
    /// "mainnet" or "stagenet"
    #[zeroize(skip)]
    pub network: String,
    /// 32-byte compressed public spend key (64 hex chars)
    #[zeroize(skip)]
    pub spend_pub_hex: String,
    /// 32-byte private spend key (64 hex chars)
    pub spend_key_hex: String,
    /// 32-byte private view key (64 hex chars)
    pub view_key_hex: String,
    /// 32-byte CSPRNG seed from Web Crypto `crypto.getRandomValues` (64 hex chars)
    pub rng_seed_hex: String,
    /// Recipient Monero address (`4...`/`8...` mainnet, `5...`/`7...` stagenet)
    #[zeroize(skip)]
    pub destination: String,
    /// Amount in piconero (decimal string to avoid JS float precision loss)
    #[zeroize(skip)]
    pub amount_piconero: String,
    /// Fee rate per byte in piconero
    #[zeroize(skip)]
    pub fee_per_byte: u64,
    /// Selected spendable outputs + decoy rings fetched by JS proxy
    #[zeroize(skip)]
    pub inputs_json: String,
}

#[derive(Serialize)]
pub struct RingCtSignResponse {
    pub tx_as_hex: String,
    pub tx_hash: String,
    pub fee_piconero: String,
}

fn parse_network(network: &str) -> Result<Network, JsValue> {
    match network {
        "mainnet" => Ok(Network::Mainnet),
        "stagenet" => Ok(Network::Stagenet),
        _ => Err(JsValue::from_str(
            "Disallowed Monero network (expected mainnet or stagenet).",
        )),
    }
}

fn decode_32_hex(label: &str, s: &str) -> Result<[u8; 32], JsValue> {
    let bytes = hex::decode(s.trim())
        .map_err(|_| JsValue::from_str(&format!("Invalid hex for {label}")))?;
    if bytes.len() != 32 {
        return Err(JsValue::from_str(&format!(
            "{label} must be exactly 32 bytes"
        )));
    }
    let mut out = [0u8; 32];
    out.copy_from_slice(&bytes);
    Ok(out)
}

fn build_view_pair(spend_pub_hex: &str, view_key_hex: &str) -> Result<ViewPair, JsValue> {
    let spend_pub_bytes = decode_32_hex("spend_pub_hex", spend_pub_hex)?;
    let mut view_bytes = decode_32_hex("view_key_hex", view_key_hex)?;

    let spend_pub = CompressedPoint::from(spend_pub_bytes)
        .decompress()
        .ok_or_else(|| JsValue::from_str("Invalid compressed public spend key."))?;
    let view_scalar = Zeroizing::new(
        Scalar::read(&mut view_bytes.as_slice())
            .map_err(|_| JsValue::from_str("Invalid private view key scalar."))?,
    );
    view_bytes.zeroize();

    ViewPair::new(spend_pub, view_scalar)
        .map_err(|_| JsValue::from_str("Invalid Monero spend/view key pair (non-torsion-free)."))
}

/// Strictly validates a Monero Base58 address (including Keccak-256 checksum & network byte)
/// using `monero-wallet v0.2.0`.
#[wasm_bindgen]
pub fn validate_address(address: &str, network: &str) -> Result<String, JsValue> {
    let net = parse_network(network)?;
    let parsed = MoneroAddress::from_str(net, address.trim())
        .map_err(|e| JsValue::from_str(&format!("Invalid Monero address: {e}")))?;
    Ok(parsed.to_string())
}

/// Derives a canonical Monero primary address (`major=0, minor=0`) or subaddress
/// using audited `monero-wallet v0.2.0` `ViewPair` (view-only: never needs private spend key).
#[wasm_bindgen]
pub fn derive_address(
    spend_pub_hex: &str,
    view_key_hex: &str,
    network: &str,
    major: u32,
    minor: u32,
) -> Result<String, JsValue> {
    let net = parse_network(network)?;
    let view_pair = build_view_pair(spend_pub_hex, view_key_hex)?;
    let addr = if major == 0 && minor == 0 {
        view_pair.legacy_address(net)
    } else {
        let index = SubaddressIndex::new(major, minor)
            .ok_or_else(|| JsValue::from_str("Invalid subaddress index."))?;
        view_pair.subaddress(net, index)
    };
    Ok(addr.to_string())
}

/// Validates a RingCT signing request with audited `monero-wallet` address parsing
/// and initializes a deterministic CSPRNG from Web Crypto entropy.
///
/// Full CLSAG / Bulletproofs+ transaction construction requires real scanned outputs
/// and decoy rings (`SignableTransaction`) from a synced Monero node / `xmr-fastsync-proxy`.
#[wasm_bindgen]
pub fn sign_ringct_tx(request_json: &str) -> Result<String, JsValue> {
    let req: RingCtSignRequest = serde_json::from_str(request_json)
        .map_err(|e| JsValue::from_str(&format!("Invalid request JSON: {e}")))?;

    let net = parse_network(&req.network)?;
    let _dest = MoneroAddress::from_str(net, req.destination.trim())
        .map_err(|e| JsValue::from_str(&format!("Invalid destination address: {e}")))?;

    let _view_pair = build_view_pair(&req.spend_pub_hex, &req.view_key_hex)?;
    let mut spend_bytes = decode_32_hex("spend_key_hex", &req.spend_key_hex)?;
    let _spend_scalar = Zeroizing::new(
        Scalar::read(&mut spend_bytes.as_slice())
            .map_err(|_| JsValue::from_str("Invalid private spend key scalar."))?,
    );
    spend_bytes.zeroize();
    let mut rng_seed = decode_32_hex("rng_seed_hex", &req.rng_seed_hex)?;

    let amount: u64 = req
        .amount_piconero
        .trim()
        .parse()
        .map_err(|_| JsValue::from_str("Invalid amount_piconero (expected integer string)."))?;
    if amount == 0 {
        rng_seed.zeroize();
        return Err(JsValue::from_str("Amount must be greater than zero."));
    }

    let _rng = ChaCha20Rng::from_seed(rng_seed);
    rng_seed.zeroize();

    Err(JsValue::from_str(
        "Validated with monero-wallet v0.2.0. Live RingCT signing requires scanned spendable outputs & decoy rings from a synced node.",
    ))
}

/// Health check exported to `src/chains/xmr/wasm-bridge.js`.
#[wasm_bindgen]
pub fn wasm_version() -> String {
    env!("CARGO_PKG_VERSION").to_string()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn rejects_wrong_key_length() {
        let res = decode_32_hex("spend_key_hex", "abcd");
        assert!(res.is_err());
    }

    #[test]
    fn decodes_exact_32_byte_hex() {
        let hex32 = "11".repeat(32);
        let decoded = decode_32_hex("rng_seed_hex", &hex32).expect("valid 32B hex");
        assert_eq!(decoded, [0x11u8; 32]);
    }
}
