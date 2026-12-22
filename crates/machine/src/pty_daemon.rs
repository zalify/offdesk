//! Pure-Rust persistent PTY daemon (`offdesk-node pty-daemon`) — experimental
//! drop-in replacement for `tmux` enabled via `OFFDESK_PTY_BACKEND=native`.
//!
//! Architecture:
//! - Runs as an independent `setsid` background process listening on a Unix
//!   domain socket (`~/.offdesk/pty-daemon.sock`, overridable with
//!   `OFFDESK_PTY_DAEMON_SOCK`). Because it lives in its own session and
//!   `offdesk-node.service` uses `KillMode=process`, restarting or upgrading
//!   `offdesk-node` never kills running shells or coding agents.
//! - Each session owns one real OS PTY (`portable-pty`) and an in-memory
//!   `vt100::Parser` (10,000 lines of scrollback).
//! - Live PTY bytes stream straight through to attached clients with zero
//!   double-VT transcoding (preserving truecolor, OSC 52, DEC 2026 sync output,
//!   Kitty keyboard protocol, and wide Unicode).
//! - Attaching to a session emits `screen.state_formatted()` from memory in
//!   < 1 ms (zero `fork`/`exec`), then streams live output.
//! - Screen capture (`CaptureScreen`) reads `screen.contents()` from memory in
//!   microseconds (zero `tmux capture-pane` subprocesses).

#[cfg(any(unix, windows))]
mod unix_impl {
    use alacritty_terminal::event::{Event as AlacEvent, EventListener};
    use alacritty_terminal::grid::Dimensions;
    use alacritty_terminal::index::{Column, Line};
    use alacritty_terminal::term::cell::Flags as CellFlags;
    use alacritty_terminal::term::{Config as AlacConfig, Term, TermMode};
    use alacritty_terminal::vte::ansi::{self, Color as AnsiColor, NamedColor, Rgb};
    use base64::Engine as _;
    use bytes::Bytes;
    use portable_pty::{native_pty_system, Child, CommandBuilder, MasterPty, PtySize};
    use serde::{Deserialize, Serialize};
    use std::collections::HashMap;
    use std::io::{Read, Write};
    // Windows 10 1803+ has AF_UNIX sockets too: the daemon speaks the same
    // protocol over a socket file in the user's profile on every platform.
    #[cfg(unix)]
    use std::os::unix::net::{UnixListener, UnixStream};
    #[cfg(unix)]
    use std::os::unix::process::CommandExt;
    #[cfg(windows)]
    use uds_windows::{UnixListener, UnixStream};
    use std::path::{Path, PathBuf};
    use std::process::Stdio;
    use std::sync::atomic::{AtomicBool, AtomicI64, AtomicU16, AtomicU64, Ordering};
    use std::sync::{mpsc as std_mpsc, Arc, Mutex};
    use std::time::{Duration, SystemTime, UNIX_EPOCH};

    const SCROLLBACK_LEN: usize = 10_000;
    const SUBSCRIBER_QUEUE_CAP: usize = 256;

    // Raw binary frame tags for an upgraded Attach stream.
    const TAG_OUTPUT: u8 = 1;
    const TAG_DIED: u8 = 2;
    const TAG_COMPOSER_ACK: u8 = 3;

    const CMD_INPUT: u8 = 1;
    const CMD_RESIZE: u8 = 2;
    const CMD_REFRESH: u8 = 3;
    const CMD_COMPOSER: u8 = 4;

    #[derive(Debug, Clone, Serialize, Deserialize)]
    pub struct DaemonSessionSnapshot {
        pub id: String,
        pub pid: Option<u32>,
        pub title: String,
        pub cwd: String,
        pub current_command: Option<String>,
        pub cols: u16,
        pub rows: u16,
        pub activity_ms: i64,
        /// Unix ms updated strictly when actual PTY output bytes are read.
        /// Defaults to 0 when talking to an older `pty-daemon` binary.
        #[serde(default)]
        pub last_output_at: i64,
        /// Live attached client count (`None` on older `pty-daemon` binaries).
        #[serde(default)]
        pub subscriber_count: Option<u32>,
    }

    impl DaemonSessionSnapshot {
        /// Last PTY output timestamp, falling back to `activity_ms` when
        /// connected to an older `pty-daemon` that does not report `last_output_at`.
        pub fn effective_last_output_at(&self) -> i64 {
            if self.last_output_at > 0 {
                self.last_output_at
            } else {
                self.activity_ms
            }
        }
    }

    #[derive(Debug, Serialize, Deserialize)]
    #[serde(tag = "op", rename_all = "snake_case")]
    enum DaemonRequest {
        Ping,
        CreateSession {
            id: String,
            cwd: String,
            cols: u16,
            rows: u16,
            shell: String,
            env: Vec<(String, String)>,
        },
        DestroySession {
            id: String,
        },
        DestroySessionGraceful {
            id: String,
            timeout_ms: u64,
        },
        WriteInput {
            id: String,
            data_b64: String,
        },
        Resize {
            id: String,
            cols: u16,
            rows: u16,
        },
        ListSessions,
        CaptureScreen {
            id: String,
        },
        Attach {
            id: String,
            cols: u16,
            rows: u16,
        },
    }

    #[derive(Debug, Serialize, Deserialize)]
    #[serde(tag = "status", rename_all = "snake_case")]
    enum DaemonResponse {
        Pong { pid: u32 },
        Ok,
        Err { message: String },
        Sessions { sessions: Vec<DaemonSessionSnapshot> },
        Screen { contents: Option<String> },
        Attached,
    }

    fn now_ms() -> i64 {
        SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .map(|d| d.as_millis() as i64)
            .unwrap_or_default()
    }

    /// Intercept standard terminal queries (DSR `ESC[6n`/`ESC[5n`, DA1
    /// `ESC[c`/`ESC[0c`, DA2 `ESC[>c`/`ESC[>0c`) and answer them locally in
    /// sub-millisecond time using the daemon's authoritative `vt100` cursor
    /// state — just like `tmux` does. Stripping the queries from the bytes
    /// forwarded to attached clients prevents duplicate replies and eliminates
    /// startup stalls in shells like `fish` and TUIs over high-RTT links or
    /// fresh split panes.
    /// Parse SGR mouse sequences (`ESC [ < Cb ; Cx ; Cy M/m`) from client input
    /// when the foreground app has NOT enabled mouse tracking. Returns
    /// `(remaining_non_mouse_bytes, wheel_line_delta)` where positive delta
    /// means scroll UP into history and negative delta means scroll DOWN toward live.
    fn extract_sgr_mouse_for_scrollback(input: &[u8]) -> (Vec<u8>, isize) {
        let mut passthrough = Vec::with_capacity(input.len());
        let mut wheel_delta: isize = 0;
        let mut i = 0;
        while i < input.len() {
            if i + 3 < input.len()
                && input[i] == 0x1b
                && input[i + 1] == b'['
                && input[i + 2] == b'<'
            {
                let mut end = i + 3;
                while end < input.len()
                    && (input[end].is_ascii_digit() || input[end] == b';')
                {
                    end += 1;
                }
                if end < input.len() && (input[end] == b'M' || input[end] == b'm') {
                    let params = std::str::from_utf8(&input[i + 3..end]).unwrap_or("");
                    if let Some(btn_str) = params.split(';').next() {
                        if let Ok(btn) = btn_str.parse::<u16>() {
                            // Strip modifier bits (Shift=4, Meta=8, Ctrl=16); wheel is 64 (up) / 65 (down).
                            let base = btn & !0x1c;
                            if input[end] == b'M' {
                                if base == 64 {
                                    wheel_delta += 3;
                                } else if base == 65 {
                                    wheel_delta -= 3;
                                }
                            }
                        }
                    }
                    i = end + 1;
                    continue;
                }
            }
            passthrough.push(input[i]);
            i += 1;
        }
        (passthrough, wheel_delta)
    }

    fn intercept_terminal_queries(output: &[u8], cursor: (u16, u16)) -> (Vec<u8>, Option<Vec<u8>>) {
        let mut forward = Vec::with_capacity(output.len());
        let mut reply = Vec::new();
        let mut i = 0;
        while i < output.len() {
            if i + 2 < output.len() && output[i] == 0x1b && output[i + 1] == b'[' {
                let rest = &output[i + 2..];
                if rest.starts_with(b"6n") {
                    let row = cursor.0.saturating_add(1);
                    let col = cursor.1.saturating_add(1);
                    reply.extend_from_slice(format!("\x1b[{row};{col}R").as_bytes());
                    i += 4;
                    continue;
                }
                if rest.starts_with(b"5n") {
                    reply.extend_from_slice(b"\x1b[0n");
                    i += 4;
                    continue;
                }
                if rest.starts_with(b"c") {
                    reply.extend_from_slice(b"\x1b[?62;22c");
                    i += 3;
                    continue;
                }
                if rest.starts_with(b"0c") {
                    reply.extend_from_slice(b"\x1b[?62;22c");
                    i += 4;
                    continue;
                }
                if rest.starts_with(b">c") {
                    reply.extend_from_slice(b"\x1b[>0;276;0c");
                    i += 4;
                    continue;
                }
                if rest.starts_with(b">0c") {
                    reply.extend_from_slice(b"\x1b[>0;276;0c");
                    i += 5;
                    continue;
                }
            }
            forward.push(output[i]);
            i += 1;
        }
        (forward, (!reply.is_empty()).then_some(reply))
    }

    pub fn default_socket_path() -> PathBuf {
        if let Ok(path) = std::env::var("OFFDESK_PTY_DAEMON_SOCK") {
            if !path.trim().is_empty() {
                return PathBuf::from(path);
            }
        }
        let home = dirs::home_dir().unwrap_or_else(|| PathBuf::from("/tmp"));
        home.join(".offdesk").join("pty-daemon.sock")
    }

    fn write_json_frame<W: Write, T: Serialize>(w: &mut W, msg: &T) -> std::io::Result<()> {
        let payload = serde_json::to_vec(msg)
            .map_err(|e| std::io::Error::new(std::io::ErrorKind::InvalidData, e))?;
        let len = payload.len() as u32;
        w.write_all(&len.to_be_bytes())?;
        w.write_all(&payload)?;
        w.flush()
    }

    fn read_json_frame<R: Read, T: for<'de> Deserialize<'de>>(r: &mut R) -> std::io::Result<T> {
        let mut len_buf = [0u8; 4];
        r.read_exact(&mut len_buf)?;
        let len = u32::from_be_bytes(len_buf) as usize;
        if len > 32 * 1024 * 1024 {
            return Err(std::io::Error::new(
                std::io::ErrorKind::InvalidData,
                "frame too large",
            ));
        }
        let mut buf = vec![0u8; len];
        r.read_exact(&mut buf)?;
        serde_json::from_slice(&buf)
            .map_err(|e| std::io::Error::new(std::io::ErrorKind::InvalidData, e))
    }

    fn write_bin_frame<W: Write>(w: &mut W, tag: u8, payload: &[u8]) -> std::io::Result<()> {
        let mut header = [0u8; 5];
        header[0] = tag;
        header[1..5].copy_from_slice(&(payload.len() as u32).to_be_bytes());
        w.write_all(&header)?;
        if !payload.is_empty() {
            w.write_all(payload)?;
        }
        w.flush()
    }

    fn read_bin_frame<R: Read>(r: &mut R) -> std::io::Result<(u8, Vec<u8>)> {
        let mut header = [0u8; 5];
        r.read_exact(&mut header)?;
        let tag = header[0];
        let len = u32::from_be_bytes([header[1], header[2], header[3], header[4]]) as usize;
        if len > 32 * 1024 * 1024 {
            return Err(std::io::Error::new(
                std::io::ErrorKind::InvalidData,
                "binary frame too large",
            ));
        }
        let mut buf = vec![0u8; len];
        if len > 0 {
            r.read_exact(&mut buf)?;
        }
        Ok((tag, buf))
    }

    #[derive(Clone, Default)]
    struct DaemonEventSink {
        title: Arc<Mutex<String>>,
    }

    impl EventListener for DaemonEventSink {
        fn send_event(&self, event: AlacEvent) {
            match event {
                AlacEvent::Title(t) => {
                    if let Ok(mut guard) = self.title.lock() {
                        *guard = t;
                    }
                }
                AlacEvent::ResetTitle => {
                    if let Ok(mut guard) = self.title.lock() {
                        guard.clear();
                    }
                }
                _ => {}
            }
        }
    }

    struct DaemonDimensions {
        cols: usize,
        rows: usize,
    }

    impl Dimensions for DaemonDimensions {
        fn total_lines(&self) -> usize {
            self.rows
        }
        fn screen_lines(&self) -> usize {
            self.rows
        }
        fn columns(&self) -> usize {
            self.cols
        }
    }

    /// Production VT100/xterm emulator backed by `alacritty_terminal` (10,000-line
    /// scrollback that properly preserves lines scrolled out under DECSTBM scroll
    /// regions and accurately tracks CJK wide characters and 24-bit color).
    /// The one-column character to show for a grid cell. alacritty keeps a
    /// literal tab in the blank cell a tab started from; the cells it skipped
    /// follow as blanks of their own, so replaying that tab would advance twice.
    fn cell_char(c: char) -> char {
        match c {
            '\0' | '\t' => ' ',
            c => c,
        }
    }

    /// Blank the tabs in a screen snapshot frame. A pty daemon outlives node
    /// upgrades, so one built before `cell_char` still replays raw tabs: a
    /// full-width bottom row then wraps and scrolls the client one row off from
    /// the daemon. Each tab stands for one cell. Live output is left alone.
    fn blank_snapshot_tabs(frame: &mut [u8]) {
        const SYNC_BEGIN: &[u8] = b"\x1b[?2026h";
        const SYNC_END: &[u8] = b"\x1b[?2026l";
        const RESET: &[u8] = b"\x1b[0m\x1b[r";
        let Some(body) = frame.strip_prefix(SYNC_BEGIN) else {
            return;
        };
        let body = body
            .strip_prefix(b"\x1b[?1049l")
            .or_else(|| body.strip_prefix(b"\x1b[?1049h"))
            .unwrap_or(body);
        let Some(body) = body.strip_prefix(RESET) else {
            return;
        };
        let body = body.strip_prefix(b"\x1b[3J").unwrap_or(body);
        if !body.starts_with(b"\x1b[2J\x1b[H") {
            return;
        }
        let end = frame
            .windows(SYNC_END.len())
            .position(|w| w == SYNC_END)
            .unwrap_or(frame.len());
        for byte in &mut frame[..end] {
            if *byte == b'\t' {
                *byte = b' ';
            }
        }
    }

    struct DaemonTerm {
        term: Term<DaemonEventSink>,
        processor: ansi::Processor,
        sink: DaemonEventSink,
        cols: u16,
        rows: u16,
    }

    impl DaemonTerm {
        fn new(rows: u16, cols: u16, scrollback_len: usize) -> Self {
            let cols = cols.max(2);
            let rows = rows.max(2);
            let sink = DaemonEventSink::default();
            let config = AlacConfig {
                scrolling_history: scrollback_len,
                ..AlacConfig::default()
            };
            let dims = DaemonDimensions {
                cols: cols as usize,
                rows: rows as usize,
            };
            let term = Term::new(config, &dims, sink.clone());
            Self {
                term,
                processor: ansi::Processor::new(),
                sink,
                cols,
                rows,
            }
        }

        fn process(&mut self, bytes: &[u8]) {
            self.processor.advance(&mut self.term, bytes);
        }

        fn set_size(&mut self, rows: u16, cols: u16) {
            let cols = cols.max(2);
            let rows = rows.max(2);
            if self.cols == cols && self.rows == rows {
                return;
            }
            self.cols = cols;
            self.rows = rows;
            self.term.resize(DaemonDimensions {
                cols: cols as usize,
                rows: rows as usize,
            });
        }

        fn title(&self) -> String {
            self.sink
                .title
                .lock()
                .map(|g| g.clone())
                .unwrap_or_default()
        }

        fn cursor_position(&self) -> (u16, u16) {
            let pt = self.term.grid().cursor.point;
            let row = pt.line.0.clamp(0, self.rows.saturating_sub(1) as i32) as u16;
            let col = pt.column.0.min(self.cols.saturating_sub(1) as usize) as u16;
            (row, col)
        }

        fn app_wants_mouse(&self) -> bool {
            self.term.mode().intersects(TermMode::MOUSE_MODE)
        }

        fn capture_contents(&self) -> String {
            let grid = self.term.grid();
            let mut out = String::new();
            for row in 0..self.rows as usize {
                let mut line_str = String::new();
                for col in 0..self.cols as usize {
                    let cell = &grid[Line(row as i32)][Column(col)];
                    if cell.flags.contains(CellFlags::WIDE_CHAR_SPACER) {
                        continue;
                    }
                    line_str.push(cell_char(cell.c));
                }
                let trimmed = line_str.trim_end();
                if row > 0 {
                    out.push('\n');
                }
                out.push_str(trimmed);
            }
            out
        }

        fn render_ansi_with_scrollback(&self, max_scrollback: usize) -> Vec<u8> {
            use std::fmt::Write as _;

            let grid = self.term.grid();
            let history_size = grid.history_size();
            let mode = *self.term.mode();
            if history_size == 0 || mode.contains(TermMode::ALT_SCREEN) {
                return self.render_ansi_at_scrollback(0).0;
            }
            let replay = history_size.min(max_scrollback);

            let mut out = String::with_capacity((replay + self.rows as usize) * 64);
            // Begin DEC 2026 synchronized output, ensure primary screen, and reset viewport.
            out.push_str("\x1b[?2026h\x1b[?1049l\x1b[0m\x1b[r\x1b[3J\x1b[2J\x1b[H");

            let mut cur_fg = AnsiColor::Named(NamedColor::Foreground);
            let mut cur_bg = AnsiColor::Named(NamedColor::Background);
            let mut cur_flags = CellFlags::empty();

            let total = replay + self.rows as usize;
            for idx in 0..total {
                let line = Line(idx as i32 - replay as i32);
                let mut last_used: Option<usize> = None;
                for col in (0..self.cols as usize).rev() {
                    let cell = &grid[line][Column(col)];
                    let has_bg = cell.bg != AnsiColor::Named(NamedColor::Background);
                    let has_inv = cell.flags.contains(CellFlags::INVERSE);
                    let has_char = cell_char(cell.c) != ' ';
                    if has_char || has_bg || has_inv {
                        last_used = Some(col);
                        break;
                    }
                }
                if let Some(end_col) = last_used {
                    for col in 0..=end_col {
                        let cell = &grid[line][Column(col)];
                        if cell.flags.contains(CellFlags::WIDE_CHAR_SPACER) {
                            continue;
                        }
                        let style_flags = cell.flags
                            & (CellFlags::BOLD
                                | CellFlags::DIM
                                | CellFlags::ITALIC
                                | CellFlags::UNDERLINE
                                | CellFlags::INVERSE
                                | CellFlags::STRIKEOUT);
                        if cell.fg != cur_fg || cell.bg != cur_bg || style_flags != cur_flags {
                            write_sgr(&mut out, cell.fg, cell.bg, style_flags);
                            cur_fg = cell.fg;
                            cur_bg = cell.bg;
                            cur_flags = style_flags;
                        }
                        out.push(cell_char(cell.c));
                        if let Some(zw) = cell.zerowidth() {
                            for &z in zw {
                                out.push(z);
                            }
                        }
                    }
                }
                if idx + 1 < total {
                    if cur_fg != AnsiColor::Named(NamedColor::Foreground)
                        || cur_bg != AnsiColor::Named(NamedColor::Background)
                        || !cur_flags.is_empty()
                    {
                        out.push_str("\x1b[0m");
                        cur_fg = AnsiColor::Named(NamedColor::Foreground);
                        cur_bg = AnsiColor::Named(NamedColor::Background);
                        cur_flags = CellFlags::empty();
                    }
                    out.push_str("\r\n");
                }
            }

            out.push_str("\x1b[0m");
            let (crow, ccol) = self.cursor_position();
            let _ = write!(out, "\x1b[{};{}H", crow + 1, ccol + 1);
            if mode.contains(TermMode::SHOW_CURSOR) {
                out.push_str("\x1b[?25h");
            } else {
                out.push_str("\x1b[?25l");
            }
            if mode.contains(TermMode::BRACKETED_PASTE) {
                out.push_str("\x1b[?2004h");
            }
            if mode.contains(TermMode::APP_CURSOR) {
                out.push_str("\x1b[?1h");
            }
            write_mouse_mode_replay(&mut out, mode);
            out.push_str("\x1b[?2026l");
            out.into_bytes()
        }

        fn render_ansi_at_scrollback(&self, requested_offset: usize) -> (Vec<u8>, usize) {
            use std::fmt::Write as _;

            let grid = self.term.grid();
            let history_size = grid.history_size();
            let actual_offset = requested_offset.min(history_size);
            let mode = *self.term.mode();

            let mut out = String::with_capacity(self.rows as usize * self.cols as usize * 2);
            // Begin DEC 2026 synchronized output, sync alt-screen mode so clients never
            // leak TUI redraws into local scrollback, then reset SGR/DECSTBM/viewport.
            if mode.contains(TermMode::ALT_SCREEN) {
                out.push_str("\x1b[?2026h\x1b[?1049h\x1b[0m\x1b[r\x1b[2J\x1b[H");
            } else {
                out.push_str("\x1b[?2026h\x1b[?1049l\x1b[0m\x1b[r\x1b[2J\x1b[H");
            }

            let mut cur_fg = AnsiColor::Named(NamedColor::Foreground);
            let mut cur_bg = AnsiColor::Named(NamedColor::Background);
            let mut cur_flags = CellFlags::empty();

            for vis_row in 0..self.rows as usize {
                let line = Line(vis_row as i32 - actual_offset as i32);
                // Find the last non-default cell on this row to avoid emitting
                // hundreds of trailing blank cells.
                let mut last_used: Option<usize> = None;
                for col in (0..self.cols as usize).rev() {
                    let cell = &grid[line][Column(col)];
                    let has_bg = cell.bg != AnsiColor::Named(NamedColor::Background);
                    let has_inv = cell.flags.contains(CellFlags::INVERSE);
                    let has_char = cell_char(cell.c) != ' ';
                    if has_char || has_bg || has_inv {
                        last_used = Some(col);
                        break;
                    }
                }
                let Some(end_col) = last_used else {
                    continue;
                };

                // Explicitly position cursor at column 1 of this row so full-width
                // CJK rows can never wrap-drift into the next row.
                let _ = write!(out, "\x1b[{};1H", vis_row + 1);

                for col in 0..=end_col {
                    let cell = &grid[line][Column(col)];
                    if cell.flags.contains(CellFlags::WIDE_CHAR_SPACER) {
                        continue;
                    }
                    let style_flags = cell.flags
                        & (CellFlags::BOLD
                            | CellFlags::DIM
                            | CellFlags::ITALIC
                            | CellFlags::UNDERLINE
                            | CellFlags::INVERSE
                            | CellFlags::STRIKEOUT);
                    if cell.fg != cur_fg || cell.bg != cur_bg || style_flags != cur_flags {
                        write_sgr(&mut out, cell.fg, cell.bg, style_flags);
                        cur_fg = cell.fg;
                        cur_bg = cell.bg;
                        cur_flags = style_flags;
                    }
                    out.push(cell_char(cell.c));
                    if let Some(zw) = cell.zerowidth() {
                        for &z in zw {
                            out.push(z);
                        }
                    }
                }
            }

            out.push_str("\x1b[0m");

            if actual_offset > 0 {
                // Hide live cursor while viewing scrollback history.
                out.push_str("\x1b[?25l");
            } else {
                let (crow, ccol) = self.cursor_position();
                let _ = write!(out, "\x1b[{};{}H", crow + 1, ccol + 1);
                if mode.contains(TermMode::SHOW_CURSOR) {
                    out.push_str("\x1b[?25h");
                } else {
                    out.push_str("\x1b[?25l");
                }
                if mode.contains(TermMode::BRACKETED_PASTE) {
                    out.push_str("\x1b[?2004h");
                }
                if mode.contains(TermMode::APP_CURSOR) {
                    out.push_str("\x1b[?1h");
                }
            }

            // Always replay active mouse reporting on attach/refresh so both
            // mouse-aware TUIs (Claude Code, vim) and daemon-side scrollback
            // work immediately after a client reconnects.
            write_mouse_mode_replay(&mut out, mode);
            out.push_str("\x1b[?2026l");

            (out.into_bytes(), actual_offset)
        }
    }

    fn write_mouse_mode_replay(out: &mut String, mode: TermMode) {
        let app_wants_mouse = mode.intersects(TermMode::MOUSE_MODE);
        if mode.contains(TermMode::MOUSE_MOTION) {
            out.push_str("\x1b[?1003h");
        } else if mode.contains(TermMode::MOUSE_DRAG) {
            out.push_str("\x1b[?1002h");
        } else {
            out.push_str("\x1b[?1000h");
        }
        if !app_wants_mouse || mode.contains(TermMode::SGR_MOUSE) {
            out.push_str("\x1b[?1006h");
        }
    }

    fn write_sgr(out: &mut String, fg: AnsiColor, bg: AnsiColor, flags: CellFlags) {
        use std::fmt::Write as _;
        out.push_str("\x1b[0");
        if flags.contains(CellFlags::BOLD) {
            out.push_str(";1");
        }
        if flags.contains(CellFlags::DIM) {
            out.push_str(";2");
        }
        if flags.contains(CellFlags::ITALIC) {
            out.push_str(";3");
        }
        if flags.contains(CellFlags::UNDERLINE) {
            out.push_str(";4");
        }
        if flags.contains(CellFlags::INVERSE) {
            out.push_str(";7");
        }
        if flags.contains(CellFlags::STRIKEOUT) {
            out.push_str(";9");
        }
        match fg {
            AnsiColor::Named(NamedColor::Foreground | NamedColor::BrightForeground) => {}
            AnsiColor::Named(n) => {
                if let Some(code) = named_color_sgr(n, false) {
                    let _ = write!(out, ";{code}");
                }
            }
            AnsiColor::Indexed(idx) => {
                let _ = write!(out, ";38;5;{idx}");
            }
            AnsiColor::Spec(Rgb { r, g, b }) => {
                let _ = write!(out, ";38;2;{r};{g};{b}");
            }
        }
        match bg {
            AnsiColor::Named(NamedColor::Background) => {}
            AnsiColor::Named(n) => {
                if let Some(code) = named_color_sgr(n, true) {
                    let _ = write!(out, ";{code}");
                }
            }
            AnsiColor::Indexed(idx) => {
                let _ = write!(out, ";48;5;{idx}");
            }
            AnsiColor::Spec(Rgb { r, g, b }) => {
                let _ = write!(out, ";48;2;{r};{g};{b}");
            }
        }
        out.push('m');
    }

    fn named_color_sgr(c: NamedColor, is_bg: bool) -> Option<u8> {
        let base = match c {
            NamedColor::Black => 30,
            NamedColor::Red => 31,
            NamedColor::Green => 32,
            NamedColor::Yellow => 33,
            NamedColor::Blue => 34,
            NamedColor::Magenta => 35,
            NamedColor::Cyan => 36,
            NamedColor::White => 37,
            NamedColor::BrightBlack | NamedColor::DimBlack => 90,
            NamedColor::BrightRed | NamedColor::DimRed => 91,
            NamedColor::BrightGreen | NamedColor::DimGreen => 92,
            NamedColor::BrightYellow | NamedColor::DimYellow => 93,
            NamedColor::BrightBlue | NamedColor::DimBlue => 94,
            NamedColor::BrightMagenta | NamedColor::DimMagenta => 95,
            NamedColor::BrightCyan | NamedColor::DimCyan => 96,
            NamedColor::BrightWhite | NamedColor::DimWhite => 97,
            _ => return None,
        };
        Some(if is_bg { base + 10 } else { base })
    }

    struct Subscriber {
        tx: std_mpsc::SyncSender<Bytes>,
        needs_resync: Arc<AtomicBool>,
    }

    struct LiveSession {
        id: String,
        initial_cwd: String,
        pid: Option<u32>,
        master: Mutex<Option<Box<dyn MasterPty + Send>>>,
        writer: Mutex<Option<Box<dyn Write + Send>>>,
        child: Mutex<Box<dyn Child + Send + Sync>>,
        parser: Mutex<DaemonTerm>,
        cols: AtomicU16,
        rows: AtomicU16,
        activity_ms: AtomicI64,
        last_output_at: AtomicI64,
        alive: AtomicBool,
        subscribers: Mutex<HashMap<u64, Subscriber>>,
    }

    impl LiveSession {
        fn snapshot(&self) -> DaemonSessionSnapshot {
            let title = self
                .parser
                .lock()
                .map(|p| p.title())
                .unwrap_or_default();
            let cwd = self
                .pid
                .and_then(read_proc_cwd)
                .unwrap_or_else(|| self.initial_cwd.clone());
            let current_command = self.pid.and_then(read_foreground_command);
            let subscriber_count = self
                .subscribers
                .lock()
                .map(|s| s.len() as u32)
                .ok();
            DaemonSessionSnapshot {
                id: self.id.clone(),
                pid: self.pid,
                title,
                cwd,
                current_command,
                cols: self.cols.load(Ordering::Relaxed),
                rows: self.rows.load(Ordering::Relaxed),
                activity_ms: self.activity_ms.load(Ordering::Relaxed),
                last_output_at: self.last_output_at.load(Ordering::Relaxed),
                subscriber_count,
            }
        }

        fn state_formatted_at_scrollback(&self, offset: usize) -> (Vec<u8>, usize) {
            let Ok(parser) = self.parser.lock() else {
                return (Vec::new(), 0);
            };
            parser.render_ansi_at_scrollback(offset)
        }

        fn state_formatted(&self) -> Vec<u8> {
            self.state_formatted_at_scrollback(0).0
        }

        fn initial_attach_snapshot(&self) -> Vec<u8> {
            let Ok(parser) = self.parser.lock() else {
                return Vec::new();
            };
            parser.render_ansi_with_scrollback(1500)
        }

        fn app_wants_mouse(&self) -> bool {
            self.parser
                .lock()
                .map(|p| p.app_wants_mouse())
                .unwrap_or(false)
        }

        fn capture_contents(&self) -> String {
            self.parser
                .lock()
                .map(|p| p.capture_contents())
                .unwrap_or_default()
        }

        fn resize(&self, cols: u16, rows: u16) -> Result<bool, String> {
            let cols = cols.max(1);
            let rows = rows.max(1);
            // Never call ioctl(TIOCSWINSZ) when dimensions are unchanged — on Linux
            // it still delivers SIGWINCH to the foreground process group, causing
            // Ink/Claude/agy TUIs to re-render and duplicate lines mid-stream.
            if self.cols.load(Ordering::Relaxed) == cols
                && self.rows.load(Ordering::Relaxed) == rows
            {
                return Ok(false);
            }
            if let Ok(master_guard) = self.master.lock() {
                if let Some(master) = master_guard.as_ref() {
                    master
                        .resize(PtySize {
                            rows,
                            cols,
                            pixel_width: 0,
                            pixel_height: 0,
                        })
                        .map_err(|e| format!("pty resize failed: {}", e))?;
                }
            }
            if let Ok(mut parser) = self.parser.lock() {
                parser.set_size(rows, cols);
            }
            self.cols.store(cols, Ordering::Relaxed);
            self.rows.store(rows, Ordering::Relaxed);
            Ok(true)
        }

        fn write_all(&self, data: &[u8]) -> Result<(), String> {
            let mut guard = self
                .writer
                .lock()
                .map_err(|_| "writer lock poisoned".to_string())?;
            let Some(writer) = guard.as_mut() else {
                return Err("pty writer closed".to_string());
            };
            writer
                .write_all(data)
                .and_then(|_| writer.flush())
                .map_err(|e| format!("pty write failed: {}", e))
        }

        fn kill(&self) {
            self.alive.store(false, Ordering::SeqCst);
            if let Ok(mut child) = self.child.lock() {
                let _ = child.kill();
            }
            if let Ok(mut subs) = self.subscribers.lock() {
                subs.clear();
            }
        }

        fn kill_graceful(&self, timeout_ms: u64) {
            self.alive.store(false, Ordering::SeqCst);
            if let Ok(mut subs) = self.subscribers.lock() {
                subs.clear();
            }

            let initial_pids = collect_session_pids(self.pid, &self.id, None);
            send_graceful_sigterm(self.pid, &initial_pids);

            // Drop writer and master PTY fd to deliver SIGHUP cleanly.
            if let Ok(mut w) = self.writer.lock() {
                let _ = w.take();
            }
            if let Ok(mut m) = self.master.lock() {
                let _ = m.take();
            }

            let deadline = std::time::Instant::now() + Duration::from_millis(timeout_ms);
            loop {
                if let Ok(mut child) = self.child.lock() {
                    let _ = child.try_wait();
                }
                if !initial_pids.iter().any(|&pid| is_pid_alive(pid)) {
                    break;
                }
                if std::time::Instant::now() >= deadline {
                    break;
                }
                std::thread::sleep(Duration::from_millis(50));
            }

            // Re-scan once to catch any detached stragglers or children spawned
            // during shutdown, then SIGKILL all survivors.
            let mut survivors = initial_pids;
            for pid in collect_session_pids(self.pid, &self.id, None) {
                if !survivors.contains(&pid) {
                    survivors.push(pid);
                }
            }
            for pid in survivors {
                if is_pid_alive(pid) {
                    send_signal(pid, Sig::Kill);
                }
            }
            if let Ok(mut child) = self.child.lock() {
                let _ = child.kill();
                let _ = child.try_wait();
            }
        }
    }

    #[cfg(target_os = "linux")]
    fn read_proc_cwd(pid: u32) -> Option<String> {
        std::fs::read_link(format!("/proc/{}/cwd", pid))
            .ok()
            .and_then(|p| p.to_str().map(String::from))
    }

    #[cfg(not(target_os = "linux"))]
    fn read_proc_cwd(_pid: u32) -> Option<String> {
        None
    }

    #[cfg(target_os = "linux")]
    fn read_foreground_command(shell_pid: u32) -> Option<String> {
        // Read tpgid (field 8) from /proc/<pid>/stat.
        let stat = std::fs::read_to_string(format!("/proc/{}/stat", shell_pid)).ok()?;
        let after_comm = stat.rsplit_once(')')?.1;
        let fields: Vec<&str> = after_comm.split_whitespace().collect();
        // After ')', field 0 is state (3), field 5 is tpgid (8).
        let tpgid: u32 = fields.get(5)?.parse().ok()?;
        let target_pid = if tpgid > 0 { tpgid } else { shell_pid };
        let comm = std::fs::read_to_string(format!("/proc/{}/comm", target_pid)).ok()?;
        let cmd = comm.trim().to_string();
        if cmd.is_empty() {
            None
        } else {
            Some(cmd)
        }
    }

    /// Windows has no foreground process group: the newest process under the
    /// shell, followed down (through `offdesk-node launch` and npm's `node
    /// <script>`) to the last one, named without `.exe`; the shell when it
    /// runs nothing. One process listing serves the calls of half a second.
    #[cfg(windows)]
    fn read_foreground_command(shell_pid: u32) -> Option<String> {
        use std::time::Instant;
        type Listing = Vec<(u32, Option<u32>, u64, String)>;
        static CACHE: Mutex<Option<(Instant, Arc<Listing>)>> = Mutex::new(None);
        let listing = {
            let mut cache = CACHE.lock().ok()?;
            match cache.as_ref() {
                Some((at, listing)) if at.elapsed() < Duration::from_millis(500) => listing.clone(),
                _ => {
                    let mut system = sysinfo::System::new();
                    system.refresh_processes(sysinfo::ProcessesToUpdate::All, true);
                    let listing: Arc<Listing> = Arc::new(
                        system
                            .processes()
                            .iter()
                            .map(|(pid, p)| {
                                (
                                    pid.as_u32(),
                                    p.parent().map(|pp| pp.as_u32()),
                                    p.start_time(),
                                    p.name().to_string_lossy().into_owned(),
                                )
                            })
                            .collect(),
                    );
                    *cache = Some((Instant::now(), listing.clone()));
                    listing
                }
            }
        };
        foreground_in(&listing, shell_pid)
    }

    #[cfg(any(windows, test))]
    pub(crate) fn foreground_in(
        listing: &[(u32, Option<u32>, u64, String)],
        shell_pid: u32,
    ) -> Option<String> {
        let bare = |name: &str| {
            let lower = name.to_ascii_lowercase();
            lower.strip_suffix(".exe").unwrap_or(&lower).to_string()
        };
        let newest_child = |of: u32| {
            listing
                .iter()
                .filter(|(pid, parent, _, name)| {
                    *parent == Some(of) && *pid != of && bare(name) != "conhost"
                })
                .max_by_key(|(_, _, started, _)| *started)
        };
        let mut name = bare(&listing.iter().find(|(p, ..)| *p == shell_pid)?.3);
        let mut current = shell_pid;
        // Through the launcher and wrappers only: an agent's own children
        // (tools, MCP servers) are not the foreground
        for _ in 0..8 {
            let Some((pid, _, _, child)) = newest_child(current) else {
                break;
            };
            name = bare(child);
            current = *pid;
            let wrapper = match name.as_str() {
                "offdesk-node" | "cmd" => true,
                // npm's codex starts its native binary under node
                "node" => newest_child(current)
                    .is_some_and(|(.., grandchild)| matches!(bare(grandchild).as_str(), "codex" | "claude")),
                _ => false,
            };
            if !wrapper {
                break;
            }
        }
        (!name.is_empty()).then_some(name)
    }

    #[cfg(not(any(target_os = "linux", windows)))]
    fn read_foreground_command(_shell_pid: u32) -> Option<String> {
        None
    }

    struct DaemonState {
        sessions: Mutex<HashMap<String, Arc<LiveSession>>>,
        next_sub_id: AtomicU64,
    }

    impl DaemonState {
        fn new() -> Self {
            Self {
                sessions: Mutex::new(HashMap::new()),
                next_sub_id: AtomicU64::new(1),
            }
        }

        fn create_session(
            self: &Arc<Self>,
            id: String,
            cwd: String,
            cols: u16,
            rows: u16,
            shell: String,
            env: Vec<(String, String)>,
        ) -> Result<(), String> {
            let cols = cols.max(1);
            let rows = rows.max(1);
            let pty_system = native_pty_system();
            let pair = pty_system
                .openpty(PtySize {
                    rows,
                    cols,
                    pixel_width: 0,
                    pixel_height: 0,
                })
                .map_err(|e| format!("openpty failed: {}", e))?;

            let mut cmd = CommandBuilder::new(&shell);
            cmd.cwd(&cwd);
            cmd.env("TERM", "xterm-256color");
            cmd.env("COLORTERM", "truecolor");
            cmd.env("OFFDESK_SESSION", &id);
            cmd.env("OFFDESK_TERMINAL_ID", &id);
            for (k, v) in env {
                cmd.env(k, v);
            }

            let child = pair
                .slave
                .spawn_command(cmd)
                .map_err(|e| format!("spawn shell '{}' failed: {}", shell, e))?;
            let pid = child.process_id();
            drop(pair.slave);

            let reader = pair
                .master
                .try_clone_reader()
                .map_err(|e| format!("clone pty reader failed: {}", e))?;
            let writer = pair
                .master
                .take_writer()
                .map_err(|e| format!("take pty writer failed: {}", e))?;

            let session = Arc::new(LiveSession {
                id: id.clone(),
                initial_cwd: cwd,
                pid,
                master: Mutex::new(Some(pair.master)),
                writer: Mutex::new(Some(writer)),
                child: Mutex::new(child),
                parser: Mutex::new(DaemonTerm::new(rows, cols, SCROLLBACK_LEN)),
                cols: AtomicU16::new(cols),
                rows: AtomicU16::new(rows),
                activity_ms: AtomicI64::new(now_ms()),
                last_output_at: AtomicI64::new(0),
                alive: AtomicBool::new(true),
                subscribers: Mutex::new(HashMap::new()),
            });

            {
                let mut guard = self
                    .sessions
                    .lock()
                    .map_err(|_| "sessions lock poisoned".to_string())?;
                if let Some(old) = guard.insert(id.clone(), Arc::clone(&session)) {
                    old.kill();
                }
            }

            // Dedicated blocking reader thread for this PTY.
            let state_weak = Arc::downgrade(self);
            let session_ref = Arc::clone(&session);
            let session_id = id;
            std::thread::spawn(move || {
                let mut reader = reader;
                let mut buf = [0u8; 16_384];
                loop {
                    match reader.read(&mut buf) {
                        Ok(0) => break,
                        Ok(n) => {
                            let slice = &buf[..n];
                            let cursor_pos = if let Ok(mut parser) = session_ref.parser.lock() {
                                parser.process(slice);
                                Some(parser.cursor_position())
                            } else {
                                None
                            };
                            let ts = now_ms();
                            session_ref.activity_ms.store(ts, Ordering::Relaxed);
                            session_ref.last_output_at.store(ts, Ordering::Relaxed);
                            let (forward_bytes, query_reply) =
                                intercept_terminal_queries(slice, cursor_pos.unwrap_or((0, 0)));
                            if let Some(reply) = query_reply {
                                let _ = session_ref.write_all(&reply);
                            }
                            if !forward_bytes.is_empty() {
                                let chunk = Bytes::from(forward_bytes);
                                if let Ok(mut subs) = session_ref.subscribers.lock() {
                                    let mut dead = Vec::new();
                                    for (&sub_id, sub) in subs.iter() {
                                        match sub.tx.try_send(chunk.clone()) {
                                            Ok(()) => {}
                                            Err(std_mpsc::TrySendError::Full(_)) => {
                                                // Mark lagging subscriber for a clean full-screen resync
                                                // rather than stalling PTY or leaving torn ANSI state.
                                                sub.needs_resync.store(true, Ordering::Release);
                                            }
                                            Err(std_mpsc::TrySendError::Disconnected(_)) => {
                                                dead.push(sub_id);
                                            }
                                        }
                                    }
                                    for sub_id in dead {
                                        subs.remove(&sub_id);
                                    }
                                }
                            }
                        }
                        Err(_) => break,
                    }
                }
                session_ref.alive.store(false, Ordering::SeqCst);
                if let Ok(mut subs) = session_ref.subscribers.lock() {
                    subs.clear();
                }
                if let Some(state) = state_weak.upgrade() {
                    if let Ok(mut guard) = state.sessions.lock() {
                        if guard
                            .get(&session_id)
                            .is_some_and(|s| Arc::ptr_eq(s, &session_ref))
                        {
                            guard.remove(&session_id);
                        }
                    }
                }
            });

            Ok(())
        }
    }

    fn handle_connection(state: Arc<DaemonState>, mut stream: UnixStream) {
        let req: DaemonRequest = match read_json_frame(&mut stream) {
            Ok(r) => r,
            Err(_) => return,
        };

        match req {
            DaemonRequest::Ping => {
                let _ = write_json_frame(
                    &mut stream,
                    &DaemonResponse::Pong {
                        pid: std::process::id(),
                    },
                );
            }
            DaemonRequest::CreateSession {
                id,
                cwd,
                cols,
                rows,
                shell,
                env,
            } => {
                let resp = match state.create_session(id, cwd, cols, rows, shell, env) {
                    Ok(()) => DaemonResponse::Ok,
                    Err(message) => DaemonResponse::Err { message },
                };
                let _ = write_json_frame(&mut stream, &resp);
            }
            DaemonRequest::DestroySession { id } => {
                let removed = state
                    .sessions
                    .lock()
                    .ok()
                    .and_then(|mut map| map.remove(&id));
                let resp = if let Some(session) = removed {
                    session.kill();
                    DaemonResponse::Ok
                } else {
                    DaemonResponse::Err {
                        message: format!("session {} not found", id),
                    }
                };
                let _ = write_json_frame(&mut stream, &resp);
            }
            DaemonRequest::DestroySessionGraceful { id, timeout_ms } => {
                let removed = state
                    .sessions
                    .lock()
                    .ok()
                    .and_then(|mut map| map.remove(&id));
                let resp = if let Some(session) = removed {
                    session.kill_graceful(timeout_ms.min(30_000));
                    DaemonResponse::Ok
                } else {
                    DaemonResponse::Err {
                        message: format!("session {} not found", id),
                    }
                };
                let _ = write_json_frame(&mut stream, &resp);
            }
            DaemonRequest::WriteInput { id, data_b64 } => {
                let resp = match base64::engine::general_purpose::STANDARD.decode(&data_b64) {
                    Ok(bytes) => {
                        let session = state
                            .sessions
                            .lock()
                            .ok()
                            .and_then(|map| map.get(&id).cloned());
                        match session {
                            Some(s) => match s.write_all(&bytes) {
                                Ok(()) => DaemonResponse::Ok,
                                Err(message) => DaemonResponse::Err { message },
                            },
                            None => DaemonResponse::Err {
                                message: format!("session {} not found", id),
                            },
                        }
                    }
                    Err(e) => DaemonResponse::Err {
                        message: format!("invalid base64: {}", e),
                    },
                };
                let _ = write_json_frame(&mut stream, &resp);
            }
            DaemonRequest::Resize { id, cols, rows } => {
                let session = state
                    .sessions
                    .lock()
                    .ok()
                    .and_then(|map| map.get(&id).cloned());
                let resp = match session {
                    Some(s) => match s.resize(cols, rows) {
                        Ok(_) => DaemonResponse::Ok,
                        Err(message) => DaemonResponse::Err { message },
                    },
                    None => DaemonResponse::Err {
                        message: format!("session {} not found", id),
                    },
                };
                let _ = write_json_frame(&mut stream, &resp);
            }
            DaemonRequest::ListSessions => {
                // Clone Arcs under the map lock and drop it before taking
                // per-session parser locks or querying `/proc` in `snapshot()`,
                // so a slow `/proc` read under memory pressure never stalls
                // other daemon RPCs (Attach/Create/Resize).
                let alive_sessions: Vec<_> = state
                    .sessions
                    .lock()
                    .map(|map| {
                        map.values()
                            .filter(|s| s.alive.load(Ordering::Relaxed))
                            .cloned()
                            .collect()
                    })
                    .unwrap_or_default();
                let sessions: Vec<DaemonSessionSnapshot> = alive_sessions
                    .into_iter()
                    .map(|s| s.snapshot())
                    .collect();
                let _ = write_json_frame(&mut stream, &DaemonResponse::Sessions { sessions });
            }
            DaemonRequest::CaptureScreen { id } => {
                let contents = state
                    .sessions
                    .lock()
                    .ok()
                    .and_then(|map| map.get(&id).cloned())
                    .map(|s| s.capture_contents());
                let _ = write_json_frame(&mut stream, &DaemonResponse::Screen { contents });
            }
            DaemonRequest::Attach { id, cols, rows } => {
                let session = state
                    .sessions
                    .lock()
                    .ok()
                    .and_then(|map| map.get(&id).cloned());
                let Some(session) = session else {
                    let _ = write_json_frame(
                        &mut stream,
                        &DaemonResponse::Err {
                            message: format!("session {} not found", id),
                        },
                    );
                    return;
                };
                if !session.alive.load(Ordering::Relaxed) {
                    let _ = write_json_frame(
                        &mut stream,
                        &DaemonResponse::Err {
                            message: format!("session {} already exited", id),
                        },
                    );
                    return;
                }

                // Subscribe BEFORE sending initial snapshot so no output bytes
                // are missed between snapshot capture and live streaming.
                let sub_id = state.next_sub_id.fetch_add(1, Ordering::Relaxed);
                let (tx, rx) = std_mpsc::sync_channel::<Bytes>(SUBSCRIBER_QUEUE_CAP);
                let needs_resync = Arc::new(AtomicBool::new(false));
                if let Ok(mut subs) = session.subscribers.lock() {
                    subs.insert(
                        sub_id,
                        Subscriber {
                            tx,
                            needs_resync: Arc::clone(&needs_resync),
                        },
                    );
                }

                // Never resize the PTY on attach: just like `tmux` with
                // `window-size manual`, the PTY keeps whatever size the last
                // controller explicitly set via CMD_RESIZE / DaemonRequest::Resize.
                // Resizing here would let a reconnecting viewer or stale Hub
                // record silently desynchronize the PTY from the attached clients.
                let _ = (cols, rows);

                if write_json_frame(&mut stream, &DaemonResponse::Attached).is_err() {
                    if let Ok(mut subs) = session.subscribers.lock() {
                        subs.remove(&sub_id);
                    }
                    return;
                }

                let Ok(mut read_stream) = stream.try_clone() else {
                    if let Ok(mut subs) = session.subscribers.lock() {
                        subs.remove(&sub_id);
                    }
                    return;
                };

                let write_stream = Arc::new(Mutex::new(stream));

                // Emit initial formatted screen + scrollback replay (< 5ms from memory).
                let initial = session.initial_attach_snapshot();
                if !initial.is_empty() {
                    if let Ok(mut ws) = write_stream.lock() {
                        if write_bin_frame(&mut *ws, TAG_OUTPUT, &initial).is_err() {
                            if let Ok(mut subs) = session.subscribers.lock() {
                                subs.remove(&sub_id);
                            }
                            return;
                        }
                    }
                }

                // Spawn inbound command reader thread (Input / Resize / Refresh / Composer).
                let session_for_in = Arc::clone(&session);
                let ws_for_in = Arc::clone(&write_stream);
                let scrollback_offset = Arc::new(std::sync::atomic::AtomicUsize::new(0));
                let sb_for_in = Arc::clone(&scrollback_offset);
                let in_handle = std::thread::spawn(move || {
                    while let Ok((tag, payload)) = read_bin_frame(&mut read_stream) {
                        match tag {
                            CMD_INPUT => {
                                if session_for_in.app_wants_mouse() {
                                    // Foreground app (e.g. Claude Code, vim) owns mouse tracking.
                                    if sb_for_in.swap(0, Ordering::Relaxed) > 0 {
                                        let snap = session_for_in.state_formatted();
                                        if let Ok(mut ws) = ws_for_in.lock() {
                                            let _ = write_bin_frame(&mut *ws, TAG_OUTPUT, &snap);
                                        }
                                    }
                                    if session_for_in.write_all(&payload).is_err() {
                                        break;
                                    }
                                } else {
                                    let (passthrough, wheel_delta) =
                                        extract_sgr_mouse_for_scrollback(&payload);
                                    if wheel_delta != 0 {
                                        let cur = sb_for_in.load(Ordering::Relaxed);
                                        let target = if wheel_delta > 0 {
                                            cur.saturating_add(wheel_delta as usize)
                                        } else {
                                            cur.saturating_sub(wheel_delta.unsigned_abs())
                                        };
                                        let (snap, actual) =
                                            session_for_in.state_formatted_at_scrollback(target);
                                        sb_for_in.store(actual, Ordering::Relaxed);
                                        if let Ok(mut ws) = ws_for_in.lock() {
                                            if write_bin_frame(&mut *ws, TAG_OUTPUT, &snap).is_err()
                                            {
                                                break;
                                            }
                                        }
                                    }
                                    if !passthrough.is_empty() {
                                        // Any real keystroke snaps back to live bottom before typing.
                                        if sb_for_in.swap(0, Ordering::Relaxed) > 0 {
                                            let snap = session_for_in.state_formatted();
                                            if let Ok(mut ws) = ws_for_in.lock() {
                                                let _ =
                                                    write_bin_frame(&mut *ws, TAG_OUTPUT, &snap);
                                            }
                                        }
                                        if session_for_in.write_all(&passthrough).is_err() {
                                            break;
                                        }
                                    }
                                }
                            }
                            CMD_RESIZE if payload.len() >= 4 => {
                                let c = u16::from_be_bytes([payload[0], payload[1]]);
                                let r = u16::from_be_bytes([payload[2], payload[3]]);
                                if matches!(session_for_in.resize(c, r), Ok(true)) {
                                    // Emit an in-band formatted screen snapshot at the new
                                    // dimensions so attached clients stay synchronized even
                                    // if pre-resize bytes were in flight across the WS.
                                    let snap = session_for_in.state_formatted();
                                    if !snap.is_empty() {
                                        if let Ok(mut ws) = ws_for_in.lock() {
                                            if write_bin_frame(&mut *ws, TAG_OUTPUT, &snap).is_err() {
                                                break;
                                            }
                                        }
                                    }
                                }
                            }
                            CMD_REFRESH => {
                                let cur = sb_for_in.load(Ordering::Relaxed);
                                let (snap, actual) =
                                    session_for_in.state_formatted_at_scrollback(cur);
                                sb_for_in.store(actual, Ordering::Relaxed);
                                if let Ok(mut ws) = ws_for_in.lock() {
                                    if write_bin_frame(&mut *ws, TAG_OUTPUT, &snap).is_err() {
                                        break;
                                    }
                                }
                            }
                            CMD_COMPOSER => {
                                if sb_for_in.swap(0, Ordering::Relaxed) > 0 {
                                    let snap = session_for_in.state_formatted();
                                    if let Ok(mut ws) = ws_for_in.lock() {
                                        let _ = write_bin_frame(&mut *ws, TAG_OUTPUT, &snap);
                                    }
                                }
                                let pasted = session_for_in.write_all(&payload).is_ok();
                                let ok = if pasted {
                                    std::thread::sleep(Duration::from_millis(100));
                                    session_for_in.write_all(b"\r").is_ok()
                                } else {
                                    false
                                };
                                if let Ok(mut ws) = ws_for_in.lock() {
                                    let _ = write_bin_frame(
                                        &mut *ws,
                                        TAG_COMPOSER_ACK,
                                        &[u8::from(ok)],
                                    );
                                }
                            }
                            _ => {}
                        }
                    }
                    // Client disconnected: remove subscriber so outbound loop ends.
                    if let Ok(mut subs) = session_for_in.subscribers.lock() {
                        subs.remove(&sub_id);
                    }
                });

                // Outbound loop: live PTY output -> binary frames.
                // Pause live output streaming while this client is scrolled up
                // into scrollback (just like tmux copy-mode).
                const MAX_COALESCE_BYTES: usize = 64 * 1024;
                while let Ok(first_chunk) = rx.recv() {
                    if scrollback_offset.load(Ordering::Relaxed) > 0 {
                        while rx.try_recv().is_ok() {}
                        continue;
                    }
                    if needs_resync.swap(false, Ordering::AcqRel) {
                        while rx.try_recv().is_ok() {}
                        let snap = session.state_formatted();
                        let send_ok = write_stream
                            .lock()
                            .map(|mut ws| write_bin_frame(&mut *ws, TAG_OUTPUT, &snap).is_ok())
                            .unwrap_or(false);
                        if !send_ok {
                            break;
                        }
                        continue;
                    }
                    let send_ok = if let Ok(second) = rx.try_recv() {
                        let mut merged = Vec::with_capacity(first_chunk.len() + second.len());
                        merged.extend_from_slice(&first_chunk);
                        merged.extend_from_slice(&second);
                        while merged.len() < MAX_COALESCE_BYTES {
                            match rx.try_recv() {
                                Ok(more) => merged.extend_from_slice(&more),
                                Err(_) => break,
                            }
                        }
                        if needs_resync.swap(false, Ordering::AcqRel) {
                            while rx.try_recv().is_ok() {}
                            let snap = session.state_formatted();
                            write_stream
                                .lock()
                                .map(|mut ws| write_bin_frame(&mut *ws, TAG_OUTPUT, &snap).is_ok())
                                .unwrap_or(false)
                        } else {
                            write_stream
                                .lock()
                                .map(|mut ws| write_bin_frame(&mut *ws, TAG_OUTPUT, &merged).is_ok())
                                .unwrap_or(false)
                        }
                    } else {
                        write_stream
                            .lock()
                            .map(|mut ws| write_bin_frame(&mut *ws, TAG_OUTPUT, &first_chunk).is_ok())
                            .unwrap_or(false)
                    };
                    if !send_ok {
                        break;
                    }
                }

                if let Ok(mut subs) = session.subscribers.lock() {
                    subs.remove(&sub_id);
                }
                if !session.alive.load(Ordering::Relaxed) {
                    if let Ok(mut ws) = write_stream.lock() {
                        let _ = write_bin_frame(&mut *ws, TAG_DIED, &[]);
                    }
                }
                let _ = write_stream
                    .lock()
                    .map(|ws| ws.shutdown(std::net::Shutdown::Both));
                let _ = in_handle.join();
            }
        }
    }

    /// Run the standalone PTY daemon server loop on `socket_path`.
    pub fn run_server(socket_path: &Path) -> Result<(), String> {
        if let Some(parent) = socket_path.parent() {
            std::fs::create_dir_all(parent)
                .map_err(|e| format!("create socket dir failed: {}", e))?;
        }
        // Remove stale socket file if no daemon is listening on it.
        if socket_path.exists() {
            if ping_at(socket_path).is_ok() {
                return Ok(());
            }
            let _ = std::fs::remove_file(socket_path);
        }

        let listener = UnixListener::bind(socket_path)
            .map_err(|e| format!("bind {:?} failed: {}", socket_path, e))?;

        // Restrict socket permissions to owner (0600).
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            let _ =
                std::fs::set_permissions(socket_path, std::fs::Permissions::from_mode(0o600));
        }

        tracing::info!("offdesk pty-daemon listening on {:?}", socket_path);
        let state = Arc::new(DaemonState::new());

        for incoming in listener.incoming() {
            match incoming {
                Ok(stream) => {
                    let state_clone = Arc::clone(&state);
                    std::thread::spawn(move || handle_connection(state_clone, stream));
                }
                Err(e) => {
                    tracing::warn!("pty-daemon accept error: {}", e);
                }
            }
        }
        Ok(())
    }

    fn rpc(socket_path: &Path, req: &DaemonRequest) -> Result<DaemonResponse, String> {
        rpc_with_timeout(socket_path, req, Duration::from_secs(10))
    }

    fn rpc_with_timeout(
        socket_path: &Path,
        req: &DaemonRequest,
        timeout: Duration,
    ) -> Result<DaemonResponse, String> {
        let mut stream = UnixStream::connect(socket_path)
            .map_err(|e| format!("connect pty-daemon {:?} failed: {}", socket_path, e))?;
        let _ = stream.set_read_timeout(Some(timeout));
        let _ = stream.set_write_timeout(Some(Duration::from_secs(10)));
        write_json_frame(&mut stream, req).map_err(|e| format!("rpc write failed: {}", e))?;
        read_json_frame(&mut stream).map_err(|e| format!("rpc read failed: {}", e))
    }

    pub fn ping_at(socket_path: &Path) -> Result<u32, String> {
        match rpc(socket_path, &DaemonRequest::Ping)? {
            DaemonResponse::Pong { pid } => Ok(pid),
            other => Err(format!("unexpected ping response: {:?}", other)),
        }
    }

    pub fn ensure_daemon_running() -> Result<PathBuf, String> {
        let sock = default_socket_path();
        if ping_at(&sock).is_ok() {
            return Ok(sock);
        }
        let exe = std::env::current_exe().map_err(|e| format!("current_exe failed: {}", e))?;
        let mut cmd = std::process::Command::new(exe);
        cmd.arg("pty-daemon")
            .arg("--socket")
            .arg(&sock)
            .stdin(Stdio::null())
            .stdout(Stdio::null())
            .stderr(Stdio::null());
        // Detach into its own session so restarting offdesk-node never kills the daemon.
        #[cfg(unix)]
        unsafe {
            cmd.pre_exec(|| {
                libc::setsid();
                Ok(())
            });
        }
        #[cfg(unix)]
        cmd.spawn()
            .map_err(|e| format!("spawn pty-daemon failed: {}", e))?;
        // Windows: no console of its own, its own process group, and out of
        // the job object a scheduled task runs the node in, so stopping or
        // updating the node never takes the terminals down. A job that
        // forbids breaking away refuses the spawn: retry inside it.
        #[cfg(windows)]
        {
            use std::os::windows::process::CommandExt;
            const DETACHED_PROCESS: u32 = 0x0000_0008;
            const CREATE_NEW_PROCESS_GROUP: u32 = 0x0000_0200;
            const CREATE_BREAKAWAY_FROM_JOB: u32 = 0x0100_0000;
            let flags = DETACHED_PROCESS | CREATE_NEW_PROCESS_GROUP;
            cmd.creation_flags(flags | CREATE_BREAKAWAY_FROM_JOB);
            if cmd.spawn().is_err() {
                cmd.creation_flags(flags);
                cmd.spawn()
                    .map_err(|e| format!("spawn pty-daemon failed: {}", e))?;
            }
        }

        for _ in 0..40 {
            std::thread::sleep(Duration::from_millis(50));
            if ping_at(&sock).is_ok() {
                return Ok(sock);
            }
        }
        Err(format!("pty-daemon did not become ready at {:?}", sock))
    }

    pub fn create_session(
        id: &str,
        cwd: &str,
        cols: u16,
        rows: u16,
        shell: &str,
        env: Vec<(String, String)>,
    ) -> Result<(), String> {
        let sock = ensure_daemon_running()?;
        match rpc(
            &sock,
            &DaemonRequest::CreateSession {
                id: id.to_string(),
                cwd: cwd.to_string(),
                cols,
                rows,
                shell: shell.to_string(),
                env,
            },
        )? {
            DaemonResponse::Ok => Ok(()),
            DaemonResponse::Err { message } => Err(message),
            other => Err(format!("unexpected response: {:?}", other)),
        }
    }

    #[allow(dead_code)]
    pub fn destroy_session(id: &str) -> Result<(), String> {
        let sock = default_socket_path();
        match rpc(&sock, &DaemonRequest::DestroySession { id: id.to_string() })? {
            DaemonResponse::Ok => Ok(()),
            DaemonResponse::Err { message } => Err(message),
            other => Err(format!("unexpected response: {:?}", other)),
        }
    }

    /// Gracefully tear down a session and its entire process tree (including
    /// detached MCP server children carrying `OFFDESK_TERMINAL_ID=<id>`).
    ///
    /// Backward-compatible with an older running `pty-daemon` that does not
    /// implement `DestroySessionGraceful`: if the daemon rejects/closes EOF on
    /// the new RPC, performs the graceful SIGTERM -> wait -> SIGKILL teardown
    /// from the client side and then issues `DestroySession`.
    pub fn destroy_session_graceful(id: &str, timeout_ms: u64) -> Result<(), String> {
        let sock = default_socket_path();
        destroy_session_graceful_at(&sock, id, timeout_ms)
    }

    pub fn destroy_session_graceful_at(
        socket_path: &Path,
        id: &str,
        timeout_ms: u64,
    ) -> Result<(), String> {
        // Snapshot shell_pid before RPC so client-side fallback has it even if
        // an older daemon drops the connection on the unknown op.
        let shell_pid = try_list_sessions_at(socket_path)
            .ok()
            .and_then(|list| list.into_iter().find(|s| s.id == id).and_then(|s| s.pid));

        let rpc_timeout = Duration::from_millis(timeout_ms.saturating_add(5_000));
        match rpc_with_timeout(
            socket_path,
            &DaemonRequest::DestroySessionGraceful {
                id: id.to_string(),
                timeout_ms,
            },
            rpc_timeout,
        ) {
            Ok(DaemonResponse::Ok) => Ok(()),
            Ok(DaemonResponse::Err { message }) if message.contains("not found") => Err(message),
            Ok(DaemonResponse::Err { .. }) | Err(_) => {
                // Verify the daemon is actually alive; if unreachable, propagate error.
                let daemon_pid = ping_at(socket_path)?;
                graceful_teardown_process_tree(shell_pid, id, timeout_ms, Some(daemon_pid));
                match rpc(
                    socket_path,
                    &DaemonRequest::DestroySession { id: id.to_string() },
                ) {
                    Ok(DaemonResponse::Ok) => Ok(()),
                    // Shell exiting on SIGTERM may have already caused the daemon's
                    // reader thread to reap the session before DestroySession lands.
                    Ok(DaemonResponse::Err { message }) if message.contains("not found") => Ok(()),
                    Ok(DaemonResponse::Err { message }) => Err(message),
                    Ok(other) => Err(format!("unexpected response: {:?}", other)),
                    Err(e) => Err(e),
                }
            }
            Ok(other) => Err(format!("unexpected response: {:?}", other)),
        }
    }

    pub fn write_input(id: &str, data: &[u8]) -> Result<(), String> {
        let sock = default_socket_path();
        let data_b64 = base64::engine::general_purpose::STANDARD.encode(data);
        match rpc(
            &sock,
            &DaemonRequest::WriteInput {
                id: id.to_string(),
                data_b64,
            },
        )? {
            DaemonResponse::Ok => Ok(()),
            DaemonResponse::Err { message } => Err(message),
            other => Err(format!("unexpected response: {:?}", other)),
        }
    }

    pub fn resize_session(id: &str, cols: u16, rows: u16) -> Result<(), String> {
        let sock = default_socket_path();
        match rpc(
            &sock,
            &DaemonRequest::Resize {
                id: id.to_string(),
                cols,
                rows,
            },
        )? {
            DaemonResponse::Ok => Ok(()),
            DaemonResponse::Err { message } => Err(message),
            other => Err(format!("unexpected response: {:?}", other)),
        }
    }

    pub fn try_list_sessions_at(socket_path: &Path) -> Result<Vec<DaemonSessionSnapshot>, String> {
        match rpc(socket_path, &DaemonRequest::ListSessions)? {
            DaemonResponse::Sessions { sessions } => Ok(sessions),
            DaemonResponse::Err { message } => Err(message),
            other => Err(format!("unexpected response: {:?}", other)),
        }
    }

    pub fn try_list_sessions() -> Result<Vec<DaemonSessionSnapshot>, String> {
        let sock = default_socket_path();
        try_list_sessions_at(&sock)
    }

    pub fn list_sessions() -> Vec<DaemonSessionSnapshot> {
        try_list_sessions().unwrap_or_default()
    }

    pub fn capture_screen(id: &str) -> Option<String> {
        let sock = default_socket_path();
        match rpc(&sock, &DaemonRequest::CaptureScreen { id: id.to_string() }) {
            // Older daemons leave the raw tab of a cell in the capture.
            Ok(DaemonResponse::Screen { contents }) => contents.map(|c| c.replace('\t', " ")),
            _ => None,
        }
    }

    /// Client handle for a live binary attach stream to `pty-daemon`.
    pub struct NativeAttachStream {
        reader: UnixStream,
        writer: UnixStream,
    }

    pub enum NativeAttachFrame {
        Output(Bytes),
        Died,
        ComposerAck(bool),
    }

    impl NativeAttachStream {
        pub fn connect(session_id: &str, cols: u16, rows: u16) -> Result<Self, String> {
            let sock = default_socket_path();
            Self::connect_at(&sock, session_id, cols, rows)
        }

        pub fn connect_at(
            socket_path: &Path,
            session_id: &str,
            cols: u16,
            rows: u16,
        ) -> Result<Self, String> {
            let mut stream = UnixStream::connect(socket_path)
                .map_err(|e| format!("connect pty-daemon failed: {}", e))?;
            write_json_frame(
                &mut stream,
                &DaemonRequest::Attach {
                    id: session_id.to_string(),
                    cols,
                    rows,
                },
            )
            .map_err(|e| format!("attach handshake write failed: {}", e))?;
            match read_json_frame::<_, DaemonResponse>(&mut stream)
                .map_err(|e| format!("attach handshake read failed: {}", e))?
            {
                DaemonResponse::Attached => {}
                DaemonResponse::Err { message } => return Err(message),
                other => return Err(format!("unexpected attach response: {:?}", other)),
            }
            let writer = stream
                .try_clone()
                .map_err(|e| format!("clone attach stream failed: {}", e))?;
            Ok(Self {
                reader: stream,
                writer,
            })
        }

        pub fn split(self) -> (NativeAttachReader, NativeAttachWriter) {
            (
                NativeAttachReader {
                    stream: self.reader,
                },
                NativeAttachWriter {
                    stream: self.writer,
                },
            )
        }
    }

    pub struct NativeAttachReader {
        stream: UnixStream,
    }

    impl NativeAttachReader {
        pub fn read_frame(&mut self) -> std::io::Result<NativeAttachFrame> {
            let (tag, mut payload) = read_bin_frame(&mut self.stream)?;
            match tag {
                TAG_OUTPUT => {
                    blank_snapshot_tabs(&mut payload);
                    Ok(NativeAttachFrame::Output(Bytes::from(payload)))
                }
                TAG_DIED => Ok(NativeAttachFrame::Died),
                TAG_COMPOSER_ACK => Ok(NativeAttachFrame::ComposerAck(
                    payload.first().copied().unwrap_or(0) != 0,
                )),
                _ => Ok(NativeAttachFrame::Output(Bytes::new())),
            }
        }
    }

    pub struct NativeAttachWriter {
        stream: UnixStream,
    }

    impl NativeAttachWriter {
        pub fn send_input(&mut self, data: &[u8]) -> std::io::Result<()> {
            write_bin_frame(&mut self.stream, CMD_INPUT, data)
        }

        pub fn send_resize(&mut self, cols: u16, rows: u16) -> std::io::Result<()> {
            let mut buf = [0u8; 4];
            buf[0..2].copy_from_slice(&cols.to_be_bytes());
            buf[2..4].copy_from_slice(&rows.to_be_bytes());
            write_bin_frame(&mut self.stream, CMD_RESIZE, &buf)
        }

        pub fn send_refresh(&mut self) -> std::io::Result<()> {
            write_bin_frame(&mut self.stream, CMD_REFRESH, &[])
        }

        pub fn send_composer(&mut self, paste: &[u8]) -> std::io::Result<()> {
            write_bin_frame(&mut self.stream, CMD_COMPOSER, paste)
        }

        pub fn shutdown(&self) {
            let _ = self.stream.shutdown(std::net::Shutdown::Both);
        }
    }

    // ── Process-tree inspection & graceful teardown ────────────────────

    /// One live process node for tree inspection (`has_active_non_benign_children`).
    #[derive(Debug, Clone, PartialEq, Eq)]
    pub struct ProcTreeNode {
        pub pid: u32,
        pub ppid: Option<u32>,
        pub comm: String,
        pub argv: Vec<String>,
        /// Linux `/proc/<pid>/stat` state character (`'R'`, `'S'`, `'Z'`, ...).
        pub state: char,
    }

    /// Memory footprint of a terminal's process tree in bytes.
    #[derive(Debug, Clone, Copy, Default, PartialEq, Eq)]
    pub struct ProcessTreeMemory {
        pub rss_bytes: u64,
        pub pss_bytes: u64,
        pub swap_pss_bytes: u64,
    }

    impl ProcessTreeMemory {
        /// Best estimate of real memory freed when tearing down the process tree:
        /// `PSS + SwapPss` when `/proc/<pid>/smaps_rollup` is available, else `RSS`.
        pub fn total_footprint_bytes(&self) -> u64 {
            let pss_total = self.pss_bytes.saturating_add(self.swap_pss_bytes);
            if pss_total > 0 {
                pss_total
            } else {
                self.rss_bytes
            }
        }
    }

    /// The two signals the daemon sends. Windows has no SIGTERM for console
    /// programs: closing the pseudo console (dropping the master) already
    /// sends them CTRL_CLOSE_EVENT, so `Term` is a no-op there and `Kill`
    /// terminates the process.
    #[derive(Clone, Copy)]
    enum Sig {
        Term,
        Kill,
    }

    #[cfg(unix)]
    impl Sig {
        fn raw(self) -> libc::c_int {
            match self {
                Sig::Term => libc::SIGTERM,
                Sig::Kill => libc::SIGKILL,
            }
        }
    }

    #[cfg(unix)]
    fn send_signal(pid: u32, sig: Sig) {
        if pid <= 1 {
            return;
        }
        unsafe {
            libc::kill(pid as libc::pid_t, sig.raw());
        }
    }

    #[cfg(windows)]
    fn send_signal(pid: u32, sig: Sig) {
        if pid <= 4 || matches!(sig, Sig::Term) || pid == std::process::id() {
            return;
        }
        let target = sysinfo::Pid::from_u32(pid);
        let mut system = sysinfo::System::new();
        system.refresh_processes(sysinfo::ProcessesToUpdate::Some(&[target]), true);
        if let Some(process) = system.process(target) {
            process.kill();
        }
    }

    #[cfg(unix)]
    fn send_pgid_signal(pgid: u32, sig: Sig) {
        if pgid <= 1 {
            return;
        }
        let own_pgid = unsafe { libc::getpgrp() };
        if pgid as libc::pid_t == own_pgid {
            return;
        }
        unsafe {
            libc::kill(-(pgid as libc::pid_t), sig.raw());
        }
    }

    /// Windows has no process groups to signal; the per-pid pass covers it.
    #[cfg(windows)]
    fn send_pgid_signal(_pgid: u32, _sig: Sig) {}

    #[cfg(target_os = "linux")]
    fn parse_proc_stat_fields(stat: &str) -> Option<(char, Option<u32>, u32, u64)> {
        let after_comm = stat.rsplit_once(')')?.1;
        let fields: Vec<&str> = after_comm.split_whitespace().collect();
        // After ')', field 0 is state (3), field 1 is ppid (4), field 5 is tpgid (8),
        // field 11 is utime (14), field 12 is stime (15).
        let state = fields.first()?.chars().next()?;
        let ppid = fields.get(1)?.parse::<u32>().ok().filter(|&p| p > 0);
        let tpgid = fields.get(5).and_then(|s| s.parse::<u32>().ok()).unwrap_or(0);
        let utime = fields
            .get(11)
            .and_then(|s| s.parse::<u64>().ok())
            .unwrap_or(0);
        let stime = fields
            .get(12)
            .and_then(|s| s.parse::<u64>().ok())
            .unwrap_or(0);
        Some((state, ppid, tpgid, utime.saturating_add(stime)))
    }

    /// Parse `(utime + stime)` clock ticks from `/proc/<pid>/stat` content.
    pub fn parse_proc_stat_cpu_ticks(stat: &str) -> Option<u64> {
        let after_comm = stat.rsplit_once(')')?.1;
        let fields: Vec<&str> = after_comm.split_whitespace().collect();
        let utime = fields.get(11)?.parse::<u64>().ok()?;
        let stime = fields.get(12)?.parse::<u64>().ok()?;
        Some(utime.saturating_add(stime))
    }

    /// Parse `Rss`, `Pss`, and `SwapPss` (falling back to `Swap`) from
    /// `/proc/<pid>/smaps_rollup` content.
    pub fn parse_smaps_rollup(content: &str) -> ProcessTreeMemory {
        let mut mem = ProcessTreeMemory::default();
        let mut swap_fallback = 0u64;
        let mut has_swap_pss = false;
        for line in content.lines() {
            let Some((key, rest)) = line.split_once(':') else {
                continue;
            };
            let kb = rest
                .split_whitespace()
                .next()
                .and_then(|n| n.parse::<u64>().ok())
                .unwrap_or(0);
            let bytes = kb.saturating_mul(1024);
            match key.trim() {
                "Rss" => mem.rss_bytes = bytes,
                "Pss" => mem.pss_bytes = bytes,
                "SwapPss" => {
                    mem.swap_pss_bytes = bytes;
                    has_swap_pss = true;
                }
                "Swap" => swap_fallback = bytes,
                _ => {}
            }
        }
        if !has_swap_pss {
            mem.swap_pss_bytes = swap_fallback;
        }
        mem
    }

    #[cfg(target_os = "linux")]
    fn is_pid_alive(pid: u32) -> bool {
        let Ok(stat) = std::fs::read_to_string(format!("/proc/{pid}/stat")) else {
            return false;
        };
        match parse_proc_stat_fields(&stat) {
            Some((state, _, _, _)) => !matches!(state, 'Z' | 'X' | 'x'),
            None => false,
        }
    }

    #[cfg(all(unix, not(target_os = "linux")))]
    fn is_pid_alive(pid: u32) -> bool {
        if pid <= 1 {
            return false;
        }
        unsafe { libc::kill(pid as libc::pid_t, 0) == 0 }
    }

    #[cfg(windows)]
    fn is_pid_alive(pid: u32) -> bool {
        if pid <= 4 {
            return false;
        }
        let target = sysinfo::Pid::from_u32(pid);
        let mut system = sysinfo::System::new();
        system.refresh_processes(sysinfo::ProcessesToUpdate::Some(&[target]), true);
        system.process(target).is_some()
    }

    #[cfg(target_os = "linux")]
    fn read_tpgid(shell_pid: u32) -> Option<u32> {
        let stat = std::fs::read_to_string(format!("/proc/{shell_pid}/stat")).ok()?;
        let (_, _, tpgid, _) = parse_proc_stat_fields(&stat)?;
        (tpgid > 1).then_some(tpgid)
    }

    #[cfg(not(target_os = "linux"))]
    fn read_tpgid(_shell_pid: u32) -> Option<u32> {
        None
    }

    #[cfg(target_os = "linux")]
    fn snapshot_proc_tree() -> Vec<ProcTreeNode> {
        let Ok(entries) = std::fs::read_dir("/proc") else {
            return Vec::new();
        };
        let mut nodes = Vec::new();
        for entry in entries.flatten() {
            let Some(pid) = entry
                .file_name()
                .to_str()
                .and_then(|s| s.parse::<u32>().ok())
            else {
                continue;
            };
            let proc_dir = entry.path();
            let Ok(stat) = std::fs::read_to_string(proc_dir.join("stat")) else {
                continue;
            };
            let Some((state, ppid, _, _)) = parse_proc_stat_fields(&stat) else {
                continue;
            };
            let comm = std::fs::read_to_string(proc_dir.join("comm"))
                .map(|s| s.trim().to_string())
                .unwrap_or_default();
            let argv = std::fs::read(proc_dir.join("cmdline"))
                .ok()
                .map(|raw| {
                    raw.split(|b| *b == 0)
                        .filter(|part| !part.is_empty())
                        .map(|part| String::from_utf8_lossy(part).into_owned())
                        .collect()
                })
                .unwrap_or_default();
            nodes.push(ProcTreeNode {
                pid,
                ppid,
                comm,
                argv,
                state,
            });
        }
        nodes
    }

    #[cfg(not(target_os = "linux"))]
    fn snapshot_proc_tree() -> Vec<ProcTreeNode> {
        let mut system = sysinfo::System::new();
        system.refresh_processes_specifics(
            sysinfo::ProcessesToUpdate::All,
            true,
            sysinfo::ProcessRefreshKind::nothing().with_cmd(sysinfo::UpdateKind::Always),
        );
        system
            .processes()
            .values()
            .map(|p| ProcTreeNode {
                pid: p.pid().as_u32(),
                ppid: p.parent().map(|pid| pid.as_u32()),
                comm: p.name().to_string_lossy().into_owned(),
                argv: p
                    .cmd()
                    .iter()
                    .map(|part| part.to_string_lossy().into_owned())
                    .filter(|part| !part.is_empty())
                    .collect(),
                state: 'S',
            })
            .collect()
    }

    fn self_and_ancestors(procs: &[ProcTreeNode]) -> std::collections::HashSet<u32> {
        let parents: HashMap<u32, u32> = procs
            .iter()
            .filter_map(|n| n.ppid.map(|ppid| (n.pid, ppid)))
            .collect();
        let mut protected = std::collections::HashSet::new();
        let mut cur = std::process::id();
        for _ in 0..64 {
            if !protected.insert(cur) {
                break;
            }
            match parents.get(&cur).copied() {
                Some(p) if p > 1 => cur = p,
                _ => break,
            }
        }
        protected
    }

    fn descendants_inclusive(root_pid: u32, procs: &[ProcTreeNode]) -> Vec<u32> {
        let mut children_map: HashMap<u32, Vec<u32>> = HashMap::new();
        for node in procs {
            if let Some(ppid) = node.ppid {
                children_map.entry(ppid).or_default().push(node.pid);
            }
        }
        let mut visited = std::collections::HashSet::new();
        let mut stack = vec![root_pid];
        let mut out = Vec::new();
        while let Some(pid) = stack.pop() {
            if !visited.insert(pid) {
                continue;
            }
            out.push(pid);
            if let Some(children) = children_map.get(&pid) {
                stack.extend(children.iter().copied());
            }
        }
        out
    }

    #[cfg(target_os = "linux")]
    fn pids_with_terminal_env(terminal_id: &str) -> Vec<u32> {
        if terminal_id.is_empty() {
            return Vec::new();
        }
        let needle = format!("OFFDESK_TERMINAL_ID={terminal_id}");
        let needle_bytes = needle.as_bytes();
        let Ok(entries) = std::fs::read_dir("/proc") else {
            return Vec::new();
        };
        let mut matched = Vec::new();
        for entry in entries.flatten() {
            let Some(pid) = entry
                .file_name()
                .to_str()
                .and_then(|s| s.parse::<u32>().ok())
            else {
                continue;
            };
            let Ok(raw) = std::fs::read(entry.path().join("environ")) else {
                continue;
            };
            if raw.split(|b| *b == 0).any(|kv| kv == needle_bytes) {
                matched.push(pid);
            }
        }
        matched
    }

    #[cfg(not(target_os = "linux"))]
    fn pids_with_terminal_env(_terminal_id: &str) -> Vec<u32> {
        Vec::new()
    }

    fn collect_session_pids(
        shell_pid: Option<u32>,
        terminal_id: &str,
        exclude_pid: Option<u32>,
    ) -> Vec<u32> {
        let procs = snapshot_proc_tree();
        let mut protected = self_and_ancestors(&procs);
        protected.insert(0);
        protected.insert(1);
        if let Some(pid) = exclude_pid {
            protected.insert(pid);
        }
        let mut result = Vec::new();
        let mut seen = std::collections::HashSet::new();
        let mut add_tree = |root: u32| {
            for pid in descendants_inclusive(root, &procs) {
                if !protected.contains(&pid) && seen.insert(pid) {
                    result.push(pid);
                }
            }
        };
        if let Some(spid) = shell_pid {
            add_tree(spid);
        }
        for env_pid in pids_with_terminal_env(terminal_id) {
            add_tree(env_pid);
        }
        result
    }

    fn send_graceful_sigterm(shell_pid: Option<u32>, pids: &[u32]) {
        if let Some(spid) = shell_pid {
            if let Some(tpgid) = read_tpgid(spid) {
                send_pgid_signal(tpgid, Sig::Term);
            }
            send_pgid_signal(spid, Sig::Term);
        }
        for &pid in pids {
            send_signal(pid, Sig::Term);
        }
    }

    /// Client-side graceful teardown fallback used when talking to an older
    /// running `pty-daemon` that does not implement `DestroySessionGraceful`.
    pub fn graceful_teardown_process_tree(
        shell_pid: Option<u32>,
        terminal_id: &str,
        timeout_ms: u64,
        daemon_pid: Option<u32>,
    ) {
        let initial_pids = collect_session_pids(shell_pid, terminal_id, daemon_pid);
        if initial_pids.is_empty() {
            return;
        }
        send_graceful_sigterm(shell_pid, &initial_pids);

        let deadline = std::time::Instant::now() + Duration::from_millis(timeout_ms);
        while initial_pids.iter().any(|&pid| is_pid_alive(pid)) {
            if std::time::Instant::now() >= deadline {
                break;
            }
            std::thread::sleep(Duration::from_millis(50));
        }

        let mut survivors = initial_pids;
        for pid in collect_session_pids(shell_pid, terminal_id, daemon_pid) {
            if !survivors.contains(&pid) {
                survivors.push(pid);
            }
        }
        for pid in survivors {
            if is_pid_alive(pid) {
                send_signal(pid, Sig::Kill);
            }
        }
    }

    fn is_coding_agent_node(node: &ProcTreeNode) -> bool {
        let comm = node.comm.to_ascii_lowercase();
        if matches!(comm.as_str(), "claude" | "agy" | "codex") {
            return true;
        }
        // Claude's native versioned binary sometimes appears as e.g. `2.1.332` in comm
        // while argv[0] is `/.../claude` or `claude`. Also handle `node .../claude` / `codex`.
        if let Some(arg0) = node.argv.first() {
            let base = Path::new(arg0)
                .file_name()
                .and_then(|s| s.to_str())
                .unwrap_or("")
                .to_ascii_lowercase();
            if matches!(base.as_str(), "claude" | "agy" | "codex") {
                return true;
            }
        }
        if comm == "node" || comm == "bun" {
            if let Some(script) = node.argv.get(1) {
                let base = Path::new(script)
                    .file_name()
                    .and_then(|s| s.to_str())
                    .unwrap_or("")
                    .to_ascii_lowercase();
                if matches!(base.as_str(), "claude" | "codex") {
                    return true;
                }
            }
        }
        false
    }

    /// Returns true if `(comm, argv)` clearly identifies a known resident MCP
    /// server helper spawned by a coding agent (e.g. `mcp-clickhouse`,
    /// `awslabs.iam-mcp-server`, `outline-codex-mcp`, `morph-mcp`, `mcp-proxy`).
    pub fn is_mcp_server_process(comm: &str, argv: &[String]) -> bool {
        let comm_lc = comm.to_ascii_lowercase();
        // `npm exec` overwrites `process.title` on Linux so `/proc/<pid>/comm`
        // can be e.g. `"npm exec @morph"` instead of bare `"npm"`. Match the
        // leading executable token so shells stay blocked and runtimes match.
        let comm_head = comm_lc.split_whitespace().next().unwrap_or("");
        // Shells and general CLI/build tools are never MCP servers even if an
        // argument happens to mention "mcp" (e.g. `bash -c "cargo test mcp"`).
        if matches!(
            comm_head,
            "sh" | "bash"
                | "zsh"
                | "fish"
                | "dash"
                | "cargo"
                | "rustc"
                | "git"
                | "gh"
                | "pytest"
                | "make"
                | "cmake"
                | "docker"
                | "ssh"
                | "curl"
                | "wget"
                | "offdesk"
                | "sleep"
                | "claude"
                | "agy"
                | "codex"
        ) {
            return false;
        }
        if comm_head.starts_with("mcp-")
            || comm_head.starts_with("mcp_")
            || comm_head.ends_with("-mcp")
            || comm_head.ends_with("_mcp")
            || comm_head == "mcp"
        {
            return true;
        }
        let is_runtime = matches!(
            comm_head,
            "uv" | "uvx"
                | "python"
                | "python3"
                | "node"
                | "npm"
                | "npx"
                | "bun"
                | "deno"
                | "java"
                | "ruby"
        ) || comm_head.starts_with("python3.");
        if !is_runtime {
            return false;
        }
        let joined = argv.join(" ").to_ascii_lowercase();
        if joined.contains("mcp-server")
            || joined.contains("mcp_server")
            || joined.contains("modelcontextprotocol")
            || joined.contains("mcp-proxy")
            || joined.contains("morphmcp")
            || joined.contains("awslabs.")
        {
            return true;
        }
        joined
            .split(|c: char| c.is_whitespace() || matches!(c, '/' | '@' | ':' | ',' | '='))
            .any(|tok| {
                tok == "mcp"
                    || tok.starts_with("mcp-")
                    || tok.starts_with("mcp_")
                    || tok.ends_with("-mcp")
                    || tok.ends_with("_mcp")
            })
    }

    /// True for Claude Code's pre-warmed idle spare PTY pool helper
    /// (`--bg-pty-host` / `--bg-spare` pointing at a `/spare/` socket).
    /// Active workers or real subagents (e.g. `claude --print`) never match.
    fn is_claude_spare_pool_helper(argv: &[String]) -> bool {
        let is_bg_spare = argv
            .iter()
            .any(|tok| tok == "--bg-pty-host" || tok == "--bg-spare");
        let is_spare_socket = argv.iter().any(|tok| tok.contains("/spare/"));
        is_bg_spare && is_spare_socket
    }

    /// True for Codex's resident `codex app-server --listen ...` helper.
    fn is_codex_app_server(node: &ProcTreeNode) -> bool {
        is_coding_agent_node(node)
            && node.argv.iter().any(|tok| tok == "app-server")
            && node
                .argv
                .iter()
                .any(|tok| tok == "--listen" || tok == "--managed-daemon")
    }

    fn has_non_benign_agent_children(
        parent_pid: u32,
        children_map: &HashMap<u32, Vec<&ProcTreeNode>>,
        depth: u8,
    ) -> bool {
        if depth > 4 {
            return true;
        }
        let Some(children) = children_map.get(&parent_pid) else {
            return false;
        };
        for &child in children {
            if is_mcp_server_process(&child.comm, &child.argv)
                || is_claude_spare_pool_helper(&child.argv)
            {
                continue;
            }
            if is_codex_app_server(child) {
                if has_non_benign_agent_children(child.pid, children_map, depth + 1) {
                    return true;
                }
                continue;
            }
            return true;
        }
        false
    }

    /// Pure process-tree check: returns `true` when `shell_pid` has any active
    /// (non-zombie) descendant outside the benign resident set
    /// `{shell, single top-level coding agent, known MCP server subtrees,
    /// idle Claude spare PTY pool, idle Codex app-server}`.
    pub fn has_non_benign_children_in_tree(shell_pid: u32, procs: &[ProcTreeNode]) -> bool {
        let mut children_map: HashMap<u32, Vec<&ProcTreeNode>> = HashMap::new();
        for node in procs {
            if matches!(node.state, 'Z' | 'X' | 'x') {
                continue;
            }
            if let Some(ppid) = node.ppid {
                children_map.entry(ppid).or_default().push(node);
            }
        }

        let Some(direct_children) = children_map.get(&shell_pid) else {
            return false;
        };

        let mut agent_count = 0usize;
        for &child in direct_children {
            if is_coding_agent_node(child) {
                agent_count += 1;
                if agent_count > 1 {
                    return true;
                }
                if has_non_benign_agent_children(child.pid, &children_map, 0) {
                    return true;
                }
            } else {
                // Any non-agent direct child of the shell (e.g. cargo, python,
                // sleep, offdesk msg wait, subshell) blocks hibernation.
                return true;
            }
        }

        false
    }

    /// Inspect the live OS process tree rooted at `shell_pid` and return `true`
    /// if any active non-benign child process is running.
    pub fn has_active_non_benign_children(shell_pid: u32) -> bool {
        let procs = snapshot_proc_tree();
        has_non_benign_children_in_tree(shell_pid, &procs)
    }

    /// Estimate the total memory footprint (`RSS`, `PSS`, `SwapPss`) of a
    /// terminal's process tree (and optional `OFFDESK_TERMINAL_ID` stragglers).
    #[cfg(target_os = "linux")]
    pub fn process_tree_memory(shell_pid: u32, terminal_id: Option<&str>) -> ProcessTreeMemory {
        let procs = snapshot_proc_tree();
        let mut pids = descendants_inclusive(shell_pid, &procs);
        if let Some(tid) = terminal_id {
            for env_pid in pids_with_terminal_env(tid) {
                for p in descendants_inclusive(env_pid, &procs) {
                    if !pids.contains(&p) {
                        pids.push(p);
                    }
                }
            }
        }
        let page_size = unsafe { libc::sysconf(libc::_SC_PAGESIZE) }.max(4096) as u64;
        let mut total = ProcessTreeMemory::default();
        for pid in pids {
            if let Ok(content) = std::fs::read_to_string(format!("/proc/{pid}/smaps_rollup")) {
                let m = parse_smaps_rollup(&content);
                total.rss_bytes = total.rss_bytes.saturating_add(m.rss_bytes);
                total.pss_bytes = total.pss_bytes.saturating_add(m.pss_bytes);
                total.swap_pss_bytes = total.swap_pss_bytes.saturating_add(m.swap_pss_bytes);
            } else if let Ok(statm) = std::fs::read_to_string(format!("/proc/{pid}/statm")) {
                if let Some(rss_pages) = statm
                    .split_whitespace()
                    .nth(1)
                    .and_then(|s| s.parse::<u64>().ok())
                {
                    total.rss_bytes = total
                        .rss_bytes
                        .saturating_add(rss_pages.saturating_mul(page_size));
                }
            }
        }
        total
    }

    #[cfg(not(target_os = "linux"))]
    pub fn process_tree_memory(shell_pid: u32, _terminal_id: Option<&str>) -> ProcessTreeMemory {
        let procs = snapshot_proc_tree();
        let pids: std::collections::HashSet<u32> =
            descendants_inclusive(shell_pid, &procs).into_iter().collect();
        let mut system = sysinfo::System::new();
        system.refresh_processes_specifics(
            sysinfo::ProcessesToUpdate::All,
            true,
            sysinfo::ProcessRefreshKind::nothing().with_memory(),
        );
        let mut total = ProcessTreeMemory::default();
        for (pid, proc_info) in system.processes() {
            if pids.contains(&pid.as_u32()) {
                total.rss_bytes = total.rss_bytes.saturating_add(proc_info.memory());
            }
        }
        total
    }

    /// Total `(utime + stime)` CPU clock ticks accumulated across the terminal's
    /// process tree rooted at `shell_pid`.
    #[cfg(target_os = "linux")]
    pub fn process_tree_cpu_ticks(shell_pid: u32) -> Option<u64> {
        let procs = snapshot_proc_tree();
        let pids = descendants_inclusive(shell_pid, &procs);
        let mut sum = 0u64;
        let mut any = false;
        for pid in pids {
            if let Ok(stat) = std::fs::read_to_string(format!("/proc/{pid}/stat")) {
                if let Some(ticks) = parse_proc_stat_cpu_ticks(&stat) {
                    sum = sum.saturating_add(ticks);
                    any = true;
                }
            }
        }
        any.then_some(sum)
    }

    #[cfg(not(target_os = "linux"))]
    pub fn process_tree_cpu_ticks(_shell_pid: u32) -> Option<u64> {
        None
    }

    /// OS clock ticks per second (`USER_HZ`, typically 100 on Linux).
    #[cfg(windows)]
    pub fn cpu_ticks_per_second() -> u64 {
        100
    }

    /// OS clock ticks per second (`USER_HZ`, typically 100 on Linux).
    #[cfg(unix)]
    pub fn cpu_ticks_per_second() -> u64 {
        let hz = unsafe { libc::sysconf(libc::_SC_CLK_TCK) };
        if hz > 0 {
            hz as u64
        } else {
            100
        }
    }

    /// Compute CPU utilization percentage (0..100*ncpus) from two process-tree
    /// CPU tick snapshots taken `elapsed_ms` apart.
    pub fn cpu_percent_from_tick_delta(
        prev_ticks: u64,
        next_ticks: u64,
        elapsed_ms: u64,
        ticks_per_sec: u64,
    ) -> f64 {
        if elapsed_ms == 0 || ticks_per_sec == 0 {
            return 0.0;
        }
        let delta_ticks = next_ticks.saturating_sub(prev_ticks) as f64;
        let cpu_secs = delta_ticks / (ticks_per_sec as f64);
        let elapsed_secs = (elapsed_ms as f64) / 1000.0;
        (cpu_secs / elapsed_secs) * 100.0
    }

    #[cfg(test)]
    mod tests {
        use super::*;
        use std::sync::atomic::AtomicUsize;

        static TEST_COUNTER: AtomicUsize = AtomicUsize::new(0);

        #[test]
        fn windows_foreground_follows_launchers_not_tools() {
            let p = |pid: u32, parent: u32, started: u64, name: &str| (pid, Some(parent), started, name.to_string());
            let mut listing = vec![
                (10, Some(1), 1, "pwsh.exe".to_string()),
                p(11, 10, 1, "conhost.exe"),
            ];
            assert_eq!(foreground_in(&listing, 10).as_deref(), Some("pwsh"));
            // offdesk-node launch -> node <claude's cli.js> -> its MCP server
            listing.push(p(12, 10, 2, "offdesk-node.exe"));
            listing.push(p(13, 12, 3, "node.exe"));
            listing.push(p(14, 13, 4, "node.exe"));
            assert_eq!(foreground_in(&listing, 10).as_deref(), Some("node"));
            // claude.exe's own tool is not the foreground
            listing.retain(|(pid, ..)| *pid < 13);
            listing.push(p(13, 12, 3, "claude.exe"));
            listing.push(p(14, 13, 4, "bash.exe"));
            assert_eq!(foreground_in(&listing, 10).as_deref(), Some("claude"));
            // npm's codex: node -> codex.exe
            listing.retain(|(pid, ..)| *pid < 13);
            listing.push(p(13, 12, 3, "node.exe"));
            listing.push(p(14, 13, 4, "codex.exe"));
            assert_eq!(foreground_in(&listing, 10).as_deref(), Some("codex"));
        }

        fn start_test_daemon() -> PathBuf {
            let n = TEST_COUNTER.fetch_add(1, Ordering::Relaxed);
            let sock = std::env::temp_dir().join(format!(
                "offdesk-pty-daemon-test-{}-{}.sock",
                std::process::id(),
                n
            ));
            let _ = std::fs::remove_file(&sock);
            let sock_clone = sock.clone();
            std::thread::spawn(move || {
                let _ = run_server(&sock_clone);
            });
            for _ in 0..40 {
                if ping_at(&sock).is_ok() {
                    return sock;
                }
                std::thread::sleep(Duration::from_millis(25));
            }
            panic!("test pty-daemon failed to start at {:?}", sock);
        }

        fn rpc_create(sock: &Path, id: &str, cols: u16, rows: u16) {
            let resp = rpc(
                sock,
                &DaemonRequest::CreateSession {
                    id: id.to_string(),
                    cwd: "/tmp".to_string(),
                    cols,
                    rows,
                    shell: "/bin/sh".to_string(),
                    env: vec![],
                },
            )
            .expect("create rpc");
            assert!(matches!(resp, DaemonResponse::Ok), "{:?}", resp);
        }

        fn wait_for_screen_contains(sock: &Path, id: &str, needle: &str) -> String {
            for _ in 0..80 {
                if let Ok(DaemonResponse::Screen {
                    contents: Some(text),
                }) = rpc(sock, &DaemonRequest::CaptureScreen { id: id.to_string() })
                {
                    if text.contains(needle) {
                        return text;
                    }
                }
                std::thread::sleep(Duration::from_millis(25));
            }
            panic!("screen for {} never contained {:?}", id, needle);
        }

        #[test]
        fn daemon_ping_create_list_and_destroy() {
            let sock = start_test_daemon();
            assert!(ping_at(&sock).unwrap() > 0);
            rpc_create(&sock, "s1", 80, 24);

            let sessions = match rpc(&sock, &DaemonRequest::ListSessions).unwrap() {
                DaemonResponse::Sessions { sessions } => sessions,
                other => panic!("unexpected {:?}", other),
            };
            assert_eq!(sessions.len(), 1);
            assert_eq!(sessions[0].id, "s1");
            assert_eq!(sessions[0].cols, 80);
            assert_eq!(sessions[0].rows, 24);

            let resp = rpc(
                &sock,
                &DaemonRequest::DestroySession {
                    id: "s1".to_string(),
                },
            )
            .unwrap();
            assert!(matches!(resp, DaemonResponse::Ok));
            let _ = std::fs::remove_file(&sock);
        }

        #[test]
        fn daemon_attach_streams_live_io_and_reattach_preserves_screen() {
            let sock = start_test_daemon();
            rpc_create(&sock, "s-io", 80, 24);

            // Attach client 1, run a command, verify live output.
            let stream = NativeAttachStream::connect_at(&sock, "s-io", 80, 24).unwrap();
            let (reader, mut writer) = stream.split();
            writer.send_input(b"echo HELLO_NATIVE_PTY\n").unwrap();

            let screen = wait_for_screen_contains(&sock, "s-io", "HELLO_NATIVE_PTY");
            assert!(screen.contains("HELLO_NATIVE_PTY"));

            // Detach client 1.
            writer.shutdown();
            drop(writer);
            drop(reader);

            // Re-attach client 2: first Output frame must contain the preserved screen state!
            let stream2 = NativeAttachStream::connect_at(&sock, "s-io", 80, 24).unwrap();
            let (mut reader2, writer2) = stream2.split();
            let first = reader2.read_frame().unwrap();
            match first {
                NativeAttachFrame::Output(bytes) => {
                    let s = String::from_utf8_lossy(&bytes);
                    assert!(
                        s.contains("HELLO_NATIVE_PTY"),
                        "reattach initial state missing marker: {:?}",
                        s
                    );
                }
                _ => panic!("expected Output frame on reattach"),
            }
            writer2.shutdown();
            let _ = rpc(
                &sock,
                &DaemonRequest::DestroySession {
                    id: "s-io".to_string(),
                },
            );
            let _ = std::fs::remove_file(&sock);
        }

        #[test]
        fn daemon_resize_and_refresh_redraw() {
            let sock = start_test_daemon();
            rpc_create(&sock, "s-rsz", 80, 24);

            let stream = NativeAttachStream::connect_at(&sock, "s-rsz", 120, 40).unwrap();
            let (mut reader, mut writer) = stream.split();

            // Attaching must preserve the existing PTY size (80x24), never silently resize it.
            writer.send_input(b"stty size\n").unwrap();
            let screen = wait_for_screen_contains(&sock, "s-rsz", "24 80");
            assert!(screen.contains("24 80"));

            // Dynamic resize to 100x30.
            writer.send_resize(100, 30).unwrap();
            std::thread::sleep(Duration::from_millis(50));
            writer.send_input(b"stty size\n").unwrap();
            let screen2 = wait_for_screen_contains(&sock, "s-rsz", "30 100");
            assert!(screen2.contains("30 100"));

            // Refresh must emit a full screen redraw frame containing previous output.
            writer.send_refresh().unwrap();
            let mut saw_redraw = false;
            for _ in 0..20 {
                if let Ok(NativeAttachFrame::Output(bytes)) = reader.read_frame() {
                    if String::from_utf8_lossy(&bytes).contains("30 100") {
                        saw_redraw = true;
                        break;
                    }
                }
            }
            assert!(saw_redraw, "refresh did not emit full screen redraw");

            writer.shutdown();
            let _ = rpc(
                &sock,
                &DaemonRequest::DestroySession {
                    id: "s-rsz".to_string(),
                },
            );
            let _ = std::fs::remove_file(&sock);
        }

        #[test]
        fn daemon_multi_client_simultaneous_attach() {
            let sock = start_test_daemon();
            rpc_create(&sock, "s-multi", 80, 24);

            let s1 = NativeAttachStream::connect_at(&sock, "s-multi", 80, 24).unwrap();
            let s2 = NativeAttachStream::connect_at(&sock, "s-multi", 80, 24).unwrap();
            let (mut r1, mut w1) = s1.split();
            let (mut r2, w2) = s2.split();

            w1.send_input(b"echo MULTI_OK_42\n").unwrap();
            wait_for_screen_contains(&sock, "s-multi", "MULTI_OK_42");

            let read_until = |r: &mut NativeAttachReader| -> bool {
                let mut acc = String::new();
                for _ in 0..30 {
                    if let Ok(NativeAttachFrame::Output(b)) = r.read_frame() {
                        acc.push_str(&String::from_utf8_lossy(&b));
                        if acc.contains("MULTI_OK_42") {
                            return true;
                        }
                    }
                }
                false
            };

            assert!(read_until(&mut r1), "client 1 missed output");
            assert!(read_until(&mut r2), "client 2 missed output");

            w1.shutdown();
            w2.shutdown();
            let _ = rpc(
                &sock,
                &DaemonRequest::DestroySession {
                    id: "s-multi".to_string(),
                },
            );
            let _ = std::fs::remove_file(&sock);
        }

        #[test]
        fn daemon_alt_screen_tui_and_composer_ack() {
            let sock = start_test_daemon();
            rpc_create(&sock, "s-alt", 80, 24);

            let stream = NativeAttachStream::connect_at(&sock, "s-alt", 80, 24).unwrap();
            let (mut reader, mut writer) = stream.split();

            // Enter alternate screen (like vim / Claude Code / htop) and draw text.
            writer
                .send_input(b"printf '\\033[?1049h\\033[2J\\033[HALT_TUI_MARKER'\n")
                .unwrap();
            wait_for_screen_contains(&sock, "s-alt", "ALT_TUI_MARKER");

            // Test Composer paste + Enter + ack.
            writer.send_composer(b"echo COMPOSER_OK").unwrap();
            let mut got_ack = false;
            // Output frames come first; under a loaded parallel test run there can be many
            for _ in 0..500 {
                if let Ok(NativeAttachFrame::ComposerAck(ok)) = reader.read_frame() {
                    assert!(ok);
                    got_ack = true;
                    break;
                }
            }
            assert!(got_ack, "expected ComposerAck(true)");

            writer.shutdown();
            drop(writer);
            drop(reader);

            // Re-attach must restore alternate screen contents.
            let stream2 = NativeAttachStream::connect_at(&sock, "s-alt", 80, 24).unwrap();
            let (mut reader2, writer2) = stream2.split();
            let first = reader2.read_frame().unwrap();
            match first {
                NativeAttachFrame::Output(bytes) => {
                    let s = String::from_utf8_lossy(&bytes);
                    assert!(
                        s.contains("ALT_TUI_MARKER"),
                        "reattach missed alt-screen contents: {:?}",
                        s
                    );
                }
                _ => panic!("expected Output frame on alt-screen reattach"),
            }
            writer2.shutdown();
            let _ = rpc(
                &sock,
                &DaemonRequest::DestroySession {
                    id: "s-alt".to_string(),
                },
            );
            let _ = std::fs::remove_file(&sock);
        }

        #[test]
        fn daemon_shell_exit_emits_died_and_reaps_session() {
            let sock = start_test_daemon();
            rpc_create(&sock, "s-exit", 80, 24);

            let stream = NativeAttachStream::connect_at(&sock, "s-exit", 80, 24).unwrap();
            let (mut reader, mut writer) = stream.split();

            writer.send_input(b"exit\n").unwrap();
            let mut saw_died = false;
            for _ in 0..50 {
                match reader.read_frame() {
                    Ok(NativeAttachFrame::Died) => {
                        saw_died = true;
                        break;
                    }
                    Ok(_) => continue,
                    Err(_) => {
                        saw_died = true;
                        break;
                    }
                }
            }
            assert!(saw_died, "expected Died notification after shell exit");

            // Session should be reaped from ListSessions shortly after exit.
            let mut reaped = false;
            for _ in 0..40 {
                if let Ok(DaemonResponse::Sessions { sessions }) =
                    rpc(&sock, &DaemonRequest::ListSessions)
                {
                    if sessions.is_empty() {
                        reaped = true;
                        break;
                    }
                }
                std::thread::sleep(Duration::from_millis(25));
            }
            assert!(reaped, "exited session was not reaped");
            let _ = std::fs::remove_file(&sock);
        }

        #[test]
        fn try_list_sessions_at_returns_err_on_eof_or_missing_socket() {
            // Missing socket must return Err rather than silently pretending
            // zero sessions are alive.
            let missing = PathBuf::from(format!(
                "/tmp/offdesk-missing-{}.sock",
                uuid::Uuid::new_v4()
            ));
            assert!(try_list_sessions_at(&missing).is_err());

            // A socket that accepts and immediately closes (or fails mid-RPC)
            // must also return Err so callers like SessionWatcher skip the poll.
            let sock = PathBuf::from(format!(
                "/tmp/offdesk-eof-{}.sock",
                uuid::Uuid::new_v4()
            ));
            let _ = std::fs::remove_file(&sock);
            let listener = UnixListener::bind(&sock).unwrap();
            let handle = std::thread::spawn(move || {
                if let Ok((stream, _)) = listener.accept() {
                    drop(stream);
                }
            });
            let result = try_list_sessions_at(&sock);
            let _ = handle.join();
            let _ = std::fs::remove_file(&sock);
            assert!(
                result.is_err(),
                "expected Err when daemon closes connection, got {:?}",
                result
            );
        }

        #[test]
        fn intercept_terminal_queries_answers_dsr_and_da_and_strips_queries() {
            let input = b"hello\x1b[6nworld\x1b[c!\x1b[>0c";
            let (forward, reply) = intercept_terminal_queries(input, (4, 9));
            assert_eq!(forward, b"helloworld!");
            assert_eq!(
                reply.as_deref(),
                Some(&b"\x1b[5;10R\x1b[?62;22c\x1b[>0;276;0c"[..])
            );

            let plain = b"plain text\r\n";
            let (fwd2, rep2) = intercept_terminal_queries(plain, (0, 0));
            assert_eq!(fwd2, plain);
            assert!(rep2.is_none());
        }

        #[test]
        fn sgr_mouse_wheel_drives_daemon_scrollback_without_leaking_to_pty() {
            let (pass, delta) =
                extract_sgr_mouse_for_scrollback(b"\x1b[<64;10;5M\x1b[<64;10;5M");
            assert!(pass.is_empty());
            assert_eq!(delta, 6);

            let (pass2, delta2) =
                extract_sgr_mouse_for_scrollback(b"\x1b[<65;10;5Mabc\x1b[<0;1;1m");
            assert_eq!(pass2, b"abc");
            assert_eq!(delta2, -3);
        }

        #[test]
        fn alacritty_scrollback_up_and_down_reaches_exact_bottom_with_decstbm_and_cjk() {
            let mut term = DaemonTerm::new(10, 60, 1000);
            // Simulate an app like agy that sets a top-anchored scroll region
            // (rows 1..8) while keeping a pinned prompt on rows 9..10.
            term.process(b"\x1b[1;8r\x1b[1;1H");
            for i in 0..40 {
                term.process(format!("LINE_{i:02} 中文测试行\r\n").as_bytes());
            }
            // Pin prompt at bottom.
            term.process(b"\x1b[r\x1b[10;1H> prompt");

            // Live view (offset 0) must show the pinned bottom prompt.
            let (live_bytes, live_off) = term.render_ansi_at_scrollback(0);
            assert_eq!(live_off, 0);
            let live_str = String::from_utf8_lossy(&live_bytes);
            assert!(live_str.contains("> prompt"), "live view missing bottom prompt");
            assert!(live_str.contains("LINE_39"), "live view missing latest line");

            // Scroll up 20 lines: must show older history and hide live cursor.
            let (up_bytes, up_off) = term.render_ansi_at_scrollback(20);
            assert_eq!(up_off, 20);
            let up_str = String::from_utf8_lossy(&up_bytes);
            assert!(up_str.contains("LINE_15"), "scrolled up view missing older history: {up_str}");
            assert!(!up_str.contains("> prompt"), "scrolled up view leaked bottom prompt");
            assert!(up_str.contains("\x1b[?25l"), "scrolled up view should hide cursor");

            // Scroll back down to 0: must restore exact live bottom with prompt & cursor.
            let (down_bytes, down_off) = term.render_ansi_at_scrollback(0);
            assert_eq!(down_off, 0);
            let down_str = String::from_utf8_lossy(&down_bytes);
            assert!(down_str.contains("> prompt"), "scrolled back to bottom missing prompt");
            assert!(down_str.contains("LINE_39"), "scrolled back to bottom missing latest line");
            assert!(down_str.contains("\x1b[?25h"), "scrolled back to bottom should restore cursor");
        }

        /// Screen whose full-width status row (the bottom one) was drawn with
        /// tabs, the way agy draws it: alacritty keeps each tab in its cell.
        fn term_with_tabbed_status_row() -> DaemonTerm {
            let mut term = DaemonTerm::new(6, 40, 1000);
            for i in 0..20 {
                term.process(format!("LINE_{i:02} 中文\r\n").as_bytes());
            }
            // 13 columns, tabs to column 24, then 16 more: exactly 40 columns.
            term.process(b"esc to cancel\t\tauto 0123456789X");
            term
        }

        const TABBED_STATUS_ROW: &str = "esc to cancel           auto 0123456789X";

        #[test]
        fn snapshot_of_tabbed_full_width_row_does_not_shift_the_client() {
            let mut daemon = term_with_tabbed_status_row();
            assert_eq!(
                daemon.capture_contents().lines().last(),
                Some(TABBED_STATUS_ROW)
            );
            for snapshot in [
                daemon.render_ansi_at_scrollback(0).0,
                daemon.render_ansi_with_scrollback(1500),
            ] {
                let mut client = DaemonTerm::new(6, 40, 1000);
                client.process(&snapshot);
                assert_eq!(client.capture_contents(), daemon.capture_contents());
                assert_eq!(client.cursor_position(), daemon.cursor_position());
            }

            // Scrolled back, the same row is history.
            daemon.process(b"\r\nNEXT_1\r\nNEXT_2");
            let mut client = DaemonTerm::new(6, 40, 1000);
            client.process(&daemon.render_ansi_with_scrollback(1500));
            assert_eq!(client.capture_contents(), daemon.capture_contents());

            // A relative redraw that skips unchanged rows lands on the same rows.
            let redraw = "\r\x1b[2A\x1b[Kstatus\n\r\x1b[K中文行".as_bytes();
            daemon.process(redraw);
            client.process(redraw);
            assert_eq!(client.capture_contents(), daemon.capture_contents());
        }

        #[test]
        fn attach_reader_blanks_tabs_in_snapshots_from_older_daemons() {
            // Older daemons keep running across node upgrades and still put the
            // raw tab of each cell in their snapshots.
            for prefix in [
                "\x1b[?2026h\x1b[0m\x1b[r\x1b[2J\x1b[H", // <= 0.33
                "\x1b[?2026h\x1b[?1049l\x1b[0m\x1b[r\x1b[2J\x1b[H",
                "\x1b[?2026h\x1b[?1049h\x1b[0m\x1b[r\x1b[2J\x1b[H",
                "\x1b[?2026h\x1b[?1049l\x1b[0m\x1b[r\x1b[3J\x1b[2J\x1b[H",
            ] {
                let frame = format!("{prefix}\x1b[6;1Hesc to cancel\t  \t       auto 0123456789X\x1b[0m\x1b[?2026lafter\tsnapshot");
                let (mut tx, rx) = UnixStream::pair().unwrap();
                write_bin_frame(&mut tx, TAG_OUTPUT, frame.as_bytes()).unwrap();
                let Ok(NativeAttachFrame::Output(bytes)) =
                    (NativeAttachReader { stream: rx }).read_frame()
                else {
                    panic!("expected an output frame");
                };
                assert_eq!(
                    String::from_utf8_lossy(&bytes),
                    format!("{prefix}\x1b[6;1H{TABBED_STATUS_ROW}\x1b[0m\x1b[?2026lafter\tsnapshot")
                );
            }
        }

        #[test]
        fn attach_reader_leaves_live_output_untouched() {
            for live in [
                "col1\tcol2\r\n",
                "\x1b[?2026h\r\x1b[3A\x1b[Kesc to cancel\t\tauto\x1b[?2026l",
            ] {
                let (mut tx, rx) = UnixStream::pair().unwrap();
                write_bin_frame(&mut tx, TAG_OUTPUT, live.as_bytes()).unwrap();
                let Ok(NativeAttachFrame::Output(bytes)) =
                    (NativeAttachReader { stream: rx }).read_frame()
                else {
                    panic!("expected an output frame");
                };
                assert_eq!(String::from_utf8_lossy(&bytes), live);
            }
        }

        #[test]
        fn replays_mouse_mode_on_attach_when_app_wants_mouse() {
            let mut term = DaemonTerm::new(24, 80, 1000);
            // Simulate Claude Code entering alt-screen and enabling SGR button+drag mouse reporting.
            term.process(b"\x1b[?1049h\x1b[?1002h\x1b[?1006hClaude Code TUI");
            assert!(term.app_wants_mouse());

            let attach_bytes = term.render_ansi_with_scrollback(1500);
            let attach_str = String::from_utf8_lossy(&attach_bytes);
            assert!(
                attach_str.contains("\x1b[?1002h") && attach_str.contains("\x1b[?1006h"),
                "attach snapshot must replay app's mouse mode so wheel scroll works after reconnect: {attach_str}"
            );
            assert!(
                attach_str.contains("\x1b[?1049h"),
                "attach snapshot must replay alt-screen mode so TUI redraws never leak into client scrollback: {attach_str}"
            );
        }

        #[test]
        fn daemon_session_snapshot_is_backward_compatible_with_older_daemons() {
            let legacy_json = r#"{
                "id": "term-1",
                "pid": 1234,
                "title": "agy",
                "cwd": "/tmp",
                "current_command": "agy",
                "cols": 120,
                "rows": 40,
                "activity_ms": 1700000000000
            }"#;
            let snap: DaemonSessionSnapshot = serde_json::from_str(legacy_json).unwrap();
            assert_eq!(snap.last_output_at, 0);
            assert_eq!(snap.subscriber_count, None);
            assert_eq!(snap.effective_last_output_at(), 1_700_000_000_000);

            let new_json = r#"{
                "id": "term-1",
                "pid": 1234,
                "title": "agy",
                "cwd": "/tmp",
                "current_command": "agy",
                "cols": 120,
                "rows": 40,
                "activity_ms": 1700000000000,
                "last_output_at": 1700000005000,
                "subscriber_count": 2
            }"#;
            let snap2: DaemonSessionSnapshot = serde_json::from_str(new_json).unwrap();
            assert_eq!(snap2.last_output_at, 1_700_000_005_000);
            assert_eq!(snap2.subscriber_count, Some(2));
            assert_eq!(snap2.effective_last_output_at(), 1_700_000_005_000);
        }

        #[test]
        fn last_output_at_updates_on_real_pty_output() {
            let sock = start_test_daemon();
            rpc_create(&sock, "s-out", 80, 24);
            let _ = rpc(
                &sock,
                &DaemonRequest::WriteInput {
                    id: "s-out".to_string(),
                    data_b64: base64::engine::general_purpose::STANDARD
                        .encode(b"echo PING_LAST_OUT\n"),
                },
            );
            wait_for_screen_contains(&sock, "s-out", "PING_LAST_OUT");
            let sessions = try_list_sessions_at(&sock).unwrap();
            let s = sessions.iter().find(|s| s.id == "s-out").unwrap();
            assert!(s.last_output_at > 0, "expected last_output_at > 0");
            assert_eq!(s.subscriber_count, Some(0));

            let _ = destroy_session_graceful_at(&sock, "s-out", 2000);
            let _ = std::fs::remove_file(&sock);
        }

        #[test]
        fn destroy_session_graceful_sends_sigterm_and_reaps_detached_children() {
            let sock = start_test_daemon();
            let id = format!("graceful-{}", uuid::Uuid::new_v4());
            rpc_create(&sock, &id, 80, 24);

            let marker = std::env::temp_dir().join(format!("offdesk-sigterm-{id}"));
            let detached_pid_file = std::env::temp_dir().join(format!("offdesk-detached-{id}"));
            let _ = std::fs::remove_file(&marker);
            let _ = std::fs::remove_file(&detached_pid_file);

            // Spawn a detached (setsid, through perl: macOS has no `setsid` command) sleep child that ignores SIGTERM (simulating
            // an orphaned MCP server) AND a trap-SIGTERM foreground command (simulating
            // agy flushing SQLite WAL cleanly on SIGTERM).
            let cmd = format!(
                "perl -MPOSIX -e 'POSIX::setsid(); exec @ARGV' sh -c 'trap \"\" TERM; echo $$ > {}; sleep 60' >/dev/null 2>&1 </dev/null &\n\
                 sh -c 'trap \"echo CLEAN > {}; exit 0\" TERM; echo READY_GRACEFUL; while true; do sleep 1; done'\n",
                detached_pid_file.display(),
                marker.display()
            );
            let _ = rpc(
                &sock,
                &DaemonRequest::WriteInput {
                    id: id.clone(),
                    data_b64: base64::engine::general_purpose::STANDARD.encode(cmd.as_bytes()),
                },
            );
            wait_for_screen_contains(&sock, &id, "READY_GRACEFUL");

            // Wait briefly for detached child to write its PID file.
            let mut detached_pid: Option<u32> = None;
            for _ in 0..40 {
                if let Ok(s) = std::fs::read_to_string(&detached_pid_file) {
                    if let Ok(p) = s.trim().parse::<u32>() {
                        detached_pid = Some(p);
                        break;
                    }
                }
                std::thread::sleep(Duration::from_millis(25));
            }
            let detached_pid = detached_pid.expect("detached child wrote its pid");
            assert!(is_pid_alive(detached_pid), "detached child should be alive before teardown");

            destroy_session_graceful_at(&sock, &id, 500).expect("graceful destroy succeeded");

            assert!(
                marker.exists(),
                "SIGTERM trap should have run cleanly before SIGKILL"
            );
            // Give kernel a brief moment to clean up after SIGKILL.
            let mut dead = false;
            for _ in 0..20 {
                if !is_pid_alive(detached_pid) {
                    dead = true;
                    break;
                }
                std::thread::sleep(Duration::from_millis(25));
            }
            assert!(
                dead,
                "detached setsid child {detached_pid} must be killed by graceful teardown"
            );

            let _ = std::fs::remove_file(&marker);
            let _ = std::fs::remove_file(&detached_pid_file);
            let _ = std::fs::remove_file(&sock);
        }

        #[test]
        fn destroy_session_graceful_falls_back_cleanly_on_legacy_daemon_eof() {
            // Simulate an older running pty-daemon that accepts Ping / ListSessions /
            // DestroySession, but immediately drops the socket (EOF) when it sees an
            // unknown `destroy_session_graceful` op.
            // Short: macOS's per-user temp dir plus a full UUID passes the 104-byte limit of a
            // unix socket path.
            let sock = std::env::temp_dir().join(format!(
                "odk-legacy-{}.sock",
                &uuid::Uuid::new_v4().simple().to_string()[..12]
            ));
            let _ = std::fs::remove_file(&sock);
            let listener = UnixListener::bind(&sock).unwrap();

            // Spawn a real child carrying OFFDESK_TERMINAL_ID so we verify client-side
            // graceful teardown actually signals and kills it!
            let id = format!("legacy-{}", uuid::Uuid::new_v4());
            let mut child = std::process::Command::new("/bin/sh")
                .args(["-c", "sleep 60"])
                .env("OFFDESK_TERMINAL_ID", &id)
                .spawn()
                .unwrap();
            let child_pid = child.id();

            let destroy_called = Arc::new(AtomicBool::new(false));
            let destroy_called_srv = Arc::clone(&destroy_called);
            let id_srv = id.clone();

            let server = std::thread::spawn(move || {
                for stream in listener.incoming().take(6) {
                    let Ok(mut stream) = stream else { break };
                    let mut len_buf = [0u8; 4];
                    if stream.read_exact(&mut len_buf).is_err() {
                        continue;
                    }
                    let len = u32::from_be_bytes(len_buf) as usize;
                    let mut buf = vec![0u8; len];
                    if stream.read_exact(&mut buf).is_err() {
                        continue;
                    }
                    let val: serde_json::Value = serde_json::from_slice(&buf).unwrap();
                    match val.get("op").and_then(|v| v.as_str()) {
                        Some("list_sessions") => {
                            let _ = write_json_frame(
                                &mut stream,
                                &DaemonResponse::Sessions {
                                    sessions: vec![DaemonSessionSnapshot {
                                        id: id_srv.clone(),
                                        pid: Some(child_pid),
                                        title: String::new(),
                                        cwd: "/tmp".into(),
                                        current_command: None,
                                        cols: 80,
                                        rows: 24,
                                        activity_ms: 1000,
                                        last_output_at: 0,
                                        subscriber_count: None,
                                    }],
                                },
                            );
                        }
                        Some("destroy_session_graceful") => {
                            // Legacy daemon closes socket on unknown op!
                            drop(stream);
                        }
                        Some("ping") => {
                            let _ = write_json_frame(&mut stream, &DaemonResponse::Pong { pid: 999999 });
                        }
                        Some("destroy_session") => {
                            destroy_called_srv.store(true, Ordering::SeqCst);
                            let _ = write_json_frame(&mut stream, &DaemonResponse::Ok);
                            break;
                        }
                        _ => drop(stream),
                    }
                }
            });

            let res = destroy_session_graceful_at(&sock, &id, 500);
            let _ = child.wait();
            let _ = server.join();
            let _ = std::fs::remove_file(&sock);

            assert!(res.is_ok(), "fallback teardown failed: {res:?}");
            assert!(
                destroy_called.load(Ordering::SeqCst),
                "fallback must call legacy DestroySession"
            );
            assert!(!is_pid_alive(child_pid), "child process must be terminated");
        }

        fn node(pid: u32, ppid: Option<u32>, comm: &str, argv: &[&str]) -> ProcTreeNode {
            ProcTreeNode {
                pid,
                ppid,
                comm: comm.to_string(),
                argv: argv.iter().map(|s| s.to_string()).collect(),
                state: 'S',
            }
        }

        #[test]
        fn non_benign_children_allows_shell_agent_and_mcp_servers_only() {
            // Bare shell -> benign
            let bare = vec![node(100, Some(1), "fish", &["fish"])];
            assert!(!has_non_benign_children_in_tree(100, &bare));

            // Shell + idle agy -> benign
            let agy_idle = vec![
                node(100, Some(1), "fish", &["fish"]),
                node(101, Some(100), "agy", &["agy", "--dangerously-skip-permissions"]),
            ];
            assert!(!has_non_benign_children_in_tree(100, &agy_idle));

            // Shell + claude + real MCP server subtrees -> benign
            let claude_with_mcps = vec![
                node(100, Some(1), "fish", &["fish"]),
                node(101, Some(100), "claude", &["/home/u/.local/bin/claude", "--resume", "abc"]),
                node(102, Some(101), "uv", &["uv", "run", "--with", "mcp-clickhouse", "mcp-clickhouse"]),
                node(103, Some(102), "python", &["python", "/cache/bin/mcp-clickhouse"]),
                node(104, Some(101), "uv", &["/usr/bin/uv", "tool", "uvx", "awslabs.iam-mcp-server@latest"]),
                node(105, Some(104), "python", &["python", "/cache/awslabs.iam-mcp-server"]),
                node(106, Some(101), "node", &["node", "/home/u/projects/outline-codex-mcp/src/server.mjs"]),
                node(107, Some(101), "npm exec @morph", &["npm exec @morphllm/morphmcp"]),
                node(108, Some(107), "node", &["node", "/home/u/.npm/_npx/123/morph-mcp"]),
            ];
            assert!(!has_non_benign_children_in_tree(100, &claude_with_mcps));

            // Claude 2.1.33x idle pre-warmed spare PTY pool (`--bg-pty-host` / `--bg-spare`
            // pointing at `/spare/...`) -> benign!
            let mut claude_with_spare = claude_with_mcps.clone();
            claude_with_spare.push(node(
                120,
                Some(101),
                "2.1.337",
                &[
                    "claude bg-pty-host",
                    "--bg-pty-host",
                    "/tmp/cc-daemon-1000/79aad742/spare/5d473893.pty.sock",
                    "200",
                    "50",
                ],
            ));
            claude_with_spare.push(node(
                121,
                Some(120),
                "2.1.337",
                &[
                    "claude bg-spare",
                    "--bg-spare",
                    "/tmp/cc-daemon-1000/79aad742/spare/5d473893.claim.sock",
                ],
            ));
            assert!(!has_non_benign_children_in_tree(100, &claude_with_spare));

            // Active non-spare Claude bg worker or real Claude subagent -> NON-BENIGN!
            let mut claude_active_bg = claude_with_mcps.clone();
            claude_active_bg.push(node(
                122,
                Some(101),
                "2.1.337",
                &[
                    "claude bg-pty-host",
                    "--bg-pty-host",
                    "/tmp/cc-daemon-1000/79aad742/active/worker.pty.sock",
                ],
            ));
            assert!(has_non_benign_children_in_tree(100, &claude_active_bg));

            let mut claude_subagent = claude_with_mcps.clone();
            claude_subagent.push(node(
                123,
                Some(101),
                "claude",
                &["claude", "--print", "subtask"],
            ));
            assert!(has_non_benign_children_in_tree(100, &claude_subagent));

            // Idle Codex `app-server --listen` helper -> benign; with active bash child -> NON-BENIGN!
            let codex_app_server = vec![
                node(100, Some(1), "fish", &["fish"]),
                node(130, Some(100), "codex", &["codex", "resume", "abc"]),
                node(
                    131,
                    Some(130),
                    "codex",
                    &["/home/u/.codex/bin/codex", "app-server", "--listen", "unix://", "--managed-daemon"],
                ),
            ];
            assert!(!has_non_benign_children_in_tree(100, &codex_app_server));
            let mut codex_app_busy = codex_app_server;
            codex_app_busy.push(node(132, Some(131), "bash", &["bash", "-c", "pytest"]));
            assert!(has_non_benign_children_in_tree(100, &codex_app_busy));

            // Shell + claude + Bash tool running cargo test -> NON-BENIGN!
            let mut claude_bash = claude_with_mcps.clone();
            claude_bash.push(node(109, Some(101), "bash", &["bash", "-c", "cargo test mcp-server"]));
            claude_bash.push(node(110, Some(109), "cargo", &["cargo", "test", "mcp-server"]));
            assert!(has_non_benign_children_in_tree(100, &claude_bash));

            // Shell + claude + non-MCP node app -> NON-BENIGN!
            let mut claude_node_app = claude_with_mcps.clone();
            claude_node_app.push(node(111, Some(101), "node", &["node", "server.js"]));
            assert!(has_non_benign_children_in_tree(100, &claude_node_app));

            // Shell + agy + nested subagent agy -> NON-BENIGN!
            let mut agy_sub = agy_idle.clone();
            agy_sub.push(node(112, Some(101), "agy", &["agy", "--print", "task"]));
            assert!(has_non_benign_children_in_tree(100, &agy_sub));

            // Shell + direct non-agent child (`offdesk msg wait` / `sleep`) -> NON-BENIGN!
            let shell_wait = vec![
                node(100, Some(1), "fish", &["fish"]),
                node(113, Some(100), "offdesk", &["offdesk", "msg", "wait"]),
            ];
            assert!(has_non_benign_children_in_tree(100, &shell_wait));

            // Zombie child is ignored -> benign
            let mut zombie = agy_idle;
            zombie.push(ProcTreeNode {
                pid: 114,
                ppid: Some(101),
                comm: "bash".into(),
                argv: vec![],
                state: 'Z',
            });
            assert!(!has_non_benign_children_in_tree(100, &zombie));
        }

        #[test]
        fn parses_smaps_rollup_and_cpu_ticks_accurately() {
            let sample = "\
55c123400000-7fff99999000 ---p 00000000 00:00 0                          [rollup]
Rss:              250000 kB
Pss:              210000 kB
Pss_Dirty:        200000 kB
Swap:              12000 kB
SwapPss:           10000 kB
";
            let mem = parse_smaps_rollup(sample);
            assert_eq!(mem.rss_bytes, 250_000 * 1024);
            assert_eq!(mem.pss_bytes, 210_000 * 1024);
            assert_eq!(mem.swap_pss_bytes, 10_000 * 1024);
            assert_eq!(mem.total_footprint_bytes(), 220_000 * 1024);

            // Stat line with spaces and parens inside comm!
            let stat = "12345 (my (weird) proc) S 100 12345 100 0 -1 4194304 100 0 0 0 150 50 0 0 20 0 1 0 1000";
            assert_eq!(parse_proc_stat_cpu_ticks(stat), Some(200));

            // 50 ticks over 5000ms at 100 Hz = 0.5s / 5.0s = 10% CPU
            let pct = cpu_percent_from_tick_delta(1000, 1050, 5000, 100);
            assert!((pct - 10.0).abs() < 1e-6, "got {pct}");
            assert_eq!(cpu_percent_from_tick_delta(1000, 1000, 5000, 100), 0.0);

            // Live self process memory & cpu ticks on Linux
            #[cfg(target_os = "linux")]
            {
                let self_mem = process_tree_memory(std::process::id(), None);
                assert!(self_mem.total_footprint_bytes() > 0);
                assert!(process_tree_cpu_ticks(std::process::id()).is_some());
            }
        }
    }
}

#[cfg(any(unix, windows))]
pub use unix_impl::*;

#[cfg(not(any(unix, windows)))]
pub mod non_unix_stub {
    use std::path::{Path, PathBuf};

    #[derive(Debug, Clone)]
    pub struct DaemonSessionSnapshot {
        pub id: String,
        pub pid: Option<u32>,
        pub title: String,
        pub cwd: String,
        pub current_command: Option<String>,
        pub cols: u16,
        pub rows: u16,
        pub activity_ms: i64,
        pub last_output_at: i64,
        pub subscriber_count: Option<u32>,
    }

    impl DaemonSessionSnapshot {
        pub fn effective_last_output_at(&self) -> i64 {
            if self.last_output_at > 0 {
                self.last_output_at
            } else {
                self.activity_ms
            }
        }
    }

    #[derive(Debug, Clone, Copy, Default, PartialEq, Eq)]
    pub struct ProcessTreeMemory {
        pub rss_bytes: u64,
        pub pss_bytes: u64,
        pub swap_pss_bytes: u64,
    }

    impl ProcessTreeMemory {
        pub fn total_footprint_bytes(&self) -> u64 {
            let pss_total = self.pss_bytes.saturating_add(self.swap_pss_bytes);
            if pss_total > 0 {
                pss_total
            } else {
                self.rss_bytes
            }
        }
    }

    pub fn default_socket_path() -> PathBuf {
        PathBuf::from("pty-daemon.sock")
    }

    pub fn run_server(_socket_path: &Path) -> Result<(), String> {
        Err("native pty-daemon is only supported on Unix".to_string())
    }

    pub fn ensure_daemon_running() -> Result<PathBuf, String> {
        Err("native pty-daemon is only supported on Unix".to_string())
    }

    pub fn try_list_sessions() -> Result<Vec<DaemonSessionSnapshot>, String> {
        Err("native pty-daemon is only supported on Unix".to_string())
    }

    pub fn destroy_session_graceful(_id: &str, _timeout_ms: u64) -> Result<(), String> {
        Err("native pty-daemon is only supported on Unix".to_string())
    }

    pub fn has_active_non_benign_children(_shell_pid: u32) -> bool {
        false
    }

    pub fn process_tree_memory(_shell_pid: u32, _terminal_id: Option<&str>) -> ProcessTreeMemory {
        ProcessTreeMemory::default()
    }

    pub fn process_tree_cpu_ticks(_shell_pid: u32) -> Option<u64> {
        None
    }

    pub fn cpu_ticks_per_second() -> u64 {
        100
    }

    pub fn cpu_percent_from_tick_delta(
        _prev_ticks: u64,
        _next_ticks: u64,
        _elapsed_ms: u64,
        _ticks_per_sec: u64,
    ) -> f64 {
        0.0
    }
}

#[cfg(not(any(unix, windows)))]
pub use non_unix_stub::*;
