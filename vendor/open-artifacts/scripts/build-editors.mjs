#!/usr/bin/env node
/**
 * Builds the vendored Open Artifacts editors, board runtime (`support.js`),
 * WASM assets (`sheets.wasm`), and the Offdesk browser engine bridge
 * (`offdesk-bridge.mjs`) into `vendor/open-artifacts/dist/server/`.
 *
 * Usage: node scripts/build-editors.mjs [--only support|editors|bridge]
 */

import { build as esbuild } from 'esbuild';
import { execFileSync } from 'node:child_process';
import { cp, mkdir, readdir, rm } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const OUT = join(ROOT, 'dist/server');
const VITE_BIN = join(ROOT, 'node_modules/vite/bin/vite.js');

const EDITORS = {
  design: 'packages/design-editor',
  'design-system': 'packages/design-system-editor',
  whiteboard: 'packages/whiteboard-editor',
  data: 'packages/data-editor',
  slides: 'packages/slides-editor',
  sheets: 'packages/sheets-editor',
  docs: 'packages/docs-editor',
  motion: 'packages/motion-editor',
};

const only = (() => {
  const index = process.argv.indexOf('--only');
  return index > 0 ? process.argv[index + 1] : null;
})();
const wants = (part) => !only || only === part;

function runVite(config) {
  execFileSync(process.execPath, [VITE_BIN, 'build', '--config', config, '--logLevel', 'warn'], {
    cwd: ROOT,
    stdio: 'inherit',
  });
}

async function buildSupport() {
  const t0 = performance.now();
  await esbuild({
    entryPoints: [join(ROOT, 'packages/dc/src/runtime/index.ts')],
    outfile: join(OUT, 'support.js'),
    bundle: true,
    format: 'iife',
    platform: 'browser',
    target: 'es2022',
    jsx: 'automatic',
    minify: true,
    legalComments: 'none',
    define: { 'process.env.NODE_ENV': '"production"' },
    logLevel: 'warning',
  });
  console.log(`built support.js in ${((performance.now() - t0) / 1000).toFixed(1)}s`);
}

async function buildBridge() {
  const t0 = performance.now();
  await esbuild({
    entryPoints: [join(ROOT, 'offdesk-bridge/src/index.ts')],
    outfile: join(OUT, 'offdesk-bridge.mjs'),
    bundle: true,
    format: 'esm',
    platform: 'browser',
    target: 'es2022',
    minify: true,
    legalComments: 'none',
    define: { 'process.env.NODE_ENV': '"production"' },
    logLevel: 'warning',
  });
  await cp(
    join(ROOT, 'packages/wasm-sheets/generated/open_artifacts_sheets_bg.wasm'),
    join(OUT, 'sheets.wasm'),
  );
  console.log(`built offdesk-bridge.mjs + sheets.wasm in ${((performance.now() - t0) / 1000).toFixed(1)}s`);
}

async function buildEditors() {
  const t0 = performance.now();
  const editorsOut = join(OUT, 'editors');
  if (existsSync(editorsOut)) {
    const known = new Set(Object.keys(EDITORS));
    for (const name of await readdir(editorsOut)) {
      if (!known.has(name)) await rm(join(editorsOut, name), { recursive: true, force: true });
    }
  }
  for (const [type, folder] of Object.entries(EDITORS)) {
    const config = join(ROOT, folder, 'vite.config.ts');
    if (!existsSync(join(ROOT, folder, 'index.html'))) {
      throw new Error(`editor ${type}: ${folder} has no index.html`);
    }
    runVite(config);
    const built = join(editorsOut, type, 'index.html');
    if (!existsSync(built)) {
      throw new Error(`editor ${type}: Vite build did not produce ${built}`);
    }
  }
  console.log(`built all ${Object.keys(EDITORS).length} editors in ${((performance.now() - t0) / 1000).toFixed(1)}s`);
}

async function copyGuides() {
  const t0 = performance.now();
  const srcRoot = join(ROOT, 'artifact-types');
  const outRoot = join(OUT, 'guides');
  if (!existsSync(srcRoot)) return;
  await rm(outRoot, { recursive: true, force: true });
  await mkdir(outRoot, { recursive: true });
  const allowedRefExts = new Set(['.md', '.json', '.ts']);
  for (const typeName of await readdir(srcRoot)) {
    const typeSrc = join(srcRoot, typeName);
    const skillSrc = join(typeSrc, 'SKILL.md');
    if (!existsSync(skillSrc)) continue;
    const typeOut = join(outRoot, typeName);
    await mkdir(typeOut, { recursive: true });
    await cp(skillSrc, join(typeOut, 'SKILL.md'));
    const refSrc = join(typeSrc, 'reference');
    if (existsSync(refSrc)) {
      const refOut = join(typeOut, 'reference');
      await mkdir(refOut, { recursive: true });
      for (const fileName of await readdir(refSrc)) {
        const ext = fileName.slice(fileName.lastIndexOf('.')).toLowerCase();
        if (!allowedRefExts.has(ext)) continue;
        await cp(join(refSrc, fileName), join(refOut, fileName));
      }
    }
  }
  console.log(`copied authoring guides in ${((performance.now() - t0) / 1000).toFixed(1)}s`);
}

await mkdir(OUT, { recursive: true });
if (wants('support')) await buildSupport();
if (wants('bridge')) await buildBridge();
if (wants('editors')) await buildEditors();
if (wants('guides')) await copyGuides();
