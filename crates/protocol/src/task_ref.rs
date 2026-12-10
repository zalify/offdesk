use serde::{Deserialize, Serialize};
use std::fmt;

/// Default prefix for hub-local task references (`ODK-1`, `ODK-2`, ...).
/// Distinct from cloud issue prefixes (e.g. `OFF-*`).
pub const DEFAULT_LOCAL_TASK_PREFIX: &str = "ODK";

/// Parsed or constructed local task reference (e.g. `ODK-1`).
#[derive(Debug, Clone, PartialEq, Eq, Hash, Serialize, Deserialize)]
pub struct LocalTaskRef {
    pub prefix: String,
    pub seq: u64,
}

impl LocalTaskRef {
    pub fn new(prefix: impl Into<String>, seq: u64) -> Self {
        Self {
            prefix: prefix.into(),
            seq,
        }
    }

    /// Format a task reference string such as `"ODK-1"`.
    pub fn format_ref(prefix: &str, seq: u64) -> String {
        format!("{prefix}-{seq}")
    }

    /// Parse a `<PREFIX>-<SEQ>` task reference where `<PREFIX>` is 1..=16
    /// uppercase ASCII letters/digits starting with a letter, and `<SEQ>` is
    /// a positive base-10 integer without leading zeros.
    pub fn parse_ref(s: &str) -> Option<(String, u64)> {
        let trimmed = s.trim();
        let (prefix, seq_str) = trimmed.split_once('-')?;
        if prefix.is_empty() || prefix.len() > 16 {
            return None;
        }
        let mut chars = prefix.chars();
        let first = chars.next()?;
        if !first.is_ascii_uppercase() {
            return None;
        }
        if !chars.all(|c| c.is_ascii_uppercase() || c.is_ascii_digit()) {
            return None;
        }
        if seq_str.is_empty() || seq_str.starts_with('0') || !seq_str.bytes().all(|b| b.is_ascii_digit()) {
            return None;
        }
        let seq = seq_str.parse::<u64>().ok()?;
        if seq == 0 {
            return None;
        }
        Some((prefix.to_string(), seq))
    }

    /// Returns `true` if `s` is a valid default-prefix local task reference (`ODK-<n>`).
    pub fn is_local_ref(s: &str) -> bool {
        matches!(Self::parse_ref(s), Some((ref prefix, _)) if prefix == DEFAULT_LOCAL_TASK_PREFIX)
    }
}

impl fmt::Display for LocalTaskRef {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        write!(f, "{}-{}", self.prefix, self.seq)
    }
}

/// Persisted record mapping a session to its sequential local task reference (`ODK-*`)
/// and optional promoted cloud reference.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub struct LocalTaskRefRecord {
    pub local_ref: String,
    pub seq: u64,
    pub session_id: String,
    pub title: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub promoted_cloud_ref: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub promoted_list_id: Option<String>,
    pub created_at: i64,
    pub updated_at: i64,
}

/// Git working-tree / index status for a file or directory entry.
#[derive(Debug, Clone, Copy, Default, Serialize, Deserialize, PartialEq, Eq, Hash)]
#[serde(rename_all = "snake_case")]
pub enum FileGitStatus {
    Modified,
    Added,
    Untracked,
    Deleted,
    Renamed,
    Conflict,
    #[default]
    Clean,
}

impl FileGitStatus {
    /// Short single-character status badge (`"M"`, `"A"`, `"?"`, `"D"`, `"R"`, `"U"`, `""`).
    pub const fn short_code(self) -> &'static str {
        match self {
            Self::Modified => "M",
            Self::Added => "A",
            Self::Untracked => "?",
            Self::Deleted => "D",
            Self::Renamed => "R",
            Self::Conflict => "U",
            Self::Clean => "",
        }
    }

    /// Parse a short status code (`"M"`, `"A"`, `"?"`, `"D"`, `"R"`, `"U"`, `""`).
    pub fn from_short_code(code: &str) -> Option<Self> {
        match code {
            "M" => Some(Self::Modified),
            "A" => Some(Self::Added),
            "?" => Some(Self::Untracked),
            "D" => Some(Self::Deleted),
            "R" => Some(Self::Renamed),
            "U" => Some(Self::Conflict),
            "" => Some(Self::Clean),
            _ => None,
        }
    }

    /// Priority used when rolling up child statuses onto a parent directory
    /// (higher wins: Conflict > Modified > Added > Renamed > Deleted > Untracked > Clean).
    pub const fn priority(self) -> u8 {
        match self {
            Self::Clean => 0,
            Self::Untracked => 1,
            Self::Deleted => 2,
            Self::Renamed => 3,
            Self::Added => 4,
            Self::Modified => 5,
            Self::Conflict => 6,
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn default_prefix_is_odk() {
        assert_eq!(DEFAULT_LOCAL_TASK_PREFIX, "ODK");
        assert_eq!(LocalTaskRef::format_ref(DEFAULT_LOCAL_TASK_PREFIX, 1), "ODK-1");
        assert_eq!(LocalTaskRef::new("ODK", 42).to_string(), "ODK-42");
    }

    #[test]
    fn parse_and_validate_refs() {
        assert_eq!(LocalTaskRef::parse_ref("ODK-1"), Some(("ODK".into(), 1)));
        assert_eq!(LocalTaskRef::parse_ref(" ODK-99 "), Some(("ODK".into(), 99)));
        assert_eq!(LocalTaskRef::parse_ref("OFF-162"), Some(("OFF".into(), 162)));

        assert_eq!(LocalTaskRef::parse_ref(""), None);
        assert_eq!(LocalTaskRef::parse_ref("ODK"), None);
        assert_eq!(LocalTaskRef::parse_ref("ODK-"), None);
        assert_eq!(LocalTaskRef::parse_ref("ODK-0"), None);
        assert_eq!(LocalTaskRef::parse_ref("ODK-01"), None);
        assert_eq!(LocalTaskRef::parse_ref("odk-1"), None);
        assert_eq!(LocalTaskRef::parse_ref("123-1"), None);
        assert_eq!(LocalTaskRef::parse_ref("ODK-abc"), None);
        assert_eq!(LocalTaskRef::parse_ref("ODK-1-2"), None);
    }

    #[test]
    fn is_local_ref_distinguishes_odk_from_cloud_refs() {
        assert!(LocalTaskRef::is_local_ref("ODK-1"));
        assert!(LocalTaskRef::is_local_ref("ODK-1042"));
        assert!(!LocalTaskRef::is_local_ref("OFF-162"));
        assert!(!LocalTaskRef::is_local_ref("LIN-12"));
        assert!(!LocalTaskRef::is_local_ref("ODK-0"));
        assert!(!LocalTaskRef::is_local_ref("odk-1"));
    }

    #[test]
    fn record_serde_roundtrip_and_optional_omission() {
        let rec = LocalTaskRefRecord {
            local_ref: "ODK-3".into(),
            seq: 3,
            session_id: "sess-1".into(),
            title: "Fix auth".into(),
            promoted_cloud_ref: None,
            promoted_list_id: None,
            created_at: 1_700_000_000_000,
            updated_at: 1_700_000_000_000,
        };
        let json = serde_json::to_string(&rec).unwrap();
        assert!(!json.contains("promoted_cloud_ref"));
        assert!(!json.contains("promoted_list_id"));
        let back: LocalTaskRefRecord = serde_json::from_str(&json).unwrap();
        assert_eq!(back, rec);

        let promoted = LocalTaskRefRecord {
            promoted_cloud_ref: Some("OFF-162".into()),
            promoted_list_id: Some("list-1".into()),
            ..rec
        };
        let pjson = serde_json::to_string(&promoted).unwrap();
        assert!(pjson.contains("\"promoted_cloud_ref\":\"OFF-162\""));
        let pback: LocalTaskRefRecord = serde_json::from_str(&pjson).unwrap();
        assert_eq!(pback, promoted);
    }

    #[test]
    fn file_git_status_codes_and_serde() {
        let cases = [
            (FileGitStatus::Modified, "M", "\"modified\""),
            (FileGitStatus::Added, "A", "\"added\""),
            (FileGitStatus::Untracked, "?", "\"untracked\""),
            (FileGitStatus::Deleted, "D", "\"deleted\""),
            (FileGitStatus::Renamed, "R", "\"renamed\""),
            (FileGitStatus::Conflict, "U", "\"conflict\""),
            (FileGitStatus::Clean, "", "\"clean\""),
        ];
        for (status, code, expected_json) in cases {
            assert_eq!(status.short_code(), code);
            assert_eq!(FileGitStatus::from_short_code(code), Some(status));
            let json = serde_json::to_string(&status).unwrap();
            assert_eq!(json, expected_json);
            let parsed: FileGitStatus = serde_json::from_str(&json).unwrap();
            assert_eq!(parsed, status);
        }
        assert_eq!(FileGitStatus::from_short_code("X"), None);
    }
}
