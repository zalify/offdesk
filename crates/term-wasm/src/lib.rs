use base64::Engine;
use serde::{Deserialize, Serialize};
use std::borrow::Cow;
use std::collections::HashMap;
use std::sync::{Mutex, OnceLock};

const ANSI_16: [&str; 16] = [
    "#18181b", "#ef4444", "#22c55e", "#eab308", "#60a5fa", "#c084fc", "#2dd4bf", "#d4d4d8",
    "#71717a", "#f87171", "#4ade80", "#facc15", "#93c5fd", "#d8b4fe", "#5eead4", "#fafafa",
];

#[derive(Debug, Clone, Serialize)]
pub struct NativeSpan {
    pub c: usize,
    pub t: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub f: Option<Cow<'static, str>>,
    #[serde(skip_serializing_if = "is_false")]
    pub b: bool,
    #[serde(skip_serializing_if = "is_false")]
    pub i: bool,
    #[serde(skip_serializing_if = "is_false")]
    pub u: bool,
    #[serde(skip_serializing_if = "is_false")]
    pub s: bool,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub h: Option<String>,
}

#[derive(Debug, Clone, Serialize)]
pub struct NativeBgRun {
    pub r: usize,
    pub c: usize,
    pub l: usize,
    pub g: Cow<'static, str>,
}

#[derive(Debug, Clone, Serialize)]
pub struct NativeTermFrame {
    pub cols: u16,
    pub rows: u16,
    pub spans: Vec<Vec<NativeSpan>>,
    pub bgs: Vec<NativeBgRun>,
    pub cursor: Option<(usize, usize)>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub cursor_shape: Option<&'static str>,
    pub display_offset: usize,
    pub history_size: usize,
    pub wants_mouse: bool,
    pub bracketed_paste: bool,
    #[serde(skip_serializing_if = "is_false")]
    pub app_cursor: bool,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub title: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub clipboard_write: Option<String>,
    #[serde(skip_serializing_if = "Vec::is_empty")]
    pub wrapped_rows: Vec<bool>,
}

fn is_false(v: &bool) -> bool {
    !*v
}

fn color_256_hex(idx: u8) -> Cow<'static, str> {
    if (idx as usize) < 16 {
        return Cow::Borrowed(ANSI_16[idx as usize]);
    }
    if idx < 232 {
        let n = idx - 16;
        let r = n / 36;
        let g = (n % 36) / 6;
        let b = n % 6;
        let ch = |v: u8| if v == 0 { 0u8 } else { 55 + v * 40 };
        return Cow::Owned(format!("#{:02x}{:02x}{:02x}", ch(r), ch(g), ch(b)));
    }
    let v = 8 + (idx - 232) * 10;
    Cow::Owned(format!("#{:02x}{:02x}{:02x}", v, v, v))
}

fn resolve_color(color: vt100::Color) -> Option<Cow<'static, str>> {
    match color {
        vt100::Color::Default => None,
        vt100::Color::Idx(idx) => Some(color_256_hex(idx)),
        vt100::Color::Rgb(r, g, b) => Some(Cow::Owned(format!("#{:02x}{:02x}{:02x}", r, g, b))),
    }
}

struct TermInstance {
    parser: vt100::Parser,
    cols: u16,
    rows: u16,
    last_title: String,
    scrollback_offset: usize,
    active_hyperlink: Option<String>,
    hyperlinks: HashMap<(u16, u16), String>,
    pending_clipboard_write: Option<String>,
}

impl TermInstance {
    fn new(cols: u16, rows: u16) -> Self {
        let cols = cols.max(2);
        let rows = rows.max(2);
        Self {
            parser: vt100::Parser::new(rows, cols, 10_000),
            cols,
            rows,
            last_title: String::new(),
            scrollback_offset: 0,
            active_hyperlink: None,
            hyperlinks: HashMap::new(),
            pending_clipboard_write: None,
        }
    }

    fn feed(&mut self, bytes: &[u8]) {
        if bytes.is_empty() {
            return;
        }
        // Scan for OSC 8 hyperlink (`\x1b]8;params;uri(\x07|\x1b\\)`) and OSC 52
        // clipboard write (`\x1b]52;sel;b64(\x07|\x1b\\)`) sequences so web/WASM
        // matches native alacritty behavior.
        let mut idx = 0;
        while idx < bytes.len() {
            let next_osc8 = bytes[idx..].windows(4).position(|w| w == b"\x1b]8;");
            let next_osc52 = bytes[idx..].windows(5).position(|w| w == b"\x1b]52;");
            let next_match = match (next_osc8, next_osc52) {
                (Some(a), Some(b)) => {
                    if a <= b {
                        Some((a, 4, true))
                    } else {
                        Some((b, 5, false))
                    }
                }
                (Some(a), None) => Some((a, 4, true)),
                (None, Some(b)) => Some((b, 5, false)),
                (None, None) => None,
            };
            if let Some((rel, prefix_len, is_osc8)) = next_match {
                let start = idx + rel;
                if start > idx {
                    self.feed_chunk_with_hyperlink(&bytes[idx..start]);
                }
                // Find ST (`\x1b\\`) or BEL (`\x07`)
                let after = &bytes[start + prefix_len..];
                let end_info = after
                    .iter()
                    .enumerate()
                    .find_map(|(i, &b)| {
                        if b == 0x07 {
                            Some((i, 1))
                        } else if b == 0x1b && after.get(i + 1) == Some(&b'\\') {
                            Some((i, 2))
                        } else {
                            None
                        }
                    });
                if let Some((payload_len, term_len)) = end_info {
                    let payload = &after[..payload_len];
                    if let Ok(s) = std::str::from_utf8(payload) {
                        if is_osc8 {
                            if let Some((_, uri)) = s.split_once(';') {
                                if uri.is_empty() {
                                    self.active_hyperlink = None;
                                } else {
                                    self.active_hyperlink = Some(uri.to_string());
                                }
                            }
                        } else if let Some((_, b64)) = s.split_once(';') {
                            let trimmed = b64.trim();
                            if !trimmed.is_empty() && trimmed != "?" {
                                if let Ok(decoded) =
                                    base64::engine::general_purpose::STANDARD.decode(trimmed)
                                {
                                    if let Ok(text) = String::from_utf8(decoded) {
                                        self.pending_clipboard_write = Some(text);
                                    }
                                }
                            }
                        }
                    }
                    idx = start + prefix_len + payload_len + term_len;
                    continue;
                }
            }
            self.feed_chunk_with_hyperlink(&bytes[idx..]);
            break;
        }
        if self.scrollback_offset > 0 {
            self.parser.set_scrollback(self.scrollback_offset);
            self.scrollback_offset = self.parser.screen().scrollback();
        }
    }

    fn feed_chunk_with_hyperlink(&mut self, chunk: &[u8]) {
        if chunk.is_empty() {
            return;
        }
        let (r0, c0) = self.parser.screen().cursor_position();
        self.parser.process(chunk);
        if let Some(uri) = self.active_hyperlink.clone() {
            let (r1, c1) = self.parser.screen().cursor_position();
            if r0 == r1 {
                for c in c0..c1 {
                    self.hyperlinks.insert((r0, c), uri.clone());
                }
            } else if r1 > r0 {
                for c in c0..self.cols {
                    self.hyperlinks.insert((r0, c), uri.clone());
                }
                for r in (r0 + 1)..r1 {
                    for c in 0..self.cols {
                        self.hyperlinks.insert((r, c), uri.clone());
                    }
                }
                for c in 0..c1 {
                    self.hyperlinks.insert((r1, c), uri.clone());
                }
            }
        }
    }

    fn resize(&mut self, cols: u16, rows: u16) {
        let cols = cols.max(2);
        let rows = rows.max(2);
        if self.cols == cols && self.rows == rows {
            return;
        }
        self.cols = cols;
        self.rows = rows;
        self.parser.set_size(rows, cols);
        self.scrollback_offset = self.parser.screen().scrollback();
    }

    fn scroll(&mut self, delta_lines: i32) {
        let next = if delta_lines >= 0 {
            self.scrollback_offset.saturating_add(delta_lines as usize)
        } else {
            self.scrollback_offset
                .saturating_sub(delta_lines.unsigned_abs() as usize)
        };
        self.parser.set_scrollback(next);
        self.scrollback_offset = self.parser.screen().scrollback();
    }

    fn snap_bottom(&mut self) {
        if self.scrollback_offset > 0 {
            self.parser.set_scrollback(0);
            self.scrollback_offset = 0;
        }
    }

    fn history_size(&mut self) -> usize {
        if self.parser.screen().alternate_screen() {
            return 0;
        }
        let prev = self.scrollback_offset;
        self.parser.set_scrollback(usize::MAX);
        let max_scrollback = self.parser.screen().scrollback();
        self.parser.set_scrollback(prev);
        self.scrollback_offset = self.parser.screen().scrollback();
        max_scrollback
    }

    fn plain_lines(&self) -> Vec<String> {
        let screen = self.parser.screen();
        let rows = self.rows as usize;
        let cols = self.cols as usize;
        let mut out = Vec::with_capacity(rows);
        for r in 0..rows {
            let mut line = String::with_capacity(cols);
            for c in 0..cols {
                if let Some(cell) = screen.cell(r as u16, c as u16) {
                    if cell.is_wide_continuation() {
                        continue;
                    }
                    let contents = cell.contents();
                    if contents.is_empty() {
                        line.push(' ');
                    } else {
                        line.push_str(&contents);
                    }
                }
            }
            let trimmed = line.trim_end_matches(' ');
            out.push(trimmed.to_string());
        }
        out
    }

    fn snapshot(&mut self) -> NativeTermFrame {
        let history_size = self.history_size();
        let clipboard_write = self.pending_clipboard_write.take();
        let screen = self.parser.screen();
        let cols = self.cols as usize;
        let rows = self.rows as usize;
        let display_offset = if screen.alternate_screen() {
            0
        } else {
            screen.scrollback()
        };

        let mut spans_by_row = Vec::with_capacity(rows);
        let mut bgs = Vec::new();
        let mut wrapped_rows = Vec::with_capacity(rows);
        let mut any_wrapped = false;

        for vis_row in 0..rows {
            let row_wrapped = screen.row_wrapped(vis_row as u16)
                || wide_char_wrapped_to_next_row(screen, vis_row as u16, self.cols, self.rows);
            if row_wrapped {
                any_wrapped = true;
            }
            wrapped_rows.push(row_wrapped);

            let mut row_spans: Vec<NativeSpan> = Vec::new();
            let mut cur_span: Option<NativeSpan> = None;
            let mut cur_bg: Option<(usize, usize, Cow<'static, str>)> = None;

            for col in 0..cols {
                let Some(cell) = screen.cell(vis_row as u16, col as u16) else {
                    continue;
                };
                if cell.is_wide_continuation() {
                    continue;
                }
                let inverse = cell.inverse();
                let cell_w = if cell.is_wide() { 2 } else { 1 };
                let fg_raw = cell.fgcolor();
                let bg_raw = cell.bgcolor();

                let has_bg = inverse || !matches!(bg_raw, vt100::Color::Default);
                if has_bg {
                    let bg_hex = if inverse {
                        resolve_color(fg_raw).unwrap_or(Cow::Borrowed("#e4e4e7"))
                    } else {
                        resolve_color(bg_raw).unwrap_or(Cow::Borrowed("#131415"))
                    };
                    match &mut cur_bg {
                        Some((start, len, color))
                            if *start + *len == col && *color == bg_hex =>
                        {
                            *len += cell_w;
                        }
                        _ => {
                            if let Some((start, len, color)) = cur_bg.take() {
                                bgs.push(NativeBgRun {
                                    r: vis_row,
                                    c: start,
                                    l: len,
                                    g: color,
                                });
                            }
                            cur_bg = Some((col, cell_w, bg_hex));
                        }
                    }
                } else if let Some((start, len, color)) = cur_bg.take() {
                    bgs.push(NativeBgRun {
                        r: vis_row,
                        c: start,
                        l: len,
                        g: color,
                    });
                }

                let text = cell.contents();
                if text.is_empty() || text == " " {
                    if let Some(sp) = cur_span.take() {
                        row_spans.push(sp);
                    }
                    continue;
                }

                let fg_hex = if inverse {
                    Some(resolve_color(bg_raw).unwrap_or(Cow::Borrowed("#131415")))
                } else {
                    resolve_color(fg_raw)
                };
                let bold = cell.bold();
                let italic = cell.italic();
                let underline = cell.underline();
                let hyperlink = if display_offset == 0 {
                    self.hyperlinks.get(&(vis_row as u16, col as u16)).cloned()
                } else {
                    None
                };

                let can_merge = match &cur_span {
                    Some(sp) => {
                        let expected_col = sp.c + display_width_cells(&sp.t);
                        expected_col == col
                            && sp.f == fg_hex
                            && sp.b == bold
                            && sp.i == italic
                            && sp.u == underline
                            && !sp.s
                            && sp.h == hyperlink
                    }
                    None => false,
                };
                if can_merge {
                    if let Some(sp) = &mut cur_span {
                        sp.t.push_str(&text);
                    }
                } else {
                    if let Some(sp) = cur_span.take() {
                        row_spans.push(sp);
                    }
                    cur_span = Some(NativeSpan {
                        c: col,
                        t: text,
                        f: fg_hex,
                        b: bold,
                        i: italic,
                        u: underline,
                        s: false,
                        h: hyperlink,
                    });
                }
            }

            if let Some(sp) = cur_span.take() {
                row_spans.push(sp);
            }
            if let Some((start, len, color)) = cur_bg.take() {
                bgs.push(NativeBgRun {
                    r: vis_row,
                    c: start,
                    l: len,
                    g: color,
                });
            }
            spans_by_row.push(row_spans);
        }

        let cursor = if display_offset == 0 && !screen.hide_cursor() {
            let (r, c) = screen.cursor_position();
            Some((c as usize, r as usize))
        } else {
            None
        };

        let wants_mouse =
            !matches!(screen.mouse_protocol_mode(), vt100::MouseProtocolMode::None);
        let bracketed_paste = screen.bracketed_paste();
        let app_cursor = screen.application_cursor();

        let raw_title = screen.title().to_string();
        let title = if !raw_title.is_empty() && raw_title != self.last_title {
            self.last_title = raw_title.clone();
            Some(raw_title)
        } else {
            None
        };

        NativeTermFrame {
            cols: self.cols,
            rows: self.rows,
            spans: spans_by_row,
            bgs,
            cursor,
            cursor_shape: Some("block"),
            display_offset,
            history_size,
            wants_mouse,
            bracketed_paste,
            app_cursor,
            title,
            clipboard_write,
            wrapped_rows: if any_wrapped { wrapped_rows } else { Vec::new() },
        }
    }
}

/// vt100 moves a double-width character that does not fit in the last column
/// to the next row, but (by design) leaves that row's wrap bit unset and the
/// last cell empty. xterm/alacritty mark it wrapped. Detect the same shape so
/// selection/copy joins the two rows: the last cell is blank, the cell before
/// it holds a glyph, and the next row starts with a wide character.
fn wide_char_wrapped_to_next_row(screen: &vt100::Screen, row: u16, cols: u16, rows: u16) -> bool {
    if cols < 2 || row + 1 >= rows {
        return false;
    }
    let (Some(last), Some(before), Some(next)) = (
        screen.cell(row, cols - 1),
        screen.cell(row, cols - 2),
        screen.cell(row + 1, 0),
    ) else {
        return false;
    };
    !last.has_contents()
        && !last.is_wide_continuation()
        && before.has_contents()
        && before.contents() != " "
        && !before.is_wide_continuation()
        && next.is_wide()
}

fn display_width_cells(s: &str) -> usize {
    s.chars()
        .map(|ch| {
            let cp = ch as u32;
            if is_wide_codepoint(cp) {
                2
            } else {
                1
            }
        })
        .sum()
}

fn is_wide_codepoint(cp: u32) -> bool {
    cp >= 0x1100
        && (cp <= 0x115f
            || cp == 0x2329
            || cp == 0x232a
            || (0x2e80..=0xa4cf).contains(&cp) && cp != 0x303f
            || (0xac00..=0xd7a3).contains(&cp)
            || (0xf900..=0xfaff).contains(&cp)
            || (0xfe10..=0xfe19).contains(&cp)
            || (0xfe30..=0xfe6f).contains(&cp)
            || (0xff00..=0xff60).contains(&cp)
            || (0xffe0..=0xffe6).contains(&cp)
            || (0x1f300..=0x1faff).contains(&cp)
            || (0x20000..=0x3fffd).contains(&cp))
}

#[derive(Deserialize)]
#[serde(tag = "cmd", rename_all = "snake_case")]
enum TermCommand {
    Open { id: String, cols: u16, rows: u16 },
    Feed { id: String, data_b64: String },
    Resize { id: String, cols: u16, rows: u16 },
    Scroll { id: String, delta_lines: i32 },
    SnapBottom { id: String },
    PlainLines { id: String },
    Close { id: String },
}

#[derive(Serialize)]
struct RpcResponse<T: Serialize> {
    ok: bool,
    #[serde(skip_serializing_if = "Option::is_none")]
    result: Option<T>,
    #[serde(skip_serializing_if = "Option::is_none")]
    error: Option<String>,
}

fn instances() -> &'static Mutex<HashMap<String, TermInstance>> {
    static MAP: OnceLock<Mutex<HashMap<String, TermInstance>>> = OnceLock::new();
    MAP.get_or_init(|| Mutex::new(HashMap::new()))
}

pub fn dispatch(input_json: &str) -> String {
    let cmd: TermCommand = match serde_json::from_str(input_json) {
        Ok(c) => c,
        Err(e) => {
            return serde_json::to_string(&RpcResponse::<()>::err(format!("bad command: {e}")))
                .unwrap_or_default();
        }
    };

    let mut map = match instances().lock() {
        Ok(g) => g,
        Err(e) => {
            return serde_json::to_string(&RpcResponse::<()>::err(format!("lock error: {e}")))
                .unwrap_or_default();
        }
    };

    match cmd {
        TermCommand::Open { id, cols, rows } => {
            let mut inst = TermInstance::new(cols, rows);
            let frame = inst.snapshot();
            map.insert(id, inst);
            serde_json::to_string(&RpcResponse::ok(frame)).unwrap_or_default()
        }
        TermCommand::Feed { id, data_b64 } => {
            let bytes = match base64::engine::general_purpose::STANDARD.decode(data_b64.as_bytes())
            {
                Ok(b) => b,
                Err(e) => {
                    return serde_json::to_string(&RpcResponse::<()>::err(format!(
                        "base64 decode: {e}"
                    )))
                    .unwrap_or_default();
                }
            };
            let Some(inst) = map.get_mut(&id) else {
                return serde_json::to_string(&RpcResponse::<()>::err(
                    "terminal not open".to_string(),
                ))
                .unwrap_or_default();
            };
            inst.feed(&bytes);
            let frame = inst.snapshot();
            serde_json::to_string(&RpcResponse::ok(frame)).unwrap_or_default()
        }
        TermCommand::Resize { id, cols, rows } => {
            let inst = map
                .entry(id)
                .or_insert_with(|| TermInstance::new(cols, rows));
            inst.resize(cols, rows);
            let frame = inst.snapshot();
            serde_json::to_string(&RpcResponse::ok(frame)).unwrap_or_default()
        }
        TermCommand::Scroll { id, delta_lines } => {
            let Some(inst) = map.get_mut(&id) else {
                return serde_json::to_string(&RpcResponse::<()>::err(
                    "terminal not open".to_string(),
                ))
                .unwrap_or_default();
            };
            inst.scroll(delta_lines);
            let frame = inst.snapshot();
            serde_json::to_string(&RpcResponse::ok(frame)).unwrap_or_default()
        }
        TermCommand::SnapBottom { id } => {
            let Some(inst) = map.get_mut(&id) else {
                return serde_json::to_string(&RpcResponse::<()>::err(
                    "terminal not open".to_string(),
                ))
                .unwrap_or_default();
            };
            inst.snap_bottom();
            let frame = inst.snapshot();
            serde_json::to_string(&RpcResponse::ok(frame)).unwrap_or_default()
        }
        TermCommand::PlainLines { id } => {
            let Some(inst) = map.get(&id) else {
                return serde_json::to_string(&RpcResponse::<()>::err(
                    "terminal not open".to_string(),
                ))
                .unwrap_or_default();
            };
            let lines = inst.plain_lines();
            serde_json::to_string(&RpcResponse::ok(lines)).unwrap_or_default()
        }
        TermCommand::Close { id } => {
            map.remove(&id);
            serde_json::to_string(&RpcResponse::ok(())).unwrap_or_default()
        }
    }
}

impl<T: Serialize> RpcResponse<T> {
    fn ok(value: T) -> Self {
        Self {
            ok: true,
            result: Some(value),
            error: None,
        }
    }

    fn err(msg: String) -> Self {
        Self {
            ok: false,
            result: None,
            error: Some(msg),
        }
    }
}

/// Allocate `len` bytes in WASM linear memory for JS to write UTF-8 request JSON.
#[no_mangle]
pub extern "C" fn alloc(len: usize) -> *mut u8 {
    let mut buf = Vec::<u8>::with_capacity(len);
    let ptr = buf.as_mut_ptr();
    std::mem::forget(buf);
    ptr
}

/// Free a buffer previously allocated by `alloc` or returned by `term_call`.
#[no_mangle]
pub extern "C" fn dealloc(ptr: *mut u8, len: usize) {
    if ptr.is_null() || len == 0 {
        return;
    }
    unsafe {
        let _ = Vec::from_raw_parts(ptr, len, len);
    }
}

/// Execute a JSON-encoded `TermCommand` and return a packed `(ptr << 32) | len`
/// pointing to UTF-8 JSON `RpcResponse`. Caller must free with `dealloc(ptr, len)`.
#[no_mangle]
pub extern "C" fn term_call(ptr: *const u8, len: usize) -> u64 {
    let input = if ptr.is_null() || len == 0 {
        ""
    } else {
        let slice = unsafe { std::slice::from_raw_parts(ptr, len) };
        std::str::from_utf8(slice).unwrap_or("")
    };
    let out = dispatch(input).into_bytes().into_boxed_slice();
    let out_len = out.len();
    let out_ptr = Box::into_raw(out) as *mut u8;
    ((out_ptr as u64) << 32) | (out_len as u64)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn open_feed_resize_scroll_plain_lines_and_close_round_trip() {
        let open_res: serde_json::Value = serde_json::from_str(&dispatch(
            r#"{"cmd":"open","id":"t1","cols":40,"rows":10}"#,
        ))
        .unwrap();
        assert_eq!(open_res["ok"], true);
        assert_eq!(open_res["result"]["cols"], 40);
        assert_eq!(open_res["result"]["rows"], 10);

        let payload = base64::engine::general_purpose::STANDARD
            .encode(b"\x1b]0;Hello Title\x07\x1b[32mhi \xe4\xb8\xad\xe6\x96\x87\x1b[0m\r\nline2");
        let feed_res: serde_json::Value = serde_json::from_str(&dispatch(&format!(
            r#"{{"cmd":"feed","id":"t1","data_b64":"{payload}"}}"#
        )))
        .unwrap();
        assert_eq!(feed_res["ok"], true);
        assert_eq!(feed_res["result"]["title"], "Hello Title");
        assert!(!feed_res["result"]["spans"][0].as_array().unwrap().is_empty());

        let lines_res: serde_json::Value =
            serde_json::from_str(&dispatch(r#"{"cmd":"plain_lines","id":"t1"}"#)).unwrap();
        assert_eq!(lines_res["ok"], true);
        assert_eq!(lines_res["result"][0], "hi 中文");
        assert_eq!(lines_res["result"][1], "line2");

        let resize_res: serde_json::Value = serde_json::from_str(&dispatch(
            r#"{"cmd":"resize","id":"t1","cols":80,"rows":24}"#,
        ))
        .unwrap();
        assert_eq!(resize_res["ok"], true);
        assert_eq!(resize_res["result"]["cols"], 80);
        assert_eq!(resize_res["result"]["rows"], 24);

        let close_res: serde_json::Value =
            serde_json::from_str(&dispatch(r#"{"cmd":"close","id":"t1"}"#)).unwrap();
        assert_eq!(close_res["ok"], true);
    }

    fn feed_and_snapshot(cols: u16, text: &str) -> (Vec<String>, NativeTermFrame) {
        let mut t = TermInstance::new(cols, 20);
        t.parser.process(text.as_bytes());
        (t.plain_lines(), t.snapshot())
    }

    #[test]
    fn wide_char_in_last_column_wraps_to_next_row() {
        let (lines, frame) = feed_and_snapshot(10, "abcdefghi预x");
        assert_eq!(lines[0], "abcdefghi");
        assert_eq!(lines[1], "预x");
        // Row 1 starts with the wide glyph (cell 0) followed by `x` at cell 2.
        let row1 = &frame.spans[1];
        assert_eq!(row1[0].c, 0);
        assert_eq!(row1[0].t, "预x");
        // vt100 does not set its own wrap bit for this case; the snapshot must
        // still report row 0 as soft-wrapped so selection/copy joins the rows.
        assert_eq!(frame.wrapped_rows.first().copied(), Some(true));
    }

    #[test]
    fn wide_char_fitting_last_two_columns_does_not_wrap() {
        let (lines, frame) = feed_and_snapshot(10, "abcdefgh预x");
        assert_eq!(lines[0], "abcdefgh预");
        assert_eq!(lines[1], "x");
        // The row is genuinely full, so vt100's own wrap bit applies.
        assert_eq!(frame.wrapped_rows.first().copied(), Some(true));
        assert_eq!(frame.spans[0].last().unwrap().t, "abcdefgh预");
    }
}
