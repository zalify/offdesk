use serde::{Deserialize, Serialize};
#[cfg(target_os = "ios")]
use tauri::{plugin::PluginHandle, Manager};
use tauri::{
    plugin::{Builder, TauriPlugin},
    Runtime,
};

#[cfg(target_os = "ios")]
tauri::ios_plugin_binding!(init_plugin_offdesk_ios_tabbar);

#[cfg(target_os = "ios")]
struct IosTabBar<R: Runtime>(PluginHandle<R>);

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct OpenAuthSessionPayload {
    pub url: String,
    pub callback_scheme: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct OpenAuthSessionResult {
    pub callback_url: Option<String>,
    pub cancelled: bool,
}

/// An authorization page in an in-app Safari sheet (AuthSession.swift).
#[tauri::command]
async fn open_auth_session<R: Runtime>(
    app: tauri::AppHandle<R>,
    payload: OpenAuthSessionPayload,
) -> Result<OpenAuthSessionResult, String> {
    #[cfg(target_os = "ios")]
    {
        let handle = app.state::<IosTabBar<R>>().0.clone();
        tauri::async_runtime::spawn_blocking(move || {
            handle
                .run_mobile_plugin("openAuthSession", payload)
                .map_err(|e| e.to_string())
        })
        .await
        .map_err(|e| e.to_string())?
    }
    #[cfg(not(target_os = "ios"))]
    {
        let _ = (app, payload);
        Err("Only on iOS".into())
    }
}

pub fn init<R: Runtime>() -> TauriPlugin<R> {
    Builder::new("offdesk-ios-tabbar")
        .invoke_handler(tauri::generate_handler![open_auth_session])
        .setup(|app, api| {
            #[cfg(target_os = "ios")]
            {
                let handle = api.register_ios_plugin(init_plugin_offdesk_ios_tabbar)?;
                app.manage(IosTabBar(handle));
            }
            #[cfg(not(target_os = "ios"))]
            let _ = (app, api);
            Ok(())
        })
        .build()
}
