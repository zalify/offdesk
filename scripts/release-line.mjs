#!/usr/bin/env node
// The three release lines, as the Release workflows and CI see them
// (docs/releasing.md):
//
//   Hub line      vX.Y.Z          the Hub, node and CLI (build.yml). Version
//                                 from Cargo.toml's [workspace.package].
//                                 Published as Latest; what the installer and
//                                 the Hub's own "newer release" check follow.
//   Desktop line  desktop-vX.Y.Z  the desktop app for macOS, Windows and Linux
//                                 (desktop.yml). Version from tauri.conf.json.
//                                 Never Latest; desktop-latest follows it.
//   Mobile line   mobile-vX.Y.Z   the Android APKs and the iOS app
//                                 (mobile-android.yml, mobile-ios.yml).
//                                 Version from tauri.android.conf.json and
//                                 tauri.ios.conf.json, which must agree. Never
//                                 Latest; the app-vX.Y.Z copy follows it.
//
// The numberings are independent: a Hub at 0.60.0, a desktop app at 0.57.4
// and a phone app at 0.57.2 are all current. shell-vX.Y.Z (desktop, Android
// and iOS in one release, 0.57.0 to 0.57.1) is retired: its releases still
// count when ordering the desktop and mobile lines, but a new one is refused.
//
// Usage (from the repository root):
//   node scripts/release-line.mjs prepare <tag>
//        checks the tag against its line's version file and prints
//        line=…, version=… and name=… for $GITHUB_OUTPUT
//   node scripts/release-line.mjs check-order <tag> <releases.json>
//        fails unless the tag is above every published release of its line
//        (GitHub's listing JSON)
//   node scripts/release-line.mjs notes <tag>
//        the draft release's description
//   node scripts/release-line.mjs check-assets <tag> <assets.json> [<manifest>]
//        fails unless a release's asset listing (GitHub's JSON) holds every
//        file its line ships and none of another line's, and the line's
//        manifest is right: latest.json (the desktop updater's) for a desktop
//        release, offdesk-binaries.json (the signed hashes of the binaries)
//        for a Hub release
//   node scripts/release-line.mjs check-manifest <tag> <assets.json> <offdesk-binaries.json>
//        only the Hub manifest's check, before it is uploaded
//        Both read the public key to check its signature with from
//        OFFDESK_RELEASE_PUBLIC_KEY (base64 of the raw Ed25519 key).
//   node scripts/release-line.mjs release-hint <path>...
//        the changed paths that only reach people through a desktop or a
//        mobile release

import { createPublicKey, verify } from "node:crypto";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { pathToFileURL } from "node:url";

export const HUB = "hub";
export const DESKTOP = "desktop";
export const MOBILE = "mobile";
/** The retired line that held desktop, Android and iOS in one release. */
export const SHELL = "shell";

const SEMVER = String.raw`(\d+)\.(\d+)\.(\d+)`;
const TAGS = [
  [HUB, new RegExp(`^v(${SEMVER})$`)],
  [DESKTOP, new RegExp(`^desktop-v(${SEMVER})$`)],
  [MOBILE, new RegExp(`^mobile-v(${SEMVER})$`)],
  [SHELL, new RegExp(`^shell-v(${SEMVER})$`)],
];

/** `v0.57.0` → the Hub line, `desktop-v0.57.2` → the desktop line,
 * `mobile-v0.57.2` → the mobile line, `shell-v0.57.1` → the retired shell
 * line, anything else → null. (The desktop-v releases up to 0.9.x, from
 * before 0.23.0, parse as the desktop line too: all are far below it.) */
export function parseTag(tag) {
  for (const [line, re] of TAGS) {
    const match = re.exec(tag ?? "");
    if (match) return { line, tag, version: match[1] };
  }
  return null;
}

/** Why a new release of this tag's line is refused, or null. */
export function retiredProblem(release) {
  if (release.line !== SHELL) return null;
  return `shell-vX.Y.Z is retired: release the desktop app as desktop-vX.Y.Z and the phone apps as mobile-vX.Y.Z (docs/releasing.md). ${release.tag} was not released.`;
}

function compareVersions(a, b) {
  const pa = a.split(".").map(Number);
  const pb = b.split(".").map(Number);
  for (let i = 0; i < 3; i++) if (pa[i] !== pb[i]) return pa[i] - pb[i];
  return 0;
}

const has = (release, test) => (release.assets ?? []).some((asset) => test(asset.name ?? ""));
const isDesktopFile = (name) => name === "latest.json" || /\.(dmg|msi|AppImage)$/.test(name);
const isMobileFile = (name) => /\.(apk|ipa)$/.test(name);

/** The newest version this line has published, in a GitHub releases
 * listing, or null. That is every release installed apps of the line
 * updated from, whatever it was tagged:
 *
 * - desktop: desktop-vX.Y.Z, the retired shell-vX.Y.Z, and the vX.Y.Z
 *   releases up to 0.56.1 that held the desktop app;
 * - mobile: mobile-vX.Y.Z, the app-vX.Y.Z copies, shell-vX.Y.Z, ios-vX.Y.Z,
 *   and the vX.Y.Z releases up to 0.56.1 that held APKs or an .ipa.
 *
 * The desktop and Android updaters only move to a higher version, and
 * TestFlight only takes a higher one, so a release must be above all of
 * them; the Hub's own check likewise only offers a higher vX.Y.Z. */
export function newestPublished(line, releases) {
  let newest = null;
  for (const release of releases) {
    if (release.draft || release.prerelease) continue;
    const tag = release.tag_name ?? "";
    const parsed = parseTag(tag);
    const other = /^(app|ios)-v(\d+\.\d+\.\d+)$/.exec(tag);
    let version = null;
    if (line === HUB && parsed?.line === HUB) version = parsed.version;
    if (line === DESKTOP) {
      if (parsed?.line === DESKTOP || parsed?.line === SHELL) version = parsed.version;
      else if (parsed?.line === HUB && has(release, isDesktopFile)) version = parsed.version;
    }
    if (line === MOBILE) {
      if (parsed?.line === MOBILE || parsed?.line === SHELL) version = parsed.version;
      else if (other) version = other[2];
      else if (parsed?.line === HUB && has(release, isMobileFile)) version = parsed.version;
    }
    if (version && (!newest || compareVersions(version, newest) > 0)) newest = version;
  }
  return newest;
}

/** The file (or files) each line takes its version from. */
export const VERSION_FILES = {
  [HUB]: "Cargo.toml's [workspace.package] version",
  [DESKTOP]: "tauri.conf.json's version",
  [MOBILE]: "the version in tauri.android.conf.json and tauri.ios.conf.json",
};

const LINE_NAMES = { [HUB]: "Hub", [DESKTOP]: "desktop", [MOBILE]: "mobile" };

/** Why this tag may not be released after what is already published, or
 * null. */
export function orderProblem(release, releases) {
  const newest = newestPublished(release.line, releases);
  if (!newest || compareVersions(release.version, newest) > 0) return null;
  return `${release.tag} is not above ${newest}, the newest ${LINE_NAMES[release.line]} release already published; raise ${VERSION_FILES[release.line]} past it`;
}

/** `[workspace.package] version` out of the root Cargo.toml. */
export function cargoWorkspaceVersion(cargoToml) {
  let inside = false;
  for (const raw of cargoToml.split("\n")) {
    const line = raw.trim();
    if (line.startsWith("[")) {
      inside = line === "[workspace.package]";
      continue;
    }
    const match = inside && /^version\s*=\s*"([^"]*)"/.exec(line);
    if (match) return match[1];
  }
  return null;
}

export const TAURI_CONF = "packages/desktop/src-tauri/tauri.conf.json";
export const TAURI_ANDROID_CONF = "packages/desktop/src-tauri/tauri.android.conf.json";
export const TAURI_IOS_CONF = "packages/desktop/src-tauri/tauri.ios.conf.json";

function jsonVersion(text) {
  try {
    return JSON.parse(text).version ?? null;
  } catch {
    return null; // Reported as a mismatch.
  }
}

/** Why the tag does not match its line's version file, or [] when it does.
 * Each line checks its own files only: the others move on their own. The
 * phone apps take their version from the Android and iOS overrides, which
 * Tauri merges over tauri.conf.json for those builds; both must say it. */
export function versionProblems(release, { cargoToml, tauriConf, tauriAndroidConf, tauriIosConf }) {
  const need = (file, found) =>
    found === release.version ? [] : [{ file, message: `version is ${found}; the tag ${release.tag} needs ${release.version}` }];
  if (release.line === HUB) {
    const cargo = cargoWorkspaceVersion(cargoToml);
    return cargo === release.version
      ? []
      : [{ file: "Cargo.toml", message: `[workspace.package] version is ${cargo}; the tag ${release.tag} needs ${release.version}` }];
  }
  if (release.line === DESKTOP) return need(TAURI_CONF, jsonVersion(tauriConf));
  if (release.line === MOBILE) {
    return [...need(TAURI_ANDROID_CONF, jsonVersion(tauriAndroidConf)), ...need(TAURI_IOS_CONF, jsonVersion(tauriIosConf))];
  }
  return [{ file: TAURI_CONF, message: retiredProblem(release) }];
}

export const HUB_PLATFORMS = ["linux-x64", "linux-arm64", "darwin-x64", "darwin-arm64"];
export const HUB_BINARIES = ["offdesk", "offdesk-node", "offdesk-hub"];
/** The signed SHA-256 and size of every binary of a Hub release
 * (scripts/release-binaries/manifest.mjs), which the Hub checks its own
 * updates against. */
export const HUB_MANIFEST = "offdesk-binaries.json";
export const hubBinaryNames = () => HUB_BINARIES.flatMap((binary) => HUB_PLATFORMS.map((platform) => `${binary}-${platform}`));
/** What tauri-action uploads, by the end of the name (the names carry the
 * product name and version, which tauri-action spells per platform). */
export const DESKTOP_SUFFIXES = [
  "_universal.dmg",
  "_universal.app.tar.gz",
  "_universal.app.tar.gz.sig",
  "_x64_en-US.msi",
  "_x64_en-US.msi.sig",
  "_x64-setup.exe",
  "_x64-setup.exe.sig",
  "_amd64.AppImage",
  "_amd64.AppImage.sig",
  "_amd64.deb",
  "_amd64.deb.sig",
  ".x86_64.rpm",
  ".x86_64.rpm.sig",
];
export const ANDROID_ABIS = ["arm64-v8a", "x86_64", "universal"];
export const DESKTOP_PLATFORMS = ["darwin-aarch64", "darwin-x86_64", "linux-x86_64", "windows-x86_64"];

export const mobileAssetNames = (version) => [...ANDROID_ABIS.map((abi) => `offdesk-${version}-${abi}.apk`), `offdesk-${version}.ipa`];

/** Every file a release of this line must hold before it is published:
 * exact names, and endings for the desktop installers. */
export function expectedAssets({ line, version }) {
  if (line === HUB) return { names: [...hubBinaryNames(), HUB_MANIFEST], suffixes: [] };
  if (line === DESKTOP) return { names: ["latest.json"], suffixes: DESKTOP_SUFFIXES };
  if (line === MOBILE) return { names: mobileAssetNames(version), suffixes: [] };
  return { names: [], suffixes: [] };
}

/** Files of another line on a release, which mean it was built by the wrong
 * workflow (or by the retired one). */
const STRAY = {
  [HUB]: (name) => name === "latest.json" || /\.(apk|ipa|dmg|msi)$/.test(name),
  [DESKTOP]: (name) => /\.(apk|ipa)$/.test(name) || name === HUB_MANIFEST || /^offdesk-(hub|node)-/.test(name),
  [MOBILE]: (name) => name === "latest.json" || DESKTOP_SUFFIXES.some((suffix) => name.endsWith(suffix)) || name === HUB_MANIFEST || /^offdesk-(hub|node)-/.test(name),
};

/** What is wrong with a draft before publishing, or [] when nothing is.
 * `latest` is the desktop updater manifest on the draft (desktop line only):
 * it must name this version and every desktop platform, and link into this
 * release by its tag (a draft's own links say untagged-… and die when it is
 * published) to files that are there. */
export function assetProblems(release, assetNames, latest, repo = "zalify/offdesk") {
  const retired = retiredProblem(release);
  if (retired) return [retired];
  const have = new Set(assetNames);
  const problems = [];
  const { names, suffixes } = expectedAssets(release);
  for (const name of names) if (!have.has(name)) problems.push(`${release.tag} has no ${name}`);
  for (const suffix of suffixes) {
    if (!assetNames.some((name) => name.endsWith(suffix))) problems.push(`${release.tag} has no asset ending in ${suffix}`);
  }
  for (const name of assetNames.filter(STRAY[release.line])) {
    problems.push(`${release.tag} is a ${LINE_NAMES[release.line]} release but holds ${name}`);
  }
  if (release.line !== DESKTOP) return problems;
  if (!latest) return [...problems, `${release.tag} has no readable latest.json`];
  const prefix = `https://github.com/${repo}/releases/download/${release.tag}/`;
  if (latest.version !== release.version) problems.push(`latest.json names ${latest.version}, not ${release.version}`);
  const platforms = latest.platforms ?? {};
  for (const platform of DESKTOP_PLATFORMS) {
    if (!platforms[platform]) problems.push(`latest.json has no ${platform}`);
  }
  for (const [platform, entry] of Object.entries(platforms)) {
    const url = entry?.url ?? "";
    if (!url.startsWith(prefix)) problems.push(`latest.json links ${platform} to ${url}, not under ${prefix}`);
    else if (!have.has(url.slice(prefix.length))) problems.push(`latest.json links ${platform} to ${url.slice(prefix.length)}, which ${release.tag} does not hold`);
  }
  return problems;
}

/** What is wrong with a Hub release's offdesk-binaries.json, or [] when
 * nothing is: it must be signed by `publicKey` (base64 of the raw Ed25519
 * key the Hub has built in), name this version, and give every binary the
 * size and SHA-256 GitHub lists for it. A binary re-uploaded after the
 * manifest was signed fails here, before anyone's Hub refuses it. */
export function binaryManifestProblems(release, assets, text, publicKey) {
  const where = `${release.tag}'s ${HUB_MANIFEST}`;
  let envelope;
  try {
    envelope = JSON.parse(text);
  } catch {
    return [`${where} is not JSON`];
  }
  if (typeof envelope?.payload !== "string" || typeof envelope?.signature !== "string") {
    return [`${where} is not a {payload, signature} envelope`];
  }
  if (!publicKey) return [`no public key to check ${where} against (OFFDESK_RELEASE_PUBLIC_KEY)`];
  let key;
  try {
    const raw = Buffer.from(publicKey, "base64");
    if (raw.length !== 32) throw new Error("length");
    key = createPublicKey({ key: { kty: "OKP", crv: "Ed25519", x: raw.toString("base64url") }, format: "jwk" });
  } catch {
    return [`the public key to check ${where} against is not a base64 Ed25519 key`];
  }
  if (!verify(null, Buffer.from(envelope.payload), key, Buffer.from(envelope.signature, "base64"))) {
    return [`${where} is not signed by the release key the Hub checks it with`];
  }
  const payload = JSON.parse(envelope.payload);
  const problems = [];
  if (payload.format !== 1) problems.push(`${where} is format ${payload.format}, not 1`);
  if (payload.version !== release.version) problems.push(`${where} is for ${payload.version}, not ${release.version}`);
  const listed = new Map(assets.map((asset) => [asset.name, asset]));
  const signed = payload.assets ?? {};
  for (const name of hubBinaryNames()) {
    const entry = signed[name];
    if (!entry) {
      problems.push(`${where} has no ${name}`);
      continue;
    }
    const asset = listed.get(name);
    if (!asset) continue; // reported as a missing asset
    if (asset.size !== entry.size) problems.push(`${where} says ${name} is ${entry.size} bytes; the release holds ${asset.size}`);
    const digest = /^sha256:([0-9a-f]{64})$/i.exec(asset.digest ?? "")?.[1]?.toLowerCase();
    if (digest && digest !== entry.sha256) problems.push(`${where} gives ${name} another SHA-256 than the file on the release`);
  }
  for (const name of Object.keys(signed)) {
    if (!listed.has(name)) problems.push(`${where} names ${name}, which ${release.tag} does not hold`);
  }
  return problems;
}

/** The release note for this version, if one was written:
 * docs/releases/<date>-<line>-<version>.md, or the name used before the
 * lines split (<date>-<version>.md) for a Hub release. */
export function notesDoc(release, files) {
  const own = files.filter((file) => file.endsWith(`-${release.line}-${release.version}.md`));
  if (own.length) return own.sort().at(-1);
  if (release.line !== HUB) return null;
  const legacy = files.filter((file) => new RegExp(`^\\d{4}-\\d{2}-\\d{2}-${release.version.replaceAll(".", "\\.")}\\.md$`).test(file));
  return legacy.sort().at(-1) ?? null;
}

/** The release's title on GitHub. */
export function releaseName(release) {
  if (release.line === HUB) return `Offdesk Hub ${release.tag}`;
  if (release.line === DESKTOP) return `Offdesk desktop ${release.version}`;
  if (release.line === MOBILE) return `Offdesk mobile ${release.version}`;
  return `Offdesk apps ${release.version}`;
}

const OTHER_LINES = "The Hub, node and CLI are released as `vX.Y.Z`, the desktop app as `desktop-vX.Y.Z` and the Android and iOS apps as `mobile-vX.Y.Z`, each with its own version.";

/** The draft release's description. */
export function releaseNotes(release, { doc = null, repo = "zalify/offdesk" } = {}) {
  const v = release.version;
  let lines;
  if (release.line === HUB) {
    lines = [
      `Offdesk Hub ${release.tag}: the Hub, node and CLI at ${v}, built from one commit. ${OTHER_LINES}`,
      "",
      "| Component | Assets |",
      "|---|---|",
      "| Hub, node and CLI — Linux and macOS, x64 and arm64 | `offdesk-<os>-<arch>`, `offdesk-node-<os>-<arch>`, `offdesk-hub-<os>-<arch>` (`linux-x64`, `linux-arm64`, `darwin-x64`, `darwin-arm64`) |",
      "| Signed SHA-256 and size of every binary, which the Hub checks its own updates against | `offdesk-binaries.json` |",
      "",
      "The macOS binaries are signed with the Developer ID and notarized.",
      "",
      "Install or update the Hub, node and CLI:",
      "",
      "```sh",
      "curl -fsSL https://offdesk.dev/install | sh",
      "```",
    ];
  } else if (release.line === DESKTOP) {
    lines = [
      `Offdesk desktop ${v} (${release.tag}): the desktop app for macOS, Windows and Linux. ${OTHER_LINES} The desktop app ships a Hub and node from this commit and updates them from the Hub's releases.`,
      "",
      "| Component | Assets |",
      "|---|---|",
      `| macOS (universal) | \`Offdesk_${v}_universal.dmg\`; updater: \`Offdesk_universal.app.tar.gz\` |`,
      `| Windows | \`Offdesk.Dev_${v}_x64_en-US.msi\`, \`Offdesk.Dev_${v}_x64-setup.exe\` |`,
      `| Linux | \`Offdesk.Dev_${v}_amd64.AppImage\`, \`Offdesk.Dev_${v}_amd64.deb\`, \`Offdesk.Dev-${v}-1.x86_64.rpm\` |`,
      "| Desktop updater | `latest.json` and the `.sig` beside each updater bundle |",
      "",
      "Download: https://offdesk.dev/mac · https://offdesk.dev/windows · https://offdesk.dev/linux",
    ];
  } else {
    lines = [
      `Offdesk mobile ${v} (${release.tag}): the Android and iOS apps. ${OTHER_LINES}`,
      "",
      "| Component | Assets |",
      "|---|---|",
      `| Android | \`offdesk-${v}-arm64-v8a.apk\` (modern phones), \`offdesk-${v}-x86_64.apk\`, \`offdesk-${v}-universal.apk\` (any phone, larger) |`,
      `| iOS | \`offdesk-${v}.ipa\` — install from TestFlight; the .ipa is the same build, for the record |`,
      "",
      `Download: https://offdesk.dev/apk. Android apps up to 0.57.x find this update through its copy, \`app-v${v}\`.`,
    ];
  }
  if (doc) lines.push("", `What changed: [${doc}](https://github.com/${repo}/blob/${release.tag}/${doc})`);
  return `${lines.join("\n")}\n`;
}

/** Which apps a changed path reaches people through, or [] when none: the
 * interface (packages/app) goes out over the air and the Hub, node and CLI
 * (crates/*) through the Hub line. The app shell (packages/desktop), its
 * Tauri plugins, the workspace crates it compiles in (path dependencies of
 * src-tauri/Cargo.toml) and the Tauri config reach every app; the native
 * Android and iOS projects, their plugins and config overrides only that
 * platform; the desktop bundling (macOS config and sidecars, DMG, Windows
 * installer, desktop icons) and the scripts that package the sidecars only
 * the desktop app. */
export function appsOf(path) {
  const all = ["desktop", "android", "ios"];
  if (/^scripts\/(desktop-sidecars|build-tmux-sidecar)\.sh$/.test(path)) return ["desktop"];
  if (/^crates\/(secure|ui-updates)\//.test(path)) return all;
  const shell = /^packages\/desktop\/(.*)$/.exec(path)?.[1];
  if (shell === undefined) return [];
  if (/^android-[^/]+\//.test(shell)) return ["android"];
  if (/^ios-tabbar\//.test(shell)) return ["ios"];
  const tauri = /^src-tauri\/(.*)$/.exec(shell)?.[1];
  if (tauri === undefined) return all;
  if (/^gen\/android\//.test(tauri) || tauri === "tauri.android.conf.json" || /^icons\/android\//.test(tauri)) return ["android"];
  if (/^gen\/apple\//.test(tauri) || tauri === "tauri.ios.conf.json" || tauri === "Info.ios.plist" || /^icons\/ios\//.test(tauri)) return ["ios"];
  if (/^tauri\.(macos|windows|linux|sidecars\.[^/]+)\.conf\.json$/.test(tauri) || /^(dmg|windows|icons)\//.test(tauri)) return ["desktop"];
  return all;
}

/** The changed paths a desktop release would carry. */
export const desktopReleasePaths = (paths) => paths.filter((path) => appsOf(path).includes("desktop"));

/** The changed paths a mobile release would carry. */
export const mobileReleasePaths = (paths) => paths.filter((path) => appsOf(path).some((app) => app !== "desktop"));

function listed(paths) {
  const shown = paths.slice(0, 20).map((path) => `- \`${path}\``);
  if (paths.length > shown.length) shown.push(`- … and ${paths.length - shown.length} more`);
  return shown;
}

/** The job-summary note for a change that needs a desktop or a mobile
 * release, or null. */
export function releaseHint(paths) {
  const desktop = desktopReleasePaths(paths);
  const mobile = mobileReleasePaths(paths);
  if (!desktop.length && !mobile.length) return null;
  const lines = [];
  if (desktop.length) {
    lines.push(
      "### 合并后需要发桌面版 / Needs a desktop release after merge",
      "",
      "This change touches the desktop app, which installed apps only get from a `desktop-vX.Y.Z` release. Over-the-air Web UI updates and Hub releases do not carry it. See docs/releasing.md.",
      "",
      ...listed(desktop),
      "",
    );
  }
  if (mobile.length) {
    lines.push(
      "### 合并后需要发手机版 / Needs a mobile release after merge",
      "",
      "This change touches the Android or iOS app, which installed apps only get from a `mobile-vX.Y.Z` release. Over-the-air Web UI updates and Hub releases do not carry it. See docs/releasing.md.",
      "",
      ...listed(mobile),
      "",
    );
  }
  if ([...desktop, ...mobile].every((path) => path === "packages/desktop/src-tauri/Cargo.lock")) {
    lines.push(
      "Only the shell's Cargo.lock changed: if that is just the workspace version of `offdesk-secure` after a Hub version bump, no app release is needed.",
      "",
    );
  }
  return lines.join("\n");
}

// ── command line ─────────────────────────────────────────────────────

function release(tag) {
  const parsed = parseTag(tag);
  if (!parsed) throw new Error(`'${tag}' is not a vX.Y.Z (Hub), desktop-vX.Y.Z or mobile-vX.Y.Z release tag`);
  const retired = retiredProblem(parsed);
  if (retired) throw new Error(retired);
  return parsed;
}

const readIf = (file) => (existsSync(file) ? readFileSync(file, "utf8") : "");

function main([command, ...args]) {
  if (command === "prepare") {
    const r = release(args[0]);
    const problems = versionProblems(r, {
      cargoToml: readIf("Cargo.toml"),
      tauriConf: readIf(TAURI_CONF),
      tauriAndroidConf: readIf(TAURI_ANDROID_CONF),
      tauriIosConf: readIf(TAURI_IOS_CONF),
    });
    for (const { file, message } of problems) console.error(`::error file=${file}::${message}`);
    if (problems.length) return 1;
    console.log(`line=${r.line}\nversion=${r.version}\nname=${releaseName(r)}`);
    return 0;
  }
  if (command === "check-order") {
    const r = release(args[0]);
    const problem = orderProblem(r, JSON.parse(readFileSync(args[1], "utf8")));
    if (problem) {
      console.error(`::error::${problem}`);
      return 1;
    }
    console.log(`${r.tag} is above ${newestPublished(r.line, JSON.parse(readFileSync(args[1], "utf8"))) ?? "nothing published yet"}`);
    return 0;
  }
  if (command === "notes") {
    const r = release(args[0]);
    const files = existsSync("docs/releases") ? readdirSync("docs/releases") : [];
    const doc = notesDoc(r, files);
    process.stdout.write(releaseNotes(r, { doc: doc && `docs/releases/${doc}`, repo: process.env.GITHUB_REPOSITORY || undefined }));
    return 0;
  }
  if (command === "check-assets" || command === "check-manifest") {
    const r = release(args[0]);
    const assets = JSON.parse(readFileSync(args[1], "utf8"));
    const names = assets.map((asset) => asset.name);
    const manifest = args[2] && existsSync(args[2]) ? readFileSync(args[2], "utf8") : null;
    const problems = [];
    if (command === "check-assets") {
      console.log(names.join("\n"));
      let latest = null;
      if (r.line === DESKTOP && manifest) {
        try {
          latest = JSON.parse(manifest);
        } catch {
          // Reported as unreadable.
        }
      }
      problems.push(...assetProblems(r, names, latest, process.env.GITHUB_REPOSITORY || undefined));
    } else if (r.line !== HUB) {
      throw new Error("check-manifest is for a Hub release's offdesk-binaries.json");
    }
    if (r.line === HUB) {
      if (manifest === null) problems.push(`${r.tag} has no readable ${HUB_MANIFEST}`);
      else problems.push(...binaryManifestProblems(r, assets, manifest, process.env.OFFDESK_RELEASE_PUBLIC_KEY));
    }
    for (const problem of problems) console.error(`::error::${problem}`);
    if (!problems.length && r.line === HUB) console.log(`${HUB_MANIFEST}: signed, ${r.version}, every binary's size and SHA-256 match`);
    return problems.length ? 1 : 0;
  }
  if (command === "release-hint") {
    const hint = releaseHint(args);
    if (hint) process.stdout.write(hint);
    return 0;
  }
  console.error("Usage: node scripts/release-line.mjs prepare|check-order|notes|check-assets|check-manifest|release-hint …");
  return 2;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    process.exitCode = main(process.argv.slice(2));
  } catch (error) {
    console.error(`::error::${error.message}`);
    process.exitCode = 1;
  }
}
