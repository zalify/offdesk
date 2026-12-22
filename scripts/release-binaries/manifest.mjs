#!/usr/bin/env node
// Sign what a release's hub, node and CLI binaries are, for the binary OTA.
//
// A desktop app's Hub updates its own binaries (crates/hub/src/managed_update.rs)
// and downloads them from offdesk.dev first. This manifest is what makes that
// safe: the SHA-256 and size of every `offdesk*-<os>-<arch>` binary, signed
// with Ed25519, so a mirror (or anything between it and the Hub) can't hand
// over other bytes. The Hub checks the signature with the Web UI release key
// built into it, and that the manifest names the release it asked for.
//
//   payload   {"format":1,"version":"0.57.0","assets":{"offdesk-hub-darwin-arm64":{"sha256":"…","size":…},…}}
//   envelope  {"payload":"<that JSON as a string>","signature":"<base64 Ed25519 over the payload>"}
//
// Usage, after build.yml has uploaded every binary of vX.Y.Z:
//   gh release download vX.Y.Z --pattern 'offdesk*-darwin-*' --pattern 'offdesk*-linux-*' --dir bin
//   OFFDESK_RELEASE_SIGNING_KEY=<PEM> node scripts/release-binaries/manifest.mjs X.Y.Z bin > offdesk-binaries.json
//   gh release upload vX.Y.Z offdesk-binaries.json --clobber
// OFFDESK_UI_SIGNING_KEY is used when OFFDESK_RELEASE_SIGNING_KEY is unset.

import { createHash, createPrivateKey, sign } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";

export const BINARY = /^offdesk(-hub|-node)?-(?:(darwin|linux)-(arm64|x64)|windows-x64\.exe)$/;
/** The binaries the Hub installs; a manifest without them is no use to it. */
const REQUIRED = ["offdesk-hub", "offdesk-node"].flatMap((name) => [
  ...["darwin-arm64", "darwin-x64", "linux-arm64", "linux-x64"].map((target) => `${name}-${target}`),
  `${name}-windows-x64.exe`,
]);

export function binaryManifest({ version, directory, privateKey }) {
  if (!/^\d+\.\d+\.\d+$/.test(version)) throw new Error(`Not a release version: ${version}`);
  const assets = {};
  for (const name of fs.readdirSync(directory).sort()) {
    if (!BINARY.test(name)) continue;
    const bytes = fs.readFileSync(path.join(directory, name));
    assets[name] = { sha256: createHash("sha256").update(bytes).digest("hex"), size: bytes.length };
  }
  const missing = REQUIRED.filter((name) => !assets[name]);
  if (missing.length) throw new Error(`Missing binaries: ${missing.join(", ")}`);
  const key = createPrivateKey(privateKey);
  if (key.asymmetricKeyType !== "ed25519") throw new Error("Expected an Ed25519 key");
  const payload = JSON.stringify({ format: 1, version, assets });
  return { payload, signature: sign(null, Buffer.from(payload), key).toString("base64") };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const [version, directory] = process.argv.slice(2);
  const privateKey = process.env.OFFDESK_RELEASE_SIGNING_KEY || process.env.OFFDESK_UI_SIGNING_KEY;
  if (!privateKey || !version || !directory) {
    throw new Error("Usage: OFFDESK_RELEASE_SIGNING_KEY=<PEM> node manifest.mjs <X.Y.Z> <directory of binaries>");
  }
  console.log(JSON.stringify(binaryManifest({ version: version.replace(/^v/, ""), directory, privateKey })));
}
