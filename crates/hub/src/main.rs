mod agent_browser_stream;
mod attach_router;
mod auth;
mod backup;
mod bot_ask_delivery;
mod bot_chats;
mod bot_group_delivery;
mod bot_previews;
mod bot_routing;
mod bridge;
mod cloud;
#[cfg(unix)]
mod cloud_connector;
mod cloud_download;
mod cloud_relay;
mod composer;
mod connections;
pub mod db;
mod first_run;
mod healthz;
mod machine_manager;
mod managed_update;
mod orchestration_mail_delivery;
mod prompt_queue;
mod routes;
mod secure;
mod setup_check;
mod shared_bots;
mod shutdown;
mod task_ai_writeback;
mod todo_runs;
mod tunnel_check;
mod versions;
mod webhooks;
mod ws;
mod ws_mux;

use axum::body::Body;
use axum::http::{header, HeaderValue};
use axum::{http::StatusCode, response::IntoResponse, routing::any, Router};
use clap::{Parser, Subcommand};
use std::future::IntoFuture;
use std::path::Path;
use std::sync::Arc;
use tower::{service_fn, ServiceBuilder, ServiceExt};
use tower_http::cors::CorsLayer;
use tower_http::services::{ServeDir, ServeFile};
use tower_http::set_header::SetResponseHeaderLayer;

use crate::attach_router::HubRouter;
use crate::db::DbPool;
use crate::machine_manager::MachineManager;

#[derive(Parser)]
#[command(name = "offdesk-hub", about = "offdesk hub server", version)]
struct Args {
    #[command(subcommand)]
    command: Option<Command>,

    /// Listen address
    #[arg(long, default_value = "0.0.0.0:4317", global = true)]
    listen: String,

    /// Optional listener exposing only the encrypted App transport. Point an
    /// opaque relay here, not at the normal UI/API listener.
    #[arg(long, env = "OFFDESK_SECURE_LISTEN", global = true)]
    secure_listen: Option<String>,

    /// Let the machine idle-sleep while the hub runs. By default the hub
    /// keeps its host awake (macOS), because a hub whose host is asleep is a
    /// hub that is down.
    #[arg(long, env = "OFFDESK_ALLOW_IDLE_SLEEP", global = true)]
    allow_idle_sleep: bool,

    /// Print the sign-in link without opening it in a browser. It is only
    /// opened when a person is at this terminal anyway — never as a service,
    /// never over SSH.
    #[arg(long, env = "OFFDESK_NO_OPEN", global = true)]
    no_open: bool,

    /// Path to frontend static files. Without it the binary serves the UI it
    /// was built with, and falls back to ./packages/app/dist when it has none.
    #[arg(long, env = "OFFDESK_STATIC_DIR")]
    static_dir: Option<String>,

    /// Path to built Open Artifacts editor bundles (`editors/`, `support.js`,
    /// `offdesk-bridge.mjs`, `sheets.wasm`).
    #[arg(long, env = "OFFDESK_OPEN_ARTIFACTS_DIR")]
    open_artifacts_dir: Option<String>,

    /// Path to the SQLite database. Defaults to the offdesk config directory
    /// (~/Library/Application Support/offdesk on macOS, ~/.config/offdesk on
    /// Linux); the signing key is kept beside it.
    #[arg(long, env = "DATABASE_PATH")]
    database: Option<String>,
}

#[derive(Subcommand)]
enum Command {
    /// Report local first-run readiness as JSON, without changing services
    SetupCheck,
    /// Copy the database to a new file, safe while the hub is running
    Backup {
        /// Where to write the copy; must not exist yet
        path: std::path::PathBuf,
    },
    /// Invitation-only official encrypted remote connection
    Cloud {
        #[command(subcommand)]
        action: cloud::Action,
    },
    /// Create a short-lived QR code for an encrypted App connection
    Pair {
        #[arg(long)]
        json: bool,
        /// Verify this address reaches this Hub before creating the code
        #[arg(long)]
        check: bool,
        /// Account to pair with on a multi-user Hub
        #[arg(long)]
        user_id: Option<String>,
    },
    /// Verify a tunnel against this Hub's local identity, without pairing
    TunnelCheck {
        /// Public Hub origin; defaults to OFFDESK_SECURE_BASE_URL / OFFDESK_BASE_URL
        #[arg(long)]
        url: Option<String>,
        #[arg(long)]
        json: bool,
        /// Also require HTTPS and 404 on sampled ordinary routes
        #[arg(long)]
        require_encrypted_only: bool,
    },
    /// Run the hub at login, restarted if it stops — a launchd agent on macOS,
    /// a systemd user service on Linux
    Service {
        #[command(subcommand)]
        action: ServiceCommand,
    },
    /// Print the sign-in link again — with the code for a phone's camera —
    /// and open it in the browser
    Link {
        /// Print JSON instead, for programs: the address, the link, and the
        /// addresses a phone might reach this machine at. Never opens a
        /// browser.
        #[arg(long)]
        json: bool,
    },
    /// Finish an update of the binaries the desktop app manages: restart the
    /// services onto them, check they come up, roll back if not. Started by
    /// the hub itself.
    #[command(hide = true)]
    ManagedUpdate {
        #[command(subcommand)]
        action: ManagedUpdateCommand,
    },
}

#[derive(Subcommand)]
enum ManagedUpdateCommand {
    Watch {
        #[arg(long)]
        from: String,
        #[arg(long)]
        to: String,
        #[arg(long, default_value = "auto")]
        source: String,
    },
}

#[derive(Subcommand, Clone, Copy)]
enum ServiceCommand {
    /// Install and start the service, with the arguments given to this command
    Install,
    /// Stop and remove the service
    Uninstall,
    /// Restart the running service, to pick up a new binary
    Restart,
    /// Show service status
    Status,
}

/// The hub as launchd/systemd sees it. Whatever --listen the person installed
/// with is baked into the unit, so `service install --listen 0.0.0.0:8080`
/// means what it looks like.
fn service_spec(listen: &str, allow_idle_sleep: bool) -> offdesk_protocol::service::ServiceSpec {
    let mut args = vec!["--listen".to_string(), listen.to_string()];
    if allow_idle_sleep {
        args.push("--allow-idle-sleep".to_string());
    }
    offdesk_protocol::service::ServiceSpec {
        name: "offdesk-hub",
        label: "dev.offdesk.hub",
        description: "offdesk hub".to_string(),
        args,
    }
}

fn run_service(action: ServiceCommand, args: &Args) {
    use offdesk_protocol::service as svc;
    let listen = &args.listen;
    let mut spec = service_spec(listen, args.allow_idle_sleep);
    if let Some(address) = &args.secure_listen {
        spec.args
            .extend(["--secure-listen".into(), address.clone()]);
    }
    let outcome = match action {
        ServiceCommand::Install => svc::install(&spec).and_then(|()| {
            // Installing is the whole first step now: the hub is up, this
            // machine is registered to it, and the link is on the terminal
            // — nothing to read out of a log file, nothing to Ctrl-C.
            if !first_run::wait_for_hub(listen, std::time::Duration::from_secs(20)) {
                return Err(format!(
                    "the service was installed but nothing answered on {listen} within 20s; \
                     see offdesk-hub service status"
                ));
            }
            let database = first_run::database_path(args.database.as_deref());
            let Some(jwt_secret) = first_run::stored_jwt_secret(&database) else {
                println!("offdesk-hub is installed as a service and running.");
                println!("Its sign-in link is in the log: offdesk-hub service status");
                return Ok(());
            };
            let pool = db::create_pool(&database).map_err(|e| e.to_string())?;
            let local = first_run::register_local_node(&pool, listen);
            local.installation_result()?;
            let base_url = env_or("OFFDESK_BASE_URL", "http://localhost:4317");
            match first_run::service_notice(
                &pool,
                &jwt_secret,
                &base_url,
                listen,
                &database,
                &local,
            ) {
                Some(notice) => {
                    println!("{notice}");
                    if first_run::should_open_browser(args.no_open) {
                        if let Some(link) =
                            first_run::sign_in_link(&pool, &jwt_secret, &base_url, listen)
                        {
                            println!("  Opening it in your browser.\n");
                            first_run::open_in_browser(&link);
                        }
                    }
                }
                None => {
                    println!(
                        "offdesk-hub is installed as a service and running: {}",
                        first_run::reachable_base_url(&base_url, listen)
                    );
                }
            }
            Ok(())
        }),
        ServiceCommand::Uninstall => svc::uninstall(&spec).map(|()| {
            println!("offdesk-hub service removed.");
        }),
        ServiceCommand::Restart => svc::restart(&spec).map(|()| {
            println!("offdesk-hub service restarted.");
        }),
        ServiceCommand::Status => {
            svc::status(&spec);
            return;
        }
    };
    if let Err(error) = outcome {
        eprintln!("error: {error}");
        std::process::exit(1);
    }
}

/// `offdesk-hub link`: the sign-in link, as many times as anyone wants it.
/// Nothing is created or changed — the hub's own key signs a session for its
/// owner, the same as at install. It has to be run on the machine the hub
/// runs on; that is where the key is.
async fn run_pair(
    args: &Args,
    json: bool,
    user_id: Option<&str>,
    check: bool,
) -> Result<(), String> {
    let database = first_run::database_path(args.database.as_deref());
    if !secure::store::key_path(&database).exists() {
        return Err("Start an updated Hub before creating an encrypted pairing code".into());
    }
    let pool = db::create_pool(&database).map_err(|e| e.to_string())?;
    let user_id = match user_id {
        Some(user) => user.to_string(),
        None => first_run::owner_user_id(&pool)
            .ok_or("For a multi-user Hub, choose the account with --user-id")?,
    };
    let identity = secure::store::load_identity(&database)?;
    let base = env_or("OFFDESK_BASE_URL", "http://localhost:4317");
    let base = env_or(
        "OFFDESK_SECURE_BASE_URL",
        &first_run::reachable_base_url(&base, &args.listen),
    );
    let connection_check = if check {
        let endpoint = tunnel_check::local_endpoint(&database, &base)?;
        let report = tunnel_check::check(&endpoint).await;
        if let Some(failure) = report.failure {
            return Err(failure.message().into());
        }
        Some(report)
    } else {
        None
    };
    // Mint only after the network check; waiting never consumes the code's TTL.
    let conn = pool.get().map_err(|e| e.to_string())?;
    let (descriptor, expires_at) =
        secure::store::mint(&conn, &user_id, &base, &identity, db::now_ms())?;
    let uri = descriptor.to_url()?;
    if json {
        println!(
            "{}",
            serde_json::json!({ "pairing_uri": uri, "hub_url": descriptor.endpoint.hub_url,
            "public_key": descriptor.endpoint.public_key, "expires_at": expires_at,
            "connection_check": connection_check })
        );
    } else {
        if let Some(report) = &connection_check {
            tunnel_check::print_report(report, false);
        }
        println!("Scan this in the offdesk App to pair an encrypted connection. Expires in five minutes.\n");
        if let Some(qr) = first_run::qr_code(&uri) {
            println!("{qr}");
        }
        println!("{uri}\n\nThis code grants access to your Hub. Keep it private.");
    }
    Ok(())
}

fn run_link(args: &Args) {
    let listen = &args.listen;
    let database = first_run::database_path(args.database.as_deref());
    let Some(jwt_secret) = first_run::stored_jwt_secret(&database) else {
        eprintln!("This hub has not started yet, so there is no key to sign a link with.");
        eprintln!("Start it: offdesk-hub service install");
        std::process::exit(1);
    };
    if !first_run::wait_for_hub(listen, std::time::Duration::from_secs(1)) {
        eprintln!("Nothing is listening on {listen}. Start the hub: offdesk-hub service install");
        eprintln!("(or offdesk-hub, in the foreground)");
        std::process::exit(1);
    }
    let pool = match db::create_pool(&database) {
        Ok(pool) => pool,
        Err(error) => {
            eprintln!("error: could not open {database}: {error}");
            std::process::exit(1);
        }
    };
    let base_url = env_or("OFFDESK_BASE_URL", "http://localhost:4317");
    let Some(link) = first_run::sign_in_link(&pool, &jwt_secret, &base_url, listen) else {
        eprintln!("This hub signs in through GitHub or Google, so there is no link to print.");
        eprintln!(
            "Open it: {}",
            first_run::reachable_base_url(&base_url, listen)
        );
        std::process::exit(1);
    };
    let url = first_run::reachable_base_url(&base_url, listen);
    let qr = first_run::short_link(&pool, &base_url, listen)
        .and_then(|short| first_run::qr_code(&short))
        .unwrap_or_default();
    println!("\n  offdesk is running at {url}\n");
    println!("  Scan this with your phone's camera (good for 15 minutes), or open the link:\n");
    println!("{qr}\n");
    println!("    {link}\n");
    println!("  It signs you in as this hub's owner. Anyone who has the link can do");
    println!("  the same, so keep it off shared terminals.");
    if first_run::should_open_browser(args.no_open) {
        println!("\n  Opening it in your browser.\n");
        first_run::open_in_browser(&link);
    }
}

/// `offdesk-hub link --json`: the same facts as `link`, for the desktop app.
/// `link` is null when the hub signs in through GitHub or Google. Not
/// running, or never started, is an error, as for `link`.
fn run_link_json(args: &Args) {
    let listen = &args.listen;
    let database = first_run::database_path(args.database.as_deref());
    let Some(jwt_secret) = first_run::stored_jwt_secret(&database) else {
        eprintln!("This hub has not started yet, so there is no key to sign a link with.");
        std::process::exit(1);
    };
    if !first_run::wait_for_hub(listen, std::time::Duration::from_secs(1)) {
        eprintln!("Nothing is listening on {listen}.");
        std::process::exit(1);
    }
    let pool = match db::create_pool(&database) {
        Ok(pool) => pool,
        Err(error) => {
            eprintln!("error: could not open {database}: {error}");
            std::process::exit(1);
        }
    };
    let base_url = env_or("OFFDESK_BASE_URL", "http://localhost:4317");
    let candidates: Vec<serde_json::Value> = first_run::lan_candidates()
        .into_iter()
        .map(|(interface, address)| serde_json::json!({ "interface": interface, "address": address.to_string() }))
        .collect();
    let out = serde_json::json!({
        "url": first_run::reachable_base_url(&base_url, listen),
        "link": first_run::sign_in_link(&pool, &jwt_secret, &base_url, listen),
        "short": first_run::short_link(&pool, &base_url, listen),
        "candidates": candidates,
        // Encrypted-only Cloud addresses must never receive browser login links.
        "secure_url": cloud::advertised_url(&database),
    });
    println!("{out}");
}

#[derive(Clone)]
pub struct AppState {
    pub manager: Arc<MachineManager>,
    pub router: Arc<HubRouter>,
    pub db: DbPool,
    pub jwt_secret: String,
    pub base_url: String,
    pub dev_mode: bool,
    pub github_client_id: Option<String>,
    pub github_client_secret: Option<String>,
    pub google_client_id: Option<String>,
    pub google_client_secret: Option<String>,
}

/// Pre-rename environment variables still work. Promote each one into its
/// offdesk name before anything reads the environment, so both clap's
/// `env =` attributes and `env_or` below see it. Dropped once nobody is on
/// webmux.
fn promote_legacy_env() {
    for suffix in ["STATIC_DIR", "BASE_URL", "DEV_MODE"] {
        let new = format!("OFFDESK_{suffix}");
        let old = format!("WEBMUX_{suffix}");
        if std::env::var_os(&new).is_none() {
            if let Some(value) = std::env::var_os(&old) {
                eprintln!("warning: {old} is deprecated, use {new}");
                std::env::set_var(&new, value);
            }
        }
    }
}

fn env_or(key: &str, default: &str) -> String {
    std::env::var(key).unwrap_or_else(|_| default.to_string())
}

fn env_opt(key: &str) -> Option<String> {
    std::env::var(key).ok().filter(|s| !s.is_empty())
}

fn main() {
    offdesk_protocol::service::platform_init(Some("offdesk-hub"));
    tracing_subscriber::fmt::init();

    promote_legacy_env();
    let args = Args::parse();

    offdesk_protocol::service::with_big_stack(move || {
        let runtime = tokio::runtime::Builder::new_multi_thread()
            .enable_all()
            .thread_stack_size(offdesk_protocol::service::BIG_STACK)
            .build()
            .expect("failed to start the async runtime");
        if let Some(stopped) = runtime.block_on(run(args)) {
            stopped.finish(runtime);
        }
    });
}

/// Runs a subcommand, or the hub until it is told to stop.
async fn run(args: Args) -> Option<shutdown::Stopped> {
    if let Some(Command::Backup { path }) = &args.command {
        let database = first_run::database_path(args.database.as_deref());
        match backup::backup(Path::new(&database), path) {
            Ok(size) => println!("{} ({size} bytes)", path.display()),
            Err(error) => {
                eprintln!("error: {error}");
                std::process::exit(1);
            }
        }
        return None;
    }

    if matches!(args.command, Some(Command::SetupCheck)) {
        let database = first_run::database_path(args.database.as_deref());
        println!(
            "{}",
            serde_json::to_string(&setup_check::check(&database, &args.listen).await).unwrap()
        );
        return None;
    }

    if let Some(Command::Cloud { action }) = &args.command {
        let database = first_run::database_path(args.database.as_deref());
        if let Err(error) = cloud::execute(action, &database).await {
            eprintln!("{error}");
            std::process::exit(1);
        }
        return None;
    }

    if let Some(Command::Service { action }) = &args.command {
        run_service(*action, &args);
        return None;
    }
    if let Some(Command::TunnelCheck {
        url,
        json,
        require_encrypted_only,
    }) = &args.command
    {
        let database = first_run::database_path(args.database.as_deref());
        let base = env_or("OFFDESK_BASE_URL", "http://localhost:4317");
        let base = url.clone().unwrap_or_else(|| {
            env_or(
                "OFFDESK_SECURE_BASE_URL",
                &first_run::reachable_base_url(&base, &args.listen),
            )
        });
        let endpoint = match tunnel_check::local_endpoint(&database, &base) {
            Ok(endpoint) => endpoint,
            Err(error) => {
                if *json {
                    println!("{}", serde_json::json!({ "error": error }));
                } else {
                    eprintln!("{error}");
                }
                std::process::exit(1);
            }
        };
        let report = tunnel_check::check(&endpoint).await;
        tunnel_check::print_report(&report, *json);
        if !report.passed(*require_encrypted_only) {
            std::process::exit(1);
        }
        return None;
    }
    if let Some(Command::Pair {
        json,
        user_id,
        check,
    }) = &args.command
    {
        if let Err(error) = run_pair(&args, *json, user_id.as_deref(), *check).await {
            if *json {
                println!("{}", serde_json::json!({ "error": error }));
            }
            eprintln!("{error}");
            std::process::exit(1);
        }
        return None;
    }
    if let Some(Command::ManagedUpdate {
        action: ManagedUpdateCommand::Watch { from, to, source },
    }) = &args.command
    {
        let (from, to, source, listen) = (
            from.clone(),
            to.clone(),
            source.clone(),
            args.listen.clone(),
        );
        // Blocking on purpose: it sleeps between checks for a couple of minutes.
        let result = tokio::task::spawn_blocking(move || {
            managed_update::run_watch(&from, &to, &source, &listen)
        })
        .await;
        if let Ok(Err(error)) = result {
            eprintln!("error: {error}");
            std::process::exit(1);
        }
        return None;
    }
    if let Some(Command::Link { json }) = &args.command {
        if *json {
            run_link_json(&args);
        } else {
            run_link(&args);
        }
        return None;
    }

    // Held for the life of main: the machine does not idle-sleep while the
    // hub is up. `_` alone would drop it immediately.
    let _keep_awake = if args.allow_idle_sleep {
        None
    } else {
        match offdesk_protocol::keep_awake::prevent_idle_sleep() {
            Ok((guard, offdesk_protocol::keep_awake::KeepAwake::Held)) => {
                tracing::info!(
                    "keeping this machine awake while the hub runs (--allow-idle-sleep to opt out)"
                );
                guard
            }
            Ok((guard, offdesk_protocol::keep_awake::KeepAwake::Unsupported)) => guard,
            Err(error) => {
                tracing::warn!("could not keep the machine awake: {error}");
                None
            }
        }
    };

    let database = first_run::database_path(args.database.as_deref());

    // A hub with no configured key generates one and keeps it next to the
    // database, so sessions survive a restart instead of logging everyone out.
    let (jwt_secret, generated_secret) = first_run::jwt_secret(&database);
    if generated_secret {
        tracing::info!("no JWT_SECRET configured; using a generated one");
    }

    // Initialize database
    let pool = db::create_pool(&database).expect("Failed to create database pool");
    {
        let conn = pool.get().expect("Failed to get database connection");
        backup::before_task_ids(&conn, Path::new(&database));
        db::init_db(&conn).expect("Failed to initialize database");
    }
    tracing::info!("Database initialized at {database}");

    let state = AppState {
        manager: Arc::new(MachineManager::new(pool.clone())),
        router: Arc::new(HubRouter::new()),
        db: pool,
        jwt_secret: jwt_secret.clone(),
        base_url: env_or("OFFDESK_BASE_URL", "http://localhost:4317"),
        dev_mode: env_or("OFFDESK_DEV_MODE", "false") == "true",
        github_client_id: env_opt("GITHUB_CLIENT_ID"),
        github_client_secret: env_opt("GITHUB_CLIENT_SECRET"),
        google_client_id: env_opt("GOOGLE_CLIENT_ID"),
        google_client_secret: env_opt("GOOGLE_CLIENT_SECRET"),
    };
    // Agent run events for the person's webhooks; also delivers what waited across a restart
    state
        .manager
        .set_vault_key(db::vault::derive_vault_key(&state.jwt_secret));
    state
        .manager
        .set_webhook_sink(webhooks::spawn(state.db.clone()));
    // Bridges the person paired: the hub keeps each connected
    bridge::start(state.clone());

    let pool_for_notice = state.db.clone();
    let base_url_for_notice = state.base_url.clone();
    let has_oauth = state.github_client_id.is_some() || state.google_client_id.is_some();
    let dev_mode = state.dev_mode;

    state.manager.set_attach_router(state.router.clone());
    state.manager.start_seq_flush_task();
    // Arm disconnect grace timers for machines that still own live structured
    // sessions across a Hub restart so offline machines do not remain stuck `working`.
    state.manager.arm_startup_disconnect_grace().await;
    // Types the owner's answers to Bot asks into their terminals once it is safe
    state.manager.start_bot_ask_delivery_task();
    // Opens the new conversations Bots start with each other
    bot_chats::start(state.clone());
    // Runs due Bot routines (reminders now, patrols and tidies later)
    state.manager.start_bot_routine_task();
    // Hibernates idle Bot terminals under normal / memory pressure tiers
    state.manager.start_bot_hibernation_task();
    // Periodic SQLite hygiene (prunes delivered webhook_outbox, excess draft_versions, old run events)
    {
        let maint_db = state.db.clone();
        tokio::spawn(async move {
            tokio::time::sleep(std::time::Duration::from_secs(15)).await;
            let mut interval = tokio::time::interval(std::time::Duration::from_secs(24 * 60 * 60));
            interval.set_missed_tick_behavior(tokio::time::MissedTickBehavior::Skip);
            loop {
                interval.tick().await;
                let pool = maint_db.clone();
                match tokio::task::spawn_blocking(move || {
                    let conn = pool.get().map_err(|e| e.to_string())?;
                    db::maintenance::run_db_maintenance(&conn).map_err(|e| e.to_string())
                })
                .await
                {
                    Ok(Ok(report)) if report.total_pruned() > 0 || report.vacuumed => {
                        tracing::info!(
                            pruned_outbox = report.pruned_webhook_outbox,
                            pruned_orphan_versions = report.pruned_orphan_draft_versions,
                            pruned_excess_versions = report.pruned_excess_draft_versions,
                            pruned_run_events = report.pruned_agent_run_events,
                            vacuumed = report.vacuumed,
                            "Hub SQLite maintenance completed"
                        );
                    }
                    Ok(Err(err)) => {
                        tracing::warn!("Hub SQLite maintenance failed: {err}");
                    }
                    Err(err) => {
                        tracing::warn!("Hub SQLite maintenance task panicked: {err}");
                    }
                    Ok(Ok(_)) => {}
                }
            }
        });
    }
    // Keeps each Bot's latest-message preview for the 助理 list fresh
    bot_previews::start(state.manager.clone());
    // A hub the desktop app manages follows Hub releases on its own.
    managed_update::spawn_auto_follow(args.listen.clone());

    let secure_identity = Arc::new(
        secure::store::load_identity(&database)
            .expect("Could not initialize encrypted connections"),
    );
    let inner = routes::router()
        .merge(connections::router(
            args.listen.clone(),
            env_opt("OFFDESK_SECURE_BASE_URL"),
            database.clone(),
        ))
        .merge(secure::pairing_router(
            args.listen.clone(),
            env_opt("OFFDESK_SECURE_BASE_URL"),
            database.clone(),
            secure_identity.clone(),
        ))
        .merge(routes::onboarding::router(
            env_opt("OFFDESK_SECURE_BASE_URL"),
            database.clone(),
        ))
        .merge(ws::router())
        .with_state(state.clone());
    let editors = routes::open_artifacts::assets_router(
        state.clone(),
        routes::open_artifacts::resolve_assets_dir(
            args.open_artifacts_dir.as_deref(),
            args.static_dir.as_deref(),
        ),
    );
    let encrypted = secure::router_with_identity(
        state.clone(),
        inner.clone().merge(editors.clone()),
        secure_identity,
    );
    let app = inner
        .merge(encrypted.clone())
        // Outside `inner`, so the encrypted transport can never reach it.
        .merge(healthz::router(state.db.clone()))
        .route("/api", any(api_not_found))
        .route("/api/{*path}", any(api_not_found))
        .layer(CorsLayer::permissive())
        // The public share surface sets its own headers (and answers its own
        // preflights), so it joins after the permissive CORS layer. It is not
        // part of `inner`, so the encrypted transport can never reach it.
        .merge(routes::share_public::router(state.clone()))
        .merge(editors)
        .fallback_service(ui_service(args.static_dir.as_deref()))
        .layer(axum::middleware::from_fn(frame_protection_middleware))
        .layer(tower_http::compression::CompressionLayer::new());

    // Installed before listening, so anyone who can reach the hub can also
    // stop it cleanly. As PID 1 an unhandled SIGTERM is simply ignored.
    let stop = shutdown::signal();

    let listener = match tokio::net::TcpListener::bind(&args.listen).await {
        Ok(listener) => listener,
        Err(error) if error.kind() == std::io::ErrorKind::AddrInUse => {
            eprintln!(
                "error: {} is already in use — another offdesk-hub, probably. \
                 Stop it, or pick a port with --listen 0.0.0.0:<port>.",
                args.listen
            );
            std::process::exit(1);
        }
        Err(error) => {
            eprintln!("error: could not listen on {}: {error}", args.listen);
            std::process::exit(1);
        }
    };

    tracing::info!("Hub running on http://{}", args.listen);

    // Printed rather than logged: this is the one thing the person who just
    // started a hub needs, and it should not be buried in a log line.
    if let Some(notice) = first_run::sign_in_notice(
        &pool_for_notice,
        &jwt_secret,
        &base_url_for_notice,
        &args.listen,
        &database,
        has_oauth,
        dev_mode,
    ) {
        println!("{notice}");

        // The link is the whole first step, and the person is right here.
        if first_run::should_open_browser(args.no_open) {
            if let Some(link) = first_run::sign_in_link(
                &pool_for_notice,
                &jwt_secret,
                &base_url_for_notice,
                &args.listen,
            ) {
                println!("  Opening it in your browser.\n");
                first_run::open_in_browser(&link);
            }
        }
    }

    // Nagle's algorithm batches small TCP segments while ACKs are outstanding,
    // which turns per-keystroke WS frames into visible latency spikes. axum
    // does not set TCP_NODELAY on accepted connections by default.
    let listener = axum::serve::ListenerExt::tap_io(listener, |io| {
        let _ = io.set_nodelay(true);
    });
    // Standard desktop Hubs expose the encrypted-only route on loopback so
    // Cloud can be enabled without rewriting the user's service configuration.
    let automatic_secure = args.secure_listen.is_none()
        && args
            .listen
            .parse::<std::net::SocketAddr>()
            .is_ok_and(|a| a.port() == 4317);
    let secure_address = args
        .secure_listen
        .as_deref()
        .or(automatic_secure.then_some("127.0.0.1:4318"));
    let secure_listener = if let Some(address) = secure_address {
        match tokio::net::TcpListener::bind(address).await {
            Ok(listener) => Some(listener),
            Err(error) if automatic_secure => {
                tracing::warn!("The remote access loopback port is unavailable: {error}. Local Hub continues; remote access setup will report this conflict.");
                None
            }
            Err(error) => panic!("Could not bind the configured encrypted-only listener: {error}"),
        }
    } else {
        None
    };
    // Returning drops the serve futures, so nothing new is accepted.
    if let Some(secure_listener) = secure_listener {
        let secure_listener = axum::serve::ListenerExt::tap_io(secure_listener, |io| {
            let _ = io.set_nodelay(true);
        });
        tracing::info!(
            "Encrypted-only transport listening on {}",
            secure_address.unwrap()
        );
        // A failed encrypted listener stops the process so the service manager
        // can restart it; never continue with a silently unavailable tunnel.
        tokio::select! {
            result = axum::serve(listener, app).into_future() => result.unwrap(),
            result = axum::serve(secure_listener, encrypted).into_future() => result.unwrap(),
            () = stop => return Some(shutdown::Stopped::new(state.manager, database)),
        }
    } else {
        tokio::select! {
            result = axum::serve(listener, app).into_future() => result.unwrap(),
            () = stop => return Some(shutdown::Stopped::new(state.manager, database)),
        }
    }
    None
}

fn cache_control_for_static<B>(res: &http::Response<B>) -> Option<HeaderValue> {
    let content_type = res.headers().get(header::CONTENT_TYPE)?.to_str().ok()?;
    let directive = if content_type.starts_with("text/html") {
        // HTML entry point must always be fresh so clients pick up new hashed assets.
        "no-cache, no-store, must-revalidate"
    } else if content_type.starts_with("application/javascript")
        || content_type.starts_with("text/javascript")
        || content_type.starts_with("text/css")
    {
        // Hashed assets never change; cache forever.
        "public, max-age=31536000, immutable"
    } else {
        "public, max-age=3600"
    };
    HeaderValue::from_str(directive).ok()
}

/// Serve a local web UI only when `--static-dir` / `OFFDESK_STATIC_DIR` is
/// explicitly configured (development / E2E). Production Hubs are client-only:
/// connect with the Offdesk desktop or mobile app.
fn ui_service(static_dir: Option<&str>) -> Router {
    if let Some(dir) = static_dir {
        tracing::info!("serving the web UI from {dir}");
        return static_file_service(dir);
    }

    tracing::info!("Hub running in client-only mode (no public web UI)");
    Router::new().fallback(client_only_notice)
}

async fn client_only_notice() -> impl IntoResponse {
    (
        StatusCode::NOT_FOUND,
        "Offdesk Hub is client-only. Connect with the Offdesk desktop or mobile app.\n",
    )
}

fn is_embed_chat_request(uri: &http::Uri) -> bool {
    uri.query()
        .is_some_and(|q| q.split('&').any(|pair| pair == "embed=chat"))
}

fn is_frame_allowed_path(uri: &http::Uri) -> bool {
    let path = uri.path();
    is_embed_chat_request(uri)
        || path.starts_with("/oa/")
        || path == "/oa"
        || path.starts_with("/api/embed/")
        || path.starts_with("/share/")
}

async fn frame_protection_middleware(
    req: http::Request<Body>,
    next: axum::middleware::Next,
) -> axum::response::Response {
    let allow_framing = is_frame_allowed_path(req.uri());
    let mut res = next.run(req).await;
    if !allow_framing {
        if !res.headers().contains_key(header::X_FRAME_OPTIONS) {
            res.headers_mut()
                .insert(header::X_FRAME_OPTIONS, HeaderValue::from_static("DENY"));
        }
        if !res.headers().contains_key(header::CONTENT_SECURITY_POLICY) {
            res.headers_mut().insert(
                header::CONTENT_SECURITY_POLICY,
                HeaderValue::from_static("frame-ancestors 'none'"),
            );
        }
    }
    res
}

async fn embed_csp_middleware(
    req: http::Request<Body>,
    next: axum::middleware::Next,
) -> axum::response::Response {
    let is_embed_chat = is_embed_chat_request(req.uri());
    let mut res = next.run(req).await;
    if is_embed_chat {
        let is_html = res
            .headers()
            .get(header::CONTENT_TYPE)
            .and_then(|v| v.to_str().ok())
            .is_some_and(|ct| ct.starts_with("text/html"));
        if is_html {
            res.headers_mut().remove(header::X_FRAME_OPTIONS);
            let origins = crate::routes::sso::embed_allowed_origins().join(" ");
            let csp = if origins.is_empty() {
                "frame-ancestors 'self'".to_string()
            } else {
                format!("frame-ancestors 'self' {origins}")
            };
            if let Ok(val) = HeaderValue::from_str(&csp) {
                res.headers_mut()
                    .insert(header::CONTENT_SECURITY_POLICY, val);
            }
        }
    } else {
        if !res.headers().contains_key(header::X_FRAME_OPTIONS) {
            res.headers_mut()
                .insert(header::X_FRAME_OPTIONS, HeaderValue::from_static("DENY"));
        }
        if !res.headers().contains_key(header::CONTENT_SECURITY_POLICY) {
            res.headers_mut().insert(
                header::CONTENT_SECURITY_POLICY,
                HeaderValue::from_static("frame-ancestors 'none'"),
            );
        }
    }
    res
}

fn static_file_service(static_dir: impl AsRef<Path>) -> Router {
    let static_dir = static_dir.as_ref();
    let index = ServeFile::new(static_dir.join("index.html"));
    let fallback = service_fn(move |request: http::Request<_>| {
        let index = index.clone();
        async move {
            let path = request.uri().path();
            let looks_like_asset = path.starts_with("/assets/")
                || path.starts_with("/_expo/")
                || path
                    .rsplit('/')
                    .next()
                    .is_some_and(|segment| segment.contains('.'));
            let response = if looks_like_asset {
                StatusCode::NOT_FOUND.into_response()
            } else {
                index
                    .oneshot(request)
                    .await
                    .expect("ServeFile is infallible")
                    .map(Body::new)
            };
            Ok::<_, std::convert::Infallible>(response)
        }
    });

    Router::new()
        .fallback_service(
            ServiceBuilder::new()
                .layer(SetResponseHeaderLayer::if_not_present(
                    header::CACHE_CONTROL,
                    cache_control_for_static,
                ))
                .service(ServeDir::new(static_dir).fallback(fallback)),
        )
        .layer(axum::middleware::from_fn(embed_csp_middleware))
}

async fn api_not_found() -> StatusCode {
    StatusCode::NOT_FOUND
}

#[cfg(test)]
mod tests {
    use super::*;
    use axum::{
        body::{to_bytes, Body},
        http::Request,
    };
    use std::{
        fs,
        time::{SystemTime, UNIX_EPOCH},
    };
    use tower::ServiceExt;

    fn static_fixture() -> std::path::PathBuf {
        let unique = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .expect("system time should be after Unix epoch")
            .as_nanos();
        let dir = std::env::temp_dir().join(format!("offdesk-hub-static-{unique}"));
        fs::create_dir_all(&dir).expect("static fixture directory should be created");
        fs::write(dir.join("index.html"), "<html>app shell</html>")
            .expect("index fixture should be written");
        dir
    }

    #[tokio::test]
    async fn missing_expo_asset_returns_real_not_found() {
        let static_dir = static_fixture();

        let response = static_file_service(&static_dir)
            .oneshot(
                Request::builder()
                    .uri("/_expo/static/js/web/x.js")
                    .body(Body::empty())
                    .unwrap(),
            )
            .await
            .unwrap();

        assert_eq!(response.status(), StatusCode::NOT_FOUND);
        assert_ne!(
            response.headers().get(header::CONTENT_TYPE),
            Some(&HeaderValue::from_static("text/html"))
        );

        fs::remove_dir_all(static_dir).expect("static fixture should be removed");
    }

    #[tokio::test]
    async fn missing_vite_asset_returns_real_not_found() {
        let static_dir = static_fixture();

        let response = static_file_service(&static_dir)
            .oneshot(
                Request::builder()
                    .uri("/assets/index-missing")
                    .body(Body::empty())
                    .unwrap(),
            )
            .await
            .unwrap();

        assert_eq!(response.status(), StatusCode::NOT_FOUND);
        assert_ne!(
            response.headers().get(header::CONTENT_TYPE),
            Some(&HeaderValue::from_static("text/html"))
        );

        fs::remove_dir_all(static_dir).expect("static fixture should be removed");
    }

    #[tokio::test]
    async fn missing_extensionless_route_serves_spa_entry_point() {
        let static_dir = static_fixture();

        let response = static_file_service(&static_dir)
            .oneshot(
                Request::builder()
                    .uri("/some/route")
                    .body(Body::empty())
                    .unwrap(),
            )
            .await
            .unwrap();

        assert_eq!(response.status(), StatusCode::OK);
        assert_eq!(
            response.headers().get(header::CONTENT_TYPE),
            Some(&HeaderValue::from_static("text/html"))
        );

        fs::remove_dir_all(static_dir).expect("static fixture should be removed");
    }

    #[tokio::test]
    async fn existing_static_asset_ignores_query_and_keeps_cache_headers() {
        let static_dir = static_fixture();
        let asset_dir = static_dir.join("_expo/static/js/web");
        fs::create_dir_all(&asset_dir).expect("asset fixture directory should be created");
        fs::write(asset_dir.join("entry.js"), "console.log('current');")
            .expect("asset fixture should be written");

        let response = static_file_service(&static_dir)
            .oneshot(
                Request::builder()
                    .uri("/_expo/static/js/web/entry.js?v=build-123")
                    .body(Body::empty())
                    .unwrap(),
            )
            .await
            .unwrap();

        assert_eq!(response.status(), StatusCode::OK);
        assert_eq!(
            response.headers().get(header::CONTENT_TYPE),
            Some(&HeaderValue::from_static("text/javascript"))
        );
        assert_eq!(
            response.headers().get(header::CACHE_CONTROL),
            Some(&HeaderValue::from_static(
                "public, max-age=31536000, immutable"
            ))
        );
        let body = to_bytes(response.into_body(), usize::MAX).await.unwrap();
        assert_eq!(&body[..], b"console.log('current');");

        fs::remove_dir_all(static_dir).expect("static fixture should be removed");
    }

    #[tokio::test]
    async fn embed_chat_html_sets_frame_ancestors_csp_and_no_x_frame_options() {
        let static_dir = static_fixture();

        let response = static_file_service(&static_dir)
            .oneshot(
                Request::builder()
                    .uri("/?embed=chat&bot=bot-6867")
                    .body(Body::empty())
                    .unwrap(),
            )
            .await
            .unwrap();

        assert_eq!(response.status(), StatusCode::OK);
        assert_eq!(
            response.headers().get(header::CONTENT_TYPE),
            Some(&HeaderValue::from_static("text/html"))
        );
        assert!(
            response.headers().get(header::X_FRAME_OPTIONS).is_none(),
            "X-Frame-Options must not be set on ?embed=chat HTML"
        );
        let csp = response
            .headers()
            .get(header::CONTENT_SECURITY_POLICY)
            .and_then(|v| v.to_str().ok())
            .expect("Content-Security-Policy header should be set");
        assert!(
            csp.starts_with("frame-ancestors 'self'"),
            "unexpected csp: {csp}"
        );
        assert!(
            csp.contains("https://kitik.yunzhua.cc"),
            "missing kitik.yunzhua.cc: {csp}"
        );
        assert!(
            csp.contains("https://kitik-cn.yunzhua.cc"),
            "missing kitik-cn.yunzhua.cc: {csp}"
        );
        assert!(
            csp.contains("https://console.kitik.ai"),
            "missing console.kitik.ai: {csp}"
        );

        // Non-embed HTML gets strict clickjacking protection (DENY + frame-ancestors 'none')
        let plain = static_file_service(&static_dir)
            .oneshot(Request::builder().uri("/").body(Body::empty()).unwrap())
            .await
            .unwrap();
        assert_eq!(
            plain.headers().get(header::X_FRAME_OPTIONS),
            Some(&HeaderValue::from_static("DENY"))
        );
        assert_eq!(
            plain.headers().get(header::CONTENT_SECURITY_POLICY),
            Some(&HeaderValue::from_static("frame-ancestors 'none'"))
        );

        fs::remove_dir_all(static_dir).expect("static fixture should be removed");
    }

    #[tokio::test]
    async fn frame_protection_denies_non_embed_and_preserves_embed_and_artifact_routes() {
        let router = Router::new()
            .route("/api/ping", axum::routing::get(|| async { "ok" }))
            .route("/oa/doc/1/index.html", axum::routing::get(|| async { "artifact" }))
            .route(
                "/custom-csp",
                axum::routing::get(|| async {
                    (
                        [(header::CONTENT_SECURITY_POLICY, "default-src 'self'")],
                        "custom",
                    )
                }),
            )
            .layer(axum::middleware::from_fn(frame_protection_middleware));

        let api_res = router
            .clone()
            .oneshot(Request::builder().uri("/api/ping").body(Body::empty()).unwrap())
            .await
            .unwrap();
        assert_eq!(
            api_res.headers().get(header::X_FRAME_OPTIONS),
            Some(&HeaderValue::from_static("DENY"))
        );
        assert_eq!(
            api_res.headers().get(header::CONTENT_SECURITY_POLICY),
            Some(&HeaderValue::from_static("frame-ancestors 'none'"))
        );

        // Open Artifacts iframe sub-resources must not be blocked.
        let oa_res = router
            .clone()
            .oneshot(
                Request::builder()
                    .uri("/oa/doc/1/index.html")
                    .body(Body::empty())
                    .unwrap(),
            )
            .await
            .unwrap();
        assert!(oa_res.headers().get(header::X_FRAME_OPTIONS).is_none());
        assert!(oa_res
            .headers()
            .get(header::CONTENT_SECURITY_POLICY)
            .is_none());

        // Existing route-specific CSP is preserved while X-Frame-Options still protects framing.
        let custom_res = router
            .oneshot(
                Request::builder()
                    .uri("/custom-csp")
                    .body(Body::empty())
                    .unwrap(),
            )
            .await
            .unwrap();
        assert_eq!(
            custom_res.headers().get(header::CONTENT_SECURITY_POLICY),
            Some(&HeaderValue::from_static("default-src 'self'"))
        );
        assert_eq!(
            custom_res.headers().get(header::X_FRAME_OPTIONS),
            Some(&HeaderValue::from_static("DENY"))
        );
    }
}
