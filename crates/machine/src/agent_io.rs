//! Shared stdio & process-group utilities for structured agent drivers
//! (`acp.rs`, `claude_stream_json.rs`, `codex_app_server.rs`).
//!
//! Provides:
//! - Bounded NDJSON stdout reading (`MAX_NDJSON_LINE_BYTES`) so a malformed or
//!   unterminated line cannot OOM `offdesk-node`.
//! - Rolling tail `StderrRingBuffer` (`STDERR_TAIL_CAP`) so crash diagnostics
//!   at EOF are always preserved instead of losing the tail after the first 4 KiB.
//! - Unix process-group isolation (`process_group(0)`) and group signaling
//!   (`SIGINT` / `SIGKILL` to `-pgid`) so grandchild shell commands never orphan
//!   or hold stdout/stderr pipes open after cancellation or teardown.

use std::collections::VecDeque;
use std::sync::{Arc, Mutex};

use tokio::io::{AsyncBufRead, AsyncBufReadExt};
use tokio::process::{Child, Command};

/// Maximum bytes read for a single stdout NDJSON line (16 MiB).
/// Any line exceeding this cap is drained to the next `\n` and skipped with a
/// warning rather than growing unboundedly in memory.
pub const MAX_NDJSON_LINE_BYTES: usize = 16 * 1024 * 1024;

/// Rolling stderr tail capacity kept per child process (8 KiB).
pub const STDERR_TAIL_CAP: usize = 8 * 1024;

/// Thread-safe rolling byte tail buffer for child `stderr`.
#[derive(Clone, Debug)]
pub struct StderrRingBuffer {
    inner: Arc<Mutex<VecDeque<u8>>>,
    cap: usize,
}

impl Default for StderrRingBuffer {
    fn default() -> Self {
        Self::with_capacity(STDERR_TAIL_CAP)
    }
}

impl StderrRingBuffer {
    pub fn with_capacity(cap: usize) -> Self {
        Self {
            inner: Arc::new(Mutex::new(VecDeque::with_capacity(cap.min(16 * 1024)))),
            cap: cap.max(1),
        }
    }

    pub fn push_line(&self, line: &str) {
        let Ok(mut buf) = self.inner.lock() else {
            return;
        };
        if !buf.is_empty() {
            Self::push_bytes_locked(&mut buf, self.cap, b"\n");
        }
        Self::push_bytes_locked(&mut buf, self.cap, line.as_bytes());
    }

    fn push_bytes_locked(buf: &mut VecDeque<u8>, cap: usize, bytes: &[u8]) {
        if bytes.len() >= cap {
            buf.clear();
            let tail = &bytes[bytes.len() - cap..];
            buf.extend(tail.iter().copied());
            return;
        }
        let overflow = (buf.len() + bytes.len()).saturating_sub(cap);
        if overflow > 0 {
            buf.drain(..overflow);
        }
        buf.extend(bytes.iter().copied());
    }

    /// Snapshot the rolling tail as a trimmed UTF-8 string, skipping any partial
    /// leading multi-byte UTF-8 sequence if the head was evicted mid-codepoint.
    pub fn snapshot(&self) -> String {
        let Ok(buf) = self.inner.lock() else {
            return String::new();
        };
        if buf.is_empty() {
            return String::new();
        }
        let bytes: Vec<u8> = buf.iter().copied().collect();
        // Skip up to 3 leading UTF-8 continuation bytes (`10xx_xxxx`) if we truncated
        // inside a multi-byte character.
        let mut start = 0;
        while start < bytes.len() && start < 4 && (bytes[start] & 0b1100_0000) == 0b1000_0000 {
            start += 1;
        }
        String::from_utf8_lossy(&bytes[start..]).trim().to_string()
    }
}

/// Outcome of reading one bounded NDJSON line from a child's `stdout`.
pub enum BoundedLine {
    Line(String),
    /// A line exceeded `max_bytes`; its remaining bytes up to `\n` were drained.
    Oversized { dropped_bytes: usize },
    Eof,
}

/// Read one `\n`-terminated line up to `max_bytes`.
///
/// Unlike `AsyncBufReadExt::lines()`, this never allocates unbounded memory if
/// a child emits a giant base64 blob or garbled binary stream without newlines.
pub async fn read_bounded_ndjson_line<R: AsyncBufRead + Unpin>(
    reader: &mut R,
    max_bytes: usize,
) -> std::io::Result<BoundedLine> {
    let mut line = Vec::new();
    let mut oversized = false;
    let mut dropped_bytes = 0usize;

    loop {
        let available = reader.fill_buf().await?;
        if available.is_empty() {
            if oversized {
                return Ok(BoundedLine::Oversized { dropped_bytes });
            }
            if line.is_empty() {
                return Ok(BoundedLine::Eof);
            }
            if line.last() == Some(&b'\r') {
                line.pop();
            }
            return Ok(BoundedLine::Line(
                String::from_utf8_lossy(&line).into_owned(),
            ));
        }

        if let Some(nl_pos) = available.iter().position(|&b| b == b'\n') {
            let chunk = &available[..nl_pos];
            if oversized {
                dropped_bytes += chunk.len() + 1;
                reader.consume(nl_pos + 1);
                return Ok(BoundedLine::Oversized { dropped_bytes });
            }
            if line.len() + chunk.len() > max_bytes {
                dropped_bytes = line.len() + chunk.len() + 1;
                line.clear();
                reader.consume(nl_pos + 1);
                return Ok(BoundedLine::Oversized { dropped_bytes });
            }
            line.extend_from_slice(chunk);
            reader.consume(nl_pos + 1);
            if line.last() == Some(&b'\r') {
                line.pop();
            }
            return Ok(BoundedLine::Line(
                String::from_utf8_lossy(&line).into_owned(),
            ));
        }

        let len = available.len();
        if oversized {
            dropped_bytes += len;
        } else if line.len() + len > max_bytes {
            oversized = true;
            dropped_bytes = line.len() + len;
            line.clear();
        } else {
            line.extend_from_slice(available);
        }
        reader.consume(len);
    }
}

/// Place the spawned child in its own process group (on Unix) so signals and
/// cleanup reach grandchildren without affecting `offdesk-node`.
pub fn configure_process_group(cmd: &mut Command) {
    #[cfg(unix)]
    {
        cmd.process_group(0);
    }
    #[cfg(not(unix))]
    {
        let _ = cmd;
    }
}

/// Send `SIGINT` to the child's process group (on Unix).
#[cfg(unix)]
pub fn send_sigint_group(child: &Child) {
    if let Some(pid) = child.id() {
        let pgid = pid as libc::pid_t;
        unsafe {
            if libc::kill(-pgid, libc::SIGINT) != 0 {
                libc::kill(pgid, libc::SIGINT);
            }
        }
    }
}

#[cfg(not(unix))]
pub fn send_sigint_group(_child: &Child) {}

/// Force-terminate the child's entire process group (on Unix) and reap/kill the
/// direct child handle.
pub async fn kill_process_group(child: &mut Child) {
    #[cfg(unix)]
    if let Some(pid) = child.id() {
        let pgid = pid as libc::pid_t;
        unsafe {
            let _ = libc::kill(-pgid, libc::SIGKILL);
        }
    }
    let _ = child.kill().await;
}

#[cfg(test)]
mod tests {
    use super::*;
    use tokio::io::BufReader;

    #[test]
    fn stderr_ring_buffer_keeps_rolling_tail() {
        let ring = StderrRingBuffer::with_capacity(20);
        ring.push_line("first-line-12345");
        ring.push_line("second-line-67890");
        ring.push_line("final-crash");
        let snap = ring.snapshot();
        assert!(snap.ends_with("final-crash"), "got: {snap:?}");
        assert!(!snap.contains("first-line"), "head should be evicted: {snap:?}");
        assert!(snap.len() <= 20);
    }

    #[test]
    fn stderr_ring_buffer_handles_multibyte_truncation() {
        let ring = StderrRingBuffer::with_capacity(10);
        ring.push_line("你好世界abc");
        let snap = ring.snapshot();
        assert!(snap.ends_with("abc"));
        assert!(std::str::from_utf8(snap.as_bytes()).is_ok());
    }

    #[tokio::test]
    async fn bounded_ndjson_reader_skips_oversized_lines_and_continues() {
        let data = b"{\"ok\":1}\nxxxxxxxxxxxxxxxxxxxxxxxxxx\n{\"ok\":2}\r\n";
        let mut reader = BufReader::new(&data[..]);

        match read_bounded_ndjson_line(&mut reader, 16).await.unwrap() {
            BoundedLine::Line(s) => assert_eq!(s, "{\"ok\":1}"),
            _ => panic!("expected first line"),
        }
        match read_bounded_ndjson_line(&mut reader, 16).await.unwrap() {
            BoundedLine::Oversized { dropped_bytes } => assert!(dropped_bytes > 16),
            _ => panic!("expected oversized line"),
        }
        match read_bounded_ndjson_line(&mut reader, 16).await.unwrap() {
            BoundedLine::Line(s) => assert_eq!(s, "{\"ok\":2}"),
            _ => panic!("expected third line"),
        }
        assert!(matches!(
            read_bounded_ndjson_line(&mut reader, 16).await.unwrap(),
            BoundedLine::Eof
        ));
    }
}
