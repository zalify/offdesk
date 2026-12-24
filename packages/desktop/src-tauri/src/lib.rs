#[cfg(test)]
mod acl_coverage;
#[cfg(desktop)]
mod app_update;
#[cfg(desktop)]
mod bundled_services;
// Pure enough to build and test everywhere, even though only the mobile
// app has a hub address to parse.
#[allow(dead_code)]
mod hub_url;
// The app was "Offdesk" up to 0.7.11: renames an updated bundle on macOS.
#[cfg(any(target_os = "macos", test))]
mod bundle_name;
mod downloads;
mod file_preview;
// Catches an MCP sign-in's callback for another machine (desktop and phones).
mod mcp_relay;
mod native_term;
// Open Artifacts editors in the paired iOS app.
#[cfg(any(mobile, test))]
#[cfg_attr(not(target_os = "ios"), allow(dead_code))]
mod oa_frame;
// Asked by the phone's setup screen before it opens a hub.
#[cfg(any(mobile, test))]
#[cfg_attr(not(mobile), allow(dead_code))]
mod hub_version;
#[cfg(mobile)]
mod mobile_hub;
#[cfg(any(mobile, test))]
mod mobile_shell;
#[cfg(desktop)]
mod oauth;
#[cfg(desktop)]
mod role;
mod route_router;
mod secure;
#[cfg(desktop)]
mod tray;
mod ui_updates;
#[cfg(test)]
mod workspace_version;

#[cfg(desktop)]
use tauri::Manager;

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    // Before anything else: a renamed bundle restarts from its new path.
    #[cfg(target_os = "macos")]
    if bundle_name::migrate() {
        return;
    }
    let updates = ui_updates::RuntimeState::default();
    let mut context = tauri::generate_context!();
    context.assets = Box::new(ui_updates::UpdatingAssets::new(
        context.assets,
        updates.clone(),
    ));
    let builder = tauri::Builder::default()
        .manage(updates.clone())
        .plugin(ui_updates::plugin(updates))
        .manage(secure::SecureState::default())
        .manage(file_preview::FilePreviewState::default())
        .manage(native_term::NativeTermState::default())
        .plugin(tauri_plugin_notification::init())
        .plugin(tauri_plugin_shell::init())
        .plugin(tauri_plugin_opener::init())
        .plugin(tauri_plugin_deep_link::init())
        .plugin(tauri_plugin_clipboard_manager::init())
        .plugin(tauri_plugin_process::init());

    #[cfg(target_os = "android")]
    let builder = builder
        .plugin(tauri_plugin_offdesk_keystore::init())
        .plugin(tauri_plugin_offdesk_android_updater::init())
        .plugin(tauri_plugin_offdesk_android_downloads::init())
        .plugin(tauri_plugin_offdesk_android_file_preview::init())
        .plugin(tauri_plugin_offdesk_android_keepalive::init());

    #[cfg(target_os = "ios")]
    let builder = builder
        .plugin(tauri_plugin_offdesk_ios_tabbar::init())
        .register_asynchronous_uri_scheme_protocol(oa_frame::SCHEME, oa_frame::protocol);

    #[cfg(desktop)]
    let builder = configure_desktop(builder);

    // The mobile app is a WebView on a hub the user picks at runtime; these
    // are how the setup screen and the hub's own UI change that choice.
    #[cfg(mobile)]
    let builder = builder
        .manage(oa_frame::OaFrames::default())
        .plugin(mobile_hub::encrypted_navigation_guard())
        .plugin(tauri_plugin_barcode_scanner::init())
        .invoke_handler(tauri::generate_handler![
            ui_updates::ui_status,
            ui_updates::ui_check,
            ui_updates::ui_ready,
            ui_updates::ui_recover,
            ui_updates::ui_apply,
            mobile_hub::mobile_hub_url,
            mobile_hub::set_mobile_hub_url,
            mobile_hub::clear_mobile_hub_url,
            oa_frame::oa_frame_open,
            hub_version::probe_hub_version,
            secure::secure_pairing_identity,
            secure::secure_hubs,
            secure::secure_rename_hub,
            secure::secure_remove_hub,
            secure::secure_switch_hub,
            secure::secure_status,
            secure::secure_routes,
            secure::secure_switch_route,
            secure::secure_auto_route,
            secure::secure_background,
            secure::secure_pair,
            secure::secure_forget,
            secure::secure_request,
            secure::secure_socket_open,
            secure::secure_socket_send,
            secure::secure_socket_close,
            downloads::save_download,
            downloads::open_download,
            file_preview::file_preview_open,
            file_preview::file_preview_respond,
            native_term::native_term_open,
            native_term::native_term_feed,
            native_term::native_term_resize,
            native_term::native_term_scroll,
            native_term::native_term_snap_bottom,
            native_term::native_term_plain_lines,
            native_term::native_term_close,
            mcp_relay::mcp_login_relay
        ]);

    builder
        .setup(|app| {
            {
                use tauri::Emitter;
                #[cfg(desktop)]
                use tauri::Manager;
                use tauri_plugin_deep_link::DeepLinkExt;
                let handle = app.handle().clone();
                app.deep_link().on_open_url(move |event| {
                    for url in event.urls() {
                        let raw = url.as_str();
                        if raw.starts_with("dev.offdesk.odk:") {
                            // The MCP sign-in page's way back only brings the app forward
                            if !mcp_relay::is_return_link(raw) {
                                let _ = handle.emit("cloud-oauth-callback", raw.to_string());
                            }
                            #[cfg(desktop)]
                            if let Some(win) = handle.get_webview_window("main") {
                                let _ = win.show();
                                let _ = win.set_focus();
                            }
                        }
                    }
                });
            }
            #[cfg(desktop)]
            setup_desktop(app)?;
            #[cfg(mobile)]
            setup_mobile(app)?;
            let _ = app;
            Ok(())
        })
        .run(context)
        .expect("error while running tauri application");
}

#[cfg(desktop)]
fn configure_desktop<R: tauri::Runtime>(builder: tauri::Builder<R>) -> tauri::Builder<R> {
    use tauri_plugin_global_shortcut::{Code, Modifiers, Shortcut, ShortcutState};

    let shortcut = Shortcut::new(Some(Modifiers::CONTROL | Modifiers::SHIFT), Code::Backquote);

    builder
        .register_asynchronous_uri_scheme_protocol(file_preview::SCHEME, file_preview::protocol)
        .plugin(tauri_plugin_updater::Builder::new().build())
        .manage(app_update::AppUpdate::default())
        .manage(bundled_services::BundledServices::default())
        .invoke_handler(tauri::generate_handler![
            app_update::app_update_state,
            app_update::app_update_status,
            bundled_services::bundled_services,
            ui_updates::ui_status,
            ui_updates::ui_check,
            ui_updates::ui_ready,
            ui_updates::ui_recover,
            ui_updates::ui_apply,
            oauth::start_oauth_listener,
            role::desktop_role,
            role::set_desktop_role,
            role::hub_status,
            role::hub_link,
            role::hub_port_check,
            role::hub_install,
            role::hub_uninstall,
            role::hub_pair,
            role::cloud_action,
            secure::secure_pairing_identity,
            secure::secure_hubs,
            secure::secure_rename_hub,
            secure::secure_remove_hub,
            secure::secure_switch_hub,
            secure::secure_status,
            secure::secure_routes,
            secure::secure_switch_route,
            secure::secure_auto_route,
            secure::secure_background,
            secure::secure_pair,
            secure::secure_forget,
            secure::secure_request,
            secure::secure_socket_open,
            secure::secure_socket_send,
            secure::secure_socket_close,
            downloads::save_download,
            downloads::open_download,
            file_preview::file_preview_open,
            file_preview::file_preview_respond,
            native_term::native_term_open,
            native_term::native_term_feed,
            native_term::native_term_resize,
            native_term::native_term_scroll,
            native_term::native_term_snap_bottom,
            native_term::native_term_plain_lines,
            native_term::native_term_close,
            mcp_relay::mcp_login_relay
        ])
        .plugin(
            tauri_plugin_global_shortcut::Builder::new()
                .with_shortcut(shortcut)
                .expect("failed to register shortcut")
                .with_handler(|app, _shortcut, event| {
                    if event.state == ShortcutState::Pressed {
                        if let Some(win) = app.get_webview_window("main") {
                            if win.is_visible().unwrap_or(false) {
                                let _ = win.hide();
                            } else {
                                let _ = win.show();
                                let _ = win.set_focus();
                            }
                        }
                    }
                })
                .build(),
        )
}

#[cfg(desktop)]
fn setup_desktop(app: &tauri::App) -> Result<(), Box<dyn std::error::Error>> {
    tray::setup_tray(app.handle())?;
    // An app update leaves the hub and node services on the old binaries
    // until they restart; catch them up, off the main thread.
    bundled_services::reconcile(app.handle());

    if let Some(window) = app.get_webview_window("main") {
        let window_clone = window.clone();
        window.on_window_event(move |event| {
            if let tauri::WindowEvent::CloseRequested { api, .. } = event {
                api.prevent_close();
                let _ = window_clone.hide();
            }
        });
    }

    Ok(())
}

#[cfg(mobile)]
fn setup_mobile(app: &tauri::App) -> Result<(), Box<dyn std::error::Error>> {
    let handle = app.handle();

    // With a hub already chosen, the WebView goes straight there and the
    // bundled assets are never more than a launch shell. Without one the
    // shell *is* the app until the user enters an address, so staying put is
    // the setup screen rather than a failure.
    if secure::configured(handle) {
        return Ok(());
    }
    let Some(hub_url) = mobile_hub::configured_hub_url(handle) else {
        return Ok(());
    };
    // Staying on the bundled screen is the recovery path: it prefills the
    // stored address so the person can retry it or type another one. The
    // alternative — navigating anyway — is a WebView error page with no way
    // back to any offdesk UI.
    if let Err(error) = mobile_hub::grant_and_load(handle, &hub_url) {
        eprintln!("could not open the configured hub {hub_url}: {error}");
    }
    Ok(())
}
