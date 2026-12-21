import test from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createHash, generateKeyPairSync } from "node:crypto";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { binaryManifest } from "./release-binaries/manifest.mjs";
import {
  assetProblems,
  binaryManifestProblems,
  cargoWorkspaceVersion,
  DESKTOP_SUFFIXES,
  expectedAssets,
  HUB_MANIFEST,
  hubBinaryNames,
  newestPublished,
  notesDoc,
  orderProblem,
  parseTag,
  releaseName,
  releaseNotes,
  appsOf,
  desktopReleasePaths,
  mobileReleasePaths,
  releaseHint,
  retiredProblem,
  versionProblems,
} from "./release-line.mjs";

const SCRIPT = new URL("./release-line.mjs", import.meta.url).pathname;
const cargo = (version) => `[workspace]\nmembers = ["crates/*"]\n\n[workspace.package]\nversion = "${version}"\n\n[workspace.dependencies]\nversion = "9.9.9"\n`;
const tauri = (version) => JSON.stringify({ productName: "Offdesk", version });

test("a tag names its line and version", () => {
  assert.deepEqual(parseTag("v0.57.0"), { line: "hub", tag: "v0.57.0", version: "0.57.0" });
  assert.deepEqual(parseTag("desktop-v0.57.2"), { line: "desktop", tag: "desktop-v0.57.2", version: "0.57.2" });
  assert.deepEqual(parseTag("mobile-v0.57.2"), { line: "mobile", tag: "mobile-v0.57.2", version: "0.57.2" });
  assert.deepEqual(parseTag("shell-v0.56.2"), { line: "shell", tag: "shell-v0.56.2", version: "0.56.2" });
  for (const tag of ["app-v0.57.0", "ios-v0.9.1", "v0.57", "v0.57.0-rc.1", "shell-0.57.0", "mobile-0.57.0", "desktop-v0.57", "ui-stable", "", undefined]) {
    assert.equal(parseTag(tag), null, String(tag));
  }
});

test("the retired shell line is refused, and says where to go instead", () => {
  assert.equal(retiredProblem(parseTag("desktop-v0.57.2")), null);
  assert.equal(retiredProblem(parseTag("mobile-v0.57.2")), null);
  assert.match(retiredProblem(parseTag("shell-v0.57.2")), /retired.*desktop-vX\.Y\.Z.*mobile-vX\.Y\.Z/);
  assert.match(assetProblems(parseTag("shell-v0.57.2"), [], null)[0], /retired/);
  assert.match(versionProblems(parseTag("shell-v0.57.2"), {})[0].message, /retired/);
});

test("the Cargo version is the one under [workspace.package]", () => {
  assert.equal(cargoWorkspaceVersion(cargo("0.57.0")), "0.57.0");
  assert.equal(cargoWorkspaceVersion("[package]\nversion = \"1.0.0\"\n"), null);
});

test("each line checks its own version files only", () => {
  const files = { cargoToml: cargo("0.60.0"), tauriConf: tauri("0.57.4"), tauriAndroidConf: tauri("0.57.2"), tauriIosConf: tauri("0.57.2") };
  // The numberings are independent: all three tags are fine on this commit.
  assert.deepEqual(versionProblems(parseTag("v0.60.0"), files), []);
  assert.deepEqual(versionProblems(parseTag("desktop-v0.57.4"), files), []);
  assert.deepEqual(versionProblems(parseTag("mobile-v0.57.2"), files), []);

  const [hub] = versionProblems(parseTag("v0.57.2"), files);
  assert.equal(hub.file, "Cargo.toml");
  assert.match(hub.message, /is 0\.60\.0; the tag v0\.57\.2 needs 0\.57\.2/);
  const [desktop] = versionProblems(parseTag("desktop-v0.57.2"), files);
  assert.equal(desktop.file, "packages/desktop/src-tauri/tauri.conf.json");
  assert.match(desktop.message, /is 0\.57\.4; the tag desktop-v0\.57\.2 needs 0\.57\.2/);
  assert.equal(versionProblems(parseTag("desktop-v0.57.4"), { ...files, tauriConf: "{" }).length, 1);

  // Android and iOS must both say the mobile version.
  assert.deepEqual(
    versionProblems(parseTag("mobile-v0.57.4"), files).map((p) => p.file),
    ["packages/desktop/src-tauri/tauri.android.conf.json", "packages/desktop/src-tauri/tauri.ios.conf.json"],
  );
  const iosBehind = versionProblems(parseTag("mobile-v0.57.2"), { ...files, tauriIosConf: tauri("0.57.1") });
  assert.deepEqual(iosBehind.map((p) => p.file), ["packages/desktop/src-tauri/tauri.ios.conf.json"]);
  assert.equal(versionProblems(parseTag("mobile-v0.57.2"), { ...files, tauriAndroidConf: JSON.stringify({ productName: "Offdesk" }) }).length, 1);
});

test("the repository's own version files parse, and the phone apps agree on theirs", () => {
  const read = (file) => readFileSync(new URL(`../${file}`, import.meta.url), "utf8");
  const android = JSON.parse(read("packages/desktop/src-tauri/tauri.android.conf.json")).version;
  const ios = JSON.parse(read("packages/desktop/src-tauri/tauri.ios.conf.json")).version;
  assert.match(android, /^\d+\.\d+\.\d+$/);
  assert.equal(ios, android);
  assert.match(JSON.parse(read("packages/desktop/src-tauri/tauri.conf.json")).version, /^\d+\.\d+\.\d+$/);
});

const repo = "zalify/offdesk";
const hubAssets = () => expectedAssets(parseTag("v0.57.0")).names;
const desktopRelease = parseTag("desktop-v0.57.0");
const mobileRelease = parseTag("mobile-v0.57.0");
const desktopFiles = (v) => [
  `Offdesk_${v}_universal.dmg`, "Offdesk_universal.app.tar.gz", "Offdesk_universal.app.tar.gz.sig",
  `Offdesk.Dev_${v}_x64_en-US.msi`, `Offdesk.Dev_${v}_x64_en-US.msi.sig`,
  `Offdesk.Dev_${v}_x64-setup.exe`, `Offdesk.Dev_${v}_x64-setup.exe.sig`,
  `Offdesk.Dev_${v}_amd64.AppImage`, `Offdesk.Dev_${v}_amd64.AppImage.sig`,
  `Offdesk.Dev_${v}_amd64.deb`, `Offdesk.Dev_${v}_amd64.deb.sig`,
  `Offdesk.Dev-${v}-1.x86_64.rpm`, `Offdesk.Dev-${v}-1.x86_64.rpm.sig`,
];
const desktopAssets = (v = "0.57.0") => [...desktopFiles(v), "latest.json"];
const mobileAssets = (v = "0.57.0") => [`offdesk-${v}-arm64-v8a.apk`, `offdesk-${v}-x86_64.apk`, `offdesk-${v}-universal.apk`, `offdesk-${v}.ipa`];
const manifest = (tag, v = "0.57.0") => {
  const at = (name) => ({ signature: "s", url: `https://github.com/${repo}/releases/download/${tag}/${name}` });
  return {
    version: v,
    platforms: {
      "darwin-aarch64": at("Offdesk_universal.app.tar.gz"),
      "darwin-x86_64": at("Offdesk_universal.app.tar.gz"),
      "linux-x86_64": at(`Offdesk.Dev_${v}_amd64.AppImage`),
      "windows-x86_64": at(`Offdesk.Dev_${v}_x64-setup.exe`),
    },
  };
};

test("a Hub release holds the three binaries for four platforms, their signed manifest, and nothing of the apps", () => {
  assert.equal(hubAssets().length, 13);
  assert.ok(hubAssets().includes("offdesk-hub-darwin-arm64"));
  assert.ok(hubAssets().includes("offdesk-binaries.json"));
  assert.deepEqual(assetProblems(parseTag("v0.57.0"), hubAssets(), null, repo), []);

  const missing = assetProblems(parseTag("v0.57.0"), hubAssets().filter((n) => n !== "offdesk-node-linux-arm64"), null, repo);
  assert.deepEqual(missing, ["v0.57.0 has no offdesk-node-linux-arm64"]);
  const unsigned = assetProblems(parseTag("v0.57.0"), hubAssets().filter((n) => n !== HUB_MANIFEST), null, repo);
  assert.deepEqual(unsigned, ["v0.57.0 has no offdesk-binaries.json"]);
  const stray = assetProblems(parseTag("v0.57.0"), [...hubAssets(), "offdesk-0.57.0-universal.apk", "latest.json"], null, repo);
  assert.equal(stray.length, 2);
});

/** A Hub release's binaries on disk, GitHub's listing of them, and the
 * manifest scripts/release-binaries/manifest.mjs signs for them. */
function signedHubRelease(version = "0.57.0") {
  const dir = mkdtempSync(join(tmpdir(), "release-line-bin-"));
  const { privateKey, publicKey } = generateKeyPairSync("ed25519");
  const assets = hubBinaryNames().map((name) => {
    const bytes = Buffer.from(`${name} built for ${version}`);
    writeFileSync(join(dir, name), bytes);
    return { name, size: bytes.length, digest: `sha256:${createHash("sha256").update(bytes).digest("hex")}` };
  });
  const envelope = binaryManifest({ version, directory: dir, privateKey: privateKey.export({ type: "pkcs8", format: "pem" }) });
  rmSync(dir, { recursive: true, force: true });
  const key = Buffer.from(publicKey.export({ format: "jwk" }).x, "base64url").toString("base64");
  return { assets, text: JSON.stringify(envelope), envelope, key };
}

test("a Hub release's manifest is signed, for this version, and matches every binary on the release", () => {
  const hub = parseTag("v0.57.0");
  const { assets, text, envelope, key } = signedHubRelease();
  assert.deepEqual(binaryManifestProblems(hub, assets, text, key), []);
  // GitHub listings without digests (older uploads) still check the size.
  assert.deepEqual(binaryManifestProblems(hub, assets.map(({ digest, ...rest }) => rest), text, key), []);

  // Another key, no key, not a manifest.
  const other = signedHubRelease().key;
  assert.match(binaryManifestProblems(hub, assets, text, other)[0], /not signed by the release key/);
  assert.match(binaryManifestProblems(hub, assets, text, "")[0], /no public key/);
  assert.match(binaryManifestProblems(hub, assets, "<html>", key)[0], /not JSON/);
  assert.match(binaryManifestProblems(hub, assets, "{}", key)[0], /not a \{payload, signature\}/);

  // Tampered with after signing.
  const tampered = JSON.stringify({ ...envelope, payload: envelope.payload.replace("0.57.0", "0.57.1") });
  assert.match(binaryManifestProblems(hub, assets, tampered, key)[0], /not signed/);

  // Signed for another version (a replay).
  const old = signedHubRelease("0.56.0");
  assert.deepEqual(binaryManifestProblems(hub, old.assets, old.text, old.key), ["v0.57.0's offdesk-binaries.json is for 0.56.0, not 0.57.0"]);

  // A binary re-uploaded after the manifest was signed.
  const rebuilt = assets.map((asset) =>
    asset.name === "offdesk-hub-darwin-arm64" ? { ...asset, size: asset.size + 1, digest: `sha256:${"0".repeat(64)}` } : asset,
  );
  assert.deepEqual(binaryManifestProblems(hub, rebuilt, text, key), [
    `v0.57.0's offdesk-binaries.json says offdesk-hub-darwin-arm64 is ${assets.find((a) => a.name === "offdesk-hub-darwin-arm64").size} bytes; the release holds ${assets.find((a) => a.name === "offdesk-hub-darwin-arm64").size + 1}`,
    "v0.57.0's offdesk-binaries.json gives offdesk-hub-darwin-arm64 another SHA-256 than the file on the release",
  ]);

  // The CLI is in it too, and nothing the release doesn't hold.
  assert.ok(JSON.parse(envelope.payload).assets["offdesk-darwin-arm64"]);
  const fewer = assets.filter((asset) => asset.name !== "offdesk-linux-x64");
  assert.deepEqual(binaryManifestProblems(hub, fewer, text, key), ["v0.57.0's offdesk-binaries.json names offdesk-linux-x64, which v0.57.0 does not hold"]);
});

test("a desktop release holds the installers and an updater manifest into itself, and nothing of the phones", () => {
  assert.deepEqual(assetProblems(desktopRelease, desktopAssets(), manifest("desktop-v0.57.0"), repo), []);
  assert.deepEqual(expectedAssets(desktopRelease), { names: ["latest.json"], suffixes: DESKTOP_SUFFIXES });

  const noRpm = assetProblems(desktopRelease, desktopAssets().filter((n) => !n.endsWith(".rpm")), manifest("desktop-v0.57.0"), repo);
  assert.deepEqual(noRpm, ["desktop-v0.57.0 has no asset ending in .x86_64.rpm"]);
  assert.deepEqual(assetProblems(desktopRelease, desktopAssets(), null, repo), ["desktop-v0.57.0 has no readable latest.json"]);
  const stray = assetProblems(desktopRelease, [...desktopAssets(), "offdesk-0.57.0-universal.apk", "offdesk-hub-darwin-arm64"], manifest("desktop-v0.57.0"), repo);
  assert.deepEqual(stray, [
    "desktop-v0.57.0 is a desktop release but holds offdesk-0.57.0-universal.apk",
    "desktop-v0.57.0 is a desktop release but holds offdesk-hub-darwin-arm64",
  ]);
});

test("a mobile release holds the three APKs and the .ipa, and nothing of the desktop app", () => {
  assert.deepEqual(assetProblems(mobileRelease, mobileAssets(), null, repo), []);
  assert.deepEqual(expectedAssets(mobileRelease), { names: mobileAssets(), suffixes: [] });

  const noIpa = assetProblems(mobileRelease, mobileAssets().filter((n) => !n.endsWith(".ipa")), null, repo);
  assert.deepEqual(noIpa, ["mobile-v0.57.0 has no offdesk-0.57.0.ipa"]);
  const wrongVersion = assetProblems(mobileRelease, mobileAssets("0.56.1"), null, repo);
  assert.equal(wrongVersion.length, 4);
  // No desktop updater manifest: a mobile release must never move desktop-latest.
  const stray = assetProblems(mobileRelease, [...mobileAssets(), "latest.json", "Offdesk_0.57.0_universal.dmg"], null, repo);
  assert.deepEqual(stray, [
    "mobile-v0.57.0 is a mobile release but holds latest.json",
    "mobile-v0.57.0 is a mobile release but holds Offdesk_0.57.0_universal.dmg",
  ]);
});

test("each line finds its own release note, the Hub line also under the old name", () => {
  const files = ["2026-12-20-0.56.1.md", "2026-12-21-hub-0.57.0.md", "2026-12-21-shell-0.57.1.md", "2026-12-22-desktop-0.57.2.md", "2026-12-23-mobile-0.57.2.md"];
  assert.equal(notesDoc(parseTag("v0.57.0"), files), "2026-12-21-hub-0.57.0.md");
  assert.equal(notesDoc(parseTag("desktop-v0.57.2"), files), "2026-12-22-desktop-0.57.2.md");
  assert.equal(notesDoc(parseTag("mobile-v0.57.2"), files), "2026-12-23-mobile-0.57.2.md");
  assert.equal(notesDoc(parseTag("v0.56.1"), files), "2026-12-20-0.56.1.md");
  // An app release never takes another line's note, nor a note of another version.
  assert.equal(notesDoc(parseTag("desktop-v0.57.1"), files), null);
  assert.equal(notesDoc(parseTag("mobile-v0.56.1"), files), null);
  assert.equal(notesDoc(parseTag("v0.57.1"), files), null);
  assert.equal(notesDoc(parseTag("v0.5.1"), ["2026-12-20-0.56.1.md"]), null);
});

test("the draft's title and description say which line it is", () => {
  assert.equal(releaseName(parseTag("v0.57.0")), "Offdesk Hub v0.57.0");
  assert.equal(releaseName(desktopRelease), "Offdesk desktop 0.57.0");
  assert.equal(releaseName(mobileRelease), "Offdesk mobile 0.57.0");

  const hub = releaseNotes(parseTag("v0.57.0"), { doc: "docs/releases/2026-12-21-hub-0.57.0.md" });
  assert.match(hub, /curl -fsSL https:\/\/offdesk\.dev\/install \| sh/);
  assert.match(hub, /desktop-vX\.Y\.Z.*mobile-vX\.Y\.Z/);
  assert.doesNotMatch(hub, /\.apk|\.dmg|\.ipa/);
  assert.match(hub, /\(https:\/\/github\.com\/zalify\/offdesk\/blob\/v0\.57\.0\/docs\/releases\/2026-12-21-hub-0\.57\.0\.md\)/);

  const desktop = releaseNotes(desktopRelease);
  assert.match(desktop, /Offdesk_0\.57\.0_universal\.dmg/);
  assert.match(desktop, /latest\.json/);
  assert.doesNotMatch(desktop, /\.apk|\.ipa|What changed/);

  const mobile = releaseNotes(mobileRelease, { doc: "docs/releases/2026-12-23-mobile-0.57.0.md" });
  assert.match(mobile, /offdesk-0\.57\.0-arm64-v8a\.apk/);
  assert.match(mobile, /offdesk-0\.57\.0\.ipa/);
  assert.match(mobile, /app-v0\.57\.0/);
  assert.doesNotMatch(mobile, /\.dmg|latest\.json/);
  assert.match(mobile, /blob\/mobile-v0\.57\.0\/docs\/releases\/2026-12-23-mobile-0\.57\.0\.md/);
});

test("each shell path reaches the apps it is built into", () => {
  const all = ["desktop", "android", "ios"];
  const cases = {
    "packages/desktop/src-tauri/src/lib.rs": all,
    "packages/desktop/src-tauri/tauri.conf.json": all,
    "packages/desktop/src-tauri/Cargo.lock": all,
    "packages/desktop/src-tauri/capabilities/default.json": all,
    "packages/desktop/keystore/src/lib.rs": all,
    "packages/desktop/package.json": all,
    "crates/secure/src/lib.rs": all,
    "crates/ui-updates/src/lib.rs": all,
    "packages/desktop/src-tauri/gen/android/app/src/main/AndroidManifest.xml": ["android"],
    "packages/desktop/src-tauri/tauri.android.conf.json": ["android"],
    "packages/desktop/src-tauri/icons/android/mipmap-hdpi/ic_launcher.png": ["android"],
    "packages/desktop/android-updater/android/src/main/java/ReleasePolicy.kt": ["android"],
    "packages/desktop/android-keepalive/src/lib.rs": ["android"],
    "packages/desktop/src-tauri/gen/apple/project.yml": ["ios"],
    "packages/desktop/src-tauri/Info.ios.plist": ["ios"],
    "packages/desktop/src-tauri/tauri.ios.conf.json": ["ios"],
    "packages/desktop/ios-tabbar/src/lib.rs": ["ios"],
    "packages/desktop/src-tauri/tauri.macos.conf.json": ["desktop"],
    "packages/desktop/src-tauri/tauri.sidecars.linux.conf.json": ["desktop"],
    "packages/desktop/src-tauri/dmg/background.png": ["desktop"],
    "packages/desktop/src-tauri/windows/installer.nsi": ["desktop"],
    "packages/desktop/src-tauri/icons/icon.icns": ["desktop"],
    "scripts/desktop-sidecars.sh": ["desktop"],
    "scripts/build-tmux-sidecar.sh": ["desktop"],
  };
  for (const [path, apps] of Object.entries(cases)) assert.deepEqual(appsOf(path), apps, path);
  const elsewhere = [
    "packages/app/lib/hubVersionCheck.ts",
    "packages/shared/src/index.ts",
    "crates/hub/src/versions.rs",
    "crates/cli/src/main.rs",
    "Cargo.toml",
    "docs/releasing.md",
    "site/worker.js",
    ".github/workflows/desktop.yml",
    "packages/desktopx/file",
  ];
  for (const path of elsewhere) assert.deepEqual(appsOf(path), [], path);

  const paths = Object.keys(cases);
  assert.deepEqual(desktopReleasePaths(paths), paths.filter((p) => appsOf(p).includes("desktop")));
  assert.ok(!desktopReleasePaths(paths).includes("packages/desktop/src-tauri/gen/apple/project.yml"));
  assert.ok(!mobileReleasePaths(paths).includes("scripts/desktop-sidecars.sh"));
  assert.ok(mobileReleasePaths(paths).includes("packages/desktop/src-tauri/Info.ios.plist"));
});

test("the hint says which app release a change needs and stays quiet otherwise", () => {
  assert.equal(releaseHint(["packages/app/app/index.tsx", "crates/hub/src/main.rs"]), null);

  const both = releaseHint(["crates/secure/src/lib.rs", "packages/app/app/index.tsx"]);
  assert.match(both, /合并后需要发桌面版/);
  assert.match(both, /合并后需要发手机版/);
  assert.match(both, /`crates\/secure\/src\/lib\.rs`/);
  assert.doesNotMatch(both, /index\.tsx/);
  assert.doesNotMatch(both, /Only the shell's Cargo\.lock/);

  const desktop = releaseHint(["packages/desktop/src-tauri/tauri.macos.conf.json"]);
  assert.match(desktop, /desktop-vX\.Y\.Z/);
  assert.doesNotMatch(desktop, /mobile-vX\.Y\.Z/);
  const mobile = releaseHint(["packages/desktop/src-tauri/gen/android/app/build.gradle.kts"]);
  assert.match(mobile, /mobile-vX\.Y\.Z/);
  assert.doesNotMatch(mobile, /desktop-vX\.Y\.Z/);

  assert.match(releaseHint(["packages/desktop/src-tauri/Cargo.lock", "Cargo.toml"]), /Only the shell's Cargo\.lock changed/);
  const many = Array.from({ length: 25 }, (_, i) => `packages/desktop/src-tauri/src/f${i}.rs`);
  assert.match(releaseHint(many), /… and 5 more/);
});

test("each line must go above everything it already published", () => {
  const apk = (v) => [{ name: `offdesk-${v}-universal.apk` }];
  const releases = [
    { tag_name: "v0.57.0", assets: [{ name: "offdesk-hub-linux-x64" }] },
    { tag_name: "v0.58.0", draft: true, assets: [] },
    { tag_name: "v0.60.0-rc.1", prerelease: true, assets: [] },
    { tag_name: "v0.56.1", assets: [...apk("0.56.1"), { name: "latest.json" }, { name: "offdesk-0.56.1.ipa" }] },
    { tag_name: "app-v0.56.1", assets: apk("0.56.1") },
    { tag_name: "desktop-v0.9.9", assets: [] },
    { tag_name: "ios-v0.9.1", assets: [] },
    { tag_name: "ui-stable", prerelease: true, assets: [] },
    { tag_name: "desktop-latest", prerelease: true, assets: [{ name: "latest.json" }] },
  ];
  assert.equal(newestPublished("hub", releases), "0.57.0");
  // Before the split: the last unified release that held the apps.
  assert.equal(newestPublished("desktop", releases), "0.56.1");
  assert.equal(newestPublished("mobile", releases), "0.56.1");
  assert.equal(orderProblem(parseTag("v0.57.1"), releases), null);
  assert.match(orderProblem(parseTag("v0.57.0"), releases), /v0\.57\.0 is not above 0\.57\.0.*Cargo\.toml/);
  // A Hub-only release does not hold the apps back, nor the other way round.
  assert.equal(orderProblem(parseTag("desktop-v0.56.2"), releases), null);
  assert.match(orderProblem(parseTag("desktop-v0.56.1"), releases), /desktop release.*tauri\.conf\.json/);
  assert.match(orderProblem(parseTag("mobile-v0.56.1"), releases), /mobile release.*tauri\.android\.conf\.json and tauri\.ios\.conf\.json/);

  // Today: shell-v0.57.1 held every app; both new lines start above it.
  const today = [...releases, { tag_name: "shell-v0.57.1", assets: apk("0.57.1") }, { tag_name: "app-v0.57.1", assets: apk("0.57.1") }];
  assert.equal(newestPublished("desktop", today), "0.57.1");
  assert.equal(newestPublished("mobile", today), "0.57.1");
  assert.match(orderProblem(parseTag("desktop-v0.57.1"), today), /not above 0\.57\.1/);
  assert.equal(orderProblem(parseTag("desktop-v0.57.2"), today), null);
  assert.equal(orderProblem(parseTag("mobile-v0.57.2"), today), null);

  // Then each line moves on its own.
  const later = [
    ...today,
    { tag_name: "desktop-v0.57.4", assets: [{ name: "latest.json" }] },
    { tag_name: "mobile-v0.57.2", assets: apk("0.57.2") },
    { tag_name: "app-v0.57.3", assets: apk("0.57.3") },
  ];
  assert.equal(newestPublished("desktop", later), "0.57.4");
  assert.equal(newestPublished("mobile", later), "0.57.3");
  assert.equal(newestPublished("hub", later), "0.57.0");
  assert.equal(orderProblem(parseTag("mobile-v0.57.4"), later), null);
  assert.match(orderProblem(parseTag("mobile-v0.57.3"), later), /not above 0\.57\.3/);
  assert.match(orderProblem(parseTag("desktop-v0.57.3"), later), /not above 0\.57\.4/);
  assert.equal(orderProblem(parseTag("desktop-v0.57.10"), later), null);
  assert.equal(newestPublished("desktop", []), null);
  assert.equal(newestPublished("mobile", []), null);
});

test("the command line checks a commit and a draft the way the workflows call it", () => {
  const dir = mkdtempSync(join(tmpdir(), "release-line-"));
  try {
    execFileSync("mkdir", ["-p", join(dir, "packages/desktop/src-tauri"), join(dir, "docs/releases")]);
    writeFileSync(join(dir, "Cargo.toml"), cargo("0.60.0"));
    writeFileSync(join(dir, "packages/desktop/src-tauri/tauri.conf.json"), tauri("0.57.0"));
    writeFileSync(join(dir, "packages/desktop/src-tauri/tauri.android.conf.json"), tauri("0.57.3"));
    writeFileSync(join(dir, "packages/desktop/src-tauri/tauri.ios.conf.json"), tauri("0.57.3"));
    writeFileSync(join(dir, "docs/releases/2026-12-21-desktop-0.57.0.md"), "# notes\n");
    const run = (...args) => execFileSync("node", [SCRIPT, ...args], { cwd: dir, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"], env: { ...process.env, GITHUB_REPOSITORY: repo } });

    assert.equal(run("prepare", "v0.60.0"), "line=hub\nversion=0.60.0\nname=Offdesk Hub v0.60.0\n");
    assert.equal(run("prepare", "desktop-v0.57.0"), "line=desktop\nversion=0.57.0\nname=Offdesk desktop 0.57.0\n");
    assert.equal(run("prepare", "mobile-v0.57.3"), "line=mobile\nversion=0.57.3\nname=Offdesk mobile 0.57.3\n");
    assert.throws(() => run("prepare", "v0.57.0"), (error) => /::error file=Cargo\.toml::/.test(error.stderr));
    assert.throws(() => run("prepare", "mobile-v0.57.0"), (error) => /::error file=packages\/desktop\/src-tauri\/tauri\.android\.conf\.json::/.test(error.stderr));
    assert.throws(() => run("prepare", "app-v0.57.0"), (error) => /not a vX\.Y\.Z \(Hub\), desktop-vX\.Y\.Z or mobile-vX\.Y\.Z/.test(error.stderr));
    assert.throws(() => run("prepare", "shell-v0.57.2"), (error) => /shell-vX\.Y\.Z is retired/.test(error.stderr));
    assert.match(run("notes", "desktop-v0.57.0"), /What changed: \[docs\/releases\/2026-12-21-desktop-0\.57\.0\.md\]/);
    assert.doesNotMatch(run("notes", "mobile-v0.57.3"), /What changed/);

    writeFileSync(join(dir, "assets.json"), JSON.stringify(desktopAssets().map((name) => ({ name }))));
    writeFileSync(join(dir, "latest.json"), JSON.stringify(manifest("desktop-v0.57.0")));
    run("check-assets", "desktop-v0.57.0", "assets.json", "latest.json");
    assert.throws(() => run("check-assets", "desktop-v0.57.0", "assets.json", "missing.json"), (error) => /no readable latest\.json/.test(error.stderr));
    writeFileSync(join(dir, "mobile.json"), JSON.stringify(mobileAssets("0.57.3").map((name) => ({ name }))));
    run("check-assets", "mobile-v0.57.3", "mobile.json");
    assert.throws(() => run("check-assets", "mobile-v0.57.3", "assets.json"), (error) => /has no offdesk-0\.57\.3-arm64-v8a\.apk/.test(error.stderr));
    const signed = signedHubRelease("0.60.0");
    writeFileSync(join(dir, "binaries.json"), JSON.stringify(signed.assets));
    writeFileSync(join(dir, "hub.json"), JSON.stringify([...signed.assets, { name: HUB_MANIFEST, size: signed.text.length }]));
    writeFileSync(join(dir, HUB_MANIFEST), signed.text);
    const withKey = (key, ...args) =>
      execFileSync("node", [SCRIPT, ...args], { cwd: dir, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"], env: { ...process.env, GITHUB_REPOSITORY: repo, OFFDESK_RELEASE_PUBLIC_KEY: key } });
    assert.match(withKey(signed.key, "check-manifest", "v0.60.0", "binaries.json", HUB_MANIFEST), /every binary's size and SHA-256 match/);
    assert.match(withKey(signed.key, "check-assets", "v0.60.0", "hub.json", HUB_MANIFEST), /offdesk-binaries\.json: signed/);
    assert.throws(() => withKey(signed.key, "check-assets", "v0.60.0", "hub.json"), (error) => /no readable offdesk-binaries\.json/.test(error.stderr));
    assert.throws(() => withKey(signedHubRelease().key, "check-assets", "v0.60.0", "hub.json", HUB_MANIFEST), (error) => /not signed by the release key/.test(error.stderr));
    assert.throws(() => withKey(signed.key, "check-manifest", "desktop-v0.57.0", "assets.json", HUB_MANIFEST), (error) => /for a Hub release/.test(error.stderr));

    writeFileSync(join(dir, "releases.json"), JSON.stringify([{ tag_name: "app-v0.57.3", assets: [] }, { tag_name: "shell-v0.57.1", assets: [] }, { tag_name: "v0.59.0", assets: [] }]));
    assert.match(run("check-order", "v0.60.0", "releases.json"), /above 0\.59\.0/);
    assert.match(run("check-order", "desktop-v0.57.2", "releases.json"), /above 0\.57\.1/);
    assert.throws(() => run("check-order", "mobile-v0.57.3", "releases.json"), (error) => /not above 0\.57\.3/.test(error.stderr));

    assert.equal(run("release-hint", "docs/releasing.md"), "");
    assert.match(run("release-hint", "packages/desktop/src-tauri/src/lib.rs"), /desktop-vX\.Y\.Z[\s\S]*mobile-vX\.Y\.Z/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
