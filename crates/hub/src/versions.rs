//! What this hub runs and the newest release, so every client can say which
//! parts are behind without asking GitHub itself.
//!
//! The newest release is the highest published `v*` tag among the repo's
//! recent GitHub releases (the hub, node and CLI share those tags). The
//! "Latest" marker isn't trusted: publishing a desktop draft by hand ticks it
//! by default. It is fetched at most every 12 hours, in the background: a request never
//! waits on GitHub, it gets the last answer (or none yet). Set
//! `OFFDESK_NO_UPDATE_CHECK` to turn the lookup off.
//!
//! The listing is read from offdesk.dev's copy of it as well as from GitHub:
//! github.com is unreliable from mainland China, offdesk.dev is not, and the
//! copy may lag a release. The newest version either one names wins.

use std::cmp::Ordering as Order;
use std::collections::HashMap;
use std::future::Future;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Mutex, OnceLock};
use std::time::{Duration, Instant};

use offdesk_protocol::RunAgent;

/// This hub's version, the same one `offdesk-hub --version` prints.
pub const HUB_VERSION: &str = env!("CARGO_PKG_VERSION");

/// offdesk.dev's copy of the listing (site/worker.js), then GitHub's own.
const RELEASE_FEEDS: [&str; 2] = [
    "https://offdesk.dev/updates/releases.json",
    "https://api.github.com/repos/zalify/offdesk/releases?per_page=30",
];
/// Releases go out several times a day: a hub that waited 12 hours kept saying it was
/// up to date for a day behind three releases. Two small GETs an hour is cheap.
const REFRESH_EVERY: Duration = Duration::from_secs(60 * 60);
/// After a failed lookup, try again sooner than a successful one.
const RETRY_AFTER: Duration = Duration::from_secs(30 * 60);

struct Cache {
    checked: Option<Instant>,
    ok: bool,
    latest: Option<String>,
}

static CACHE: Mutex<Cache> = Mutex::new(Cache { checked: None, ok: false, latest: None });
static REFRESHING: AtomicBool = AtomicBool::new(false);
static CLIENT: OnceLock<Option<reqwest::Client>> = OnceLock::new();

/// The newest released version, if one has been fetched. Starts a refresh in
/// the background when the last answer is stale.
pub fn latest_release() -> Option<String> {
    if std::env::var_os("OFFDESK_NO_UPDATE_CHECK").is_some() {
        return None;
    }
    let (latest, stale) = {
        let cache = CACHE.lock().unwrap_or_else(|poisoned| poisoned.into_inner());
        let wait = if cache.ok { REFRESH_EVERY } else { RETRY_AFTER };
        (cache.latest.clone(), cache.checked.is_none_or(|at| at.elapsed() >= wait))
    };
    if stale && !REFRESHING.swap(true, Ordering::SeqCst) {
        tokio::spawn(async {
            let fetched = fetch_latest().await;
            if let Err(error) = &fetched {
                tracing::debug!("release check failed: {error}");
            }
            let mut cache = CACHE.lock().unwrap_or_else(|poisoned| poisoned.into_inner());
            cache.checked = Some(Instant::now());
            cache.ok = fetched.is_ok();
            if let Ok(version) = fetched {
                cache.latest = Some(version);
            }
            REFRESHING.store(false, Ordering::SeqCst);
        });
    }
    latest
}

/// A refresh press: look for a release now instead of waiting for the hourly check,
/// and answer with what was found. At most one lookup per `PRESSED_GAP`, so pressing
/// (or anyone calling the open `/api/version?refresh=1`) can't hammer the feeds.
pub async fn check_latest_release_now() -> Option<String> {
    if std::env::var_os("OFFDESK_NO_UPDATE_CHECK").is_some() {
        return None;
    }
    {
        let cache = CACHE.lock().unwrap_or_else(|poisoned| poisoned.into_inner());
        if cache.checked.is_some_and(|at| at.elapsed() < PRESSED_GAP) {
            return cache.latest.clone();
        }
    }
    if REFRESHING.swap(true, Ordering::SeqCst) {
        // A lookup is already under way: its answer lands in the cache shortly.
        tokio::time::sleep(Duration::from_secs(2)).await;
        return CACHE.lock().unwrap_or_else(|poisoned| poisoned.into_inner()).latest.clone();
    }
    let fetched = fetch_latest().await;
    if let Err(error) = &fetched {
        tracing::debug!("release check failed: {error}");
    }
    let mut cache = CACHE.lock().unwrap_or_else(|poisoned| poisoned.into_inner());
    cache.checked = Some(Instant::now());
    cache.ok = fetched.is_ok();
    if let Ok(version) = fetched {
        cache.latest = Some(version);
    }
    REFRESHING.store(false, Ordering::SeqCst);
    cache.latest.clone()
}

/// The shortest time between two pressed lookups.
const PRESSED_GAP: Duration = Duration::from_secs(30);

async fn fetch_latest() -> Result<String, String> {
    let client = CLIENT
        .get_or_init(|| {
            reqwest::Client::builder()
                .timeout(Duration::from_secs(10))
                .user_agent(concat!("offdesk-hub/", env!("CARGO_PKG_VERSION")))
                .build()
                .ok()
        })
        .as_ref()
        .ok_or("no HTTP client")?;
    newest_of(&RELEASE_FEEDS, |url| async move {
        let response = client
            .get(url)
            .header("Accept", "application/vnd.github+json")
            .send()
            .await
            .map_err(|e| e.to_string())?;
        if !response.status().is_success() {
            return Err(format!("{url} answered {}", response.status()));
        }
        let body: serde_json::Value = response.json().await.map_err(|e| e.to_string())?;
        newest_release(&body).ok_or_else(|| format!("no published v* release at {url}"))
    })
    .await
}

/// The newest release any feed names. A feed that fails is skipped; it is an
/// error only when every one does.
async fn newest_of<'a, F, Fut>(feeds: &[&'a str], mut fetch: F) -> Result<String, String>
where
    F: FnMut(&'a str) -> Fut,
    Fut: Future<Output = Result<String, String>>,
{
    let mut newest: Option<String> = None;
    let mut errors = Vec::new();
    for &feed in feeds {
        match fetch(feed).await {
            Ok(version) => {
                if newest.as_deref().is_none_or(|best| is_newer(&version, best)) {
                    newest = Some(version);
                }
            }
            Err(error) => errors.push(error),
        }
    }
    newest.ok_or_else(|| errors.join("; "))
}

/// The highest published, non-pre-release `v*` version in a GitHub releases
/// listing.
pub fn newest_release(releases: &serde_json::Value) -> Option<String> {
    releases
        .as_array()?
        .iter()
        .filter(|release| {
            !release.get("draft").and_then(|v| v.as_bool()).unwrap_or(false)
                && !release.get("prerelease").and_then(|v| v.as_bool()).unwrap_or(false)
        })
        .filter_map(|release| release.get("tag_name")?.as_str().and_then(release_version))
        .reduce(|best, version| if is_newer(&version, &best) { version } else { best })
}

/// `v0.22.0` → `0.22.0`. Other tags (`desktop-v…`, `app-v…`, `ui-…`) are
/// not hub releases.
pub fn release_version(tag: &str) -> Option<String> {
    let version = tag.strip_prefix('v')?;
    parse(version).map(|_| version.to_string())
}

/// Whether `candidate` is a newer release than `current`, by semver
/// precedence: a pre-release (`0.23.0-rc.1`) sorts before its release,
/// `rc.10` after `rc.9`, and `+build` metadata is ignored. Anything
/// unparseable is never newer, so a strange tag can't nag anyone.
pub fn is_newer(candidate: &str, current: &str) -> bool {
    match (parse(candidate), parse(current)) {
        (Some(candidate), Some(current)) => compare(&candidate, &current) == Order::Greater,
        _ => false,
    }
}

struct Version<'a> {
    core: (u64, u64, u64),
    pre: Vec<&'a str>,
}

fn parse(version: &str) -> Option<Version<'_>> {
    let version = version.split_once('+').map_or(version, |(version, _build)| version);
    let (core, pre) = match version.split_once('-') {
        Some((core, pre)) => (core, pre.split('.').collect()),
        None => (version, Vec::new()),
    };
    let mut parts = core.split('.').map(|part| part.parse::<u64>().ok());
    let core = (parts.next()??, parts.next()??, parts.next()??);
    if parts.next().is_some() {
        return None;
    }
    Some(Version { core, pre })
}

fn compare(a: &Version, b: &Version) -> Order {
    a.core.cmp(&b.core).then_with(|| match (a.pre.is_empty(), b.pre.is_empty()) {
        (true, true) => Order::Equal,
        (true, false) => Order::Greater,
        (false, true) => Order::Less,
        (false, false) => {
            for (x, y) in a.pre.iter().zip(&b.pre) {
                let order = match (x.parse::<u64>(), y.parse::<u64>()) {
                    (Ok(x), Ok(y)) => x.cmp(&y),
                    (Ok(_), Err(_)) => Order::Less,
                    (Err(_), Ok(_)) => Order::Greater,
                    (Err(_), Err(_)) => x.cmp(y),
                };
                if order != Order::Equal {
                    return order;
                }
            }
            a.pre.len().cmp(&b.pre.len())
        }
    })
}

const CLI_REFRESH_EVERY: Duration = Duration::from_secs(30 * 60);
const CLI_RETRY_AFTER: Duration = Duration::from_secs(5 * 60);

struct CliVersionEntry {
    checked: Instant,
    ok: bool,
    latest: Option<String>,
}

static CLI_VERSION_CACHE: OnceLock<Mutex<HashMap<RunAgent, CliVersionEntry>>> = OnceLock::new();
static CLI_REFRESHING_CLAUDE: AtomicBool = AtomicBool::new(false);
static CLI_REFRESHING_CODEX: AtomicBool = AtomicBool::new(false);

/// Extracts the first `major.minor.patch` semver token from a CLI `--version` string
/// (e.g. `"2.1.307 (Claude Code)"` -> `"2.1.307"`, `"codex-cli 0.122.0"` -> `"0.122.0"`).
pub fn extract_semver(raw: &str) -> Option<String> {
    for token in raw.split(|c: char| c.is_whitespace() || matches!(c, '(' | ')' | ',' | ';')) {
        let trimmed = token.trim().trim_start_matches(['v', 'V']);
        if trimmed.is_empty() {
            continue;
        }
        if parse(trimmed).is_some() {
            return Some(trimmed.to_string());
        }
    }
    None
}

fn npm_registry_url(agent: RunAgent) -> Option<&'static str> {
    match agent {
        RunAgent::Claude => Some("https://registry.npmjs.org/@anthropic-ai/claude-code/latest"),
        RunAgent::Codex => Some("https://registry.npmjs.org/@openai/codex/latest"),
        RunAgent::Antigravity | RunAgent::Other => None,
    }
}

fn cli_refresh_flag(agent: RunAgent) -> Option<&'static AtomicBool> {
    match agent {
        RunAgent::Claude => Some(&CLI_REFRESHING_CLAUDE),
        RunAgent::Codex => Some(&CLI_REFRESHING_CODEX),
        RunAgent::Antigravity | RunAgent::Other => None,
    }
}

/// Returns the cached latest published CLI semver for a public coding-agent CLI
/// (`claude`, `codex`), refreshing asynchronously in the background when stale.
/// Never blocks the caller and returns `None` when `OFFDESK_NO_UPDATE_CHECK` is set
/// or when no public registry feed exists (e.g. `antigravity`).
pub fn latest_cli_version(agent: RunAgent) -> Option<String> {
    if std::env::var_os("OFFDESK_NO_UPDATE_CHECK").is_some() {
        return None;
    }
    let url = npm_registry_url(agent)?;
    let flag = cli_refresh_flag(agent)?;
    let cache_lock = CLI_VERSION_CACHE.get_or_init(|| Mutex::new(HashMap::new()));
    let (latest, stale) = {
        let cache = cache_lock.lock().unwrap_or_else(|p| p.into_inner());
        match cache.get(&agent) {
            Some(entry) => {
                let wait = if entry.ok { CLI_REFRESH_EVERY } else { CLI_RETRY_AFTER };
                (entry.latest.clone(), entry.checked.elapsed() >= wait)
            }
            None => (None, true),
        }
    };
    if stale && !flag.swap(true, Ordering::SeqCst) {
        tokio::spawn(async move {
            let fetched = fetch_npm_latest(url).await;
            if let Err(err) = &fetched {
                tracing::debug!(?agent, "CLI version check failed: {err}");
            }
            let cache_lock = CLI_VERSION_CACHE.get_or_init(|| Mutex::new(HashMap::new()));
            let mut cache = cache_lock.lock().unwrap_or_else(|p| p.into_inner());
            let prev_latest = cache.get(&agent).and_then(|e| e.latest.clone());
            cache.insert(
                agent,
                CliVersionEntry {
                    checked: Instant::now(),
                    ok: fetched.is_ok(),
                    latest: fetched.ok().or(prev_latest),
                },
            );
            flag.store(false, Ordering::SeqCst);
        });
    }
    latest
}

async fn fetch_npm_latest(url: &str) -> Result<String, String> {
    let client = CLIENT
        .get_or_init(|| {
            reqwest::Client::builder()
                .timeout(Duration::from_secs(10))
                .user_agent(concat!("offdesk-hub/", env!("CARGO_PKG_VERSION")))
                .build()
                .ok()
        })
        .as_ref()
        .ok_or("no HTTP client")?;
    let resp = client.get(url).send().await.map_err(|e| e.to_string())?;
    if !resp.status().is_success() {
        return Err(format!("{url} answered {}", resp.status()));
    }
    let body: serde_json::Value = resp.json().await.map_err(|e| e.to_string())?;
    let raw = body
        .get("version")
        .and_then(|v| v.as_str())
        .ok_or("missing version field")?;
    extract_semver(raw).ok_or_else(|| format!("invalid semver: {raw}"))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn only_hub_release_tags_count() {
        assert_eq!(release_version("v0.22.0").as_deref(), Some("0.22.0"));
        assert_eq!(release_version("v0.23.0-rc.1").as_deref(), Some("0.23.0-rc.1"));
        assert_eq!(release_version("desktop-v0.9.0"), None);
        assert_eq!(release_version("ui-stable-38502574171-1"), None);
        assert_eq!(release_version("vnext"), None);
    }

    #[test]
    fn newer_compares_numbers_not_text() {
        assert!(is_newer("0.22.0", "0.21.4"));
        assert!(is_newer("0.10.0", "0.9.9"));
        assert!(is_newer("1.0.0", "0.99.0"));
        assert!(!is_newer("0.22.0", "0.22.0"));
        assert!(!is_newer("0.21.4", "0.22.0"));
    }

    #[test]
    fn a_release_is_newer_than_its_own_pre_release_but_not_the_reverse() {
        assert!(is_newer("0.23.0", "0.23.0-rc.1"));
        assert!(!is_newer("0.23.0-rc.1", "0.23.0"));
        assert!(is_newer("0.23.0-rc.1", "0.22.0"));
    }

    #[test]
    fn pre_release_numbers_compare_as_numbers_and_build_metadata_is_ignored() {
        assert!(is_newer("0.23.0-rc.10", "0.23.0-rc.9"));
        assert!(!is_newer("0.23.0-rc.9", "0.23.0-rc.10"));
        assert!(is_newer("0.23.0-rc.1.1", "0.23.0-rc.1"));
        assert!(!is_newer("0.23.0+abc", "0.23.0"));
        assert!(is_newer("0.23.1+abc", "0.23.0"));
    }

    #[test]
    fn the_newest_release_ignores_drafts_pre_releases_and_other_tags() {
        let releases = serde_json::json!([
            {"tag_name": "desktop-v0.9.0", "draft": false, "prerelease": false},
            {"tag_name": "v0.24.0", "draft": true, "prerelease": false},
            {"tag_name": "v0.23.1-rc.1", "draft": false, "prerelease": true},
            {"tag_name": "v0.22.0", "draft": false, "prerelease": false},
            {"tag_name": "v0.23.0", "draft": false, "prerelease": false},
            {"tag_name": "ui-stable-1-1", "draft": false, "prerelease": true}
        ]);
        assert_eq!(newest_release(&releases).as_deref(), Some("0.23.0"));
        assert_eq!(newest_release(&serde_json::json!([])), None);
        assert_eq!(newest_release(&serde_json::json!({"message": "rate limited"})), None);
    }

    #[test]
    fn offdesk_dev_is_asked_and_github_too() {
        assert_eq!(RELEASE_FEEDS[0], "https://offdesk.dev/updates/releases.json");
        assert!(RELEASE_FEEDS[1].starts_with("https://api.github.com/repos/zalify/offdesk/releases"));
    }

    async fn newest(answers: [Result<&str, &str>; 2]) -> Result<String, String> {
        newest_of(&["mirror", "github"], |feed| {
            let answer = if feed == "mirror" { answers[0] } else { answers[1] };
            async move { answer.map(str::to_string).map_err(str::to_string) }
        })
        .await
    }

    #[tokio::test]
    async fn the_newest_answer_wins_and_one_feed_is_enough() {
        assert_eq!(newest([Ok("0.24.0"), Ok("0.24.0")]).await.as_deref(), Ok("0.24.0"));
        // offdesk.dev's copy lags a release GitHub has:
        assert_eq!(newest([Ok("0.24.0"), Ok("0.25.0")]).await.as_deref(), Ok("0.25.0"));
        assert_eq!(newest([Ok("0.25.0"), Ok("0.24.0")]).await.as_deref(), Ok("0.25.0"));
        // GitHub unreachable, as from mainland China:
        assert_eq!(newest([Ok("0.25.0"), Err("timed out")]).await.as_deref(), Ok("0.25.0"));
        // offdesk.dev down:
        assert_eq!(newest([Err("offline"), Ok("0.25.0")]).await.as_deref(), Ok("0.25.0"));
        assert_eq!(newest([Err("offline"), Err("rate limited")]).await, Err("offline; rate limited".into()));
    }

    #[test]
    fn nothing_unparseable_is_ever_newer() {
        assert!(!is_newer("latest", "0.22.0"));
        assert!(!is_newer("0.23", "0.22.0"));
        assert!(!is_newer("0.23.0", "dev"));
    }

    #[test]
    fn extracts_cli_semver_from_version_strings() {
        assert_eq!(extract_semver("2.1.307 (Claude Code)").as_deref(), Some("2.1.307"));
        assert_eq!(extract_semver("codex-cli 0.122.0").as_deref(), Some("0.122.0"));
        assert_eq!(extract_semver("agy v1.4.2-rc.1").as_deref(), Some("1.4.2-rc.1"));
        assert_eq!(extract_semver("unknown"), None);
    }
}
