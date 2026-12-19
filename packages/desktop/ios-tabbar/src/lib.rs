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
pub struct TabBarItemPayload {
    pub id: String,
    pub title: String,
    pub icon: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SetStatePayload {
    pub visible: bool,
    pub active_id: String,
    pub items: Vec<TabBarItemPayload>,
    pub theme: String,
    pub tint_hex: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TabBarMetrics {
    pub height: f64,
    pub visible: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct IosCapabilities {
    pub tab_bar: bool,
    pub composer: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ComposerOptionPayload {
    pub id: String,
    pub label: String,
    pub short_label: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ComposerSlashOptionPayload {
    pub id: String,
    pub command: String,
    pub label: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct OpenComposerPayload {
    pub placeholder: String,
    pub text: Option<String>,
    pub allow_images: bool,
    pub theme: String,
    pub tint_hex: Option<String>,
    pub busy: Option<bool>,
    #[serde(default)]
    pub models: Option<Vec<ComposerOptionPayload>>,
    #[serde(default)]
    pub selected_model: Option<String>,
    #[serde(default)]
    pub efforts: Option<Vec<ComposerOptionPayload>>,
    #[serde(default)]
    pub selected_effort: Option<String>,
    #[serde(default)]
    pub slash_commands: Option<Vec<ComposerSlashOptionPayload>>,
    #[serde(default)]
    pub usage_label: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ComposerImagePayload {
    pub name: String,
    pub mime: String,
    pub data: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct OpenComposerResult {
    pub cancelled: bool,
    pub text: String,
    pub images: Vec<ComposerImagePayload>,
    #[serde(default)]
    pub selected_model: Option<String>,
    #[serde(default)]
    pub selected_effort: Option<String>,
    #[serde(default)]
    pub slash_command: Option<String>,
}

#[tauri::command]
async fn set_state<R: Runtime>(
    app: tauri::AppHandle<R>,
    payload: SetStatePayload,
) -> Result<TabBarMetrics, String> {
    #[cfg(target_os = "ios")]
    {
        let handle = app.state::<IosTabBar<R>>().0.clone();
        tauri::async_runtime::spawn_blocking(move || {
            handle
                .run_mobile_plugin("setState", payload)
                .map_err(|e| e.to_string())
        })
        .await
        .map_err(|e| e.to_string())?
    }
    #[cfg(not(target_os = "ios"))]
    {
        let _ = (app, payload);
        Ok(TabBarMetrics {
            height: 0.0,
            visible: false,
        })
    }
}

#[tauri::command]
async fn get_metrics<R: Runtime>(app: tauri::AppHandle<R>) -> Result<TabBarMetrics, String> {
    #[cfg(target_os = "ios")]
    {
        let handle = app.state::<IosTabBar<R>>().0.clone();
        tauri::async_runtime::spawn_blocking(move || {
            handle
                .run_mobile_plugin("getMetrics", serde_json::json!({}))
                .map_err(|e| e.to_string())
        })
        .await
        .map_err(|e| e.to_string())?
    }
    #[cfg(not(target_os = "ios"))]
    {
        let _ = app;
        Ok(TabBarMetrics {
            height: 0.0,
            visible: false,
        })
    }
}

#[tauri::command]
async fn get_capabilities<R: Runtime>(app: tauri::AppHandle<R>) -> Result<IosCapabilities, String> {
    #[cfg(target_os = "ios")]
    {
        let handle = app.state::<IosTabBar<R>>().0.clone();
        tauri::async_runtime::spawn_blocking(move || {
            handle
                .run_mobile_plugin("getCapabilities", serde_json::json!({}))
                .map_err(|e| e.to_string())
        })
        .await
        .map_err(|e| e.to_string())?
    }
    #[cfg(not(target_os = "ios"))]
    {
        let _ = app;
        Ok(IosCapabilities {
            tab_bar: false,
            composer: false,
        })
    }
}

#[tauri::command]
async fn open_composer<R: Runtime>(
    app: tauri::AppHandle<R>,
    payload: OpenComposerPayload,
) -> Result<OpenComposerResult, String> {
    #[cfg(target_os = "ios")]
    {
        let handle = app.state::<IosTabBar<R>>().0.clone();
        tauri::async_runtime::spawn_blocking(move || {
            handle
                .run_mobile_plugin("openComposer", payload)
                .map_err(|e| e.to_string())
        })
        .await
        .map_err(|e| e.to_string())?
    }
    #[cfg(not(target_os = "ios"))]
    {
        let _ = (app, payload);
        Ok(OpenComposerResult {
            cancelled: true,
            text: String::new(),
            images: Vec::new(),
            selected_model: None,
            selected_effort: None,
            slash_command: None,
        })
    }
}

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
        .invoke_handler(tauri::generate_handler![
            set_state,
            get_metrics,
            get_capabilities,
            open_composer,
            open_auth_session
        ])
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
