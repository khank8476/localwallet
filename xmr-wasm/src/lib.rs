//! Zero-network Monero RingCT / Bulletproofs+ / CLSAG WASM core for `localwallet`
//! built on audited `monero-wallet v0.2.0` and `monero-oxide v0.1.0`.
//!
//! Design principles:
//! 1. **Zero network / zero RPC** inside WASM — JS fetches blocks/decoys/fees via `/api/xmr`
//!    (or opt-in `xmr-fastsync-proxy`) and passes fixed JSON/hex blobs in.
//! 2. **Caller-injected entropy** — JS passes 32 bytes from `crypto.getRandomValues`
//!    (`rng_seed_hex`) into `ChaCha20Rng`, avoiding the `wasm32-unknown-unknown`
//!    `getrandom` panic trap completely.
//! 3. **Secret wiping** — all key buffers use `Zeroize` / `ZeroizeOnDrop` / `Zeroizing`.

use monero_oxide::block::{Block, BlockHeader};
use monero_oxide::ringct::clsag::Decoys;
use monero_oxide::ringct::RctType;
use monero_oxide::transaction::{
    Input, NotPruned, Pruned, Timelock, Transaction, TransactionPrefix,
};
use monero_wallet::{
    address::{MoneroAddress, Network, SubaddressIndex},
    ed25519::{CompressedPoint, Point, Scalar},
    interface::{FeeRate, ScannableBlock},
    send::{Change, SignableTransaction},
    OutputWithDecoys, Scanner, ViewPair,
};
use rand_chacha::ChaCha20Rng;
use rand_core::{RngCore, SeedableRng};
use serde::{Deserialize, Serialize};
use wasm_bindgen::prelude::*;
use zeroize::{Zeroize, ZeroizeOnDrop, Zeroizing};

#[derive(Deserialize)]
pub struct DecoyItem {
    pub index: u64,
    pub key: String,
    pub mask: String,
}

#[derive(Deserialize)]
pub struct PreparedInputItem {
    pub raw_tx_hex: String,
    pub output_index: usize,
    #[serde(default)]
    pub global_output_index: u64,
    pub block_height: usize,
    pub decoys: Vec<DecoyItem>,
}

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
    /// Fee rate per byte/weight in piconero
    #[zeroize(skip)]
    pub fee_per_byte: u64,
    /// Latest block height from daemon `get_info`
    #[zeroize(skip)]
    #[serde(default)]
    pub latest_height: usize,
    /// JSON array of `PreparedInputItem` (with `raw_tx_hex` + fetched `get_outs` decoys)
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

fn decode_point_hex(label: &str, s: &str) -> Result<Point, JsValue> {
    let bytes = decode_32_hex(label, s)?;
    CompressedPoint::from(bytes)
        .decompress()
        .ok_or_else(|| JsValue::from_str(&format!("Invalid Ed25519 point for {label}")))
}

fn build_view_pair(spend_pub_hex: &str, view_key_hex: &str) -> Result<ViewPair, JsValue> {
    let spend_pub = decode_point_hex("spend_pub_hex", spend_pub_hex)?;
    let mut view_bytes = decode_32_hex("view_key_hex", view_key_hex)?;

    let view_scalar = Zeroizing::new(
        Scalar::read(&mut view_bytes.as_slice())
            .map_err(|_| JsValue::from_str("Invalid private view key scalar."))?,
    );
    view_bytes.zeroize();

    ViewPair::new(spend_pub, view_scalar)
        .map_err(|_| JsValue::from_str("Invalid Monero spend/view key pair (non-torsion-free)."))
}

/// Strictly validates a Monero Base58 address (Keccak-256 checksum & network byte).
#[wasm_bindgen]
pub fn validate_address(address: &str, network: &str) -> Result<String, JsValue> {
    let net = parse_network(network)?;
    let parsed = MoneroAddress::from_str(net, address.trim())
        .map_err(|e| JsValue::from_str(&format!("Invalid Monero address: {e}")))?;
    Ok(parsed.to_string())
}

/// Derives a canonical Monero primary address (`0,0`) or subaddress using `ViewPair`.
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

/// Builds and signs a real Monero `ClsagBulletproofPlus` RingCT transaction using
/// `monero-wallet v0.2.0` (`Scanner` + `OutputWithDecoys` + `SignableTransaction`).
#[wasm_bindgen]
pub fn sign_ringct_tx(request_json: &str) -> Result<String, JsValue> {
    let req: RingCtSignRequest = serde_json::from_str(request_json)
        .map_err(|e| JsValue::from_str(&format!("Invalid request JSON: {e}")))?;

    let net = parse_network(&req.network)?;
    let dest = MoneroAddress::from_str(net, req.destination.trim())
        .map_err(|e| JsValue::from_str(&format!("Invalid destination address: {e}")))?;

    let view_pair = build_view_pair(&req.spend_pub_hex, &req.view_key_hex)?;
    let mut spend_bytes = decode_32_hex("spend_key_hex", &req.spend_key_hex)?;
    let spend_scalar = Zeroizing::new(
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

    let mut rng = ChaCha20Rng::from_seed(rng_seed);
    rng_seed.zeroize();

    let raw_inputs: Vec<PreparedInputItem> = serde_json::from_str(&req.inputs_json)
        .map_err(|e| JsValue::from_str(&format!("Invalid inputs_json: {e}")))?;
    if raw_inputs.is_empty() {
        return Err(JsValue::from_str(
            "No spendable Monero inputs provided. Run Local Scanner first.",
        ));
    }

    // Prepare audited Scanner covering primary (#0) + subaddresses (#1..#20)
    let mut scanner = Scanner::new(view_pair.clone());
    for minor in 1..=20u32 {
        if let Some(sub) = SubaddressIndex::new(0, minor) {
            scanner.register_subaddress(sub);
        }
    }

    let mut inputs: Vec<OutputWithDecoys> = Vec::with_capacity(raw_inputs.len());
    for (idx, item) in raw_inputs.iter().enumerate() {
        let tx_bytes = hex::decode(item.raw_tx_hex.trim())
            .map_err(|_| JsValue::from_str(&format!("Invalid raw_tx_hex for input #{idx}.")))?;
        let tx = Transaction::<NotPruned>::read(&mut tx_bytes.as_slice())
            .map_err(|e| JsValue::from_str(&format!("Failed to parse source tx #{idx}: {e}")))?;
        let tx_hash = tx.hash();
        let pruned_tx: Transaction<Pruned> = Transaction::from(tx);

        let dummy_miner_tx = Transaction::V1 {
            prefix: TransactionPrefix {
                additional_timelock: Timelock::None,
                inputs: vec![Input::Gen(item.block_height)],
                outputs: Vec::new(),
                extra: Vec::new(),
            },
            signatures: Vec::new(),
        };
        let header = BlockHeader {
            hardfork_version: 16,
            hardfork_signal: 16,
            timestamp: 0,
            previous: [0u8; 32],
            nonce: 0,
        };
        let block = Block::new(header, dummy_miner_tx, vec![tx_hash])
            .ok_or_else(|| JsValue::from_str(&format!("Failed to build scan envelope #{idx}.")))?;
        let first_rct_index = item
            .global_output_index
            .saturating_sub(u64::try_from(item.output_index).unwrap_or(0));
        let scannable = ScannableBlock {
            block,
            transactions: vec![pruned_tx],
            output_index_for_first_ringct_output: Some(first_rct_index),
        };

        let scanned = scanner
            .scan(scannable)
            .map_err(|e| JsValue::from_str(&format!("Scanner failed on input #{idx}: {e:?}")))?
            .ignore_additional_timelock();
        let target_out_idx = u64::try_from(item.output_index).unwrap_or(u64::MAX);
        let wallet_output = scanned
            .into_iter()
            .find(|o| o.index_in_transaction() == target_out_idx)
            .ok_or_else(|| {
                JsValue::from_str(&format!(
                    "Output #{} in source tx was not owned by this wallet.",
                    item.output_index
                ))
            })?;

        let mut ring: Vec<(u64, [Point; 2])> = Vec::with_capacity(item.decoys.len());
        for d in &item.decoys {
            let key = decode_point_hex("decoy.key", &d.key)?;
            let mask = decode_point_hex("decoy.mask", &d.mask)?;
            ring.push((d.index, [key, mask]));
        }
        ring.sort_unstable_by_key(|entry| entry.0);
        if ring.len() < 2 {
            return Err(JsValue::from_str(&format!(
                "Insufficient decoy ring members for input #{idx} (got {}).",
                ring.len()
            )));
        }

        let real_pos = ring
            .iter()
            .position(|entry| entry.0 == item.global_output_index)
            .ok_or_else(|| {
                JsValue::from_str(&format!(
                    "Real output #{} missing from decoy ring for input #{idx}.",
                    item.global_output_index
                ))
            })?;
        let real_index_u8 = u8::try_from(real_pos)
            .map_err(|_| JsValue::from_str("Decoy ring size exceeds u8::MAX."))?;

        let mut offsets = Vec::with_capacity(ring.len());
        offsets.push(ring[0].0);
        for m in 1..ring.len() {
            let diff = ring[m].0.checked_sub(ring[m - 1].0).ok_or_else(|| {
                JsValue::from_str("Duplicate or unsorted decoy index in ring.")
            })?;
            if diff == 0 {
                return Err(JsValue::from_str("Duplicate decoy index in ring."));
            }
            offsets.push(diff);
        }

        let decoys = Decoys::new(
            offsets,
            real_index_u8,
            ring.into_iter().map(|entry| entry.1).collect(),
        )
        .ok_or_else(|| JsValue::from_str(&format!("Invalid decoy ring for input #{idx}.")))?;

        // WalletOutput layout: AbsoluteId (40B) | RelativeId (8B) | OutputData (104B) | Metadata
        let wo_bytes = Zeroizing::new(wallet_output.serialize());
        if wo_bytes.len() < 48 + 104 {
            return Err(JsValue::from_str("Unexpected serialized WalletOutput length."));
        }
        let mut owd_bytes = Zeroizing::new(Vec::with_capacity(104 + 128));
        owd_bytes.extend_from_slice(&wo_bytes[48..48 + 104]);
        decoys
            .write(&mut *owd_bytes)
            .map_err(|e| JsValue::from_str(&format!("Failed to serialize decoys: {e}")))?;

        let owd = OutputWithDecoys::read(&mut owd_bytes.as_slice()).map_err(|e| {
            JsValue::from_str(&format!("Failed to construct OutputWithDecoys #{idx}: {e}"))
        })?;

        inputs.push(owd);
    }

    let fee_rate = FeeRate::new(req.fee_per_byte, 10_000)
        .ok_or_else(|| JsValue::from_str("Invalid fee_per_byte."))?;

    let mut r_seed = Zeroizing::new([0u8; 32]);
    rng.fill_bytes(&mut *r_seed);

    let payments = vec![(dest, amount)];
    let change = Change::new(view_pair, None);
    let tx = SignableTransaction::new(
        RctType::ClsagBulletproofPlus,
        r_seed,
        inputs,
        payments,
        change,
        Vec::new(),
        fee_rate,
    )
    .map_err(|e| JsValue::from_str(&format!("Failed to build RingCT tx: {e:?}")))?;

    let signed = tx
        .sign(&mut rng, &spend_scalar)
        .map_err(|e| JsValue::from_str(&format!("Failed to sign RingCT tx: {e:?}")))?;
    let tx_hash = hex::encode(signed.hash());
    let serialized = signed.serialize();
    let fee_piconero = fee_rate
        .calculate_fee_from_weight(serialized.len() as u64)
        .to_string();
    let tx_as_hex = hex::encode(serialized);

    let resp = RingCtSignResponse {
        tx_as_hex,
        tx_hash,
        fee_piconero,
    };
    serde_json::to_string(&resp)
        .map_err(|e| JsValue::from_str(&format!("Failed to serialize response: {e}")))
}

/// Computes canonical Monero key images `I = x * H_p(P)` using audited `monero-wallet v0.2.0`
/// so the browser can check `is_key_image_spent` without ever exposing spend/view keys.
#[derive(Deserialize, Zeroize, ZeroizeOnDrop)]
pub struct KeyImageRequest {
    #[zeroize(skip)]
    pub spend_pub_hex: String,
    pub spend_key_hex: String,
    pub view_key_hex: String,
    #[zeroize(skip)]
    pub items: Vec<KeyImageInputItem>,
}

#[derive(Deserialize)]
pub struct KeyImageInputItem {
    pub raw_tx_hex: String,
    pub output_index: usize,
    #[serde(default)]
    pub global_output_index: u64,
    #[serde(default)]
    pub block_height: usize,
}

#[derive(Serialize)]
pub struct KeyImageResponse {
    pub key_images: Vec<String>,
}

fn scan_wallet_output(
    scanner: &mut Scanner,
    raw_tx_hex: &str,
    output_index: usize,
    global_output_index: u64,
    block_height: usize,
    label: &str,
) -> Result<monero_wallet::WalletOutput, JsValue> {
    let tx_bytes = hex::decode(raw_tx_hex.trim())
        .map_err(|_| JsValue::from_str(&format!("Invalid raw_tx_hex for {label}.")))?;
    let tx = Transaction::<NotPruned>::read(&mut tx_bytes.as_slice())
        .map_err(|e| JsValue::from_str(&format!("Failed to parse source tx for {label}: {e}")))?;
    let tx_hash = tx.hash();
    let pruned_tx: Transaction<Pruned> = Transaction::from(tx);

    let dummy_miner_tx = Transaction::V1 {
        prefix: TransactionPrefix {
            additional_timelock: Timelock::None,
            inputs: vec![Input::Gen(block_height)],
            outputs: Vec::new(),
            extra: Vec::new(),
        },
        signatures: Vec::new(),
    };
    let header = BlockHeader {
        hardfork_version: 16,
        hardfork_signal: 16,
        timestamp: 0,
        previous: [0u8; 32],
        nonce: 0,
    };
    let block = Block::new(header, dummy_miner_tx, vec![tx_hash])
        .ok_or_else(|| JsValue::from_str(&format!("Failed to build scan envelope for {label}.")))?;
    let first_rct_index = global_output_index
        .saturating_sub(u64::try_from(output_index).unwrap_or(0));
    let scannable = ScannableBlock {
        block,
        transactions: vec![pruned_tx],
        output_index_for_first_ringct_output: Some(first_rct_index),
    };

    let scanned = scanner
        .scan(scannable)
        .map_err(|e| JsValue::from_str(&format!("Scanner failed on {label}: {e:?}")))?
        .ignore_additional_timelock();
    let target_out_idx = u64::try_from(output_index).unwrap_or(u64::MAX);
    scanned
        .into_iter()
        .find(|o| o.index_in_transaction() == target_out_idx)
        .ok_or_else(|| {
            JsValue::from_str(&format!(
                "Output #{output_index} in source tx was not owned by this wallet."
            ))
        })
}

/// Computes hex-encoded 32-byte key images for one or more scanned outputs.
#[wasm_bindgen]
pub fn compute_key_images(request_json: &str) -> Result<String, JsValue> {
    let req: KeyImageRequest = serde_json::from_str(request_json)
        .map_err(|e| JsValue::from_str(&format!("Invalid key image request JSON: {e}")))?;
    let view_pair = build_view_pair(&req.spend_pub_hex, &req.view_key_hex)?;
    let mut spend_bytes = decode_32_hex("spend_key_hex", &req.spend_key_hex)?;
    let spend_scalar = Zeroizing::new(
        Scalar::read(&mut spend_bytes.as_slice())
            .map_err(|_| JsValue::from_str("Invalid private spend key scalar."))?,
    );
    spend_bytes.zeroize();

    let mut scanner = Scanner::new(view_pair);
    for minor in 1..=20u32 {
        if let Some(sub) = SubaddressIndex::new(0, minor) {
            scanner.register_subaddress(sub);
        }
    }

    let mut key_images = Vec::with_capacity(req.items.len());
    for (idx, item) in req.items.iter().enumerate() {
        let wo = scan_wallet_output(
            &mut scanner,
            &item.raw_tx_hex,
            item.output_index,
            item.global_output_index,
            item.block_height,
            &format!("output #{idx}"),
        )?;
        let spend_s: curve25519_dalek::Scalar = (*spend_scalar).into();
        let offset_s: curve25519_dalek::Scalar = wo.key_offset().into();
        let priv_key = Zeroizing::new(spend_s + offset_s);
        let hp: curve25519_dalek::EdwardsPoint =
            Point::biased_hash(wo.key().compress().to_bytes()).into();
        let ki = Point::from(*priv_key * hp).compress().to_bytes();
        key_images.push(hex::encode(ki));
    }

    let resp = KeyImageResponse { key_images };
    serde_json::to_string(&resp)
        .map_err(|e| JsValue::from_str(&format!("Failed to serialize key images: {e}")))
}

/// Health check exported to `src/chains/xmr/wasm-bridge.js`.
#[wasm_bindgen]
pub fn wasm_version() -> String {
    env!("CARGO_PKG_VERSION").to_string()
}
