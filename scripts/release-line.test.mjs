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
  androidVersionCode,
  appsOf,
  bumpedFiles,
  dateVersion,
  desktopReleasePaths,
  msiVersion,
  nextVersion,
  parseDateVersion,
  releaseDay,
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

const androidConf = (version, versionCode) => JSON.stringify({ productName: "Offdesk", version, bundle: { android: { versionCode } } });
const windowsConf = (wix) => JSON.stringify({ bundle: { windows: { wix: { version: wix } } } });

test("each line checks its own version files only", () => {
  const files = {
    cargoToml: cargo("2026.1222.0"),
    tauriConf: tauri("2026.1221.1"),
    tauriWindowsConf: windowsConf("26.12.2101"),
    tauriAndroidConf: androidConf("2026.1221.0", 26122100),
    tauriIosConf: tauri("2026.1221.0"),
  };
  // The numberings are independent: all three tags are fine on this commit.
  assert.deepEqual(versionProblems(parseTag("v2026.1222.0"), files), []);
  assert.deepEqual(versionProblems(parseTag("desktop-v2026.1221.1"), files), []);
  assert.deepEqual(versionProblems(parseTag("mobile-v2026.1221.0"), files), []);

  const [hub] = versionProblems(parseTag("v2026.1221.0"), files);
  assert.equal(hub.file, "Cargo.toml");
  assert.match(hub.message, /is 2026\.1222\.0; the tag v2026\.1221\.0 needs 2026\.1221\.0/);
  const desktop = versionProblems(parseTag("desktop-v2026.1221.0"), files);
  assert.deepEqual(desktop.map((p) => p.file), ["packages/desktop/src-tauri/tauri.conf.json", "packages/desktop/src-tauri/tauri.windows.conf.json"]);
  assert.match(desktop[0].message, /is 2026\.1221\.1; the tag desktop-v2026\.1221\.0 needs 2026\.1221\.0/);
  assert.match(desktop[1].message, /wix\.version is 26\.12\.2101; 2026\.1221\.0 needs 26\.12\.2100/);
  assert.equal(versionProblems(parseTag("desktop-v2026.1221.1"), { ...files, tauriConf: "{" }).length, 1);
  // Without its MSI version a date version cannot build for Windows.
  assert.match(versionProblems(parseTag("desktop-v2026.1221.1"), { ...files, tauriWindowsConf: "" })[0].message, /wix\.version is null/);

  // Android and iOS must both say the mobile version, and Android its code.
  assert.deepEqual(
    versionProblems(parseTag("mobile-v2026.1222.0"), files).map((p) => p.file),
    ["packages/desktop/src-tauri/tauri.android.conf.json", "packages/desktop/src-tauri/tauri.ios.conf.json", "packages/desktop/src-tauri/tauri.android.conf.json"],
  );
  const iosBehind = versionProblems(parseTag("mobile-v2026.1221.0"), { ...files, tauriIosConf: tauri("0.57.1") });
  assert.deepEqual(iosBehind.map((p) => p.file), ["packages/desktop/src-tauri/tauri.ios.conf.json"]);
  const codeWrong = versionProblems(parseTag("mobile-v2026.1221.0"), { ...files, tauriAndroidConf: androidConf("2026.1221.0", 2027221000) });
  assert.deepEqual(codeWrong.map((p) => p.message), ["bundle.android.versionCode is 2027221000; 2026.1221.0 needs 26122100"]);
});

test("a new release of any line must be a date version", () => {
  const files = { cargoToml: cargo("0.57.0"), tauriConf: tauri("0.57.2"), tauriAndroidConf: tauri("0.57.2"), tauriIosConf: tauri("0.57.2") };
  for (const tag of ["v0.57.0", "desktop-v0.57.2", "mobile-v0.57.2"]) {
    const [problem, ...rest] = versionProblems(parseTag(tag), files);
    assert.match(problem.message, /is not a date version \(YYYY\.MMDD\.N/, tag);
    assert.match(problem.message, /next-version (hub|desktop|mobile)/, tag);
    assert.deepEqual(rest, [], tag);
  }
});

test("a date version is YYYY.MMDD.N in Beijing time, and sorts by date", () => {
  assert.equal(dateVersion({ year: 2026, month: 12, day: 21 }, 0), "2026.1221.0");
  // No leading zero: 5 January is 105.
  assert.equal(dateVersion({ year: 2027, month: 1, day: 5 }, 2), "2027.105.2");
  assert.deepEqual(parseDateVersion("2026.1221.0"), { year: 2026, month: 12, day: 21, n: 0 });
  assert.deepEqual(parseDateVersion("2027.105.12"), { year: 2027, month: 1, day: 5, n: 12 });
  for (const bad of ["0.57.1", "2026.0105.0", "2026.1301.0", "2026.1232.0", "2026.230.0", "2027.229.0", "2026.1221.100", "2026.1221", "2025.1221.0", "v2026.1221.0", "2026.1221.0-rc.1"]) {
    assert.equal(parseDateVersion(bad), null, bad);
  }
  assert.deepEqual(parseDateVersion("2028.229.0"), { year: 2028, month: 2, day: 29, n: 0 });

  // Semver order is date order, above every 0.x release, across days and years.
  const ordered = ["0.56.7", "0.57.1", "2026.1221.0", "2026.1221.1", "2026.1221.10", "2026.1222.0", "2026.1231.5", "2027.105.0", "2027.1001.0"];
  for (let i = 1; i < ordered.length; i++) {
    assert.ok(newestPublished("hub", [{ tag_name: `v${ordered[i - 1]}` }, { tag_name: `v${ordered[i]}` }]) === ordered[i], ordered[i]);
    assert.equal(orderProblem(parseTag(`v${ordered[i]}`), [{ tag_name: `v${ordered[i - 1]}` }]), null, ordered[i]);
    assert.match(orderProblem(parseTag(`v${ordered[i - 1]}`), [{ tag_name: `v${ordered[i]}` }]), /not above/, ordered[i]);
  }

  // Beijing is UTC+8: 16:30 UTC on 21 December is already the 22nd.
  assert.deepEqual(releaseDay(new Date("2026-12-21T15:59:59Z")), { year: 2026, month: 12, day: 21 });
  assert.deepEqual(releaseDay(new Date("2026-12-21T16:00:00Z")), { year: 2026, month: 12, day: 22 });
  assert.deepEqual(releaseDay(new Date("2026-12-31T16:00:00Z")), { year: 2027, month: 1, day: 1 });
});

test("the platforms that cannot take a date version get one derived from it, in the same order", () => {
  assert.equal(androidVersionCode("2026.1221.0"), 26122100);
  assert.equal(androidVersionCode("2026.1221.7"), 26122107);
  assert.equal(androidVersionCode("2027.105.0"), 27010500);
  assert.equal(androidVersionCode("0.57.1"), null);
  // Above 0.57.1's code (Tauri's 0*1000000 + 57*1000 + 1), below Android's limit.
  assert.ok(androidVersionCode("2026.1221.0") > 57001);
  assert.ok(androidVersionCode("2099.1231.99") <= 2_100_000_000);
  assert.equal(msiVersion("2026.1221.0"), "26.12.2100");
  assert.equal(msiVersion("2027.105.3"), "27.1.503");
  assert.equal(msiVersion("0.57.1"), null);
  const msiOrder = (a, b) => {
    const [x, y] = [a, b].map((v) => msiVersion(v).split(".").map(Number));
    for (let i = 0; i < 3; i++) if (x[i] !== y[i]) return x[i] - y[i];
    return 0;
  };
  const days = ["2026.1221.0", "2026.1221.1", "2026.1222.0", "2026.1231.99", "2027.101.0", "2027.1009.0"];
  for (let i = 1; i < days.length; i++) {
    assert.ok(androidVersionCode(days[i]) > androidVersionCode(days[i - 1]), days[i]);
    assert.ok(msiOrder(days[i], days[i - 1]) > 0, days[i]);
  }
  // An MSI version stops at 255.255.65535, which a date version breaks.
  for (const v of days) {
    const [a, b, c] = msiVersion(v).split(".").map(Number);
    assert.ok(a <= 255 && b <= 255 && c <= 65535, v);
  }
});

test("the next version counts the line's own tags of the day", () => {
  const day = { year: 2026, month: 12, day: 22 };
  const tags = ["v0.56.7", "shell-v0.57.1", "desktop-v2026.1221.0", "desktop-v2026.1222.0", "desktop-v2026.1222.1", "v2026.1222.4", "mobile-v2026.1221.3"];
  assert.equal(nextVersion("desktop", tags, day), "2026.1222.2");
  assert.equal(nextVersion("hub", tags, day), "2026.1222.5");
  assert.equal(nextVersion("mobile", tags, day), "2026.1222.0");
  assert.equal(nextVersion("mobile", [], { year: 2027, month: 1, day: 5 }), "2027.105.0");
  assert.throws(() => nextVersion("shell", tags, day), /not a release line/);
  const full = Array.from({ length: 100 }, (_, n) => `v2026.1222.${n}`);
  assert.throws(() => nextVersion("hub", full, day), /N stops at 99/);
});

test("bump writes the version into the line's files and nothing else", () => {
  const cargoToml = '[workspace]\nmembers = ["crates/*"]\n\n[workspace.package]\nversion = "0.56.7"\nedition = "2021"\n\n[workspace.dependencies]\nserde = { version = "1" }\n';
  const tauriConf = '{\n  "productName": "Offdesk",\n  "version": "0.57.1",\n  "plugins": { "updater": { "version": "keep" } }\n}\n';
  const tauriAndroidConf = `${JSON.stringify({ $schema: "x", productName: "Offdesk", version: "0.57.1", build: { beforeBuildCommand: "" } }, null, 2)}\n`;
  const tauriIosConf = '{\n  "$schema": "x",\n  "productName": "Offdesk",\n  "version": "0.57.1",\n  "identifier": "dev.offdesk.ios"\n}\n';
  const files = { cargoToml, tauriConf, tauriAndroidConf, tauriIosConf };

  const [[, cargoOut]] = bumpedFiles("hub", "2026.1221.0", files);
  assert.equal(cargoOut, cargoToml.replace('version = "0.56.7"', 'version = "2026.1221.0"'));

  const desktop = Object.fromEntries(bumpedFiles("desktop", "2026.1221.0", files));
  assert.equal(desktop["packages/desktop/src-tauri/tauri.conf.json"], tauriConf.replace('"version": "0.57.1"', '"version": "2026.1221.0"'));
  assert.equal(JSON.parse(desktop["packages/desktop/src-tauri/tauri.windows.conf.json"]).bundle.windows.wix.version, "26.12.2100");

  const mobile = Object.fromEntries(bumpedFiles("mobile", "2026.1221.0", files));
  const android = JSON.parse(mobile["packages/desktop/src-tauri/tauri.android.conf.json"]);
  assert.equal(android.version, "2026.1221.0");
  assert.equal(android.bundle.android.versionCode, 26122100);
  assert.deepEqual(android.build, { beforeBuildCommand: "" });
  assert.equal(mobile["packages/desktop/src-tauri/tauri.ios.conf.json"], tauriIosConf.replace('"version": "0.57.1"', '"version": "2026.1221.0"'));

  // What bump writes, prepare accepts.
  const after = {
    cargoToml: cargoOut,
    tauriConf: desktop["packages/desktop/src-tauri/tauri.conf.json"],
    tauriWindowsConf: desktop["packages/desktop/src-tauri/tauri.windows.conf.json"],
    tauriAndroidConf: mobile["packages/desktop/src-tauri/tauri.android.conf.json"],
    tauriIosConf: mobile["packages/desktop/src-tauri/tauri.ios.conf.json"],
  };
  for (const tag of ["v2026.1221.0", "desktop-v2026.1221.0", "mobile-v2026.1221.0"]) assert.deepEqual(versionProblems(parseTag(tag), after), [], tag);
  assert.throws(() => bumpedFiles("hub", "0.57.2", files), /not a date version/);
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

test("a Hub release holds the three binaries for five platforms, their signed manifest, and nothing of the apps", () => {
  assert.equal(hubAssets().length, 16);
  assert.ok(hubAssets().includes("offdesk-hub-darwin-arm64"));
  assert.ok(hubAssets().includes("offdesk-node-windows-x64.exe"));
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
  assert.match(hub, /curl -fsSL https:\/\/offdesk\.so\/install \| sh/);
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
    writeFileSync(join(dir, "Cargo.toml"), cargo("2026.1222.0"));
    writeFileSync(join(dir, "packages/desktop/src-tauri/tauri.conf.json"), '{\n  "productName": "Offdesk",\n  "version": "0.57.1"\n}\n');
    writeFileSync(join(dir, "packages/desktop/src-tauri/tauri.android.conf.json"), tauri("0.57.1"));
    writeFileSync(join(dir, "packages/desktop/src-tauri/tauri.ios.conf.json"), '{\n  "productName": "Offdesk",\n  "version": "0.57.1"\n}\n');
    writeFileSync(join(dir, "docs/releases/2026-12-21-desktop-2026.1221.0.md"), "# notes\n");
    const env = { ...process.env, GITHUB_REPOSITORY: repo, OFFDESK_TAGS: "desktop-v2026.1221.0\nv2026.1222.0\nshell-v0.57.1\n", OFFDESK_RELEASE_NOW: "2026-12-21T09:00:00Z" };
    const run = (...args) => execFileSync("node", [SCRIPT, ...args], { cwd: dir, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"], env });

    // next-version: today in Beijing, N above the line's tags of today.
    assert.equal(run("next-version", "desktop"), "2026.1221.1\n");
    assert.equal(run("next-version", "mobile"), "2026.1221.0\n");
    assert.equal(run("next-version", "hub"), "2026.1221.0\n");
    assert.equal(execFileSync("node", [SCRIPT, "next-version", "hub"], { cwd: dir, encoding: "utf8", env: { ...env, OFFDESK_RELEASE_NOW: "2026-12-21T17:00:00Z" } }), "2026.1222.1\n");

    // bump writes the next version, then prepare takes it.
    assert.match(run("bump", "desktop"), /tauri\.windows\.conf\.json: 2026\.1221\.1[\s\S]*desktop-v2026\.1221\.1/);
    assert.match(run("bump", "mobile", "2026.1221.0"), /tauri\.ios\.conf\.json: 2026\.1221\.0/);
    assert.equal(run("prepare", "v2026.1222.0"), "line=hub\nversion=2026.1222.0\nname=Offdesk Hub v2026.1222.0\n");
    assert.equal(run("prepare", "desktop-v2026.1221.1"), "line=desktop\nversion=2026.1221.1\nname=Offdesk desktop 2026.1221.1\n");
    assert.equal(run("prepare", "mobile-v2026.1221.0"), "line=mobile\nversion=2026.1221.0\nname=Offdesk mobile 2026.1221.0\n");
    assert.equal(run("android-version-code", "2026.1221.0"), "26122100\n");
    assert.equal(run("android-version-code", "0.1.0"), "");
    assert.throws(() => run("prepare", "v2026.1221.0"), (error) => /::error file=Cargo\.toml::/.test(error.stderr));
    assert.throws(() => run("prepare", "mobile-v2026.1221.1"), (error) => /::error file=packages\/desktop\/src-tauri\/tauri\.android\.conf\.json::/.test(error.stderr));
    assert.throws(() => run("prepare", "desktop-v0.57.2"), (error) => /not a date version/.test(error.stderr));
    assert.throws(() => run("prepare", "app-v0.57.0"), (error) => /not a vX\.Y\.Z \(Hub\), desktop-vX\.Y\.Z or mobile-vX\.Y\.Z/.test(error.stderr));
    assert.throws(() => run("prepare", "shell-v0.57.2"), (error) => /shell-vX\.Y\.Z is retired/.test(error.stderr));
    assert.throws(() => run("bump", "shell"), (error) => /not a release line/.test(error.stderr));
    assert.match(run("notes", "desktop-v2026.1221.0"), /What changed: \[docs\/releases\/2026-12-21-desktop-2026\.1221\.0\.md\]/);
    assert.doesNotMatch(run("notes", "mobile-v2026.1221.0"), /What changed/);

    writeFileSync(join(dir, "assets.json"), JSON.stringify(desktopAssets().map((name) => ({ name }))));
    writeFileSync(join(dir, "latest.json"), JSON.stringify(manifest("desktop-v0.57.0")));
    run("check-assets", "desktop-v0.57.0", "assets.json", "latest.json");
    assert.throws(() => run("check-assets", "desktop-v0.57.0", "assets.json", "missing.json"), (error) => /no readable latest\.json/.test(error.stderr));
    writeFileSync(join(dir, "mobile.json"), JSON.stringify(mobileAssets("2026.1221.0").map((name) => ({ name }))));
    run("check-assets", "mobile-v2026.1221.0", "mobile.json");
    assert.throws(() => run("check-assets", "mobile-v2026.1221.0", "assets.json"), (error) => /has no offdesk-2026\.1221\.0-arm64-v8a\.apk/.test(error.stderr));
    const signed = signedHubRelease("2026.1222.0");
    writeFileSync(join(dir, "binaries.json"), JSON.stringify(signed.assets));
    writeFileSync(join(dir, "hub.json"), JSON.stringify([...signed.assets, { name: HUB_MANIFEST, size: signed.text.length }]));
    writeFileSync(join(dir, HUB_MANIFEST), signed.text);
    const withKey = (key, ...args) =>
      execFileSync("node", [SCRIPT, ...args], { cwd: dir, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"], env: { ...process.env, GITHUB_REPOSITORY: repo, OFFDESK_RELEASE_PUBLIC_KEY: key } });
    assert.match(withKey(signed.key, "check-manifest", "v2026.1222.0", "binaries.json", HUB_MANIFEST), /every binary's size and SHA-256 match/);
    assert.match(withKey(signed.key, "check-assets", "v2026.1222.0", "hub.json", HUB_MANIFEST), /offdesk-binaries\.json: signed/);
    assert.throws(() => withKey(signed.key, "check-assets", "v2026.1222.0", "hub.json"), (error) => /no readable offdesk-binaries\.json/.test(error.stderr));
    assert.throws(() => withKey(signedHubRelease().key, "check-assets", "v2026.1222.0", "hub.json", HUB_MANIFEST), (error) => /not signed by the release key/.test(error.stderr));
    assert.throws(() => withKey(signed.key, "check-manifest", "desktop-v0.57.0", "assets.json", HUB_MANIFEST), (error) => /for a Hub release/.test(error.stderr));

    // Today's releases: the 0.x ones and the first date versions above them.
    writeFileSync(join(dir, "releases.json"), JSON.stringify([{ tag_name: "app-v0.57.1", assets: [] }, { tag_name: "shell-v0.57.1", assets: [] }, { tag_name: "v0.56.7", assets: [] }]));
    assert.match(run("check-order", "v2026.1222.0", "releases.json"), /above 0\.56\.7/);
    assert.match(run("check-order", "desktop-v2026.1221.0", "releases.json"), /above 0\.57\.1/);
    assert.match(run("check-order", "mobile-v2026.1221.0", "releases.json"), /above 0\.57\.1/);
    writeFileSync(join(dir, "releases.json"), JSON.stringify([{ tag_name: "app-v2026.1221.1", assets: [] }]));
    assert.throws(() => run("check-order", "mobile-v2026.1221.1", "releases.json"), (error) => /not above 2026\.1221\.1/.test(error.stderr));

    assert.equal(run("release-hint", "docs/releasing.md"), "");
    assert.match(run("release-hint", "packages/desktop/src-tauri/src/lib.rs"), /desktop-vX\.Y\.Z[\s\S]*mobile-vX\.Y\.Z/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
