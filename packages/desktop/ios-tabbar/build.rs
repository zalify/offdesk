const COMMANDS: &[&str] = &["set_state", "get_metrics", "get_capabilities", "open_composer", "open_auth_session"];

fn main() {
    tauri_plugin::Builder::new(COMMANDS)
        .ios_path("ios")
        .build();
}
