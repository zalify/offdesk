import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createHash, generateKeyPairSync, verify } from "node:crypto";
import { binaryManifest } from "./manifest.mjs";

function release() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "offdesk-binaries-"));
  for (const name of ["offdesk", "offdesk-hub", "offdesk-node"]) {
    for (const target of ["darwin-arm64", "darwin-x64", "linux-arm64", "linux-x64"]) {
      fs.writeFileSync(path.join(dir, `${name}-${target}`), `${name} ${target}`);
    }
    fs.writeFileSync(path.join(dir, `${name}-windows-x64.exe`), `${name} windows-x64`);
  }
  fs.writeFileSync(path.join(dir, "Offdesk.Dev_0.57.0_x64-setup.exe"), "the desktop installer");
  fs.writeFileSync(path.join(dir, "Offdesk_universal.app.tar.gz"), "not a binary");
  return dir;
}

test("signs the hash and size of every binary, for that release only", () => {
  const dir = release();
  const { privateKey, publicKey } = generateKeyPairSync("ed25519");
  const envelope = binaryManifest({ version: "0.57.0", directory: dir, privateKey: privateKey.export({ type: "pkcs8", format: "pem" }) });
  assert(verify(null, Buffer.from(envelope.payload), publicKey, Buffer.from(envelope.signature, "base64")));
  const payload = JSON.parse(envelope.payload);
  assert.equal(payload.format, 1);
  assert.equal(payload.version, "0.57.0");
  assert.equal(Object.keys(payload.assets).length, 15);
  assert.equal(payload.assets["Offdesk.Dev_0.57.0_x64-setup.exe"], undefined);
  assert.equal(payload.assets["Offdesk_universal.app.tar.gz"], undefined);
  const bytes = fs.readFileSync(path.join(dir, "offdesk-hub-darwin-arm64"));
  assert.deepEqual(payload.assets["offdesk-hub-darwin-arm64"], { sha256: createHash("sha256").update(bytes).digest("hex"), size: bytes.length });
});

test("refuses a release missing a hub or node binary, or a non-release version", () => {
  const dir = release();
  const { privateKey } = generateKeyPairSync("ed25519");
  const pem = privateKey.export({ type: "pkcs8", format: "pem" });
  assert.throws(() => binaryManifest({ version: "latest", directory: dir, privateKey: pem }), /Not a release version/);
  fs.rmSync(path.join(dir, "offdesk-node-linux-x64"));
  assert.throws(() => binaryManifest({ version: "0.57.0", directory: dir, privateKey: pem }), /offdesk-node-linux-x64/);
});
