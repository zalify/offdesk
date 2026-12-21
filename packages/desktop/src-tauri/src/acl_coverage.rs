//! Every command the shell registers must be under the ACL and granted to the
//! page that calls it. build.rs declares the app's commands (which puts all of
//! them under the ACL), lib.rs registers them with `generate_handler!`, and
//! capabilities/ grants them. A command registered but left out of build.rs
//! only works while an old permission file happens to be committed; one left
//! out of its capability is refused with "Command … not allowed by ACL", as
//! `hub_port_check` was. These tests read the three sources and compare them.

#![cfg(test)]

use std::collections::BTreeSet;

const BUILD_RS: &str = include_str!("../build.rs");
const LIB_RS: &str = include_str!("lib.rs");
const DESKTOP_CAPABILITY: &str = include_str!("../capabilities/desktop/default.json");
const MOBILE_CAPABILITY: &str = include_str!("../capabilities/mobile/default.json");

/// The commands in the `generate_handler![…]` that follows `marker` in lib.rs.
fn registered_after(marker: &str) -> BTreeSet<String> {
    let start = LIB_RS
        .find(marker)
        .unwrap_or_else(|| panic!("no `{marker}` in lib.rs"));
    let rest = &LIB_RS[start..];
    let open = rest
        .find("generate_handler![")
        .expect("a generate_handler! after the marker")
        + "generate_handler![".len();
    let close = rest[open..].find(']').expect("generate_handler! is closed") + open;
    rest[open..close]
        .split(',')
        .map(str::trim)
        .filter(|path| !path.is_empty())
        .map(|path| path.rsplit("::").next().unwrap().to_string())
        .collect()
}

fn desktop_commands() -> BTreeSet<String> {
    registered_after("fn configure_desktop")
}

fn mobile_commands() -> BTreeSet<String> {
    registered_after("#[cfg(mobile)]\n    let builder = builder")
}

/// The commands build.rs hands `AppManifest::commands`.
fn manifest_commands() -> BTreeSet<String> {
    let start = BUILD_RS
        .find(".commands(&[")
        .expect("build.rs declares the app's commands")
        + ".commands(&[".len();
    let end = BUILD_RS[start..]
        .find("])")
        .expect("the command list is closed")
        + start;
    BUILD_RS[start..end]
        .split(',')
        .map(|item| item.trim().trim_matches('"'))
        .filter(|name| !name.is_empty())
        .map(str::to_string)
        .collect()
}

/// The app commands a capability allows, by command name (`allow-hub-status` → `hub_status`).
fn granted(capability: &str) -> BTreeSet<String> {
    let json: serde_json::Value = serde_json::from_str(capability).expect("capability is JSON");
    json["permissions"]
        .as_array()
        .expect("capability has permissions")
        .iter()
        .filter_map(|permission| permission.as_str())
        .filter(|id| !id.contains(':'))
        .filter_map(|id| id.strip_prefix("allow-"))
        .map(|name| name.replace('-', "_"))
        .collect()
}

#[test]
fn the_parsers_find_the_lists() {
    // Guards the tests below against passing because a list came back empty.
    assert!(desktop_commands().contains("set_desktop_role"));
    assert!(mobile_commands().contains("set_mobile_hub_url"));
    assert!(manifest_commands().contains("ui_status"));
    assert!(granted(DESKTOP_CAPABILITY).contains("desktop_role"));
}

#[test]
fn every_registered_command_is_declared_in_build_rs() {
    let manifest = manifest_commands();
    let missing: Vec<_> = desktop_commands()
        .union(&mobile_commands())
        .filter(|command| !manifest.contains(*command))
        .cloned()
        .collect();
    assert!(
        missing.is_empty(),
        "add to build.rs AppManifest::commands: {missing:?}"
    );
}

#[test]
fn every_desktop_command_is_granted_to_the_main_window() {
    let granted = granted(DESKTOP_CAPABILITY);
    let missing: Vec<_> = desktop_commands().difference(&granted).cloned().collect();
    assert!(
        missing.is_empty(),
        "add allow-… to capabilities/desktop/default.json: {missing:?}"
    );
}

#[test]
fn every_mobile_command_is_granted_to_the_setup_screen() {
    let granted = granted(MOBILE_CAPABILITY);
    let missing: Vec<_> = mobile_commands().difference(&granted).cloned().collect();
    assert!(
        missing.is_empty(),
        "add allow-… to capabilities/mobile/default.json: {missing:?}"
    );
}

#[test]
fn nothing_is_granted_that_is_not_registered() {
    let desktop = desktop_commands();
    let mobile = mobile_commands();
    let stray: Vec<_> = granted(DESKTOP_CAPABILITY)
        .into_iter()
        .filter(|command| !desktop.contains(command))
        .chain(
            granted(MOBILE_CAPABILITY)
                .into_iter()
                .filter(|command| !mobile.contains(command)),
        )
        .collect();
    assert!(stray.is_empty(), "granted but never registered: {stray:?}");
}

#[test]
fn the_desktop_capability_covers_the_page_the_app_loads() {
    // The first-run page is the app's own (`tauri://localhost`), in the
    // window tauri.macos.conf.json names `main`: a local capability for
    // that window covers it. A `remote` block would hand these commands to
    // whatever a hub serves.
    let json: serde_json::Value = serde_json::from_str(DESKTOP_CAPABILITY).unwrap();
    assert_eq!(json["local"], serde_json::Value::Bool(true));
    assert_eq!(json["windows"], serde_json::json!(["main"]));
    assert!(json.get("remote").is_none());
    let macos: serde_json::Value =
        serde_json::from_str(include_str!("../tauri.macos.conf.json")).unwrap();
    assert_eq!(macos["app"]["windows"][0]["label"], "main");
}
