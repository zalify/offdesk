fn main() {
    // No commands are exposed to the WebView; the app's MCP sign-in relay calls this
    // through `KeepAlive` while it listens.
    tauri_plugin::Builder::new(&[])
        .android_path("android")
        .build();
}
