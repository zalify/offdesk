//! On macOS, `offdesk` carries an Info.plist in `__TEXT,__info_plist` whose
//! CFBundleIdentifier, `dev.offdesk.cli`, becomes its code-signing identifier
//! whoever signs it (build.yml for the Hub releases). macOS privacy
//! permissions follow identifier + Team ID, so one identifier across releases
//! keeps them through updates. Same as offdesk-hub and offdesk-node;
//! docs/releasing.md, "Signing and notarization".

use std::{env, fs, path::PathBuf};

const IDENTIFIER: &str = "dev.offdesk.cli";
const NAME: &str = "offdesk";

fn main() {
    println!("cargo:rerun-if-changed=build.rs");
    if env::var("CARGO_CFG_TARGET_OS").as_deref() != Ok("macos") {
        return;
    }
    let plist = PathBuf::from(env::var("OUT_DIR").expect("OUT_DIR")).join("Info.plist");
    fs::write(
        &plist,
        format!(
            r#"<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
	<key>CFBundleIdentifier</key>
	<string>{IDENTIFIER}</string>
	<key>CFBundleName</key>
	<string>{NAME}</string>
	<key>CFBundleInfoDictionaryVersion</key>
	<string>6.0</string>
</dict>
</plist>
"#
        ),
    )
    .expect("write Info.plist");
    let path = plist.to_str().expect("OUT_DIR is UTF-8");
    // -Wl splits its argument at commas.
    assert!(!path.contains(','), "OUT_DIR has a comma: {path}");
    println!("cargo:rustc-link-arg-bins=-Wl,-sectcreate,__TEXT,__info_plist,{path}");
}
