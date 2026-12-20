//! Keeps the Android app running while it waits for something to come back to it.
//!
//! Android freezes an app soon after it leaves the screen. The MCP sign-in relay
//! listens on localhost while the browser is in front; frozen, it can't answer and the
//! browser hangs until it times out. A short foreground service (with a notification)
//! keeps the process out of the freezer for as long as it is held.

use tauri::{
    plugin::{Builder, PluginHandle, TauriPlugin},
    Manager, Runtime,
};

pub struct KeepAlive<R: Runtime>(PluginHandle<R>);

impl<R: Runtime> KeepAlive<R> {
    /// Starts (or keeps) the foreground service. Call while the app is on screen:
    /// Android doesn't let a background app start one.
    pub fn start(&self) -> Result<(), String> {
        let _: serde_json::Value = self
            .0
            .run_mobile_plugin("start", serde_json::json!({}))
            .map_err(|e| e.to_string())?;
        Ok(())
    }

    pub fn stop(&self) -> Result<(), String> {
        let _: serde_json::Value = self
            .0
            .run_mobile_plugin("stop", serde_json::json!({}))
            .map_err(|e| e.to_string())?;
        Ok(())
    }
}

pub fn init<R: Runtime>() -> TauriPlugin<R> {
    Builder::new("offdesk-android-keepalive")
        .setup(|app, api| {
            app.manage(KeepAlive(api.register_android_plugin(
                "dev.offdesk.keepalive",
                "OffdeskKeepAlivePlugin",
            )?));
            Ok(())
        })
        .build()
}
