import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync, renameSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { execFileSync } from 'node:child_process';
import { changedPaths, diffRange, scopeFor, versionOnlyDiff, versionOnlyFiles } from './changed-scope.mjs';

test('website, its dependencies and accompanying docs use the site suite only', () => {
  assert.deepEqual(scopeFor(['site/src/pages/docs/mac.astro', 'site/worker.js', 'site/pnpm-lock.yaml', 'site/public/media/guide.webp', 'docs/testing/first-run.md', 'README.md']), {site:true,runtime:false,rust:false,frontend:false,android:false});
});
test('documentation alone needs no platform builds', () => {
  assert.deepEqual(scopeFor(['README.zh-CN.md','docs/setup-lan.md','LICENSE']), {site:false,runtime:false,rust:false,frontend:false,android:false});
});
test('runtime, toolchain, test infrastructure and unknown paths keep full coverage', () => {
  for (const path of ['packages/app/app/index.tsx','crates/hub/src/main.rs','Cargo.lock','pnpm-lock.yaml','package.json','e2e/Dockerfile.runner','scripts/build.sh','new-root-file.txt','.github/workflows/ci.yml','scripts/ci/changed-scope.mjs','site/public/install','site/install.test.mjs']) {
    assert.equal(scopeFor([path]).runtime,true,path);
  }
});
test('mixed changes run both suites and directory-like names do not bypass CI', () => {
  assert.deepEqual(scopeFor(['site/worker.js','crates/hub/src/main.rs']),{site:true,runtime:true,rust:true,frontend:false,android:false});
  assert.equal(scopeFor(['docs-helper.ts','README.md.sh','site-backend/main.rs']).runtime,true);
});
test('pure-frontend PRs skip rust and windows checks while running frontend checks', () => {
  for (const path of ['packages/app/components/TerminalWorkspace.web.tsx','packages/app/app/index.tsx','packages/shared/src/types.ts','package.json','pnpm-lock.yaml','pnpm-workspace.yaml','playwright.config.ts','tsconfig.json','vitest.config.ts','vendor/open-artifacts/src/index.ts']) {
    const scope = scopeFor([path], 'pull_request');
    assert.equal(scope.runtime, true, path);
    assert.equal(scope.frontend, true, path);
    assert.equal(scope.rust, false, path);
  }
  assert.deepEqual(
    scopeFor(['packages/app/components/TerminalWorkspace.web.tsx', 'docs/setup-lan.md'], 'pull_request'),
    { site: false, runtime: true, rust: false, frontend: true, android: false },
  );
});
test('pure-Rust PRs skip layout-guard while running rust and runtime checks', () => {
  for (const path of ['crates/hub/src/main.rs','crates/machine/src/pty.rs','Cargo.toml','Cargo.lock','packages/desktop/src-tauri/src/lib.rs','Dockerfile','Dockerfile.desktop','site/public/install','site/public/install.ps1','site/install.test.mjs']) {
    const scope = scopeFor([path], 'pull_request');
    assert.equal(scope.runtime, true, path);
    assert.equal(scope.rust, true, path);
    assert.equal(scope.frontend, false, path);
  }
  assert.deepEqual(
    scopeFor(['crates/hub/src/main.rs', 'README.md'], 'pull_request'),
    { site: false, runtime: true, rust: true, frontend: false, android: false },
  );
});
test('mixed, E2E, CI-routing and unclassified runtime PRs run both rust and frontend checks', () => {
  assert.deepEqual(
    scopeFor(['crates/hub/src/main.rs', 'packages/app/components/TerminalWorkspace.web.tsx'], 'pull_request'),
    { site: false, runtime: true, rust: true, frontend: true, android: false },
  );
  for (const path of ['e2e/tests/mobile-controls.spec.ts','.github/workflows/ci.yml','scripts/ci/changed-scope.mjs','scripts/build.sh','new-root-file.txt']) {
    const scope = scopeFor([path], 'pull_request');
    assert.equal(scope.runtime, true, path);
    assert.equal(scope.rust, true, path);
    assert.equal(scope.frontend, true, path);
  }
});
test('pull requests run the Android check only for what it depends on', () => {
  for (const path of ['packages/desktop/src-tauri/src/secure.rs','packages/desktop/android-updater/src/main/java/Updater.kt','packages/desktop/package.json','crates/secure/src/lib.rs','crates/ui-updates/src/lib.rs','Cargo.toml','pnpm-lock.yaml','package.json','scripts/android-startup-smoke.py','scripts/ci/changed-scope.mjs','.github/workflows/ci.yml','packages/app/app/login.tsx','packages/app/app/_layout.tsx','packages/app/components/HubPickerPanel.tsx','packages/app/lib/secureTransport.ts','packages/app/lib/uiUpdates.ts']) {
    assert.equal(scopeFor([path]).android,true,path);
  }
  for (const path of ['packages/app/components/TerminalWorkspace.web.tsx','packages/app/lib/terminalWorkspaceLayout.ts','crates/hub/src/main.rs','crates/machine/src/pty.rs','e2e/tests/mobile-controls.spec.ts','Cargo.lock','packages/app/app/loginHelpers.tsx']) {
    const scope=scopeFor([path]);
    assert.equal(scope.runtime,true,path);
    assert.equal(scope.android,false,path);
  }
});
test('desktop-only, iOS-only, Hub and docs changes skip the Android check on pull requests', () => {
  for (const path of ['packages/desktop/src-tauri/tauri.macos.conf.json','packages/desktop/src-tauri/tauri.sidecars.linux.conf.json','packages/desktop/src-tauri/dmg/background.png','packages/desktop/src-tauri/windows/installer.nsi','packages/desktop/src-tauri/icons/icon.icns','scripts/desktop-sidecars.sh','scripts/build-tmux-sidecar.sh','packages/desktop/src-tauri/gen/apple/project.yml','packages/desktop/src-tauri/Info.ios.plist','packages/desktop/src-tauri/tauri.ios.conf.json','packages/desktop/ios-tabbar/src/lib.rs','crates/hub/src/versions.rs','Cargo.lock','.github/workflows/release-desktop.yml','.github/workflows/release-mobile.yml','scripts/release-line.mjs']) {
    assert.equal(scopeFor([path]).android,false,path);
  }
  assert.equal(scopeFor(['docs/releasing.md']).android,false);
  for (const path of ['packages/desktop/src-tauri/tauri.android.conf.json','packages/desktop/src-tauri/gen/android/app/build.gradle.kts','packages/desktop/android-keepalive/src/lib.rs','packages/desktop/src-tauri/icons/android/mipmap-hdpi/ic_launcher.png','packages/desktop/src-tauri/tauri.conf.json','packages/desktop/src-tauri/Cargo.lock']) {
    assert.equal(scopeFor([path]).android,true,path);
  }
});
test('a release preparation that only bumps versions skips the Android check', () => {
  const hubPrep = ['Cargo.toml','Cargo.lock','docs/releases/2026-12-22-hub-0.57.0.md'];
  assert.equal(scopeFor(hubPrep).android,true);
  assert.equal(scopeFor(hubPrep,'pull_request',['Cargo.toml']).android,false);
  const desktopPrep = ['packages/desktop/src-tauri/tauri.conf.json','packages/desktop/src-tauri/Cargo.lock','docs/releases/2026-12-22-desktop-0.57.2.md'];
  assert.equal(scopeFor(desktopPrep,'pull_request',['packages/desktop/src-tauri/tauri.conf.json','packages/desktop/src-tauri/Cargo.lock']).android,false);
  // A mobile preparation bumps the Android override: that always runs it.
  assert.equal(scopeFor(['packages/desktop/src-tauri/tauri.android.conf.json','packages/desktop/src-tauri/tauri.ios.conf.json']).android,true);
  // On pushes the runtime suite still decides.
  assert.equal(scopeFor(hubPrep,'push',['Cargo.toml']).android,true);
});
test('a version-only diff is told apart from any other change', () => {
  assert.equal(versionOnlyDiff('diff --git a/Cargo.toml b/Cargo.toml\n--- a/Cargo.toml\n+++ b/Cargo.toml\n@@ -12 +12 @@\n-version = "0.56.7"\n+version = "0.57.0"\n'),true);
  assert.equal(versionOnlyDiff('--- a/tauri.conf.json\n+++ b/tauri.conf.json\n@@ -3 +3 @@\n-  "version": "0.57.1",\n+  "version": "0.57.2",\n'),true);
  assert.equal(versionOnlyDiff('--- a/Cargo.toml\n+++ b/Cargo.toml\n@@ -12 +12,2 @@\n-version = "0.56.7"\n+version = "0.57.0"\n+tokio = "1"\n'),false);
  assert.equal(versionOnlyDiff('--- a/Cargo.lock\n+++ b/Cargo.lock\n@@ -5 +5,2 @@\n-version = "1.0.1"\n+version = "1.0.2"\n-checksum = "aa"\n+checksum = "bb"\n'),false);
  assert.equal(versionOnlyDiff(''),false);
});
test('pushes and other events run all runtime scopes with the runtime suite', () => {
  assert.deepEqual(scopeFor(['packages/app/components/TerminalWorkspace.web.tsx'],'push'),{site:false,runtime:true,rust:true,frontend:true,android:true});
  assert.deepEqual(scopeFor(['crates/hub/src/main.rs'],'push'),{site:false,runtime:true,rust:true,frontend:true,android:true});
  assert.deepEqual(scopeFor(['docs/setup-lan.md'],'push'),{site:false,runtime:false,rust:false,frontend:false,android:false});
});
test('the release mirror script runs the site checks, which test it, and full CI', () => {
  assert.deepEqual(scopeFor(['scripts/mirror-release.mjs']), {site:true,runtime:true,rust:true,frontend:true,android:false});
});
test('site deployment workflow runs site validation', () => {
  assert.deepEqual(scopeFor(['.github/workflows/site.yml']), {site:true,runtime:false,rust:false,frontend:false,android:false});
});
test('new branch and unknown event request full validation; malformed revisions fail', () => {
  assert.equal(changedPaths({before:'0'.repeat(40)},'push'),null);
  assert.equal(changedPaths({},'workflow_dispatch'),null);
  assert.throws(()=>changedPaths({},'pull_request'),/invalid diff revision/);
});
function repository(t) {
  const dir=mkdtempSync(join(tmpdir(),'offdesk-ci-scope-'));
  t.after(()=>rmSync(dir,{recursive:true,force:true}));
  const git=(...args)=>execFileSync('git',args,{cwd:dir,encoding:'utf8'}).trim();
  git('init','-q');git('config','user.email','ci-test@example.invalid');git('config','user.name','CI Test');
  const write=(path,text)=>{mkdirSync(dirname(join(dir,path)),{recursive:true});writeFileSync(join(dir,path),text)};
  const commit=()=>{git('add','.');git('commit','-qm','fixture');return git('rev-parse','HEAD')};
  return {dir,git,write,commit};
}
test('a runtime file renamed into docs still runs the runtime suite', t => {
  const r=repository(t);r.write('runtime.rs','code\n');const base=r.commit();
  mkdirSync(join(r.dir,'docs'));renameSync(join(r.dir,'runtime.rs'),join(r.dir,'docs','example.md'));
  const head=r.commit();const paths=changedPaths({before:base,after:head},'push',r.dir);
  assert.deepEqual(new Set(paths),new Set(['runtime.rs','docs/example.md']));
  assert.equal(scopeFor(paths).runtime,true);
});
test('PR diff excludes unrelated base-branch changes and preserves unusual filenames', t => {
  const r=repository(t);r.write('README.md','base');const fork=r.commit();
  r.write('crates/hub/new.rs','base branch change');const base=r.commit();
  r.git('checkout','-qb','docs-pr',fork);r.write('site/public/with space\nand newline.txt','asset');const head=r.commit();
  const paths=changedPaths({pull_request:{base:{sha:base},head:{sha:head}}},'pull_request',r.dir);
  assert.deepEqual(paths,['site/public/with space\nand newline.txt']);
  assert.deepEqual(scopeFor(paths),{site:true,runtime:false,rust:false,frontend:false,android:false});
});
test('version-only files are read off the real diff', t => {
  const r=repository(t);
  r.write('Cargo.toml','[workspace.package]\nversion = "0.56.7"\n\n[workspace.dependencies]\nserde = "1"\n');
  r.write('packages/desktop/src-tauri/tauri.conf.json','{\n  "productName": "Offdesk",\n  "version": "0.57.1",\n  "identifier": "dev.offdesk"\n}\n');
  const base=r.commit();
  r.write('Cargo.toml','[workspace.package]\nversion = "0.57.0"\n\n[workspace.dependencies]\nserde = "1"\n');
  r.write('packages/desktop/src-tauri/tauri.conf.json','{\n  "productName": "Offdesk",\n  "version": "0.57.2",\n  "identifier": "dev.offdesk.app"\n}\n');
  const head=r.commit();
  const range=diffRange({before:base,after:head},'push',r.dir);
  const paths=changedPaths({before:base,after:head},'push',r.dir);
  assert.deepEqual(versionOnlyFiles(range,paths,r.dir),['Cargo.toml']);
});
test('missing git revision fails rather than reporting a safe empty change', t => {
  const r=repository(t);r.write('README.md','base');const head=r.commit();
  assert.throws(()=>changedPaths({before:'1'.repeat(40),after:head},'push',r.dir));
});
