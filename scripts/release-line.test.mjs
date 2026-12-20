import test from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createHash, generateKeyPairSync } from "node:crypto";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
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
  shellHint,
  shellReleasePaths,
  versionProblems,
} from "./release-line.mjs";

const SCRIPT = new URL("./release-line.mjs", import.meta.url).pathname;
const cargo = (version) => `[workspace]\nmembers = ["crates/*"]\n\n[workspace.package]\nversion = "${version}"\n\n[workspace.dependencies]\nversion = "9.9.9"\n`;
const tauri = (version) => JSON.stringify({ productName: "Offdesk", version });

test("a tag names its line and version", () => {
  assert.deepEqual(parseTag("v0.57.0"), { line: "hub", tag: "v0.57.0", version: "0.57.0" });
  assert.deepEqual(parseTag("shell-v0.56.2"), { line: "shell", tag: "shell-v0.56.2", version: "0.56.2" });
  for (const tag of ["app-v0.57.0", "desktop-v0.9.0", "ios-v0.9.1", "v0.57", "v0.57.0-rc.1", "shell-0.57.0", "ui-stable", "", undefined]) {
    assert.equal(parseTag(tag), null, String(tag));
  }
});

test("the Cargo version is the one under [workspace.package]", () => {
  assert.equal(cargoWorkspaceVersion(cargo("0.57.0")), "0.57.0");
  assert.equal(cargoWorkspaceVersion("[package]\nversion = \"1.0.0\"\n"), null);
});

test("each line checks its own version file only", () => {
  const files = { cargoToml: cargo("0.60.0"), tauriConf: tauri("0.57.2") };
  // The two numberings are independent: both tags are fine on this commit.
  assert.deepEqual(versionProblems(parseTag("v0.60.0"), files), []);
  assert.deepEqual(versionProblems(parseTag("shell-v0.57.2"), files), []);

  const [hub] = versionProblems(parseTag("v0.57.2"), files);
  assert.equal(hub.file, "Cargo.toml");
  assert.match(hub.message, /is 0\.60\.0; the tag v0\.57\.2 needs 0\.57\.2/);
  const [shell] = versionProblems(parseTag("shell-v0.60.0"), files);
  assert.equal(shell.file, "packages/desktop/src-tauri/tauri.conf.json");
  assert.match(shell.message, /is 0\.57\.2; the tag shell-v0\.60\.0 needs 0\.60\.0/);
  assert.equal(versionProblems(parseTag("shell-v0.57.2"), { ...files, tauriConf: "{" }).length, 1);
});

const repo = "zalify/offdesk";
const hubAssets = () => expectedAssets(parseTag("v0.57.0")).names;
const shellRelease = parseTag("shell-v0.57.0");
const desktopFiles = (v) => [
  `Offdesk_${v}_universal.dmg`, "Offdesk_universal.app.tar.gz", "Offdesk_universal.app.tar.gz.sig",
  `Offdesk.Dev_${v}_x64_en-US.msi`, `Offdesk.Dev_${v}_x64_en-US.msi.sig`,
  `Offdesk.Dev_${v}_x64-setup.exe`, `Offdesk.Dev_${v}_x64-setup.exe.sig`,
  `Offdesk.Dev_${v}_amd64.AppImage`, `Offdesk.Dev_${v}_amd64.AppImage.sig`,
  `Offdesk.Dev_${v}_amd64.deb`, `Offdesk.Dev_${v}_amd64.deb.sig`,
  `Offdesk.Dev-${v}-1.x86_64.rpm`, `Offdesk.Dev-${v}-1.x86_64.rpm.sig`,
];
const shellAssets = (v = "0.57.0") => [
  ...desktopFiles(v), "latest.json",
  `offdesk-${v}-arm64-v8a.apk`, `offdesk-${v}-x86_64.apk`, `offdesk-${v}-universal.apk`, `offdesk-${v}.ipa`,
];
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

test("a shell release holds every app file and an updater manifest into itself", () => {
  assert.deepEqual(assetProblems(shellRelease, shellAssets(), manifest("shell-v0.57.0"), repo), []);
  // No Hub binaries are expected: those come from the Hub line.
  assert.ok(!expectedAssets(shellRelease).names.some((name) => name.startsWith("offdesk-hub")));
  assert.equal(expectedAssets(shellRelease).suffixes, DESKTOP_SUFFIXES);

  const noIpa = assetProblems(shellRelease, shellAssets().filter((n) => !n.endsWith(".ipa")), manifest("shell-v0.57.0"), repo);
  assert.deepEqual(noIpa, ["shell-v0.57.0 has no offdesk-0.57.0.ipa"]);
  const noRpm = assetProblems(shellRelease, shellAssets().filter((n) => !n.endsWith(".rpm")), manifest("shell-v0.57.0"), repo);
  assert.deepEqual(noRpm, ["shell-v0.57.0 has no asset ending in .x86_64.rpm"]);
  assert.deepEqual(assetProblems(shellRelease, shellAssets(), null, repo), ["shell-v0.57.0 has no readable latest.json"]);
});

test("the updater manifest must name this version, every platform and this tag's files", () => {
  const wrongVersion = { ...manifest("shell-v0.57.0"), version: "0.56.1" };
  assert.deepEqual(assetProblems(shellRelease, shellAssets(), wrongVersion, repo), ["latest.json names 0.56.1, not 0.57.0"]);

  const untagged = manifest("untagged-abc123");
  assert.equal(assetProblems(shellRelease, shellAssets(), untagged, repo).length, 4);

  const { ["windows-x86_64"]: _windows, ...rest } = manifest("shell-v0.57.0").platforms;
  assert.deepEqual(assetProblems(shellRelease, shellAssets(), { version: "0.57.0", platforms: rest }, repo), ["latest.json has no windows-x86_64"]);

  const gone = assetProblems(shellRelease, shellAssets().filter((n) => n !== "Offdesk_universal.app.tar.gz"), manifest("shell-v0.57.0"), repo);
  assert.ok(gone.includes("shell-v0.57.0 has no asset ending in _universal.app.tar.gz"));
  assert.ok(gone.some((p) => p.includes("darwin-aarch64") && p.includes("does not hold")));
});

test("each line finds its own release note, the Hub line also under the old name", () => {
  const files = ["2026-12-20-0.56.1.md", "2026-12-21-hub-0.57.0.md", "2026-12-21-shell-0.57.0.md", "2026-12-22-shell-0.57.1.md"];
  assert.equal(notesDoc(parseTag("v0.57.0"), files), "2026-12-21-hub-0.57.0.md");
  assert.equal(notesDoc(parseTag("shell-v0.57.0"), files), "2026-12-21-shell-0.57.0.md");
  assert.equal(notesDoc(parseTag("v0.56.1"), files), "2026-12-20-0.56.1.md");
  // A shell release never takes a Hub note, nor a note of another version.
  assert.equal(notesDoc(parseTag("shell-v0.56.1"), files), null);
  assert.equal(notesDoc(parseTag("v0.57.1"), files), null);
  assert.equal(notesDoc(parseTag("v0.5.1"), ["2026-12-20-0.56.1.md"]), null);
});

test("the draft's title and description say which line it is", () => {
  assert.equal(releaseName(parseTag("v0.57.0")), "Offdesk Hub v0.57.0");
  assert.equal(releaseName(shellRelease), "Offdesk apps 0.57.0");

  const hub = releaseNotes(parseTag("v0.57.0"), { doc: "docs/releases/2026-12-21-hub-0.57.0.md" });
  assert.match(hub, /curl -fsSL https:\/\/offdesk\.dev\/install \| sh/);
  assert.match(hub, /shell-vX\.Y\.Z/);
  assert.doesNotMatch(hub, /\.apk|\.dmg|\.ipa/);
  assert.match(hub, /\(https:\/\/github\.com\/zalify\/offdesk\/blob\/v0\.57\.0\/docs\/releases\/2026-12-21-hub-0\.57\.0\.md\)/);

  const shell = releaseNotes(shellRelease);
  assert.match(shell, /offdesk-0\.57\.0-arm64-v8a\.apk/);
  assert.match(shell, /Offdesk_0\.57\.0_universal\.dmg/);
  assert.match(shell, /offdesk-0\.57\.0\.ipa/);
  assert.doesNotMatch(shell, /What changed/);
});

test("changes to the shell, its plugins, native projects and compiled-in crates need a shell release", () => {
  const shell = [
    "packages/desktop/src-tauri/src/lib.rs",
    "packages/desktop/src-tauri/tauri.conf.json",
    "packages/desktop/src-tauri/gen/apple/project.yml",
    "packages/desktop/src-tauri/gen/android/app/src/main/AndroidManifest.xml",
    "packages/desktop/src-tauri/Info.ios.plist",
    "packages/desktop/android-updater/android/src/main/java/ReleasePolicy.kt",
    "packages/desktop/ios-tabbar/src/lib.rs",
    "packages/desktop/keystore/src/lib.rs",
    "packages/desktop/package.json",
    "crates/secure/src/lib.rs",
    "crates/ui-updates/src/lib.rs",
    "scripts/desktop-sidecars.sh",
    "scripts/build-tmux-sidecar.sh",
  ];
  assert.deepEqual(shellReleasePaths(shell), shell);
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
  assert.deepEqual(shellReleasePaths(elsewhere), []);
});

test("the hint lists what needs a shell release and stays quiet otherwise", () => {
  assert.equal(shellHint(["packages/app/app/index.tsx", "crates/hub/src/main.rs"]), null);
  const hint = shellHint(["crates/secure/src/lib.rs", "packages/app/app/index.tsx"]);
  assert.match(hint, /合并后需要发壳线版本/);
  assert.match(hint, /`crates\/secure\/src\/lib\.rs`/);
  assert.doesNotMatch(hint, /index\.tsx/);
  assert.doesNotMatch(hint, /Only the shell's Cargo\.lock/);
  assert.match(shellHint(["packages/desktop/src-tauri/Cargo.lock", "Cargo.toml"]), /Only the shell's Cargo\.lock changed/);
  const many = Array.from({ length: 25 }, (_, i) => `packages/desktop/src-tauri/src/f${i}.rs`);
  assert.match(shellHint(many), /… and 5 more/);
});

test("each line must go above everything it already published", () => {
  const apk = (v) => [{ name: `offdesk-${v}-universal.apk` }];
  const releases = [
    { tag_name: "v0.57.0", assets: [{ name: "offdesk-hub-linux-x64" }] },
    { tag_name: "v0.58.0", draft: true, assets: [] },
    { tag_name: "v0.60.0-rc.1", prerelease: true, assets: [] },
    { tag_name: "v0.56.1", assets: apk("0.56.1") },
    { tag_name: "app-v0.56.1", assets: apk("0.56.1") },
    { tag_name: "desktop-v0.9.9", assets: [] },
    { tag_name: "ui-stable", prerelease: true, assets: [] },
  ];
  assert.equal(newestPublished("hub", releases), "0.57.0");
  // Before the first shell release: the last unified release with APKs.
  assert.equal(newestPublished("shell", releases), "0.56.1");
  assert.equal(orderProblem(parseTag("v0.57.1"), releases), null);
  assert.match(orderProblem(parseTag("v0.57.0"), releases), /v0\.57\.0 is not above 0\.57\.0.*Cargo\.toml/);
  // A Hub-only release does not hold the apps back, nor the other way round.
  assert.equal(orderProblem(parseTag("shell-v0.56.2"), releases), null);
  assert.match(orderProblem(parseTag("shell-v0.56.1"), releases), /tauri\.conf\.json/);

  const later = [...releases, { tag_name: "shell-v0.57.3", assets: apk("0.57.3") }, { tag_name: "app-v0.57.3", assets: apk("0.57.3") }];
  assert.equal(newestPublished("shell", later), "0.57.3");
  assert.equal(newestPublished("hub", later), "0.57.0");
  assert.match(orderProblem(parseTag("shell-v0.57.2"), later), /not above 0\.57\.3/);
  assert.equal(orderProblem(parseTag("shell-v0.57.10"), later), null);
  assert.equal(newestPublished("shell", []), null);
});

test("the command line checks a commit and a draft the way the workflows call it", () => {
  const dir = mkdtempSync(join(tmpdir(), "release-line-"));
  try {
    execFileSync("mkdir", ["-p", join(dir, "packages/desktop/src-tauri"), join(dir, "docs/releases")]);
    writeFileSync(join(dir, "Cargo.toml"), cargo("0.60.0"));
    writeFileSync(join(dir, "packages/desktop/src-tauri/tauri.conf.json"), tauri("0.57.0"));
    writeFileSync(join(dir, "docs/releases/2026-12-21-shell-0.57.0.md"), "# notes\n");
    const run = (...args) => execFileSync("node", [SCRIPT, ...args], { cwd: dir, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"], env: { ...process.env, GITHUB_REPOSITORY: repo } });

    assert.equal(run("prepare", "v0.60.0"), "line=hub\nversion=0.60.0\nname=Offdesk Hub v0.60.0\n");
    assert.equal(run("prepare", "shell-v0.57.0"), "line=shell\nversion=0.57.0\nname=Offdesk apps 0.57.0\n");
    assert.throws(() => run("prepare", "v0.57.0"), (error) => /::error file=Cargo\.toml::/.test(error.stderr));
    assert.throws(() => run("prepare", "app-v0.57.0"), (error) => /neither a vX\.Y\.Z/.test(error.stderr));
    assert.match(run("notes", "shell-v0.57.0"), /What changed: \[docs\/releases\/2026-12-21-shell-0\.57\.0\.md\]/);

    writeFileSync(join(dir, "assets.json"), JSON.stringify(shellAssets().map((name) => ({ name }))));
    writeFileSync(join(dir, "latest.json"), JSON.stringify(manifest("shell-v0.57.0")));
    run("check-assets", "shell-v0.57.0", "assets.json", "latest.json");
    assert.throws(() => run("check-assets", "shell-v0.57.0", "assets.json", "missing.json"), (error) => /no readable latest\.json/.test(error.stderr));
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
    assert.throws(() => withKey(signed.key, "check-manifest", "shell-v0.57.0", "assets.json", HUB_MANIFEST), (error) => /for a Hub release/.test(error.stderr));

    writeFileSync(join(dir, "releases.json"), JSON.stringify([{ tag_name: "app-v0.57.0", assets: [] }, { tag_name: "v0.59.0", assets: [] }]));
    assert.match(run("check-order", "v0.60.0", "releases.json"), /above 0\.59\.0/);
    assert.throws(() => run("check-order", "shell-v0.57.0", "releases.json"), (error) => /not above 0\.57\.0/.test(error.stderr));

    assert.equal(run("shell-hint", "docs/releasing.md"), "");
    assert.match(run("shell-hint", "packages/desktop/src-tauri/src/lib.rs"), /shell-vX\.Y\.Z/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
