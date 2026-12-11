const COMMANDS: &[&str] = &["set_state", "get_metrics"];

fn main() {
    tauri_plugin::Builder::new(COMMANDS)
        .ios_path("ios")
        .build();
}
