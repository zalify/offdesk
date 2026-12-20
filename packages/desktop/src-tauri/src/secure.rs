//! The bundled UI's encrypted connection. Remote Hub origins are never granted
//! these commands. Keys live in the OS credential store, not WebView storage.
use base64::{engine::general_purpose::URL_SAFE_NO_PAD, Engine};
use offdesk_secure::{
    client::Client,
    messages::{Authenticate, Response},
    pairing::{Endpoint, PairingDescriptor},
    routes::{normalize, Route, RouteKind},
    Identity,
};
use serde::{Deserialize, Serialize};
use tauri::{
    ipc::{Channel, JavaScriptChannelId},
    AppHandle, Manager, Runtime, State,
};
use tokio::sync::{Mutex, RwLock};
use zeroize::{Zeroize, ZeroizeOnDrop, Zeroizing};

#[derive(Default)]
pub struct SecureState(Mutex<Option<Client>>, RwLock<()>, Mutex<()>);
impl SecureState {
    async fn request_gate(&self, method: &str) -> Option<tokio::sync::RwLockReadGuard<'_, ()>> {
        // A stalled settings/bootstrap read must not trap someone on a dead
        // LAN route. Mutations retain the gate until their receipt or timeout.
        if method == "GET" {
            None
        } else {
            Some(self.1.read().await)
        }
    }
}
#[derive(Serialize, Deserialize, Zeroize, ZeroizeOnDrop)]
struct Credential {
    #[zeroize(skip)]
    endpoint: Endpoint,
    private_key: String,
    code: Option<String>,
    #[zeroize(skip)]
    device_id: Option<String>,
}
#[derive(Clone, Serialize, Deserialize)]
pub struct Status {
    pub endpoint: Endpoint,
    pub device_id: Option<String>,
    #[serde(default)]
    pub routes: Vec<Route>,
    #[serde(default = "legacy_slot")]
    pub credential_slot: String,
}
fn legacy_slot() -> String {
    "connection".into()
}
fn random_id() -> Result<String, String> {
    let mut bytes = [0u8; 32];
    getrandom::fill(&mut bytes).map_err(|_| "Could not generate a random identifier")?;
    Ok(URL_SAFE_NO_PAD.encode(bytes))
}
fn valid_slot(slot: &str) -> bool {
    slot == "connection"
        || slot == "candidate"
        || slot.strip_prefix("hub-").is_some_and(|id| {
            id.len() == 43
                && id
                    .bytes()
                    .all(|b| b.is_ascii_alphanumeric() || b == b'-' || b == b'_')
        })
}
#[derive(Clone, Serialize, Deserialize)]
pub struct SavedHub {
    pub name: String,
    pub status: Status,
}
fn registry<R: Runtime>(app: &AppHandle<R>) -> Result<std::path::PathBuf, String> {
    Ok(marker(app)?.with_file_name("secure-hubs.json"))
}
fn read_hubs<R: Runtime>(app: &AppHandle<R>) -> Result<Vec<SavedHub>, String> {
    load_hubs(&registry(app)?, read_status(app).ok().flatten(), false)
}
fn recover_hubs<R: Runtime>(app: &AppHandle<R>) -> Result<Vec<SavedHub>, String> {
    load_hubs(&registry(app)?, read_status(app).ok().flatten(), true)
}
/// Only explicit pairing/forget actions may quarantine a malformed registry.
/// Preserve the original bytes for recovery and merge any readable active Hub.
/// Ordinary reads and filesystem failures must never silently reset the list.
fn load_hubs(
    path: &std::path::Path,
    active: Option<Status>,
    recover: bool,
) -> Result<Vec<SavedHub>, String> {
    let mut hubs: Vec<SavedHub> = match std::fs::read(path) {
        Ok(bytes) => match serde_json::from_slice(&bytes) {
            Ok(hubs) => hubs,
            Err(_) if recover => {
                let backup = path.with_extension(format!("damaged-{}.json", random_id()?));
                std::fs::rename(path, backup)
                    .map_err(|_| "Could not preserve the damaged Hub list")?;
                Vec::new()
            }
            Err(_) => return Err(
                "Saved Hubs are damaged. Forget the current connection or pair again to recover."
                    .into(),
            ),
        },
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => Vec::new(),
        Err(_) => return Err("Could not read saved Hubs".into()),
    };
    if let Some(status) = active {
        if let Some(hub) = hubs
            .iter_mut()
            .find(|h| h.status.endpoint.public_key == status.endpoint.public_key)
        {
            hub.status = status;
        } else {
            hubs.push(SavedHub {
                name: status.endpoint.hub_url.clone(),
                status,
            });
        }
    }
    Ok(hubs)
}
fn save_hubs<R: Runtime>(app: &AppHandle<R>, hubs: &[SavedHub]) -> Result<(), String> {
    atomic_json(&registry(app)?, &hubs)
}
/// A saved Hub's name after pairing it again: a name the person gave stays; the default one,
/// its address, follows the new address (a Hub that moved, e.g. from a tunnel to the relay).
fn name_after_pairing(old: Option<&SavedHub>, hub_url: &str) -> String {
    match old {
        Some(old) if old.name != old.status.endpoint.hub_url => old.name.clone(),
        _ => hub_url.to_string(),
    }
}
fn find_hub(hubs: &[SavedHub], public_key: &str) -> Result<Status, String> {
    hubs.iter()
        .find(|h| h.status.endpoint.public_key == public_key)
        .map(|h| h.status.clone())
        .ok_or("This Hub is not saved on this device".into())
}
pub(crate) fn marker<R: Runtime>(app: &AppHandle<R>) -> Result<std::path::PathBuf, String> {
    Ok(app
        .path()
        .app_config_dir()
        .map_err(|_| "Could not find the App config directory")?
        .join("secure-connection.json"))
}
/// Even an unreadable marker keeps startup on trusted bundled assets. Never
/// fall back to a previously saved remote webpage after a Keychain failure.
#[cfg(mobile)]
pub fn configured<R: Runtime>(app: &AppHandle<R>) -> bool {
    marker(app)
        .map(|path| path.try_exists().unwrap_or(true))
        .unwrap_or(true)
}
fn read_status<R: Runtime>(app: &AppHandle<R>) -> Result<Option<Status>, String> {
    read_status_at(&marker(app)?)
}
fn read_status_at(path: &std::path::Path) -> Result<Option<Status>, String> {
    match std::fs::read(path) {
        Ok(bytes) => serde_json::from_slice(&bytes)
            .map_err(|_| "Saved encrypted connection is damaged. Forget it and pair again.".into()),
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(None),
        Err(_) => Err("Could not read the saved encrypted connection".into()),
    }
}
fn save_status<R: Runtime>(app: &AppHandle<R>, status: &Status) -> Result<(), String> {
    atomic_json(&marker(app)?, status)
}
fn atomic_json(path: &std::path::Path, value: &impl Serialize) -> Result<(), String> {
    std::fs::create_dir_all(path.parent().ok_or("Missing config directory")?)
        .map_err(|_| "Could not create the config directory")?;
    let temporary = path.with_extension("pending");
    use std::io::Write;
    let mut file =
        std::fs::File::create(&temporary).map_err(|_| "Could not save the connection")?;
    file.write_all(&serde_json::to_vec(value).map_err(|_| "Invalid connection")?)
        .map_err(|_| "Could not save the connection")?;
    file.sync_all()
        .map_err(|_| "Could not persist the connection")?;
    std::fs::rename(temporary, &path).map_err(|_| "Could not save the connection")?;
    #[cfg(unix)]
    let _ = std::fs::File::open(path.parent().ok_or("Missing config directory")?)
        .and_then(|dir| dir.sync_all());
    // Rename is the commit point; never report rollback after it succeeded.
    Ok(())
}
fn clear_active<R: Runtime>(app: &AppHandle<R>, hubs: &[SavedHub]) -> Result<(), String> {
    clear_active_at(&marker(app)?, hubs)
}
fn clear_active_at(path: &std::path::Path, hubs: &[SavedHub]) -> Result<(), String> {
    if hubs.is_empty() {
        match std::fs::remove_file(path) {
            Ok(()) => Ok(()),
            Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(()),
            Err(_) => Err("Could not forget the encrypted connection".into()),
        }
    } else {
        atomic_json(path, &Option::<Status>::None)
    }
}
fn store_read<R: Runtime>(app: &AppHandle<R>, slot: &str) -> Result<Option<Credential>, String> {
    if !valid_slot(slot) {
        return Err("Invalid credential slot".into());
    }
    #[cfg(target_os = "android")]
    let bytes = app
        .state::<tauri_plugin_offdesk_keystore::Keystore<R>>()
        .read(slot)?
        .map(|s| s.into_bytes());
    #[cfg(target_os = "ios")]
    let bytes = {
        let _ = app;
        match security_framework::passwords::generic_password(apple_options(slot)) {
            Ok(bytes) => Some(bytes),
            Err(error) if error.code() == -25300 => None,
            Err(_) => {
                return Err(
                    "Could not unlock the device Keychain. Unlock your device and try again."
                        .into(),
                )
            }
        }
    };
    #[cfg(any(target_os = "macos", target_os = "windows", target_os = "linux"))]
    let bytes = {
        let _ = app;
        let entry = keyring::Entry::new("dev.offdesk.secure.v1", slot)
            .map_err(|_| "Could not open the device credential store")?;
        match entry.get_secret() {
            Ok(bytes) => Some(bytes),
            Err(keyring::Error::NoEntry) => None,
            Err(_) => return Err(
                "Could not unlock the device credential store. Unlock your device and try again."
                    .into(),
            ),
        }
    };
    bytes
        .map(|bytes| {
            serde_json::from_slice(&Zeroizing::new(bytes)).map_err(|_| {
                "Saved device key is damaged. Forget this connection and pair again.".into()
            })
        })
        .transpose()
}
fn store_write<R: Runtime>(
    app: &AppHandle<R>,
    slot: &str,
    value: Option<&Credential>,
) -> Result<(), String> {
    if !valid_slot(slot) {
        return Err("Invalid credential slot".into());
    }
    let bytes = value
        .map(serde_json::to_vec)
        .transpose()
        .map_err(|_| "Could not encode the device credential")?
        .map(Zeroizing::new);
    #[cfg(target_os = "android")]
    {
        let text = bytes
            .as_ref()
            .map(|b| std::str::from_utf8(b))
            .transpose()
            .map_err(|_| "Invalid device credential")?;
        app.state::<tauri_plugin_offdesk_keystore::Keystore<R>>()
            .write(slot, text)
    }
    #[cfg(target_os = "ios")]
    {
        let _ = app;
        apple_write(slot, bytes.as_deref().map(|b| b.as_slice()))
    }
    #[cfg(any(target_os = "macos", target_os = "windows", target_os = "linux"))]
    {
        let _ = app;
        keyring_write(slot, bytes.as_deref().map(|b| b.as_slice()))
    }
}

// macOS uses the login Keychain's application ACL, which also supports local
// unsigned builds. iOS uses its application-bound Data Protection Keychain.
#[cfg(any(target_os = "macos", target_os = "windows", target_os = "linux"))]
fn keyring_write(slot: &str, bytes: Option<&[u8]>) -> Result<(), String> {
    let entry = keyring::Entry::new("dev.offdesk.secure.v1", slot)
        .map_err(|_| "Could not open the device credential store")?;
    let result = match bytes {
        Some(bytes) => entry.set_secret(bytes),
        None => entry.delete_credential(),
    };
    match result {
        Ok(()) => Ok(()),
        Err(keyring::Error::NoEntry) if bytes.is_none() => Ok(()),
        Err(_) => {
            Err("Could not save the device credential. Unlock your device and try again.".into())
        }
    }
}

#[cfg(target_os = "ios")]
fn apple_write(slot: &str, bytes: Option<&[u8]>) -> Result<(), String> {
    use security_framework::{
        access_control::{ProtectionMode, SecAccessControl},
        passwords,
    };
    let deleting = bytes.is_none();
    let result = if let Some(bytes) = bytes {
        let mut options = apple_options(slot);
        // SecItemUpdate should search by service/account, preserving the
        // existing access control, rather than using a newly allocated
        // SecAccessControl object as a search attribute.
        let exists = match passwords::generic_password(apple_options(slot)) {
            Ok(previous) => {
                drop(Zeroizing::new(previous));
                true
            }
            Err(error) if error.code() == -25300 => false,
            Err(_) => return Err("Could not unlock the device Keychain".into()),
        };
        if !exists {
            let access = SecAccessControl::create_with_protection(
                Some(ProtectionMode::AccessibleWhenUnlockedThisDeviceOnly),
                0,
            )
            .map_err(|_| "Could not configure Keychain protection")?;
            options.set_access_control(access);
        }
        passwords::set_generic_password_options(bytes, options)
    } else {
        passwords::delete_generic_password_options(apple_options(slot))
    };
    match result {
        Ok(()) => Ok(()),
        Err(error) if deleting && error.code() == -25300 => Ok(()),
        Err(error) => Err(format!("Could not save the device Keychain credential (OSStatus {}). Unlock your device and try again.", error.code())),
    }
}

#[cfg(target_os = "ios")]
fn apple_options(slot: &str) -> security_framework::passwords::PasswordOptions {
    let mut options = security_framework::passwords::PasswordOptions::new_generic_password(
        "dev.offdesk.secure.v1",
        slot,
    );
    options.set_access_synchronized(Some(false));
    options
}

fn identity(credential: &Credential) -> Result<Identity, String> {
    let bytes = Zeroizing::new(
        URL_SAFE_NO_PAD
            .decode(&credential.private_key)
            .map_err(|_| "Invalid device key")?,
    );
    Identity::from_private(&bytes).map_err(|_| "Invalid device key".into())
}
async fn connected<R: Runtime>(app: &AppHandle<R>, state: &SecureState) -> Result<Client, String> {
    let mut session = state.0.lock().await;
    if let Some(client) = session.as_ref().filter(|c| !c.is_closed()) {
        return Ok(client.clone());
    }
    let status =
        read_status(app)?.ok_or("Missing encrypted connection. Pair again from your Hub.")?;
    let credential = store_read(app, &status.credential_slot)?
        .ok_or("Pair this device from your Hub before connecting")?;
    let mut status = status;
    let (client, url) = if AUTO_ROUTE {
        connect_best(&status, &credential).await?
    } else {
        let url = status.endpoint.hub_url.clone();
        (resume_at(&status, &credential, &url).await?, url)
    };
    adopt_route(app, &mut status, url);
    *session = Some(client.clone());
    Ok(client)
}
#[tauri::command]
pub async fn secure_status<R: Runtime>(app: AppHandle<R>) -> Result<Option<Status>, String> {
    read_status(&app)
}
#[tauri::command]
pub fn secure_pairing_identity(uri: String) -> Result<Endpoint, String> {
    let uri = Zeroizing::new(uri);
    Ok(PairingDescriptor::parse(&uri)?.endpoint)
}
#[tauri::command]
pub async fn secure_pair<R: Runtime>(
    app: AppHandle<R>,
    state: State<'_, SecureState>,
    uri: String,
    device_name: String,
) -> Result<Status, String> {
    let _gate = state
        .1
        .try_write()
        .map_err(|_| "Finish the current transfer or connection check, then try again")?;
    let uri = Zeroizing::new(uri);
    let descriptor = PairingDescriptor::parse(&uri)?;
    let mut session = state.0.lock().await;
    if session
        .as_ref()
        .is_some_and(|client| !client.is_closed() && !client.outgoing_idle())
    {
        return Err("Finish sending the current input or file, then try again".into());
    }
    let mut hubs = recover_hubs(&app)?;
    if hubs.len() >= 16
        && !hubs
            .iter()
            .any(|h| h.status.endpoint.public_key == descriptor.endpoint.public_key)
    {
        return Err("You can save up to 16 Hubs. Remove an unused Hub first.".into());
    }
    // Save the candidate before sending it. If the Pair acknowledgement is
    // lost, rescanning that QR reuses the same identity instead of consuming
    // a one-use code with a second device key.
    let existing = store_read(&app, "candidate")?;
    let mut credential = match existing {
        Some(candidate)
            if candidate.endpoint == descriptor.endpoint
                && candidate.code.as_deref() == Some(&descriptor.code) =>
        {
            candidate
        }
        _ => {
            let identity = Identity::generate().map_err(|e| e.to_string())?;
            Credential {
                endpoint: descriptor.endpoint.clone(),
                private_key: URL_SAFE_NO_PAD.encode(identity.private_for_storage()),
                code: Some(descriptor.code.clone()),
                device_id: None,
            }
        }
    };
    store_write(&app, "candidate", Some(&credential))?;
    let (client, device_id) = Client::connect(
        &credential.endpoint,
        &identity(&credential)?,
        Authenticate::Pair {
            code: descriptor.code,
            device_name,
        },
    )
    .await?;
    credential.code = None;
    credential.device_id = Some(device_id.clone());
    let routes = discover(&client).await.unwrap_or_default();
    let status = Status {
        endpoint: credential.endpoint.clone(),
        device_id: Some(device_id),
        routes: normalize(routes, &credential.endpoint.hub_url),
        credential_slot: format!("hub-{}", random_id()?),
    };
    // Each pairing gets a separate OS slot. Persist the old registry before
    // writing the new marker: a failed pairing never replaces the active key.
    let old = hubs
        .iter()
        .find(|h| h.status.endpoint.public_key == status.endpoint.public_key)
        .cloned();
    let name = name_after_pairing(old.as_ref(), &status.endpoint.hub_url);
    if let Err(error) = save_hubs(&app, &hubs)
        .and_then(|_| store_write(&app, &status.credential_slot, Some(&credential)))
        .and_then(|_| save_status(&app, &status))
    {
        client.close();
        // This slot is unique to this attempt; the old pairing stays intact.
        let _ = store_write(&app, &status.credential_slot, None);
        return Err(error);
    }
    hubs.retain(|h| h.status.endpoint.public_key != status.endpoint.public_key);
    hubs.push(SavedHub {
        name,
        status: status.clone(),
    });
    // The committed active marker is also a registry entry (read_hubs merges
    // it). Failure here does not undo a successful, durable pairing.
    if save_hubs(&app, &hubs).is_ok() {
        if let Some(old) = old {
            let _ = store_write(&app, &old.status.credential_slot, None);
        }
    }
    if let Some(previous) = session.replace(client) {
        previous.close();
    }
    let _ = store_write(&app, "candidate", None);
    Ok(status)
}
// Discovery uses the authenticated connection, never a public HTTP response.
async fn discover(client: &Client) -> Result<Vec<Route>, String> {
    let response = tokio::time::timeout(
        std::time::Duration::from_secs(5),
        client.request("GET".into(), "/api/connection-routes".into(), None),
    )
    .await
    .map_err(|_| "Connection discovery timed out")??;
    match response {
        Response::Http {
            status: 200, body, ..
        } if body.len() <= 16_384 => {
            serde_json::from_str(&body).map_err(|_| "Invalid connection addresses".into())
        }
        _ => Err("This Hub does not provide connection addresses yet".into()),
    }
}

#[derive(Serialize)]
pub struct RouteCheck {
    #[serde(flatten)]
    route: Route,
    available: bool,
    /// Encrypted round trip to the Hub through this route, so it includes the
    /// relay hop: what typing over it feels like.
    #[serde(skip_serializing_if = "Option::is_none")]
    latency_ms: Option<u64>,
}
#[derive(Serialize)]
pub struct RouteReport {
    status: Status,
    routes: Vec<RouteCheck>,
    discovery_available: bool,
    machines: Vec<HubMachine>,
}
#[derive(Serialize, Deserialize)]
struct HubMachine {
    name: String,
    os: String,
}
async fn discover_machines(client: &Client) -> Vec<HubMachine> {
    match tokio::time::timeout(
        std::time::Duration::from_secs(3),
        client.request("GET".into(), "/api/machines".into(), None),
    )
    .await
    {
        Ok(Ok(Response::Http {
            status: 200, body, ..
        })) if body.len() <= 65_536 => serde_json::from_str::<Vec<HubMachine>>(&body)
            .unwrap_or_default()
            .into_iter()
            .take(64)
            .collect(),
        _ => Vec::new(),
    }
}

/// Median of three encrypted round trips (ms) over a verified connection.
/// None when any of them fails, or all three take longer than a check waits.
async fn round_trip(client: &Client) -> Option<u64> {
    let trips = async {
        let mut times = Vec::new();
        for _ in 0..3 {
            let started = std::time::Instant::now();
            client
                .request("GET".into(), "/api/connection-routes".into(), None)
                .await
                .ok()?;
            times.push(started.elapsed().as_millis() as u64);
        }
        times.sort_unstable();
        Some(times[1])
    };
    tokio::time::timeout(CHECK_TIMEOUT, trips)
        .await
        .ok()
        .flatten()
}

fn validate_credential(status: &Status, credential: &Credential) -> Result<(), String> {
    if status.endpoint.public_key != credential.endpoint.public_key
        || status.device_id != credential.device_id
    {
        return Err("Saved Hub identity does not match the device credential".into());
    }
    Ok(())
}
fn saved_route(status: &Status, url: &str) -> Result<Route, String> {
    let route = Route::from_url(url)?;
    if !normalize(status.routes.clone(), &status.endpoint.hub_url).contains(&route) {
        return Err("This address was not supplied by your paired Hub".into());
    }
    Ok(route)
}
/// How long a connection check waits for one address. A relay across the
/// region answers well within it, and a LAN address on the same network in
/// tens of milliseconds; one the phone can't reach (home's LAN, away from
/// home) never answers, and reads as unreachable after this rather than after
/// a connection's full wait.
const CHECK_TIMEOUT: std::time::Duration = std::time::Duration::from_secs(3);
const LAN_CHECK_TIMEOUT: std::time::Duration = std::time::Duration::from_millis(1500);
fn check_timeout(route: &Route) -> std::time::Duration {
    match route.kind {
        RouteKind::Local => LAN_CHECK_TIMEOUT,
        RouteKind::Remote => CHECK_TIMEOUT,
    }
}
const CONNECT_TIMEOUT: std::time::Duration = std::time::Duration::from_secs(8);

async fn resume_at(status: &Status, credential: &Credential, url: &str) -> Result<Client, String> {
    resume_within(status, credential, url, CONNECT_TIMEOUT).await
}
async fn resume_within(
    status: &Status,
    credential: &Credential,
    url: &str,
    wait: std::time::Duration,
) -> Result<Client, String> {
    validate_credential(status, credential)?;
    let endpoint = Endpoint {
        hub_url: url.into(),
        public_key: credential.endpoint.public_key.clone(),
    };
    let (client, device_id) = tokio::time::timeout(
        wait,
        Client::connect(&endpoint, &identity(credential)?, Authenticate::Resume),
    )
    .await
    .map_err(|_| "This connection is not reachable. Check your network and try again.")??;
    if Some(&device_id) != credential.device_id.as_ref() {
        client.close();
        return Err("The Hub returned a different device identity".into());
    }
    Ok(client)
}

/// The phone apps choose the address themselves each time they connect; a
/// desktop stays on the one it was given.
const AUTO_ROUTE: bool = cfg!(any(target_os = "android", target_os = "ios"));
/// How long a LAN address has to answer before a relay may be used instead,
/// when nothing is connected yet and someone is waiting for the first answer.
/// A phone on the Hub's Wi-Fi often needs longer: opening a session is four
/// round trips, at 50–120 ms each on a phone's Wi-Fi. The relay then wins the
/// start, and `secure_auto_route` moves the session to the LAN afterwards.
const LAN_HEAD_START: std::time::Duration = std::time::Duration::from_millis(200);
/// How long a move from a relay to the LAN may take. The relay session keeps
/// serving requests meanwhile, so this costs nobody a wait.
const LAN_UPGRADE_WAIT: std::time::Duration = LAN_CHECK_TIMEOUT;
/// How long a LAN session has to answer one request before it counts as gone
/// (the phone left the network). A phone's Wi-Fi waking from power saving
/// answers in a few hundred milliseconds, which is not gone.
const LAN_ALIVE_WAIT: std::time::Duration = std::time::Duration::from_millis(1000);

type Attempt<'a, C> =
    std::pin::Pin<Box<dyn std::future::Future<Output = Result<C, String>> + Send + 'a>>;

/// Try every address at once. A LAN address that connects wins at once. A
/// relay wins only after `head_start`, or sooner when no LAN address is left
/// to wait for; of several relays the first to connect, so the fastest.
/// Connections that lose go to `discard`. On failure: each attempt's error,
/// in the order given.
async fn first_route<'a, C>(
    attempts: Vec<(RouteKind, Attempt<'a, C>)>,
    head_start: std::time::Duration,
    discard: impl Fn(C),
) -> Result<(usize, C), Vec<Option<String>>> {
    use futures::stream::{FuturesUnordered, StreamExt};
    let mut errors: Vec<Option<String>> = attempts.iter().map(|_| None).collect();
    let mut locals = attempts
        .iter()
        .filter(|(kind, _)| *kind == RouteKind::Local)
        .count();
    let mut pending: FuturesUnordered<_> = attempts
        .into_iter()
        .enumerate()
        .map(|(index, (kind, attempt))| async move { (index, kind, attempt.await) })
        .collect();
    let timer = tokio::time::sleep(head_start);
    tokio::pin!(timer);
    let mut waited = false;
    let mut relay: Option<(usize, C)> = None;
    loop {
        tokio::select! {
            landed = pending.next() => match landed {
                None => break,
                Some((index, RouteKind::Local, Ok(client))) => {
                    if let Some((_, other)) = relay.take() {
                        discard(other);
                    }
                    return Ok((index, client));
                }
                Some((index, RouteKind::Remote, Ok(client))) => match relay {
                    None => relay = Some((index, client)),
                    Some(_) => discard(client),
                },
                Some((index, kind, Err(error))) => {
                    if kind == RouteKind::Local {
                        locals -= 1;
                    }
                    errors[index] = Some(error);
                }
            },
            _ = &mut timer, if !waited => waited = true,
        }
        if (waited || locals == 0) && relay.is_some() {
            break;
        }
    }
    relay.ok_or(errors)
}

/// Connect on the best saved address (see `first_route`) and say which it was.
/// The address used last waits as long as a connection always has; another LAN
/// address only as long as a check does, so a network the phone has left
/// doesn't hold up the error when nothing answers.
async fn connect_best(
    status: &Status,
    credential: &Credential,
) -> Result<(Client, String), String> {
    let current = Route::from_url(&status.endpoint.hub_url)
        .map(|route| route.hub_url)
        .unwrap_or_else(|_| status.endpoint.hub_url.clone());
    let routes = normalize(status.routes.clone(), &status.endpoint.hub_url);
    if routes.is_empty() {
        return Ok((resume_at(status, credential, &current).await?, current));
    }
    let attempts = routes
        .iter()
        .map(|route| {
            let wait = if route.hub_url == current {
                CONNECT_TIMEOUT
            } else {
                match route.kind {
                    RouteKind::Local => LAN_CHECK_TIMEOUT,
                    RouteKind::Remote => CONNECT_TIMEOUT,
                }
            };
            let attempt: Attempt<Client> =
                Box::pin(resume_within(status, credential, &route.hub_url, wait));
            (route.kind.clone(), attempt)
        })
        .collect();
    match first_route(attempts, LAN_HEAD_START, |client: Client| client.close()).await {
        Ok((index, client)) => Ok((client, routes[index].hub_url.clone())),
        Err(mut errors) => {
            let used = routes.iter().position(|route| route.hub_url == current);
            Err(used
                .and_then(|index| errors[index].take())
                .or_else(|| errors.into_iter().flatten().next())
                .unwrap_or_else(|| {
                    "This connection is not reachable. Check your network and try again.".into()
                }))
        }
    }
}

/// Remember the address the session is on, when it is not the saved one. The
/// session is already open on it, so a failed write only means the next start
/// tries the old address first.
fn adopt_route<R: Runtime>(app: &AppHandle<R>, status: &mut Status, url: String) {
    if status.endpoint.hub_url != url {
        status.endpoint.hub_url = url;
        let _ = save_status(app, status);
    }
}

/// The routes kept after asking the Hub for its own: what it advertises, then every saved route
/// that just proved this Hub's identity. A working address is never dropped because the Hub
/// doesn't list it (an address the phone was paired with that an older Hub can't advertise,
/// such as a relay's); unreachable ones it no longer lists go.
fn merge_routes(
    advertised: Option<Vec<Route>>,
    saved: Vec<Route>,
    verified: &[&str],
    current: &str,
) -> Vec<Route> {
    match advertised {
        None => normalize(saved, current),
        Some(advertised) => {
            let working = saved
                .into_iter()
                .filter(|route| verified.contains(&route.hub_url.as_str()));
            normalize(advertised.into_iter().chain(working).collect(), current)
        }
    }
}

/// Available also on the offline recovery screen. Probe saved routes in parallel
/// and let any verified route refresh stale LAN addresses (e.g. a DHCP change).
#[tauri::command]
pub async fn secure_routes<R: Runtime>(
    app: AppHandle<R>,
    webview: tauri::Webview<R>,
    state: State<'_, SecureState>,
    public_key: Option<String>,
    // Optional: a UI from before streaming checks only reads the final report.
    on_route: Option<JavaScriptChannelId>,
) -> Result<RouteReport, String> {
    let on_route: Option<Channel<RouteCheck>> = on_route.map(|id| id.channel_on(webview));
    let landed = |check: RouteCheck| {
        if let Some(channel) = &on_route {
            let _ = channel.send(check);
        }
    };
    let _discovery = state.2.lock().await;
    let _gate = state.1.read().await;
    let include_machines = public_key.is_some();
    let mut status = match public_key {
        Some(key) => find_hub(&read_hubs(&app)?, &key)?,
        None => read_status(&app)?.ok_or("Pair this device first")?,
    };
    let credential = store_read(&app, &status.credential_slot)?.ok_or("Pair this device first")?;
    let saved = normalize(status.routes.clone(), &status.endpoint.hub_url);
    let results = futures::future::join_all(saved.iter().map(|route| async {
        let client = resume_within(&status, &credential, &route.hub_url, check_timeout(route))
            .await
            .ok();
        let latency = match &client {
            Some(client) => round_trip(client).await,
            None => None,
        };
        // Each address shows as soon as it answers (or gives up), not when the slowest does.
        landed(RouteCheck {
            route: route.clone(),
            available: client.is_some(),
            latency_ms: latency,
        });
        (route.clone(), client, latency)
    }))
    .await;
    let clients: Vec<&Client> = results
        .iter()
        .filter_map(|(_, client, _)| client.as_ref())
        .collect();
    let advertised = async {
        for client in &clients {
            if let Ok(routes) = discover(client).await {
                return Some(routes);
            }
        }
        None
    };
    let machines = async {
        match clients.first() {
            Some(client) if include_machines => discover_machines(client).await,
            _ => Vec::new(),
        }
    };
    let (advertised, machines) = futures::join!(advertised, machines);
    let discovery_available = advertised.is_some();
    let verified: Vec<&str> = results
        .iter()
        .filter(|(_, client, _)| client.is_some())
        .map(|(route, _, _)| route.hub_url.as_str())
        .collect();
    status.routes = merge_routes(advertised, saved, &verified, &status.endpoint.hub_url);
    // Newly discovered addresses need their own identity check too.
    let checks = futures::future::join_all(status.routes.iter().map(|route| async {
        let (available, latency_ms) = if let Some((_, client, latency)) =
            results.iter().find(|(r, _, _)| r.hub_url == route.hub_url)
        {
            (client.is_some(), *latency)
        } else {
            let (available, latency_ms) = if let Ok(client) =
                resume_within(&status, &credential, &route.hub_url, check_timeout(route)).await
            {
                let latency = round_trip(&client).await;
                client.close();
                (true, latency)
            } else {
                (false, None)
            };
            landed(RouteCheck {
                route: route.clone(),
                available,
                latency_ms,
            });
            (available, latency_ms)
        };
        RouteCheck {
            route: route.clone(),
            available,
            latency_ms,
        }
    }))
    .await;
    for (_, client, _) in results {
        if let Some(client) = client {
            client.close();
        }
    }
    let mut hubs = read_hubs(&app)?;
    if let Some(hub) = hubs
        .iter_mut()
        .find(|h| h.status.endpoint.public_key == status.endpoint.public_key)
    {
        hub.status = status.clone();
    }
    save_hubs(&app, &hubs)?;
    if read_status(&app)
        .ok()
        .flatten()
        .is_some_and(|active| active.endpoint.public_key == status.endpoint.public_key)
    {
        save_status(&app, &status)?;
    }
    Ok(RouteReport {
        status,
        routes: checks,
        discovery_available,
        machines,
    })
}

/// Verify the new route before committing it. The OS credential never changes;
/// only the atomic, non-secret route marker does, so a crash cannot split keys
/// and addresses. Existing requests/uploads finish before a switch is allowed.
#[tauri::command]
pub async fn secure_switch_route<R: Runtime>(
    app: AppHandle<R>,
    state: State<'_, SecureState>,
    url: String,
) -> Result<Status, String> {
    let _gate = state
        .1
        .try_write()
        .map_err(|_| "Finish the current transfer or connection check, then try again")?;
    let mut session = state.0.lock().await;
    let mut status = read_status(&app)?.ok_or("Pair this device first")?;
    let credential = store_read(&app, &status.credential_slot)?.ok_or("Pair this device first")?;
    let route = saved_route(&status, &url)?;
    if session
        .as_ref()
        .is_some_and(|client| !client.is_closed() && !client.outgoing_idle())
    {
        return Err("Finish sending the current input or file, then try again".into());
    }
    let client = resume_at(&status, &credential, &route.hub_url).await?;
    status.endpoint.hub_url = route.hub_url;
    if let Err(error) = save_status(&app, &status) {
        client.close();
        return Err(error);
    }
    if let Some(previous) = session.replace(client) {
        previous.close();
    }
    Ok(status)
}

/// The phone app calls this when it starts and each time it comes to the
/// front, where the network may have changed while it was away.
/// - On a LAN address that still answers within `LAN_HEAD_START`: stay.
/// - On a LAN address that doesn't: connect again on the best address, which
///   is the fastest relay when no LAN address answers in time.
/// - On a relay: move to a LAN address if one connects within `LAN_HEAD_START`.
/// - Not connected: connect on the best address.
/// Never during a transfer or a connection check, and a session that works is
/// never closed before its replacement is open. Returns the saved status, whose
/// address says where the session is now.
#[tauri::command]
pub async fn secure_auto_route<R: Runtime>(
    app: AppHandle<R>,
    state: State<'_, SecureState>,
) -> Result<Option<Status>, String> {
    let Some(mut status) = read_status(&app)? else {
        return Ok(None);
    };
    if !AUTO_ROUTE {
        return Ok(Some(status));
    }
    let Ok(_gate) = state.1.try_write() else {
        return Ok(Some(status));
    };
    let mut session = state.0.lock().await;
    // The address may have changed while this waited for the session.
    if let Some(saved) = read_status(&app)? {
        status = saved;
    }
    let Some(credential) = store_read(&app, &status.credential_slot)? else {
        return Ok(Some(status));
    };
    if let Some(client) = session
        .as_ref()
        .filter(|client| !client.is_closed())
        .cloned()
    {
        if !client.outgoing_idle() {
            return Ok(Some(status));
        }
        let on_lan = Route::from_url(&status.endpoint.hub_url)
            .is_ok_and(|route| route.kind == RouteKind::Local);
        if on_lan {
            let answer = client.request("GET".into(), "/api/connection-routes".into(), None);
            if tokio::time::timeout(LAN_ALIVE_WAIT, answer)
                .await
                .is_ok_and(|response| response.is_ok())
            {
                return Ok(Some(status));
            }
        } else {
            let locals: Vec<Route> = normalize(status.routes.clone(), &status.endpoint.hub_url)
                .into_iter()
                .filter(|route| route.kind == RouteKind::Local)
                .collect();
            if locals.is_empty() {
                return Ok(Some(status));
            }
            // Requests keep using the relay while the LAN is tried.
            drop(session);
            drop(_gate);
            let attempts = locals
                .iter()
                .map(|route| {
                    let attempt: Attempt<Client> = Box::pin(resume_within(
                        &status,
                        &credential,
                        &route.hub_url,
                        LAN_UPGRADE_WAIT,
                    ));
                    (RouteKind::Local, attempt)
                })
                .collect();
            let Ok((index, lan)) =
                first_route(attempts, LAN_UPGRADE_WAIT, |client: Client| client.close()).await
            else {
                return Ok(Some(status));
            };
            // Move only if nothing changed meanwhile: same Hub, same relay
            // session, and nothing being sent on it.
            let Ok(_gate) = state.1.try_write() else {
                lan.close();
                return Ok(Some(status));
            };
            let mut session = state.0.lock().await;
            let unchanged = read_status(&app)?.is_some_and(|saved| {
                saved.endpoint.hub_url == status.endpoint.hub_url
                    && saved.endpoint.public_key == status.endpoint.public_key
            }) && session.as_ref().is_some_and(|current| {
                current.same_session(&client) && !current.is_closed() && current.outgoing_idle()
            });
            if !unchanged {
                lan.close();
                return Ok(read_status(&app)?.or(Some(status)));
            }
            adopt_route(&app, &mut status, locals[index].hub_url.clone());
            if let Some(previous) = session.replace(lan) {
                previous.close();
            }
            return Ok(Some(status));
        }
    }
    if let Ok((client, url)) = connect_best(&status, &credential).await {
        adopt_route(&app, &mut status, url);
        if let Some(previous) = session.replace(client) {
            previous.close();
        }
    }
    Ok(Some(status))
}

#[tauri::command]
pub async fn secure_hubs<R: Runtime>(
    app: AppHandle<R>,
    state: State<'_, SecureState>,
) -> Result<Vec<SavedHub>, String> {
    let _gate = state.1.read().await;
    read_hubs(&app)
}
#[tauri::command]
pub async fn secure_rename_hub<R: Runtime>(
    app: AppHandle<R>,
    state: State<'_, SecureState>,
    public_key: String,
    name: String,
) -> Result<(), String> {
    let _gate = state.1.write().await;
    let name = name.trim();
    if name.is_empty() || name.chars().count() > 60 || name.chars().any(char::is_control) {
        return Err("Use a name between 1 and 60 characters".into());
    }
    let mut hubs = read_hubs(&app)?;
    let hub = hubs
        .iter_mut()
        .find(|h| h.status.endpoint.public_key == public_key)
        .ok_or("This Hub is not saved on this device")?;
    hub.name = name.into();
    save_hubs(&app, &hubs)
}
#[tauri::command]
pub async fn secure_remove_hub<R: Runtime>(
    app: AppHandle<R>,
    state: State<'_, SecureState>,
    public_key: String,
) -> Result<(), String> {
    let _gate = state.1.write().await;
    let active = read_status(&app)?;
    if active
        .as_ref()
        .is_some_and(|s| s.endpoint.public_key == public_key)
    {
        return Err("Switch to another Hub before removing this one".into());
    }
    let mut hubs = read_hubs(&app)?;
    let removed = find_hub(&hubs, &public_key)?;
    hubs.retain(|h| h.status.endpoint.public_key != public_key);
    save_hubs(&app, &hubs)?;
    if active.is_none() {
        clear_active(&app, &hubs)?;
    }
    store_write(&app, &removed.credential_slot, None)
}
#[tauri::command]
pub async fn secure_switch_hub<R: Runtime>(
    app: AppHandle<R>,
    state: State<'_, SecureState>,
    public_key: String,
    url: String,
) -> Result<Status, String> {
    let _gate = state
        .1
        .try_write()
        .map_err(|_| "Finish the current transfer or connection check, then try again")?;
    let mut session = state.0.lock().await;
    if session
        .as_ref()
        .is_some_and(|c| !c.is_closed() && !c.outgoing_idle())
    {
        return Err("Finish sending the current input or file, then try again".into());
    }
    let mut hubs = read_hubs(&app)?;
    let mut status = find_hub(&hubs, &public_key)?;
    let route = saved_route(&status, &url)?;
    let credential =
        store_read(&app, &status.credential_slot)?.ok_or("Pair this device again from your Hub")?;
    let client = resume_at(&status, &credential, &route.hub_url).await?;
    status.endpoint.hub_url = route.hub_url;
    // Preserve the source Hub's latest route before committing the target.
    if let Err(error) = save_hubs(&app, &hubs).and_then(|_| save_status(&app, &status)) {
        client.close();
        return Err(error);
    }
    if let Some(previous) = session.replace(client) {
        previous.close();
    }
    if let Some(hub) = hubs
        .iter_mut()
        .find(|h| h.status.endpoint.public_key == public_key)
    {
        hub.status = status.clone();
    }
    let _ = save_hubs(&app, &hubs);
    Ok(status)
}

#[tauri::command]
pub async fn secure_forget<R: Runtime>(
    app: AppHandle<R>,
    state: State<'_, SecureState>,
) -> Result<(), String> {
    let _gate = state.1.write().await;
    let mut session = state.0.lock().await;
    if let Some(client) = session.take() {
        client.close();
    }
    forget_saved_connection(&marker(&app)?, &registry(&app)?, |slot| {
        store_write(&app, slot, None)
    })
}
fn forget_saved_connection(
    marker: &std::path::Path,
    registry: &std::path::Path,
    mut erase: impl FnMut(&str) -> Result<(), String>,
) -> Result<(), String> {
    let active = read_status_at(marker).ok().flatten();
    let mut hubs = load_hubs(registry, active.clone(), true)?;
    if let Some(active) = &active {
        hubs.retain(|h| h.status.endpoint.public_key != active.endpoint.public_key);
        erase(&active.credential_slot)?;
    }
    // A damaged marker may not identify the legacy key. Delete it only when
    // no retained Hub owns it; forgetting one Hub must not unpair another.
    if !hubs
        .iter()
        .any(|h| h.status.credential_slot == "connection")
        && active
            .as_ref()
            .is_none_or(|s| s.credential_slot != "connection")
    {
        erase("connection")?;
    }
    erase("candidate")?;
    // Keep the slot references until erasure succeeds so a locked Keychain
    // can be retried. Other saved Hubs retain the bundled-startup marker.
    atomic_json(registry, &hubs)?;
    clear_active_at(marker, &hubs)
}
#[tauri::command]
pub async fn secure_request<R: Runtime>(
    app: AppHandle<R>,
    state: State<'_, SecureState>,
    method: String,
    path: String,
    body: Option<String>,
) -> Result<Response, String> {
    let _gate = state.request_gate(&method).await;
    connected(&app, &state)
        .await?
        .request(method, path, body)
        .await
}
#[tauri::command]
pub async fn secure_socket_open<R: Runtime>(
    app: AppHandle<R>,
    state: State<'_, SecureState>,
    id: String,
    path: String,
    events: Channel<tauri::ipc::InvokeResponseBody>,
) -> Result<(), String> {
    let _gate = state.1.read().await;
    let client = connected(&app, &state).await?;
    let mut receiver = client.open_socket(id.clone(), path).await?;
    tauri::async_runtime::spawn(async move {
        while let Some(response) = receiver.recv().await {
            let body = match response {
                // Deliver binary socket frames directly as raw ArrayBuffer over
                // Tauri IPC — skips Base64 encoding in Rust and atob() in JS.
                Response::Binary { data, .. } => tauri::ipc::InvokeResponseBody::Raw(data),
                other => match serde_json::to_string(&other) {
                    Ok(json) => tauri::ipc::InvokeResponseBody::Json(json),
                    Err(_) => continue,
                },
            };
            if events.send(body).is_err() {
                break;
            }
        }
        let _ = client.close_socket(id.clone()).await;
        if let Ok(json) = serde_json::to_string(&Response::Closed { id }) {
            let _ = events.send(tauri::ipc::InvokeResponseBody::Json(json));
        }
    });
    Ok(())
}
#[tauri::command]
pub async fn secure_socket_send(
    state: State<'_, SecureState>,
    id: String,
    data: String,
    binary: bool,
) -> Result<(), String> {
    let _gate = state.1.read().await;
    let client = state
        .0
        .lock()
        .await
        .clone()
        .ok_or("Encrypted connection is closed")?;
    if binary {
        client.socket_binary(id, data).await
    } else {
        client.socket_text(id, data).await
    }
}
#[tauri::command]
pub async fn secure_socket_close(state: State<'_, SecureState>, id: String) -> Result<(), String> {
    let client = state.0.lock().await.clone();
    if let Some(client) = client {
        client.close_socket(id).await?;
    }
    Ok(())
}

#[cfg(all(test, target_os = "macos"))]
mod keychain_tests {
    use super::*;
    #[test]
    #[ignore = "requires an unlocked native login Keychain; creates and deletes an isolated test item"]
    fn apple_keychain_creates_updates_and_forgets_credentials() {
        let slot = format!(
            "test-{}-{}",
            std::process::id(),
            std::time::SystemTime::now()
                .duration_since(std::time::UNIX_EPOCH)
                .unwrap()
                .as_nanos()
        );
        // Clean up even when a read/update assertion fails.
        struct Cleanup(String);
        impl Drop for Cleanup {
            fn drop(&mut self) {
                let _ = keyring_write(&self.0, None);
            }
        }
        let _cleanup = Cleanup(slot.clone());
        keyring_write(&slot, Some(b"isolated-test-first-value")).unwrap();
        assert_eq!(
            keyring::Entry::new("dev.offdesk.secure.v1", &slot)
                .unwrap()
                .get_secret()
                .unwrap(),
            b"isolated-test-first-value"
        );
        keyring_write(&slot, Some(b"isolated-test-updated-value")).unwrap();
        assert_eq!(
            keyring::Entry::new("dev.offdesk.secure.v1", &slot)
                .unwrap()
                .get_secret()
                .unwrap(),
            b"isolated-test-updated-value"
        );
        keyring_write(&slot, None).unwrap();
        assert!(matches!(
            keyring::Entry::new("dev.offdesk.secure.v1", &slot)
                .unwrap()
                .get_secret(),
            Err(keyring::Error::NoEntry)
        ));
    }
}

#[cfg(test)]
mod route_tests {
    use super::*;
    fn original() -> (Status, Credential) {
        let status: Status = serde_json::from_str(r#"{"endpoint":{"hub_url":"https://remote.example","public_key":"pinned"},"device_id":"phone"}"#).unwrap();
        let credential = Credential {
            endpoint: status.endpoint.clone(),
            private_key: String::new(),
            code: None,
            device_id: status.device_id.clone(),
        };
        (status, credential)
    }
    /// An attempt that connects (as `name`) or fails after `ms`.
    fn attempt(
        kind: RouteKind,
        ms: u64,
        name: Option<&'static str>,
    ) -> (RouteKind, Attempt<'static, &'static str>) {
        let landing: Attempt<&'static str> = Box::pin(async move {
            tokio::time::sleep(std::time::Duration::from_millis(ms)).await;
            name.ok_or_else(|| "unreachable".to_string())
        });
        (kind, landing)
    }
    const HEAD_START: std::time::Duration = std::time::Duration::from_millis(200);
    async fn race(
        attempts: Vec<(RouteKind, Attempt<'static, &'static str>)>,
    ) -> (
        Result<(usize, &'static str), Vec<Option<String>>>,
        Vec<&'static str>,
        std::time::Duration,
    ) {
        let discarded = std::sync::Mutex::new(Vec::new());
        let started = tokio::time::Instant::now();
        let won = first_route(attempts, HEAD_START, |client| {
            discarded.lock().unwrap().push(client)
        })
        .await;
        (won, discarded.into_inner().unwrap(), started.elapsed())
    }
    #[tokio::test(start_paused = true)]
    async fn a_phone_on_a_relay_moves_to_a_lan_that_takes_several_round_trips() {
        // Four round trips at 120 ms: too slow for the head start, in time for the move.
        let attempts = vec![attempt(RouteKind::Local, 480, Some("lan"))];
        let started = tokio::time::Instant::now();
        let won = first_route(attempts, LAN_UPGRADE_WAIT, |_| {}).await;
        assert_eq!(won.unwrap(), (0, "lan"));
        assert_eq!(started.elapsed().as_millis(), 480);
        assert!(LAN_HEAD_START < std::time::Duration::from_millis(480));
        assert!(LAN_ALIVE_WAIT > std::time::Duration::from_millis(500));
    }
    #[tokio::test(start_paused = true)]
    async fn a_lan_address_that_answers_in_time_wins_over_a_faster_relay() {
        use RouteKind::{Local, Remote};
        let (won, discarded, took) = race(vec![
            attempt(Remote, 20, Some("relay")),
            attempt(Local, 150, Some("lan")),
        ])
        .await;
        assert_eq!(won.unwrap(), (1, "lan"));
        assert_eq!(discarded, ["relay"]);
        assert_eq!(took.as_millis(), 150);
    }
    #[tokio::test(start_paused = true)]
    async fn a_silent_lan_address_gives_way_to_the_fastest_relay_after_the_head_start() {
        use RouteKind::{Local, Remote};
        // The slow relay and the LAN address are still connecting when the fast relay is taken.
        let (won, discarded, took) = race(vec![
            attempt(Local, 5_000, Some("lan")),
            attempt(Remote, 90, Some("near")),
            attempt(Remote, 60, Some("nearest")),
            attempt(Remote, 900, Some("far")),
        ])
        .await;
        assert_eq!(won.unwrap(), (2, "nearest"));
        assert_eq!(discarded, ["near"]);
        assert_eq!(took.as_millis(), 200);
        // A relay slower than the head start is taken when it connects.
        let (won, _, took) = race(vec![
            attempt(Local, 5_000, None),
            attempt(Remote, 350, Some("relay")),
        ])
        .await;
        assert_eq!(won.unwrap(), (1, "relay"));
        assert_eq!(took.as_millis(), 350);
        // So is a LAN address slower than the head start, when it is first.
        let (won, _, took) = race(vec![
            attempt(Local, 300, Some("lan")),
            attempt(Remote, 2_000, Some("relay")),
        ])
        .await;
        assert_eq!(won.unwrap(), (0, "lan"));
        assert_eq!(took.as_millis(), 300);
    }
    #[tokio::test(start_paused = true)]
    async fn a_relay_does_not_wait_for_lan_addresses_that_have_all_failed() {
        use RouteKind::{Local, Remote};
        let (won, _, took) = race(vec![
            attempt(Local, 10, None),
            attempt(Remote, 40, Some("relay")),
        ])
        .await;
        assert_eq!(won.unwrap(), (1, "relay"));
        assert_eq!(took.as_millis(), 40);
        let (won, _, took) = race(vec![attempt(Remote, 40, Some("relay"))]).await;
        assert_eq!(won.unwrap(), (0, "relay"));
        assert_eq!(took.as_millis(), 40);
    }
    #[tokio::test(start_paused = true)]
    async fn nothing_reachable_reports_each_address() {
        use RouteKind::{Local, Remote};
        let (won, discarded, _) =
            race(vec![attempt(Local, 10, None), attempt(Remote, 400, None)]).await;
        assert_eq!(
            won.unwrap_err(),
            [
                Some("unreachable".to_string()),
                Some("unreachable".to_string())
            ]
        );
        assert!(discarded.is_empty());
        let (won, _, _) = race(Vec::new()).await;
        assert!(won.unwrap_err().is_empty());
    }
    #[tokio::test]
    async fn stale_reads_allow_switching_while_mutations_hold_the_gate() {
        let state = SecureState::default();
        let read = state.request_gate("GET").await;
        assert!(state.1.try_write().is_ok());
        drop(read);
        let mutation = state.request_gate("POST").await;
        assert!(state.1.try_write().is_err());
        drop(mutation);
        assert!(state.1.try_write().is_ok());
    }
    #[test]
    fn refreshing_routes_keeps_working_addresses_the_hub_does_not_list() {
        let route = |url: &str| Route::from_url(url).unwrap();
        let lan = "http://192.168.1.2:4317";
        let relay = "https://ryanz.relay.offdesk.cloud";
        let gone = "https://old.example";
        let saved = vec![route(lan), route(relay), route(gone)];
        // The Hub lists only its LAN address; the relay answered, the old address didn't
        let merged = merge_routes(Some(vec![route(lan)]), saved.clone(), &[lan, relay], lan);
        let urls: Vec<_> = merged.iter().map(|r| r.hub_url.as_str()).collect();
        assert_eq!(urls, [lan, relay]);
        // Nothing advertised (discovery failed): the saved routes stay as they are
        assert_eq!(merge_routes(None, saved.clone(), &[], lan).len(), 3);
    }
    #[test]
    fn existing_pairing_migrates_without_replacing_its_keychain_credential() {
        let (mut status, credential) = original();
        assert!(status.routes.is_empty());
        status.routes = normalize(
            vec![Route::from_url("http://192.168.1.2:4317").unwrap()],
            &status.endpoint.hub_url,
        );
        status.endpoint.hub_url = saved_route(&status, "http://192.168.1.2:4317/")
            .unwrap()
            .hub_url;
        validate_credential(&status, &credential).unwrap();
        assert_eq!(credential.endpoint.hub_url, "https://remote.example");
        assert_eq!(credential.device_id.as_deref(), Some("phone"));
        assert_eq!(
            serde_json::from_str::<Status>(&serde_json::to_string(&status).unwrap())
                .unwrap()
                .routes
                .len(),
            2
        );
    }
    #[test]
    fn saved_hubs_keep_distinct_keys_and_restore_legacy_slots() {
        let (first, _) = original();
        assert_eq!(first.credential_slot, "connection");
        let mut second = first.clone();
        second.endpoint.public_key = "other-pinned".into();
        second.credential_slot = format!("hub-{}", URL_SAFE_NO_PAD.encode([7; 32]));
        let hubs = vec![
            SavedHub {
                name: "Home".into(),
                status: first,
            },
            SavedHub {
                name: "Office".into(),
                status: second,
            },
        ];
        let encoded = serde_json::to_vec(&hubs).unwrap();
        let restored: Vec<SavedHub> = serde_json::from_slice(&encoded).unwrap();
        assert_eq!(
            find_hub(&restored, "pinned").unwrap().credential_slot,
            "connection"
        );
        assert!(valid_slot(
            &find_hub(&restored, "other-pinned").unwrap().credential_slot
        ));
        assert!(find_hub(&restored, "not-paired").is_err());
        assert!(!valid_slot("hub-../../connection"));
        assert!(!valid_slot("another-application-secret"));
    }
    #[test]
    fn pairing_again_moves_a_default_name_with_the_address_and_keeps_a_given_one() {
        let (status, _) = original();
        let saved = |name: &str| SavedHub {
            name: name.into(),
            status: status.clone(),
        };
        let relay = "https://ryanz.relay.offdesk.cloud";
        assert_eq!(
            name_after_pairing(Some(&saved("https://remote.example")), relay),
            relay
        );
        assert_eq!(name_after_pairing(Some(&saved("Home")), relay), "Home");
        assert_eq!(name_after_pairing(None, relay), relay);
    }
    #[test]
    fn identity_confirmation_does_not_return_pairing_secrets() {
        let code = URL_SAFE_NO_PAD.encode([9; 32]);
        let descriptor = PairingDescriptor {
            endpoint: Endpoint {
                hub_url: "https://hub.example".into(),
                public_key: URL_SAFE_NO_PAD.encode([8; 32]),
            },
            code: code.clone(),
        };
        let public = secure_pairing_identity(descriptor.to_url().unwrap()).unwrap();
        let encoded = serde_json::to_string(&public).unwrap();
        assert!(!encoded.contains(&code));
        assert!(!encoded.contains("private_key"));
        assert!(secure_pairing_identity("https://hub.example/?token=secret".into()).is_err());
    }
    #[test]
    fn a_failed_marker_write_keeps_the_previous_file() {
        let root = std::env::temp_dir().join(format!("offdesk-hubs-test-{}", std::process::id()));
        std::fs::create_dir_all(&root).unwrap();
        let path = root.join("active.json");
        atomic_json(&path, &"original Hub").unwrap();
        // Force staging to fail, without touching the committed marker.
        std::fs::create_dir(path.with_extension("pending")).unwrap();
        assert!(atomic_json(&path, &"target Hub").is_err());
        assert_eq!(std::fs::read_to_string(&path).unwrap(), "\"original Hub\"");
        std::fs::remove_dir_all(root).unwrap();
    }
    struct SavedFiles {
        root: std::path::PathBuf,
        marker: std::path::PathBuf,
        registry: std::path::PathBuf,
    }
    impl SavedFiles {
        fn new() -> Self {
            let root = std::env::temp_dir()
                .join(format!("offdesk-recovery-test-{}", random_id().unwrap()));
            std::fs::create_dir_all(&root).unwrap();
            Self {
                marker: root.join("secure-connection.json"),
                registry: root.join("secure-hubs.json"),
                root,
            }
        }
    }
    impl Drop for SavedFiles {
        fn drop(&mut self) {
            let _ = std::fs::remove_dir_all(&self.root);
        }
    }
    #[test]
    fn explicit_recovery_preserves_a_corrupt_registry_and_the_readable_active_hub() {
        let files = SavedFiles::new();
        let corrupt = b"[{truncated registry";
        std::fs::write(&files.registry, corrupt).unwrap();
        let (active, _) = original();
        assert!(load_hubs(&files.registry, Some(active.clone()), false).is_err());
        assert_eq!(std::fs::read(&files.registry).unwrap(), corrupt);
        let recovered = load_hubs(&files.registry, Some(active), true).unwrap();
        assert_eq!(recovered.len(), 1);
        assert_eq!(recovered[0].status.credential_slot, "connection");
        let backup = std::fs::read_dir(&files.root)
            .unwrap()
            .next()
            .unwrap()
            .unwrap()
            .path();
        assert!(backup
            .file_name()
            .unwrap()
            .to_str()
            .unwrap()
            .starts_with("secure-hubs.damaged-"));
        assert_eq!(std::fs::read(backup).unwrap(), corrupt);
        atomic_json(&files.registry, &recovered).unwrap();
        assert_eq!(load_hubs(&files.registry, None, false).unwrap().len(), 1);
    }
    #[test]
    fn recovery_does_not_treat_filesystem_errors_as_a_corrupt_registry() {
        let files = SavedFiles::new();
        std::fs::create_dir(&files.registry).unwrap();
        assert!(load_hubs(&files.registry, None, true).is_err());
        assert!(files.registry.is_dir());
        assert_eq!(std::fs::read_dir(&files.root).unwrap().count(), 1);
    }
    #[test]
    fn forget_works_with_a_corrupt_registry_and_erases_the_active_slot() {
        let files = SavedFiles::new();
        let (mut active, _) = original();
        active.credential_slot = format!("hub-{}", random_id().unwrap());
        atomic_json(&files.marker, &active).unwrap();
        std::fs::write(&files.registry, b"not valid JSON").unwrap();
        let mut erased = Vec::new();
        forget_saved_connection(&files.marker, &files.registry, |slot| {
            erased.push(slot.to_owned());
            Ok(())
        })
        .unwrap();
        assert_eq!(
            erased,
            vec![
                active.credential_slot,
                "connection".into(),
                "candidate".into()
            ]
        );
        assert!(!files.marker.exists());
        assert!(load_hubs(&files.registry, None, false).unwrap().is_empty());
        assert_eq!(std::fs::read_dir(&files.root).unwrap().count(), 2); // empty registry + original backup
    }
    #[test]
    fn damaged_marker_forget_erases_only_unclaimed_legacy_credentials() {
        for keep_legacy in [false, true] {
            let files = SavedFiles::new();
            std::fs::write(&files.marker, b"damaged marker").unwrap();
            let (mut retained, _) = original();
            if !keep_legacy {
                retained.credential_slot = format!("hub-{}", random_id().unwrap());
            }
            let hubs = vec![SavedHub {
                name: "Other Hub".into(),
                status: retained.clone(),
            }];
            atomic_json(&files.registry, &hubs).unwrap();
            let mut credentials = std::collections::BTreeSet::from([
                "connection".to_owned(),
                "candidate".to_owned(),
                retained.credential_slot.clone(),
            ]);
            forget_saved_connection(&files.marker, &files.registry, |slot| {
                credentials.remove(slot);
                Ok(())
            })
            .unwrap();
            assert_eq!(
                credentials,
                std::collections::BTreeSet::from([retained.credential_slot])
            );
            assert_eq!(
                load_hubs(&files.registry, None, false).unwrap()[0].name,
                "Other Hub"
            );
            assert!(files.marker.exists()); // other Hubs must still boot bundled
            assert!(read_status_at(&files.marker).unwrap().is_none());
        }
    }
    #[test]
    fn credential_erasure_failure_keeps_references_for_retry() {
        let files = SavedFiles::new();
        let (active, _) = original();
        atomic_json(&files.marker, &active).unwrap();
        let hubs = vec![SavedHub {
            name: "Home".into(),
            status: active,
        }];
        atomic_json(&files.registry, &hubs).unwrap();
        assert!(
            forget_saved_connection(&files.marker, &files.registry, |_| Err(
                "Keychain locked".into()
            ))
            .is_err()
        );
        assert!(read_status_at(&files.marker).unwrap().is_some());
        assert_eq!(load_hubs(&files.registry, None, false).unwrap().len(), 1);
        let mut erased = Vec::new();
        forget_saved_connection(&files.marker, &files.registry, |slot| {
            erased.push(slot.to_owned());
            Ok(())
        })
        .unwrap();
        assert_eq!(erased, vec!["connection", "candidate"]);
        assert!(!files.marker.exists());
    }
    #[test]
    fn changed_identity_and_unsaved_origins_are_rejected() {
        let (mut status, credential) = original();
        assert!(saved_route(&status, "https://other.example").is_err());
        assert!(saved_route(&status, "https://remote.example/path").is_err());
        status.endpoint.public_key = "different".into();
        assert!(validate_credential(&status, &credential).is_err());
        status.endpoint.public_key = credential.endpoint.public_key.clone();
        status.device_id = Some("other-device".into());
        assert!(validate_credential(&status, &credential).is_err());
    }
}
