//! v3 application codec: JSON control/text (tag 0), raw binary socket data
//! (tag 1), and raw-deflate compressed JSON (tag 2, negotiated per session).
//! Metadata is inside Noise. Tauri may still serialize binary as base64 at its
//! IPC boundary.
use crate::{
    messages::{Request, Response},
    Error, MAX_MESSAGE,
};
use flate2::{read::DeflateDecoder, write::DeflateEncoder, Compression};
use std::io::{Read, Write};

/// Minimum uncompressed JSON byte length before attempting deflate compression.
pub const COMPRESS_THRESHOLD: usize = 1024;
/// HTTP 101 WebSocket upgrade response header echoed by the Hub when deflate
/// compression (`?compress=1`) is negotiated for the session.
pub const COMPRESS_HEADER: &str = "x-offdesk-compress";

pub trait WireMessage: Send {
    fn key(&self) -> String;
    fn control(&self) -> bool;
    fn encode(self) -> Result<Vec<u8>, Error>;
    fn encode_with(self, _compress: bool) -> Result<Vec<u8>, Error>
    where
        Self: Sized,
    {
        self.encode()
    }
}
fn json(value: &impl serde::Serialize, compress: bool) -> Result<Vec<u8>, Error> {
    let mut raw = vec![0];
    serde_json::to_writer(&mut raw, value).map_err(|_| Error::InvalidMessage)?;
    let payload = &raw[1..];
    if !compress || payload.len() < COMPRESS_THRESHOLD {
        return Ok(raw);
    }
    let mut compressed = Vec::with_capacity(payload.len().min(4096) + 1);
    compressed.push(2);
    let mut encoder = DeflateEncoder::new(compressed, Compression::fast());
    if encoder.write_all(payload).is_ok() {
        if let Ok(compressed) = encoder.finish() {
            // Both `compressed` and `raw` include a 1-byte tag prefix, so this
            // compares compressed payload size < uncompressed JSON size.
            if compressed.len() < raw.len() {
                return Ok(compressed);
            }
        }
    }
    Ok(raw)
}
fn read_compressed_json<T: serde::de::DeserializeOwned>(bytes: &[u8]) -> Result<T, Error> {
    let decoder = DeflateDecoder::new(&bytes[1..]);
    let mut limited = decoder.take((MAX_MESSAGE + 1) as u64);
    let mut decompressed = Vec::new();
    limited
        .read_to_end(&mut decompressed)
        .map_err(|_| Error::InvalidMessage)?;
    if decompressed.len() > MAX_MESSAGE {
        return Err(Error::InvalidMessage);
    }
    serde_json::from_slice(&decompressed).map_err(|_| Error::InvalidMessage)
}
fn binary(id: String, mut data: Vec<u8>) -> Result<Vec<u8>, Error> {
    if id.is_empty() || id.len() > 64 {
        return Err(Error::InvalidMessage);
    }
    let mut header = vec![1, id.len() as u8];
    header.extend_from_slice(id.as_bytes());
    data.splice(..0, header);
    Ok(data)
}
fn read_binary(bytes: &[u8]) -> Result<(String, Vec<u8>), Error> {
    let n = *bytes.get(1).ok_or(Error::InvalidMessage)? as usize;
    if n == 0 || n > 64 || bytes.len() < n + 2 {
        return Err(Error::InvalidMessage);
    }
    let id = std::str::from_utf8(&bytes[2..n + 2])
        .map_err(|_| Error::InvalidMessage)?
        .to_owned();
    Ok((id, bytes[n + 2..].to_vec()))
}
impl WireMessage for Request {
    fn key(&self) -> String {
        match self {
            Self::Http { id, .. } => format!("http:{id}"),
            Self::Ping { .. } => "heartbeat".into(),
            Self::Open { id, .. }
            | Self::Text { id, .. }
            | Self::Binary { id, .. }
            | Self::Close { id } => format!("ws:{id}"),
        }
    }
    fn control(&self) -> bool {
        matches!(self, Self::Ping { .. })
    }
    fn encode(self) -> Result<Vec<u8>, Error> {
        self.encode_with(false)
    }
    fn encode_with(self, compress: bool) -> Result<Vec<u8>, Error> {
        match self {
            Self::Binary { id, data } => binary(id, data),
            other => json(&other, compress),
        }
    }
}
impl WireMessage for Response {
    fn key(&self) -> String {
        self.id().to_owned()
    }
    fn control(&self) -> bool {
        matches!(
            self,
            Self::Pong { .. } | Self::Error { .. } | Self::Closed { .. }
        )
    }
    fn encode(self) -> Result<Vec<u8>, Error> {
        self.encode_with(false)
    }
    fn encode_with(self, compress: bool) -> Result<Vec<u8>, Error> {
        match self {
            Self::Binary { id, data } => binary(id, data),
            other => json(&other, compress),
        }
    }
}
pub fn request(bytes: &[u8]) -> Result<Request, Error> {
    match bytes.first() {
        Some(0) => serde_json::from_slice(&bytes[1..]).map_err(|_| Error::InvalidMessage),
        Some(1) => {
            let (id, data) = read_binary(bytes)?;
            Ok(Request::Binary { id, data })
        }
        Some(2) => read_compressed_json(bytes),
        _ => Err(Error::InvalidMessage),
    }
}
pub fn response(bytes: &[u8]) -> Result<Response, Error> {
    match bytes.first() {
        Some(0) => serde_json::from_slice(&bytes[1..]).map_err(|_| Error::InvalidMessage),
        Some(1) => {
            let (id, data) = read_binary(bytes)?;
            Ok(Response::Binary { id, data })
        }
        Some(2) => read_compressed_json(bytes),
        _ => Err(Error::InvalidMessage),
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn binary_payloads_do_not_grow_by_base64_on_the_network() {
        let data = vec![255; 1024 * 1024];
        let bytes = Request::Binary {
            id: "terminal".into(),
            data: data.clone(),
        }
        .encode()
        .unwrap();
        assert_eq!(bytes.len(), data.len() + 2 + "terminal".len());
        match request(&bytes).unwrap() {
            Request::Binary { id, data: decoded } => {
                assert_eq!(id, "terminal");
                assert_eq!(decoded, data);
            }
            _ => panic!("binary"),
        }
        let bytes = Response::Binary {
            id: "terminal".into(),
            data: data.clone(),
        }
        .encode()
        .unwrap();
        match response(&bytes).unwrap() {
            Response::Binary { data: decoded, .. } => assert_eq!(decoded, data),
            _ => panic!("binary"),
        }
    }
    #[test]
    fn native_ipc_remains_compatible_and_invalid_network_headers_are_rejected() {
        let value = Response::Binary {
            id: "a".into(),
            data: vec![0, 255],
        };
        let json = serde_json::to_value(value).unwrap();
        assert_eq!(json["data"], "AP8=");
        for bytes in [&[][..], &[9], &[1], &[1, 65], &[1, 1, 255], &[2], &[2, 0xff, 0xff]] {
            assert!(response(bytes).is_err());
        }
        let request = Request::Text {
            id: "a".into(),
            data: "Enter".into(),
        };
        let bytes = request.encode().unwrap();
        assert!(
            matches!(super::request(&bytes).unwrap(), Request::Text { data, .. } if data == "Enter")
        );
    }

    fn realistic_json_body(entries: usize) -> String {
        let items: Vec<serde_json::Value> = (0..entries)
            .map(|i| {
                serde_json::json!({
                    "id": format!("term-{i:04}"),
                    "machine_id": "macbook-pro-workstation-01",
                    "title": format!("cargo test --workspace (pane {i})"),
                    "cwd": "/Users/developer/projects/offdesk/crates/secure",
                    "status": "running",
                    "cols": 160,
                    "rows": 48,
                    "created_at": 1735000000000i64 + i as i64 * 1000,
                    "tags": ["rust", "performance", "noise-tunnel"],
                })
            })
            .collect();
        serde_json::to_string(&items).unwrap()
    }

    #[test]
    fn large_realistic_json_compresses_with_tag_2_and_round_trips() {
        let body = realistic_json_body(64);
        assert!(body.len() >= COMPRESS_THRESHOLD);

        let resp = Response::Http {
            id: "req-1".into(),
            status: 200,
            body: body.clone(),
        };
        let raw = resp.clone().encode_with(false).unwrap();
        let compressed = resp.encode_with(true).unwrap();

        assert_eq!(raw[0], 0);
        assert_eq!(compressed[0], 2);
        let ratio = raw.len() as f64 / compressed.len() as f64;
        eprintln!(
            "wire::response realistic JSON: raw={}B compressed={}B ratio={ratio:.2}x",
            raw.len(),
            compressed.len()
        );
        assert!(
            ratio >= 5.0,
            "expected >= 5x compression ratio, got {ratio:.2}x (raw={}, compressed={})",
            raw.len(),
            compressed.len()
        );
        match response(&compressed).unwrap() {
            Response::Http {
                id,
                status,
                body: decoded,
            } => {
                assert_eq!(id, "req-1");
                assert_eq!(status, 200);
                assert_eq!(decoded, body);
            }
            _ => panic!("expected Http response"),
        }

        // Also verify Request direction with tag 2.
        let req_raw = Request::Http {
            id: "req-2".into(),
            method: "POST".into(),
            path: "/api/bulk".into(),
            body: Some(body.clone()),
        }
        .encode_with(false)
        .unwrap();
        let req_compressed = Request::Http {
            id: "req-2".into(),
            method: "POST".into(),
            path: "/api/bulk".into(),
            body: Some(body.clone()),
        }
        .encode_with(true)
        .unwrap();
        assert_eq!(req_raw[0], 0);
        assert_eq!(req_compressed[0], 2);
        let req_ratio = req_raw.len() as f64 / req_compressed.len() as f64;
        assert!(req_ratio >= 5.0, "expected >= 5x ratio, got {req_ratio:.2}x");
        match request(&req_compressed).unwrap() {
            Request::Http {
                id,
                method,
                path,
                body: decoded,
            } => {
                assert_eq!(id, "req-2");
                assert_eq!(method, "POST");
                assert_eq!(path, "/api/bulk");
                assert_eq!(decoded.as_deref(), Some(body.as_str()));
            }
            _ => panic!("expected Http request"),
        }
    }

    #[test]
    fn small_json_and_incompressible_payloads_stay_tag_0() {
        // Small JSON (< 1 KiB) stays tag 0 even with compression enabled.
        let small = Response::Http {
            id: "small".into(),
            status: 200,
            body: "ok".into(),
        }
        .encode_with(true)
        .unwrap();
        assert_eq!(small[0], 0);
        assert!(matches!(
            response(&small).unwrap(),
            Response::Http { body, .. } if body == "ok"
        ));

        // High-entropy UTF-8 payload >= 1 KiB that deflate cannot shrink falls back to tag 0.
        // Sample all 1-, 2-, 3-, and 4-byte UTF-8 classes proportionally to their distinct lead-byte
        // counts (93 ASCII, 30 two-byte, 16 three-byte, 4 four-byte) so ~207 distinct byte values
        // appear nearly uniformly (~7.7 bits/byte). Neither stored, fixed-Huffman, nor dynamic-Huffman
        // deflate blocks can shrink ~1024 bytes of 7.7 bits/byte data, forcing fallback to tag 0.
        let mut state: u64 = 0x9e37_79b9_7f4a_7c15;
        let mut next_u64 = || {
            state ^= state << 13;
            state ^= state >> 7;
            state ^= state << 17;
            state
        };
        let mut high_entropy = String::with_capacity(1050);
        while high_entropy.len() < COMPRESS_THRESHOLD {
            let r = next_u64();
            let pick = r % 143;
            let ch = if pick < 93 {
                // Printable ASCII excluding '"' (34) and '\\' (92)
                let mut c = (32 + ((r >> 8) % 95)) as u8;
                if c == b'"' || c == b'\\' {
                    c = b'~';
                }
                c as char
            } else if pick < 123 {
                // 2-byte UTF-8: U+0080..=U+07FF (30 lead bytes 0xC2..=0xDF)
                let cp = 0x0080 + ((r >> 8) as u32 % (0x07FF - 0x0080 + 1));
                char::from_u32(cp).unwrap()
            } else if pick < 139 {
                // 3-byte UTF-8: U+0800..=U+D7FF (lead bytes 0xE0..=0xED)
                let cp = 0x0800 + ((r >> 8) as u32 % (0xD7FF - 0x0800 + 1));
                char::from_u32(cp).unwrap()
            } else {
                // 4-byte UTF-8: U+10000..=U+10FFFF (lead bytes 0xF0..=0xF4)
                let cp = 0x10000 + ((r >> 8) as u32 % (0x10FFFF - 0x10000 + 1));
                char::from_u32(cp).unwrap()
            };
            high_entropy.push(ch);
        }
        assert!(high_entropy.len() >= COMPRESS_THRESHOLD);
        let encoded = Response::Text {
            id: "r".into(),
            data: high_entropy.clone(),
        }
        .encode_with(true)
        .unwrap();
        assert_eq!(
            encoded[0], 0,
            "incompressible payload should fall back to tag 0"
        );
        assert!(matches!(
            response(&encoded).unwrap(),
            Response::Text { data, .. } if data == high_entropy
        ));
    }

    #[test]
    fn compression_disabled_always_emits_tag_0() {
        let body = realistic_json_body(64);
        let resp_bytes = Response::Http {
            id: "legacy-resp".into(),
            status: 200,
            body: body.clone(),
        }
        .encode_with(false)
        .unwrap();
        assert_eq!(resp_bytes[0], 0);
        assert!(matches!(
            response(&resp_bytes).unwrap(),
            Response::Http { body: decoded, .. } if decoded == body
        ));

        let req_bytes = Request::Text {
            id: "legacy-req".into(),
            data: body.clone(),
        }
        .encode()
        .unwrap();
        assert_eq!(req_bytes[0], 0);
        assert!(matches!(
            request(&req_bytes).unwrap(),
            Request::Text { data, .. } if data == body
        ));
    }

    #[test]
    fn oversized_zip_bomb_payload_is_rejected_with_invalid_message() {
        // Compress (MAX_MESSAGE + 64 KiB) of zeros into a tiny deflate payload (~33 KiB).
        let mut bomb = vec![2];
        let mut encoder = DeflateEncoder::new(&mut bomb, Compression::best());
        let chunk = vec![0u8; 64 * 1024];
        let chunks = (MAX_MESSAGE / chunk.len()) + 1;
        for _ in 0..chunks {
            encoder.write_all(&chunk).unwrap();
        }
        encoder.finish().unwrap();
        assert!(
            bomb.len() < 64 * 1024,
            "zip bomb fixture should be small on the wire, got {} bytes",
            bomb.len()
        );

        assert!(matches!(request(&bomb), Err(Error::InvalidMessage)));
        assert!(matches!(response(&bomb), Err(Error::InvalidMessage)));
    }
}
