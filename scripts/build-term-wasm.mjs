#!/usr/bin/env node
// Compiles crates/term-wasm to wasm32-unknown-unknown and copies the resulting
// .wasm artifact into packages/app/public/term-wasm/ so Expo Web / Hub / CI
// serve it without needing a Rust toolchain in Node-only build stages.
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(here, "..");
const outDir = path.join(repoRoot, "packages", "app", "public", "term-wasm");
const outFile = path.join(outDir, "offdesk_term_wasm.wasm");
const srcFile = path.join(
  repoRoot,
  "target",
  "wasm32-unknown-unknown",
  "release",
  "offdesk_term_wasm.wasm",
);

execFileSync(
  "cargo",
  ["build", "--release", "--target", "wasm32-unknown-unknown", "-p", "offdesk-term-wasm"],
  { cwd: repoRoot, stdio: "inherit" },
);

fs.mkdirSync(outDir, { recursive: true });
fs.copyFileSync(srcFile, outFile);
const sizeKb = (fs.statSync(outFile).size / 1024).toFixed(1);
console.log(`Built ${path.relative(repoRoot, outFile)} (${sizeKb} KB)`);
