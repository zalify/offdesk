const COMMANDS: &[&str] = &["open_auth_session"];

fn main() {
    tauri_plugin::Builder::new(COMMANDS).ios_path("ios").build();
}
