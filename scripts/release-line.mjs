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
// Every line is versioned by its release date in Beijing time (Asia/Shanghai):
// YYYY.MMDD.N, N the line's how-manieth release that day from 0, with the
// month and day as one number without a leading zero (semver allows none):
// 21 December 2026 → 2026.1221.0, 5 January 2027 → 2027.105.0. Plain semver
// order then follows the dates, and every date version is above the 0.x
// versions released before (Hub up to 0.56.x, apps up to 0.57.1), so every
// installed updater takes it. The lines still move on their own:
// v2026.1221.0, desktop-v2026.1221.1 and mobile-v2026.1222.0 can all be
// current. Where a platform cannot take such a version it gets one derived
// from the date (androidVersionCode, msiVersion).
//
// shell-vX.Y.Z (desktop, Android and iOS in one release, 0.57.0 to 0.57.1) is
// retired: its releases still count when ordering the desktop and mobile
// lines, but a new one is refused.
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
//   node scripts/release-line.mjs next-version <hub|desktop|mobile>
//        the line's next version: today's date in Beijing, N one above the
//        line's tags of today (read with `git ls-remote --tags origin`)
//   node scripts/release-line.mjs bump <hub|desktop|mobile> [<version>]
//        writes that version (default: next-version) into the line's version
//        files, with the Android version code and the MSI version beside it
//   node scripts/release-line.mjs android-version-code <version>
//        the Android version code of a date version (nothing for an older one)

import { createPublicKey, verify } from "node:crypto";
import { execFileSync } from "node:child_process";
import { existsSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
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

// ── date versions ────────────────────────────────────────────────────

export const RELEASE_TIME_ZONE = "Asia/Shanghai";
/** How many releases a line can make in a day: N is two digits in the
 * Android version code and the MSI version. */
export const MAX_RELEASES_PER_DAY = 100;

/** The calendar day in Beijing at `now`. */
export function releaseDay(now = new Date()) {
  const parts = Object.fromEntries(
    new Intl.DateTimeFormat("en-CA", { timeZone: RELEASE_TIME_ZONE, year: "numeric", month: "numeric", day: "numeric" })
      .formatToParts(now)
      .filter((part) => part.type !== "literal")
      .map((part) => [part.type, Number(part.value)]),
  );
  return { year: parts.year, month: parts.month, day: parts.day };
}

/** `{ year: 2026, month: 12, day: 21 }, 0` → `2026.1221.0`. */
export const dateVersion = ({ year, month, day }, n) => `${year}.${month * 100 + day}.${n}`;

/** The date and N of a date version, or null for anything else (a 0.x
 * version, a day that does not exist, N past 99). */
export function parseDateVersion(version) {
  const match = /^(\d{4})\.([1-9]\d{2,3})\.(\d{1,2})$/.exec(version ?? "");
  if (!match) return null;
  const [year, monthDay, n] = match.slice(1).map(Number);
  const month = Math.floor(monthDay / 100);
  const day = monthDay % 100;
  if (year < 2026 || year > 2099 || month < 1 || month > 12 || day < 1) return null;
  if (day > new Date(Date.UTC(year, month, 0)).getUTCDate()) return null;
  return { year, month, day, n };
}

const pad2 = (n) => String(n).padStart(2, "0");

/** Android's version code for a date version: YYMMDDNN (2026.1221.0 →
 * 26122100), above every code released before (0.57.1 was 57001) and below
 * Android's 2100000000 until 2099. Null for an older version, whose code
 * Tauri derives as before. */
export function androidVersionCode(version) {
  const date = parseDateVersion(version);
  if (!date) return null;
  return Number(`${date.year % 100}${pad2(date.month)}${pad2(date.day)}${pad2(date.n)}`);
}

/** The Windows Installer's ProductVersion for a date version: YY.MM.DDNN
 * (2026.1221.0 → 26.12.2100). An MSI version's first two numbers stop at 255,
 * so 2026.1221.0 itself is refused; this one keeps the date order and is
 * above the 0.x versions before it. Null for an older version. */
export function msiVersion(version) {
  const date = parseDateVersion(version);
  if (!date) return null;
  return `${date.year % 100}.${date.month}.${date.day * 100 + date.n}`;
}

export const TAG_PREFIX = { hub: "v", desktop: "desktop-v", mobile: "mobile-v" };

/** The line's next version on `day`: N one above the highest of that day's
 * tags of this line, or 0. Other lines' tags and older versions don't count. */
export function nextVersion(line, tags, day = releaseDay()) {
  const prefix = TAG_PREFIX[line];
  if (!prefix) throw new Error(`'${line}' is not a release line (hub, desktop or mobile)`);
  let n = 0;
  for (const tag of tags) {
    const parsed = parseTag(tag);
    if (parsed?.line !== line) continue;
    const date = parseDateVersion(parsed.version);
    if (date && date.year === day.year && date.month === day.month && date.day === day.day) n = Math.max(n, date.n + 1);
  }
  if (n >= MAX_RELEASES_PER_DAY) throw new Error(`${line} has made ${n} releases today; N stops at ${MAX_RELEASES_PER_DAY - 1}`);
  return dateVersion(day, n);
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
export const TAURI_WINDOWS_CONF = "packages/desktop/src-tauri/tauri.windows.conf.json";

function json(text) {
  try {
    return JSON.parse(text);
  } catch {
    return null; // Reported as a mismatch.
  }
}
const jsonVersion = (text) => json(text)?.version ?? null;

/** Why the tag does not match its line's version files, or [] when it does.
 * Each line checks its own files only: the others move on their own. The
 * version must be a date version, and where a platform needs one derived
 * from it, that must be written beside it: the MSI version in
 * tauri.windows.conf.json, the Android version code in
 * tauri.android.conf.json. The phone apps take their version from the
 * Android and iOS overrides, which Tauri merges over tauri.conf.json for
 * those builds; both must say it. `bump` writes all of them. */
export function versionProblems(release, { cargoToml, tauriConf, tauriAndroidConf, tauriIosConf, tauriWindowsConf }) {
  const v = release.version;
  const need = (file, found, what = "version") =>
    found === v ? [] : [{ file, message: `${what} is ${found}; the tag ${release.tag} needs ${v}` }];
  const files = { [HUB]: "Cargo.toml", [DESKTOP]: TAURI_CONF, [MOBILE]: TAURI_ANDROID_CONF };
  if (!files[release.line]) return [{ file: TAURI_CONF, message: retiredProblem(release) }];
  const problems = [];
  if (!parseDateVersion(v)) {
    problems.push({
      file: files[release.line],
      message: `${v} is not a date version (YYYY.MMDD.N, e.g. 2026.1221.0); get the next one with \`node scripts/release-line.mjs next-version ${release.line}\` (docs/releasing.md)`,
    });
  }
  if (release.line === HUB) {
    problems.push(...need("Cargo.toml", cargoWorkspaceVersion(cargoToml), "[workspace.package] version"));
  } else if (release.line === DESKTOP) {
    problems.push(...need(TAURI_CONF, jsonVersion(tauriConf)));
    const msi = msiVersion(v);
    const found = json(tauriWindowsConf)?.bundle?.windows?.wix?.version ?? null;
    if (msi && found !== msi) {
      problems.push({ file: TAURI_WINDOWS_CONF, message: `bundle.windows.wix.version is ${found}; ${v} needs ${msi}` });
    }
  } else {
    problems.push(...need(TAURI_ANDROID_CONF, jsonVersion(tauriAndroidConf)), ...need(TAURI_IOS_CONF, jsonVersion(tauriIosConf)));
    const code = androidVersionCode(v);
    const found = json(tauriAndroidConf)?.bundle?.android?.versionCode ?? null;
    if (code && found !== code) {
      problems.push({ file: TAURI_ANDROID_CONF, message: `bundle.android.versionCode is ${found}; ${v} needs ${code}` });
    }
  }
  return problems;
}

/** The files `bump` writes for a line and version, as [path, new text]
 * given the current texts. Only the version (and its derived numbers)
 * change; the rest of each file stays as it is. */
export function bumpedFiles(line, version, { cargoToml, tauriConf, tauriAndroidConf, tauriIosConf }) {
  const date = parseDateVersion(version);
  if (!date) throw new Error(`${version} is not a date version (YYYY.MMDD.N)`);
  const setJsonVersion = (text, file) => {
    const next = text.replace(/^(  "version": )"[^"]*"/m, `$1"${version}"`);
    if (next === text && jsonVersion(text) !== version) throw new Error(`${file} has no top-level "version" line to set`);
    return next;
  };
  if (line === HUB) {
    let inside = false;
    let done = false;
    const lines = cargoToml.split("\n").map((raw) => {
      const trimmed = raw.trim();
      if (trimmed.startsWith("[")) inside = trimmed === "[workspace.package]";
      if (inside && !done && /^version\s*=/.test(trimmed)) {
        done = true;
        return raw.replace(/"[^"]*"/, `"${version}"`);
      }
      return raw;
    });
    if (!done) throw new Error("Cargo.toml has no [workspace.package] version");
    return [["Cargo.toml", lines.join("\n")]];
  }
  if (line === DESKTOP) {
    const windows = { $schema: "https://schema.tauri.app/config/2", bundle: { windows: { wix: { version: msiVersion(version) } } } };
    return [
      [TAURI_CONF, setJsonVersion(tauriConf, TAURI_CONF)],
      [TAURI_WINDOWS_CONF, `${JSON.stringify(windows, null, 2)}\n`],
    ];
  }
  if (line === MOBILE) {
    const android = JSON.parse(tauriAndroidConf);
    android.version = version;
    android.bundle = { ...android.bundle, android: { ...android.bundle?.android, versionCode: androidVersionCode(version) } };
    return [
      [TAURI_ANDROID_CONF, `${JSON.stringify(android, null, 2)}\n`],
      [TAURI_IOS_CONF, setJsonVersion(tauriIosConf, TAURI_IOS_CONF)],
    ];
  }
  throw new Error(`'${line}' is not a release line (hub, desktop or mobile)`);
}

export const HUB_PLATFORMS = ["linux-x64", "linux-arm64", "darwin-x64", "darwin-arm64", "windows-x64"];
export const HUB_BINARIES = ["offdesk", "offdesk-node", "offdesk-hub"];
/** The signed SHA-256 and size of every binary of a Hub release
 * (scripts/release-binaries/manifest.mjs), which the Hub checks its own
 * updates against. */
export const HUB_MANIFEST = "offdesk-binaries.json";
/** `offdesk-node-linux-x64`, `offdesk-node-windows-x64.exe` (crates/protocol/src/release.rs). */
export const hubAssetName = (binary, platform) => `${binary}-${platform}${platform.startsWith("windows-") ? ".exe" : ""}`;
export const hubBinaryNames = () => HUB_BINARIES.flatMap((binary) => HUB_PLATFORMS.map((platform) => hubAssetName(binary, platform)));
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
      "| Hub, node and CLI — Windows 10 1809+ / 11, x64 (arm64 runs it too) | `offdesk-windows-x64.exe`, `offdesk-node-windows-x64.exe`, `offdesk-hub-windows-x64.exe` |",
      "| Signed SHA-256 and size of every binary, which the Hub checks its own updates against | `offdesk-binaries.json` |",
      "",
      "The macOS binaries are signed with the Developer ID and notarized.",
      "",
      "Install or update the Hub, node and CLI:",
      "",
      "```sh",
      "curl -fsSL https://offdesk.so/install | sh",
      "```",
      "",
      "On Windows, in PowerShell:",
      "",
      "```powershell",
      "irm https://offdesk.so/install.ps1 | iex",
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
      "Download: https://offdesk.so/mac · https://offdesk.so/windows · https://offdesk.so/linux",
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
      `Download: https://offdesk.so/apk. Android apps up to 0.57.x find this update through its copy, \`app-v${v}\`.`,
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

const versionFiles = () => ({
  cargoToml: readIf("Cargo.toml"),
  tauriConf: readIf(TAURI_CONF),
  tauriAndroidConf: readIf(TAURI_ANDROID_CONF),
  tauriIosConf: readIf(TAURI_IOS_CONF),
  tauriWindowsConf: readIf(TAURI_WINDOWS_CONF),
});

/** The repository's release tags: origin's, so a tag someone else pushed
 * today counts; the local ones when origin cannot be reached. OFFDESK_TAGS
 * (one per line) stands in for both, for the tests. */
function releaseTags() {
  if (process.env.OFFDESK_TAGS !== undefined) return process.env.OFFDESK_TAGS.split("\n").filter(Boolean);
  try {
    return execFileSync("git", ["ls-remote", "--tags", "--refs", "origin"], { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] })
      .split("\n")
      .map((line) => line.split("refs/tags/")[1])
      .filter(Boolean);
  } catch {
    console.error("warning: could not list origin's tags; counting the local ones (run `git fetch --tags` first)");
    return execFileSync("git", ["tag", "--list"], { encoding: "utf8" }).split("\n").filter(Boolean);
  }
}

/** OFFDESK_RELEASE_NOW (an ISO time) stands in for the clock, for the tests. */
const now = () => (process.env.OFFDESK_RELEASE_NOW ? new Date(process.env.OFFDESK_RELEASE_NOW) : new Date());

function main([command, ...args]) {
  if (command === "prepare") {
    const r = release(args[0]);
    const problems = versionProblems(r, versionFiles());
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
  if (command === "next-version") {
    console.log(nextVersion(args[0], releaseTags(), releaseDay(now())));
    return 0;
  }
  if (command === "bump") {
    const [line, given] = args;
    const version = given ?? nextVersion(line, releaseTags(), releaseDay(now()));
    for (const [file, text] of bumpedFiles(line, version, versionFiles())) {
      writeFileSync(file, text);
      console.log(`${file}: ${version}`);
    }
    const tag = `${TAG_PREFIX[line]}${version}`;
    const lock = line === HUB ? "cargo update -w" : "(cd packages/desktop/src-tauri && cargo check)";
    console.log(`\nNext: ${lock}; add docs/releases/<YYYY-MM-DD>-${line}-${version}.md; open the PR; after merging, tag the merge commit ${tag}.`);
    return 0;
  }
  if (command === "android-version-code") {
    const code = androidVersionCode(args[0]);
    if (code) console.log(code);
    return 0;
  }
  console.error("Usage: node scripts/release-line.mjs prepare|check-order|notes|check-assets|check-manifest|release-hint|next-version|bump|android-version-code …");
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
