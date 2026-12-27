//! Text hygiene for everything a terminal Bot (or the owner) writes into the ledger:
//! ANSI/control stripping, secret redaction and length limits.
//!
//! Rules: over-long input is refused with a clear error and never truncated;
//! control characters and ANSI escape sequences are stripped; secrets matching a
//! small set of patterns are replaced with `[redacted]` before anything is stored,
//! and dynamic Vault secrets can be scrubbed into `[REDACTED:<NAME>]` via
//! [`redact_dynamic_secrets`].

use base64::Engine as _;

pub const MAX_TITLE: usize = 200;
pub const MAX_BODY: usize = 20_000;
pub const MAX_DONE_MEANS: usize = 2_000;
pub const MAX_WAITING_ON: usize = 200;
pub const MAX_COMMENT: usize = 8_000;
pub const MAX_CLOSE_NOTE: usize = 2_000;
pub const MAX_NAME: usize = 40;
pub const MAX_ROLE: usize = 120;
pub const MAX_GROUP: usize = 40;
pub const MAX_DUE_LABEL: usize = 12;
pub const MAX_STATUS_TEXT: usize = 40;

pub const REDACTED: &str = "[redacted]";

/// Strip ANSI escape sequences and control characters. `\n` and `\t` are kept when
/// `multiline` is true; otherwise they become single spaces. `\r` is dropped.
pub fn strip_control(input: &str, multiline: bool) -> String {
    let mut out = String::with_capacity(input.len());
    let mut chars = input.chars().peekable();
    while let Some(c) = chars.next() {
        match c {
            '\u{1b}' => skip_escape(&mut chars),
            // C1 CSI introducer: behaves like ESC [
            '\u{9b}' => skip_csi(&mut chars),
            '\r' => {}
            '\n' | '\t' => {
                if multiline {
                    out.push(c);
                } else {
                    out.push(' ');
                }
            }
            c if c.is_control() => {}
            c => out.push(c),
        }
    }
    out
}

fn skip_csi(chars: &mut std::iter::Peekable<std::str::Chars<'_>>) {
    // Parameter and intermediate bytes, then one final byte in 0x40..=0x7E.
    for c in chars.by_ref() {
        if ('\u{40}'..='\u{7e}').contains(&c) {
            break;
        }
    }
}

fn skip_string_terminated(chars: &mut std::iter::Peekable<std::str::Chars<'_>>) {
    // OSC / DCS / PM / APC: runs until BEL or ST (ESC \).
    while let Some(c) = chars.next() {
        match c {
            '\u{07}' => break,
            '\u{1b}' => {
                if chars.peek() == Some(&'\\') {
                    chars.next();
                }
                break;
            }
            _ => {}
        }
    }
}

fn skip_escape(chars: &mut std::iter::Peekable<std::str::Chars<'_>>) {
    match chars.next() {
        Some('[') => skip_csi(chars),
        Some(']') | Some('P') | Some('X') | Some('^') | Some('_') => skip_string_terminated(chars),
        // nF sequences: ESC, intermediates (0x20..=0x2F), final byte
        Some(c) if ('\u{20}'..='\u{2f}').contains(&c) => {
            for c in chars.by_ref() {
                if !('\u{20}'..='\u{2f}').contains(&c) {
                    break;
                }
            }
        }
        // Two-character escape (ESC 7, ESC =, ...) or a lone trailing ESC
        _ => {}
    }
}

/// Replace secrets with `[redacted]`. Patterns:
/// `sk-[A-Za-z0-9_-]{16,}`, `gh[pousr]_[A-Za-z0-9]{20,}`, `github_pat_[A-Za-z0-9_]{20,}`,
/// `AKIA[0-9A-Z]{16}`, `xox[abposr]-[A-Za-z0-9-]{10,}` and PEM private key blocks.
pub fn redact_secrets(input: &str) -> String {
    let mut s = redact_pem(input);
    s = redact_prefixed(&s, &["sk-"], |b| b.is_ascii_alphanumeric() || b == b'_' || b == b'-', 16, None);
    s = redact_prefixed(
        &s,
        &["ghp_", "gho_", "ghu_", "ghs_", "ghr_"],
        |b| b.is_ascii_alphanumeric(),
        20,
        None,
    );
    s = redact_prefixed(&s, &["github_pat_"], |b| b.is_ascii_alphanumeric() || b == b'_', 20, None);
    s = redact_prefixed(&s, &["AKIA"], |b| b.is_ascii_uppercase() || b.is_ascii_digit(), 16, Some(16));
    s = redact_prefixed(
        &s,
        &["xoxa-", "xoxb-", "xoxp-", "xoxo-", "xoxs-", "xoxr-"],
        |b| b.is_ascii_alphanumeric() || b == b'-',
        10,
        None,
    );
    s
}

/// Replace every `prefix` + run of body bytes (at least `min`, at most `max`) with
/// `[redacted]`. The patterns are ASCII, so matching on bytes keeps UTF-8 intact.
fn redact_prefixed(
    input: &str,
    prefixes: &[&str],
    is_body: fn(u8) -> bool,
    min: usize,
    max: Option<usize>,
) -> String {
    let bytes = input.as_bytes();
    let mut out = String::with_capacity(input.len());
    let mut i = 0;
    let mut copied = 0;
    while i < bytes.len() {
        let hit = prefixes.iter().find(|p| bytes[i..].starts_with(p.as_bytes()));
        if let Some(prefix) = hit {
            let start = i + prefix.len();
            let mut end = start;
            while end < bytes.len() && is_body(bytes[end]) && max.is_none_or(|m| end - start < m) {
                end += 1;
            }
            if end - start >= min {
                out.push_str(&input[copied..i]);
                out.push_str(REDACTED);
                copied = end;
                i = end;
                continue;
            }
        }
        i += 1;
    }
    out.push_str(&input[copied..]);
    out
}

/// `-----BEGIN [A-Z ]*PRIVATE KEY-----` ... `-----END [A-Z ]*PRIVATE KEY-----`.
/// An unterminated block is redacted to the end of the text: leaking half a key is worse
/// than losing the tail of a note.
fn redact_pem(input: &str) -> String {
    const BEGIN: &str = "-----BEGIN ";
    const END: &str = "-----END ";
    const TAIL: &str = "PRIVATE KEY-----";
    let label_ok = |s: &str| s.bytes().all(|b| b.is_ascii_uppercase() || b == b' ');
    let mut out = String::with_capacity(input.len());
    let mut rest = input;
    while let Some(b) = rest.find(BEGIN) {
        let after_begin = &rest[b + BEGIN.len()..];
        let Some(t) = after_begin.find(TAIL) else {
            break;
        };
        if !label_ok(&after_begin[..t]) {
            // Not a private key header; keep the marker text and keep scanning.
            out.push_str(&rest[..b + BEGIN.len()]);
            rest = after_begin;
            continue;
        }
        let body = &after_begin[t + TAIL.len()..];
        out.push_str(&rest[..b]);
        out.push_str(REDACTED);
        // Find the END marker with a valid label.
        let mut scan = body;
        let mut consumed_to = None;
        while let Some(e) = scan.find(END) {
            let after_end = &scan[e + END.len()..];
            if let Some(t2) = after_end.find(TAIL) {
                if label_ok(&after_end[..t2]) {
                    let used = body.len() - after_end.len() + t2 + TAIL.len();
                    consumed_to = Some(used);
                    break;
                }
            }
            scan = after_end;
        }
        match consumed_to {
            Some(used) => rest = &body[used..],
            None => {
                rest = "";
                break;
            }
        }
    }
    out.push_str(rest);
    out
}

/// Minimum length (in bytes) for a dynamic Vault secret to be eligible for scrubbing.
pub const MIN_DYNAMIC_SECRET_LEN: usize = 8;

/// Scrub any dynamic Vault secret values (`len >= 8`), plus their URL-encoded
/// (percent-encoded uppercase/lowercase and form `+` space variants) and
/// base64-encoded (`STANDARD`, `STANDARD_NO_PAD`, `URL_SAFE`, `URL_SAFE_NO_PAD`,
/// plus trailing-newline base64) occurrences, replacing each match with
/// `[REDACTED:<NAME>]`.
///
/// Uses a single-pass longest-match-first scan so longer secrets/encoded variants
/// match before shorter substrings and inserted `[REDACTED:<NAME>]` markers are
/// never re-scanned.
pub fn redact_dynamic_secrets(text: &str, secrets: &[(&str, &str)]) -> String {
    if text.is_empty() || secrets.is_empty() {
        return text.to_string();
    }

    let mut needles: Vec<(String, String)> = Vec::new();
    for &(raw_name, value) in secrets {
        if value.len() < MIN_DYNAMIC_SECRET_LEN {
            continue;
        }
        let placeholder = format_dynamic_placeholder(raw_name);
        let mut variants = Vec::with_capacity(11);
        variants.push(value.to_string());
        variants.extend(url_encode_variants(value));
        variants.extend(base64_variants(value));

        for variant in variants {
            if variant.len() >= MIN_DYNAMIC_SECRET_LEN
                && !needles.iter().any(|(existing, _)| existing == &variant)
            {
                needles.push((variant, placeholder.clone()));
            }
        }
    }

    if needles.is_empty() {
        return text.to_string();
    }

    // Match longer needles first so padded base64, trailing-newline base64, and
    // longer secrets win over shorter prefixes/substrings.
    needles.sort_by(|a, b| b.0.len().cmp(&a.0.len()));

    let mut out = String::with_capacity(text.len());
    let mut i = 0;
    while i < text.len() {
        let rest = &text[i..];
        if let Some((needle, placeholder)) =
            needles.iter().find(|(needle, _)| rest.starts_with(needle.as_str()))
        {
            out.push_str(placeholder);
            i += needle.len();
        } else {
            let ch = rest.chars().next().expect("i < text.len()");
            out.push(ch);
            i += ch.len_utf8();
        }
    }
    out
}

fn format_dynamic_placeholder(raw_name: &str) -> String {
    let cleaned: String = raw_name
        .trim()
        .chars()
        .filter(|c| !c.is_control() && *c != '[' && *c != ']')
        .map(|c| if c.is_whitespace() { '_' } else { c })
        .collect();
    if cleaned.is_empty() {
        "[REDACTED:SECRET]".to_string()
    } else {
        format!("[REDACTED:{cleaned}]")
    }
}

fn lowercase_percent_hex(encoded: &str) -> String {
    let bytes = encoded.as_bytes();
    let mut out = Vec::with_capacity(bytes.len());
    let mut i = 0;
    while i < bytes.len() {
        if bytes[i] == b'%'
            && i + 2 < bytes.len()
            && bytes[i + 1].is_ascii_hexdigit()
            && bytes[i + 2].is_ascii_hexdigit()
        {
            out.push(b'%');
            out.push(bytes[i + 1].to_ascii_lowercase());
            out.push(bytes[i + 2].to_ascii_lowercase());
            i += 3;
        } else {
            out.push(bytes[i]);
            i += 1;
        }
    }
    String::from_utf8(out).unwrap_or_else(|_| encoded.to_string())
}

fn url_encode_variants(value: &str) -> Vec<String> {
    let upper = urlencoding::encode(value).into_owned();
    let mut out = Vec::new();
    if upper != value {
        out.push(upper.clone());
        let lower_hex = lowercase_percent_hex(&upper);
        if lower_hex != upper {
            out.push(lower_hex);
        }
        if upper.contains("%20") {
            let plus = upper.replace("%20", "+");
            out.push(plus.clone());
            let plus_lower = lowercase_percent_hex(&plus);
            if plus_lower != plus {
                out.push(plus_lower);
            }
        }
    }
    out
}

fn base64_variants(value: &str) -> Vec<String> {
    let bytes = value.as_bytes();
    let with_nl = format!("{value}\n");
    let nl_bytes = with_nl.as_bytes();
    vec![
        base64::engine::general_purpose::STANDARD.encode(bytes),
        base64::engine::general_purpose::STANDARD_NO_PAD.encode(bytes),
        base64::engine::general_purpose::URL_SAFE.encode(bytes),
        base64::engine::general_purpose::URL_SAFE_NO_PAD.encode(bytes),
        base64::engine::general_purpose::STANDARD.encode(nl_bytes),
        base64::engine::general_purpose::URL_SAFE.encode(nl_bytes),
    ]
}

/// Scrub dynamic Vault secrets first (preserving `[REDACTED:<NAME>]` labels),
/// then apply static pattern/PEM redaction (`[redacted]`).
pub fn redact_all_secrets(input: &str, dynamic_secrets: &[(&str, &str)]) -> String {
    let after_dynamic = redact_dynamic_secrets(input, dynamic_secrets);
    redact_secrets(&after_dynamic)
}

/// Full pipeline for free text: strip control/ANSI, redact secrets, trim.
pub fn clean_text(input: &str, multiline: bool) -> String {
    redact_secrets(&strip_control(input, multiline)).trim().to_string()
}

/// Full pipeline for free text with dynamic Vault secret scrubbing.
pub fn clean_text_with_secrets(
    input: &str,
    multiline: bool,
    dynamic_secrets: &[(&str, &str)],
) -> String {
    redact_all_secrets(&strip_control(input, multiline), dynamic_secrets)
        .trim()
        .to_string()
}

/// Same without redaction (names, roles, handles).
pub fn clean_plain(input: &str) -> String {
    strip_control(input, false).trim().to_string()
}

/// Refuse (never truncate) text longer than `max` characters.
pub fn check_len(field: &str, value: &str, max: usize) -> Result<(), String> {
    let n = value.chars().count();
    if n > max {
        Err(format!("{field} is too long ({n} characters, the limit is {max})"))
    } else {
        Ok(())
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn strips_ansi_sequences_and_control_chars() {
        let raw = "\u{1b}[31mred\u{1b}[0m \u{1b}]0;title\u{07}ok\u{1b}7 a\u{0}b\u{7}c\r\nline";
        assert_eq!(strip_control(raw, true), "red ok abc\nline");
    }

    #[test]
    fn control_stripping_keeps_newline_and_tab_only_when_multiline() {
        assert_eq!(strip_control("a\tb\nc", true), "a\tb\nc");
        assert_eq!(strip_control("a\tb\nc", false), "a b c");
        assert_eq!(strip_control("x\u{1b}[1;32mY\u{1b}[K", true), "xY");
        assert_eq!(strip_control("a\u{1b}]8;;http://x\u{1b}\\link\u{1b}]8;;\u{1b}\\", true), "alink");
        assert_eq!(strip_control("a\u{9b}31mb", true), "ab");
        assert_eq!(strip_control("文字\u{200b}ok", true), "文字\u{200b}ok");
    }

    #[test]
    fn redacts_each_secret_pattern() {
        let sk = "key sk-abcdefghijklmnop1234 end";
        assert_eq!(redact_secrets(sk), "key [redacted] end");
        assert_eq!(redact_secrets("sk-short"), "sk-short");

        for p in ["ghp", "gho", "ghu", "ghs", "ghr"] {
            let t = format!("t {p}_{} z", "A1b2C3d4E5f6G7h8I9j0");
            assert_eq!(redact_secrets(&t), "t [redacted] z");
        }
        assert_eq!(redact_secrets("ghp_tooshort"), "ghp_tooshort");
        assert_eq!(
            redact_secrets("github_pat_11ABCDEFG0123456789_abcdefghij"),
            "[redacted]"
        );
        assert_eq!(redact_secrets("id AKIAIOSFODNN7EXAMPLE."), "id [redacted].");
        assert_eq!(redact_secrets("AKIASHORT"), "AKIASHORT");
        assert_eq!(redact_secrets("tok xoxb-1234567890-abcdef ok"), "tok [redacted] ok");
        assert_eq!(redact_secrets("xoxb-12"), "xoxb-12");
    }

    #[test]
    fn redacts_pem_private_key_blocks() {
        let pem = "before\n-----BEGIN RSA PRIVATE KEY-----\nMIIEow\nabc\n-----END RSA PRIVATE KEY-----\nafter";
        assert_eq!(redact_secrets(pem), "before\n[redacted]\nafter");
        let ec = "-----BEGIN PRIVATE KEY-----\nxx\n-----END PRIVATE KEY-----";
        assert_eq!(redact_secrets(ec), "[redacted]");
        // A public key block is not a private key.
        let public = "-----BEGIN PUBLIC KEY-----\nxx\n-----END PUBLIC KEY-----";
        assert_eq!(redact_secrets(public), public);
        // Unterminated: redact to the end rather than leak half a key.
        assert_eq!(
            redact_secrets("a -----BEGIN PRIVATE KEY-----\nxx"),
            "a [redacted]"
        );
    }

    #[test]
    fn clean_text_pipeline_strips_redacts_and_trims() {
        let out = clean_text("  \u{1b}[1mtoken sk-abcdefghijklmnop1234\u{1b}[0m \n", true);
        assert_eq!(out, "token [redacted]");
        assert_eq!(clean_text("a\nb", false), "a b");
        assert_eq!(clean_plain(" Bob\u{1b}[0m\n "), "Bob");
    }

    #[test]
    fn length_limits_refuse_instead_of_truncating() {
        assert!(check_len("title", &"a".repeat(MAX_TITLE), MAX_TITLE).is_ok());
        let err = check_len("title", &"a".repeat(MAX_TITLE + 1), MAX_TITLE).unwrap_err();
        assert!(err.contains("title is too long"));
        assert!(err.contains("201"));
        // Characters, not bytes.
        assert!(check_len("name", &"字".repeat(MAX_NAME), MAX_NAME).is_ok());
    }

    #[test]
    fn redact_dynamic_secrets_scrubs_raw_url_encoded_and_base64_variants() {
        let raw_secret = "p@ss/w0rd+val 99";
        let url_upper = urlencoding::encode(raw_secret).into_owned();
        let url_lower = lowercase_percent_hex(&url_upper);
        let url_plus = url_upper.replace("%20", "+");
        let b64_std = base64::engine::general_purpose::STANDARD.encode(raw_secret.as_bytes());
        let b64_nopad =
            base64::engine::general_purpose::STANDARD_NO_PAD.encode(raw_secret.as_bytes());
        let b64_url = base64::engine::general_purpose::URL_SAFE_NO_PAD.encode(raw_secret.as_bytes());
        let b64_nl =
            base64::engine::general_purpose::STANDARD.encode(format!("{raw_secret}\n").as_bytes());

        let text = format!(
            "raw={raw_secret} u1={url_upper} u2={url_lower} u3={url_plus} b1={b64_std} b2={b64_nopad} b3={b64_url} b4={b64_nl}"
        );
        let redacted = redact_dynamic_secrets(&text, &[("DB_PASS", raw_secret)]);
        assert_eq!(
            redacted,
            "raw=[REDACTED:DB_PASS] u1=[REDACTED:DB_PASS] u2=[REDACTED:DB_PASS] u3=[REDACTED:DB_PASS] b1=[REDACTED:DB_PASS] b2=[REDACTED:DB_PASS] b3=[REDACTED:DB_PASS] b4=[REDACTED:DB_PASS]"
        );
    }

    #[test]
    fn redact_dynamic_secrets_ignores_short_values_and_matches_longest_first() {
        let secrets = [
            ("SHORT", "1234567"),
            ("BASE", "alpha_secret"),
            ("EXTENDED", "alpha_secret_extra"),
            ("COLLIDE", "REDACTED"),
        ];
        let text = "keep 1234567, scrub alpha_secret_extra and alpha_secret and REDACTED";
        let out = redact_dynamic_secrets(text, &secrets);
        assert_eq!(
            out,
            "keep 1234567, scrub [REDACTED:EXTENDED] and [REDACTED:BASE] and [REDACTED:COLLIDE]"
        );
    }

    #[test]
    fn clean_text_with_secrets_combines_dynamic_and_static_redaction() {
        let raw = "  \u{1b}[31mdyn=customVaultToken99 static=sk-abcdefghijklmnop1234\u{1b}[0m \n";
        let out = clean_text_with_secrets(raw, true, &[("CUSTOM_API", "customVaultToken99")]);
        assert_eq!(out, "dyn=[REDACTED:CUSTOM_API] static=[redacted]");
    }
}
