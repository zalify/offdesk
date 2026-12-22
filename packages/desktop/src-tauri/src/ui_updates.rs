//! Keep the existing Tauri origin and IPC boundary; only its asset provider changes.
use base64::{engine::general_purpose::STANDARD, Engine};
use offdesk_ui_updates::{Envelope, Loaded, Store, MAX_BUNDLE, MAX_MANIFEST};
use serde::Serialize;
use std::{
    borrow::Cow,
    future::Future,
    sync::{
        atomic::{AtomicBool, Ordering},
        Arc, Mutex,
    },
    time::{Duration, Instant},
};
use tauri::{
    utils::assets::{AssetKey, AssetsIter, CspHash},
    AppHandle, Assets, Emitter, Manager, Runtime,
};

const CHANNEL: &str = match option_env!("OFFDESK_UI_CHANNEL") {
    Some(value) => value,
    None => "stable",
};
pub const PROGRESS_EVENT: &str = "ui-update-progress";
const PROGRESS_EMIT_INTERVAL: Duration = Duration::from_millis(100);
const PROGRESS_EMIT_BYTES: u64 = 64 * 1024;

#[derive(Clone, Copy, Debug, Default, PartialEq, Eq, Serialize)]
#[serde(rename_all = "lowercase")]
pub enum Phase {
    #[default]
    Idle,
    Checking,
    Downloading,
    Verifying,
    Ready,
    Applying,
    Error,
}

#[derive(Default)]
struct Inner {
    store: Option<Store>,
    loaded: Option<Loaded>,
    ready: bool,
    error: Option<String>,
    phase: Phase,
    target_version: Option<String>,
    downloaded_bytes: u64,
    total_bytes: Option<u64>,
    boot_generation: u64,
}

#[derive(Clone, Default)]
pub struct RuntimeState {
    inner: Arc<Mutex<Inner>>,
    checking: Arc<AtomicBool>,
    applying: Arc<AtomicBool>,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Status {
    pub(crate) enabled: bool,
    checking: bool,
    current_version: String,
    pending_version: Option<String>,
    bridge_version: u32,
    channel: String,
    error: Option<String>,
    phase: Phase,
    target_version: Option<String>,
    downloaded_bytes: u64,
    total_bytes: Option<u64>,
    can_apply_in_place: bool,
}

impl RuntimeState {
    fn status(&self) -> Result<Status, String> {
        let inner = self.inner.lock().map_err(|e| e.to_string())?;
        let enabled = inner.store.is_some();
        Ok(Status {
            enabled,
            checking: self.checking.load(Ordering::SeqCst),
            current_version: inner
                .loaded
                .as_ref()
                .map(|l| l.manifest.version.clone())
                .unwrap_or("bundled".into()),
            pending_version: inner
                .store
                .as_ref()
                .and_then(|s| s.status().pending_version),
            bridge_version: offdesk_ui_updates::BRIDGE_VERSION,
            channel: CHANNEL.into(),
            error: inner.error.clone(),
            phase: inner.phase,
            target_version: inner.target_version.clone(),
            downloaded_bytes: inner.downloaded_bytes,
            total_bytes: inner.total_bytes,
            can_apply_in_place: enabled,
        })
    }

    fn set_progress(
        &self,
        phase: Phase,
        target_version: Option<String>,
        downloaded_bytes: u64,
        total_bytes: Option<u64>,
    ) {
        if let Ok(mut inner) = self.inner.lock() {
            inner.phase = phase;
            inner.target_version = target_version;
            inner.downloaded_bytes = downloaded_bytes;
            inner.total_bytes = total_bytes;
            if phase != Phase::Error {
                inner.error = None;
            }
        }
    }

    fn emit_progress<R: Runtime>(&self, app: &AppHandle<R>) {
        if let Ok(status) = self.status() {
            let _ = app.emit(PROGRESS_EVENT, &status);
        }
    }
}

fn should_rollback_for_generation(inner: &Inner, expected_generation: u64) -> bool {
    inner.boot_generation == expected_generation && inner.loaded.is_some() && !inner.ready
}

fn spawn_boot_watchdog<R: Runtime>(
    app: AppHandle<R>,
    state: RuntimeState,
    expected_generation: u64,
) {
    // Recovery does not depend on JavaScript or on a reachable Hub.
    tauri::async_runtime::spawn(async move {
        tokio::time::sleep(Duration::from_secs(45)).await;
        let recover = state
            .inner
            .lock()
            .map(|i| should_rollback_for_generation(&i, expected_generation))
            .unwrap_or(false);
        if recover {
            if let Err(error) = ui_recover(app.clone()) {
                eprintln!("UI rollback: {error}");
            }
        }
    });
}

struct ProgressThrottle {
    last_emit_at: Option<Instant>,
    last_emit_bytes: u64,
}

impl ProgressThrottle {
    fn new() -> Self {
        Self {
            last_emit_at: None,
            last_emit_bytes: 0,
        }
    }

    fn should_emit(&mut self, downloaded_bytes: u64, now: Instant, force: bool) -> bool {
        if force {
            self.last_emit_at = Some(now);
            self.last_emit_bytes = downloaded_bytes;
            return true;
        }
        let elapsed_ok = self
            .last_emit_at
            .is_none_or(|t| now.saturating_duration_since(t) >= PROGRESS_EMIT_INTERVAL);
        let bytes_ok =
            downloaded_bytes.saturating_sub(self.last_emit_bytes) >= PROGRESS_EMIT_BYTES;
        if elapsed_ok || bytes_ok {
            self.last_emit_at = Some(now);
            self.last_emit_bytes = downloaded_bytes;
            true
        } else {
            false
        }
    }
}

pub struct UpdatingAssets<R: Runtime> {
    bundled: Box<dyn Assets<R>>,
    state: RuntimeState,
}
impl<R: Runtime> UpdatingAssets<R> {
    pub fn new(bundled: Box<dyn Assets<R>>, state: RuntimeState) -> Self {
        Self { bundled, state }
    }
}
impl<R: Runtime> Assets<R> for UpdatingAssets<R> {
    fn get(&self, key: &AssetKey) -> Option<Cow<'_, [u8]>> {
        let inner = self.state.inner.lock().ok()?;
        if let Some(loaded) = &inner.loaded {
            // No per-file fallback to a different version. Tauri handles SPA routing.
            return loaded
                .files
                .get(key.as_ref().trim_start_matches('/'))
                .map(|b| Cow::Owned(b.clone()));
        }
        self.bundled.get(key)
    }
    fn iter(&self) -> Box<AssetsIter<'_>> {
        self.bundled.iter()
    }
    fn csp_hashes(&self, path: &AssetKey) -> Box<dyn Iterator<Item = CspHash<'_>> + '_> {
        self.bundled.csp_hashes(path)
    }
}

pub fn plugin<R: Runtime>(state: RuntimeState) -> tauri::plugin::TauriPlugin<R> {
    tauri::plugin::Builder::new("ui-releases")
        .setup(move |app, _| {
            // Plugin setup precedes window creation. In particular, Android path APIs
            // must never run from the WebView asset/navigation callback.
            let result = (|| -> Result<Option<(Store, Option<Loaded>)>, String> {
                if tauri::is_dev() {
                    return Ok(None);
                }
                #[cfg(mobile)]
                if !crate::secure::configured(app)
                    && crate::mobile_hub::configured_hub_url(app).is_some()
                {
                    return Ok(None); // Legacy remote Hub pages have no trusted UI update bridge.
                }
                let Some(encoded) = option_env!("OFFDESK_UI_PUBLIC_KEY").filter(|s| !s.is_empty())
                else {
                    return Ok(None);
                };
                if !matches!(CHANNEL, "rc" | "stable") {
                    return Err("Unknown UI release channel".into());
                }
                let key: [u8; 32] = STANDARD
                    .decode(encoded)
                    .map_err(|e| e.to_string())?
                    .try_into()
                    .map_err(|_| "Invalid UI public key")?;
                let root = app
                    .path()
                    .app_data_dir()
                    .map_err(|e| e.to_string())?
                    .join("ui-releases")
                    .join(CHANNEL);
                let mut store = Store::open(root, key, CHANNEL, std::env::consts::OS)?;
                let loaded = store.begin_boot()?;
                Ok(Some((store, loaded)))
            })();
            let (boot_generation, needs_watchdog) = {
                let mut inner = state.inner.lock().map_err(|e| e.to_string())?;
                match result {
                    Ok(Some((store, loaded))) => {
                        inner.store = Some(store);
                        inner.loaded = loaded;
                        inner.boot_generation = inner.boot_generation.wrapping_add(1);
                    }
                    Ok(None) => {}
                    Err(error) => {
                        eprintln!("UI update recovery: {error}");
                        inner.error = Some(error);
                        inner.phase = Phase::Error;
                    }
                }
                (inner.boot_generation, inner.loaded.is_some())
            };
            let background = app.clone();
            tauri::async_runtime::spawn(async move {
                tokio::time::sleep(Duration::from_secs(5)).await;
                let _ = ui_check(background).await;
            });
            if needs_watchdog {
                spawn_boot_watchdog(app.clone(), state.clone(), boot_generation);
            }
            Ok(())
        })
        .build()
}
#[tauri::command]
pub fn ui_status<R: Runtime>(app: AppHandle<R>) -> Result<Status, String> {
    app.state::<RuntimeState>().status()
}
#[tauri::command]
pub fn ui_ready<R: Runtime>(app: AppHandle<R>, version: String) -> Result<(), String> {
    let state = app.state::<RuntimeState>();
    let mut inner = state.inner.lock().map_err(|e| e.to_string())?;
    if inner.loaded.is_some() {
        inner
            .store
            .as_mut()
            .ok_or("UI store unavailable")?
            .ready(&version)?;
    } else if version != "bundled" {
        return Err("Unexpected UI version".into());
    }
    inner.ready = true;
    Ok(())
}
fn bust_reload_url(current: &tauri::Url, cache_key: &str) -> tauri::Url {
    let mut next = current.clone();
    let pairs: Vec<(String, String)> = current
        .query_pairs()
        .filter(|(k, _)| k != "_ui_rev")
        .map(|(k, v)| (k.into_owned(), v.into_owned()))
        .collect();
    {
        let mut serializer = next.query_pairs_mut();
        serializer.clear();
        for (k, v) in pairs {
            serializer.append_pair(&k, &v);
        }
        serializer.append_pair("_ui_rev", cache_key);
    }
    next
}

fn reload_webview_uncached<R: Runtime>(
    window: &tauri::WebviewWindow<R>,
    cache_key: &str,
) -> Result<(), String> {
    if let Ok(current) = window.url() {
        let next = bust_reload_url(&current, cache_key);
        if window.navigate(next).is_ok() {
            return Ok(());
        }
    }
    window.reload().map_err(|e| e.to_string())
}

#[tauri::command]
pub fn ui_recover<R: Runtime>(app: AppHandle<R>) -> Result<(), String> {
    let state = app.state::<RuntimeState>().inner().clone();
    let (next_generation, needs_watchdog) = {
        let mut inner = state.inner.lock().map_err(|e| e.to_string())?;
        let store = inner.store.as_mut().ok_or("UI updates unavailable")?;
        inner.loaded = store.rollback()?;
        inner.ready = false;
        inner.phase = Phase::Idle;
        inner.target_version = None;
        inner.downloaded_bytes = 0;
        inner.total_bytes = None;
        inner.boot_generation = inner.boot_generation.wrapping_add(1);
        (inner.boot_generation, inner.loaded.is_some())
    };
    if needs_watchdog {
        spawn_boot_watchdog(app.clone(), state, next_generation);
    }
    let window = app.get_webview_window("main").ok_or("Missing main window")?;
    reload_webview_uncached(&window, &format!("recover-{next_generation}"))
}

struct FlagGuard(Arc<AtomicBool>);
impl Drop for FlagGuard {
    fn drop(&mut self) {
        self.0.store(false, Ordering::SeqCst);
    }
}

#[tauri::command]
pub async fn ui_apply<R: Runtime>(app: AppHandle<R>) -> Result<bool, String> {
    let state = app.state::<RuntimeState>().inner().clone();
    if state.applying.swap(true, Ordering::SeqCst) {
        return Ok(false);
    }
    let _guard = FlagGuard(state.applying.clone());

    let pending_version = {
        let inner = state.inner.lock().map_err(|e| e.to_string())?;
        if inner.store.is_none() {
            return Ok(false);
        }
        inner
            .store
            .as_ref()
            .and_then(|s| s.status().pending_version)
    };
    let Some(pending_version) = pending_version else {
        return Ok(false);
    };

    state.set_progress(Phase::Applying, Some(pending_version.clone()), 0, None);
    state.emit_progress(&app);

    // Desktop shells restart cleanly instead of hot-reloading WKWebView in place:
    // WKWebView on macOS can serve a cached `bundled` index.html across `window.reload()`,
    // causing `ui_ready("bundled")` to mismatch the staged version and trigger a 45s
    // watchdog rollback that leaves `highest_sequence` pinned to the rolled-back release.
    // Keeping `pending` intact in `state.json` and calling `app.request_restart()` lets the
    // new process run `store.begin_boot()` before the WebView exists, with a clean cache.
    #[cfg(desktop)]
    {
        app.request_restart();
        Ok(true)
    }

    #[cfg(not(desktop))]
    {
        let state_for_boot = state.clone();
        let boot_res: Result<Option<(u64, bool)>, String> =
            tauri::async_runtime::spawn_blocking(move || {
                let mut inner = state_for_boot.inner.lock().map_err(|e| e.to_string())?;
                let Some(store) = inner.store.as_mut() else {
                    return Ok(None);
                };
                if store.status().pending_version.is_none() {
                    return Ok(None);
                }
                let loaded = store.begin_boot()?;
                inner.loaded = loaded;
                inner.ready = false;
                inner.error = None;
                inner.phase = Phase::Idle;
                inner.target_version = None;
                inner.downloaded_bytes = 0;
                inner.total_bytes = None;
                inner.boot_generation = inner.boot_generation.wrapping_add(1);
                Ok(Some((inner.boot_generation, inner.loaded.is_some())))
            })
            .await
            .map_err(|e| e.to_string())?;

        match boot_res {
            Ok(Some((boot_generation, needs_watchdog))) => {
                state.emit_progress(&app);
                if needs_watchdog {
                    spawn_boot_watchdog(app.clone(), state.clone(), boot_generation);
                }
                if let Some(window) = app.get_webview_window("main") {
                    let _ = reload_webview_uncached(&window, &pending_version);
                }
                Ok(true)
            }
            Ok(None) => {
                state.set_progress(Phase::Idle, None, 0, None);
                state.emit_progress(&app);
                Ok(false)
            }
            Err(error) => {
                if let Ok(mut inner) = state.inner.lock() {
                    inner.error = Some(error.clone());
                    inner.phase = Phase::Error;
                }
                state.emit_progress(&app);
                Err(error)
            }
        }
    }
}

#[tauri::command]
pub async fn ui_check<R: Runtime>(app: AppHandle<R>) -> Result<Status, String> {
    let state = app.state::<RuntimeState>().inner().clone();
    if !state.status()?.enabled {
        return state.status();
    }
    if state.checking.swap(true, Ordering::SeqCst) {
        return state.status();
    }
    let guard = FlagGuard(state.checking.clone());
    state.set_progress(Phase::Checking, None, 0, None);
    state.emit_progress(&app);

    let result = check(&app, &state).await;
    match &result {
        Ok(Checked::Staged) => {
            if let Ok(mut inner) = state.inner.lock() {
                let pending = inner
                    .store
                    .as_ref()
                    .and_then(|s| s.status().pending_version);
                inner.error = None;
                inner.phase = if pending.is_some() {
                    Phase::Ready
                } else {
                    Phase::Idle
                };
                if pending.is_some() {
                    inner.target_version = pending;
                }
            }
        }
        Ok(Checked::Current) => {
            if let Ok(mut inner) = state.inner.lock() {
                let pending = inner
                    .store
                    .as_ref()
                    .and_then(|s| s.status().pending_version);
                inner.error = None;
                if let Some(version) = pending {
                    inner.phase = Phase::Ready;
                    inner.target_version = Some(version);
                } else {
                    inner.phase = Phase::Idle;
                    inner.target_version = None;
                    inner.downloaded_bytes = 0;
                    inner.total_bytes = None;
                }
            }
        }
        Err(error) => {
            if let Ok(mut inner) = state.inner.lock() {
                inner.error = Some(error.clone());
                inner.phase = Phase::Error;
            }
        }
    }
    drop(guard);
    state.emit_progress(&app);
    result?;
    state.status()
}

async fn download<F>(
    client: &reqwest::Client,
    url: &str,
    limit: usize,
    timeout: Option<Duration>,
    mut on_progress: F,
) -> Result<Vec<u8>, String>
where
    F: FnMut(u64, Option<u64>),
{
    let mut request = client.get(url).header("Cache-Control", "no-cache");
    if let Some(timeout) = timeout {
        request = request.timeout(timeout);
    }
    let mut response = request
        .send()
        .await
        .map_err(|e| e.to_string())?
        .error_for_status()
        .map_err(|e| e.to_string())?;
    let total = response.content_length();
    if total.is_some_and(|n| n > limit as u64) {
        return Err("UI download exceeds limit".into());
    }
    let mut bytes = Vec::new();
    let mut throttle = ProgressThrottle::new();
    while let Some(chunk) = response.chunk().await.map_err(|e| e.to_string())? {
        if bytes.len() + chunk.len() > limit {
            return Err("UI download exceeds limit".into());
        }
        bytes.extend_from_slice(&chunk);
        let downloaded = bytes.len() as u64;
        if throttle.should_emit(downloaded, Instant::now(), false) {
            on_progress(downloaded, total);
        }
    }
    let final_len = bytes.len() as u64;
    if throttle.should_emit(final_len, Instant::now(), true) {
        on_progress(final_len, total.or(Some(final_len)));
    }
    Ok(bytes)
}

/// The channel pointers, in the order they are asked. offdesk.dev serves its
/// own pointer, signed with the same key, linking its copy of the bundle
/// (scripts/mirror-release.mjs): github.com is unreliable from mainland China
/// and offdesk.dev is not. GitHub's pointer is second, so a mirror that is
/// down, empty or behind never holds an update back.
fn pointer_urls() -> [String; 2] {
    [
        format!("https://offdesk.dev/updates/ui/{CHANNEL}/latest.json"),
        format!("https://github.com/zalify/offdesk/releases/download/ui-{CHANNEL}/latest.json"),
    ]
}

/// After an earlier pointer said the UI is current, a later one only
/// confirms it, so it gets less time: where GitHub is unreachable a manual
/// check should not spin for the full download timeout.
const CONFIRM_TIMEOUT: Duration = Duration::from_secs(15);

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum Checked {
    Staged,
    Current,
}

/// Asks each pointer in turn. Staging an update ends the check. "Current"
/// does not: the next pointer may be ahead of a mirror that lags, and its
/// failure then is no error, since one source already answered. `ask` gets
/// whether an earlier pointer answered.
async fn ask_in_turn<F, Fut>(urls: &[String], mut ask: F) -> Result<Checked, String>
where
    F: FnMut(String, bool) -> Fut,
    Fut: Future<Output = Result<Checked, String>>,
{
    let mut answered = false;
    let mut errors = Vec::new();
    for url in urls {
        match ask(url.clone(), answered).await {
            Ok(Checked::Staged) => return Ok(Checked::Staged),
            Ok(Checked::Current) => answered = true,
            Err(error) => errors.push(format!("{url}: {error}")),
        }
    }
    if answered {
        Ok(Checked::Current)
    } else {
        Err(errors.join("; "))
    }
}

async fn check<R: Runtime>(app: &AppHandle<R>, state: &RuntimeState) -> Result<Checked, String> {
    let client = reqwest::Client::builder()
        .https_only(true)
        .timeout(Duration::from_secs(90))
        .connect_timeout(Duration::from_secs(10))
        .user_agent("Offdesk-UI/1")
        .build()
        .map_err(|e| e.to_string())?;
    ask_in_turn(&pointer_urls(), |url, confirming| {
        let client = client.clone();
        let app = app.clone();
        async move {
            check_pointer(
                &app,
                state,
                &client,
                &url,
                confirming.then_some(CONFIRM_TIMEOUT),
            )
            .await
        }
    })
    .await
}

async fn check_pointer<R: Runtime>(
    app: &AppHandle<R>,
    state: &RuntimeState,
    client: &reqwest::Client,
    url: &str,
    timeout: Option<Duration>,
) -> Result<Checked, String> {
    let bytes = download(client, url, MAX_MANIFEST * 2, timeout, |_, _| {}).await?;
    let envelope: Envelope = serde_json::from_slice(&bytes).map_err(|e| e.to_string())?;
    let manifest = {
        let inner = state.inner.lock().map_err(|e| e.to_string())?;
        let store = inner.store.as_ref().ok_or("UI store unavailable")?;
        let manifest = store.verify_manifest(&envelope)?;
        if manifest.sequence <= store.status().highest_sequence {
            return Ok(Checked::Current);
        }
        manifest
    };
    let manifest_size = manifest.size as u64;
    let target_version = manifest.version.clone();
    state.set_progress(
        Phase::Downloading,
        Some(target_version.clone()),
        0,
        Some(manifest_size),
    );
    state.emit_progress(app);

    let bytes = download(
        client,
        &manifest.url,
        manifest.size.min(MAX_BUNDLE),
        None,
        |downloaded, content_len| {
            let total = Some(manifest_size).or(content_len);
            state.set_progress(
                Phase::Downloading,
                Some(target_version.clone()),
                downloaded,
                total,
            );
            state.emit_progress(app);
        },
    )
    .await?;

    state.set_progress(
        Phase::Verifying,
        Some(target_version.clone()),
        bytes.len() as u64,
        Some(manifest_size),
    );
    state.emit_progress(app);

    let state = state.clone();
    tauri::async_runtime::spawn_blocking(move || {
        state
            .inner
            .lock()
            .map_err(|e| e.to_string())?
            .store
            .as_mut()
            .ok_or("UI store unavailable")?
            .stage(envelope, &bytes)
            .map(|_| Checked::Staged)
    })
    .await
    .map_err(|e| e.to_string())?
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::sync::Mutex as StdMutex;

    fn urls() -> Vec<String> {
        vec!["mirror".into(), "github".into()]
    }

    async fn run(
        answers: Vec<Result<Checked, String>>,
    ) -> (Result<Checked, String>, Vec<(String, bool)>) {
        let asked = StdMutex::new(Vec::new());
        let answers = StdMutex::new(answers.into_iter());
        let result = ask_in_turn(&urls(), |url, confirming| {
            asked.lock().unwrap().push((url, confirming));
            let answer = answers.lock().unwrap().next().unwrap();
            async move { answer }
        })
        .await;
        (result, asked.into_inner().unwrap())
    }

    #[test]
    fn offdesk_dev_is_asked_first_and_github_second() {
        let [mirror, github] = pointer_urls();
        assert!(mirror.starts_with("https://offdesk.dev/updates/ui/"));
        assert!(mirror.ends_with(&format!("/{CHANNEL}/latest.json")));
        assert_eq!(
            github,
            format!("https://github.com/zalify/offdesk/releases/download/ui-{CHANNEL}/latest.json")
        );
    }

    #[tokio::test]
    async fn an_update_from_the_mirror_ends_the_check() {
        let (result, asked) = run(vec![Ok(Checked::Staged)]).await;
        assert_eq!(result, Ok(Checked::Staged));
        assert_eq!(asked, vec![("mirror".into(), false)]);
    }

    #[tokio::test]
    async fn a_mirror_that_fails_falls_back_to_github() {
        let (result, asked) = run(vec![Err("offline".into()), Ok(Checked::Staged)]).await;
        assert_eq!(result, Ok(Checked::Staged));
        assert_eq!(
            asked,
            vec![("mirror".into(), false), ("github".into(), false)]
        );
    }

    #[tokio::test]
    async fn a_current_mirror_is_confirmed_with_github_whose_failure_is_no_error() {
        let (result, asked) = run(vec![Ok(Checked::Current), Err("unreachable".into())]).await;
        assert_eq!(result, Ok(Checked::Current));
        assert_eq!(
            asked,
            vec![("mirror".into(), false), ("github".into(), true)]
        );
        // A mirror that lags: GitHub's newer release is still staged.
        let (result, _) = run(vec![Ok(Checked::Current), Ok(Checked::Staged)]).await;
        assert_eq!(result, Ok(Checked::Staged));
    }

    #[tokio::test]
    async fn both_failing_reports_both() {
        let (result, _) = run(vec![Err("offline".into()), Err("rate limited".into())]).await;
        assert_eq!(result, Err("mirror: offline; github: rate limited".into()));
    }

    #[test]
    fn status_serializes_additive_progress_fields_in_camel_case() {
        let state = RuntimeState::default();
        state.set_progress(
            Phase::Downloading,
            Some("0.40.0-ui.1".into()),
            128 * 1024,
            Some(512 * 1024),
        );
        let status = state.status().unwrap();
        let json = serde_json::to_value(&status).unwrap();
        assert_eq!(json["phase"], "downloading");
        assert_eq!(json["targetVersion"], "0.40.0-ui.1");
        assert_eq!(json["downloadedBytes"], 128 * 1024);
        assert_eq!(json["totalBytes"], 512 * 1024);
        assert_eq!(json["canApplyInPlace"], false);
        assert_eq!(json["currentVersion"], "bundled");

        for (phase, expected) in [
            (Phase::Idle, "idle"),
            (Phase::Checking, "checking"),
            (Phase::Downloading, "downloading"),
            (Phase::Verifying, "verifying"),
            (Phase::Ready, "ready"),
            (Phase::Applying, "applying"),
            (Phase::Error, "error"),
        ] {
            assert_eq!(serde_json::to_value(phase).unwrap(), expected);
        }
    }

    #[test]
    fn progress_throttle_emits_on_first_interval_byte_threshold_and_force() {
        let mut throttle = ProgressThrottle::new();
        let t0 = Instant::now();
        // First chunk always emits.
        assert!(throttle.should_emit(1024, t0, false));
        // Small chunk shortly after is throttled.
        assert!(!throttle.should_emit(8 * 1024, t0 + Duration::from_millis(20), false));
        // Crossing >= 64 KiB emits even within 100ms.
        assert!(throttle.should_emit(1024 + PROGRESS_EMIT_BYTES, t0 + Duration::from_millis(30), false));
        // Small chunk after >= 100ms emits.
        assert!(throttle.should_emit(
            1024 + PROGRESS_EMIT_BYTES + 512,
            t0 + Duration::from_millis(140),
            false
        ));
        // Force emit (final 100%) always emits immediately.
        assert!(throttle.should_emit(
            1024 + PROGRESS_EMIT_BYTES + 1024,
            t0 + Duration::from_millis(145),
            true
        ));
    }

    #[test]
    fn boot_generation_guards_watchdog_against_rolling_back_newer_apply() {
        let mut inner = Inner::default();
        inner.boot_generation = 1;
        // Without a loaded OTA bundle, never roll back.
        assert!(!should_rollback_for_generation(&inner, 1));

        // Simulate a loaded OTA bundle at generation 1.
        inner.loaded = Some(Loaded {
            manifest: offdesk_ui_updates::Manifest {
                format: 1,
                sequence: 1,
                version: "v1".into(),
                channel: "stable".into(),
                min_bridge: 1,
                max_bridge: 1,
                platforms: vec![std::env::consts::OS.into()],
                url: "https://offdesk.dev/download/ui-stable/bundle-v1.json".into(),
                sha256: "0".repeat(64),
                size: 16,
            },
            files: std::collections::BTreeMap::from([(
                "index.html".into(),
                b"<html>v1</html>".to_vec(),
            )]),
        });
        inner.ready = false;

        // Matching generation + not ready -> watchdog SHOULD roll back.
        assert!(should_rollback_for_generation(&inner, 1));
        // Once ready -> watchdog does NOT roll back.
        inner.ready = true;
        assert!(!should_rollback_for_generation(&inner, 1));
        // After a newer ui_apply increments boot_generation to 2 -> old gen-1 watchdog MUST NOT roll back!
        inner.ready = false;
        inner.boot_generation = 2;
        assert!(!should_rollback_for_generation(&inner, 1));
        assert!(should_rollback_for_generation(&inner, 2));
    }

    #[test]
    fn bust_reload_url_replaces_ui_rev_and_preserves_other_parts() {
        let base = tauri::Url::parse("tauri://localhost/chat?tab=1#top").unwrap();
        let busted = bust_reload_url(&base, "stable-123-1");
        assert_eq!(
            busted.as_str(),
            "tauri://localhost/chat?tab=1&_ui_rev=stable-123-1#top"
        );
        let busted_again = bust_reload_url(&busted, "stable-456-1");
        assert_eq!(
            busted_again.as_str(),
            "tauri://localhost/chat?tab=1&_ui_rev=stable-456-1#top"
        );
    }
}
