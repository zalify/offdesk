import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import worker, {
  DISCORD_INVITE,
  apkTarget, contentTypeFor, desktopTarget, isSafeSegment, newestAppRelease, newestDesktopRelease, parseRange,
} from "./worker.js";

const releases = [
  { tag_name: "v0.18.1", html_url: "https://github.com/zalify/offdesk/releases/tag/v0.18.1", assets: [] },
  {
    tag_name: "app-v0.4.2",
    html_url: "https://github.com/zalify/offdesk/releases/tag/app-v0.4.2",
    assets: [
      { name: "offdesk-0.4.2-arm64-v8a.apk", browser_download_url: "https://github.com/zalify/offdesk/releases/download/app-v0.4.2/offdesk-0.4.2-arm64-v8a.apk" },
      { name: "offdesk-0.4.2-universal.apk", browser_download_url: "https://github.com/zalify/offdesk/releases/download/app-v0.4.2/offdesk-0.4.2-universal.apk" },
    ],
  },
  { tag_name: "app-v0.4.10", draft: true, html_url: "draft", assets: [] },
  { tag_name: "desktop-v0.3.16", html_url: "desktop-old", assets: [] },
  {
    tag_name: "desktop-v0.5.0",
    html_url: "https://github.com/zalify/offdesk/releases/tag/desktop-v0.5.0",
    assets: [
      { name: "offdesk_0.5.0_universal.dmg", browser_download_url: "https://github.com/zalify/offdesk/releases/download/desktop-v0.5.0/offdesk_0.5.0_universal.dmg" },
      { name: "offdesk_0.5.0_x64_en-US.msi", browser_download_url: "https://github.com/zalify/offdesk/releases/download/desktop-v0.5.0/offdesk_0.5.0_x64_en-US.msi" },
      { name: "offdesk_0.5.0_amd64.AppImage", browser_download_url: "https://github.com/zalify/offdesk/releases/download/desktop-v0.5.0/offdesk_0.5.0_amd64.AppImage" },
    ],
  },
  { tag_name: "desktop-v0.5.1", draft: true, html_url: "draft", assets: [] },
  {
    tag_name: "app-v0.4.1",
    html_url: "https://github.com/zalify/offdesk/releases/tag/app-v0.4.1",
    assets: [{ name: "offdesk-0.4.1-arm64-v8a.apk", browser_download_url: "old" }],
  },
];

test("the newest app-v release wins, by version and not by listing order", () => {
  assert.equal(newestAppRelease(releases).tag_name, "app-v0.4.2");
});

test("drafts, prereleases and the hub's own releases are never the APK", () => {
  assert.equal(newestAppRelease([releases[0], releases[2], releases[3]]), null);
});

test("/apk is the arm64 file; /apk/universal the universal one; /apk/release the page", () => {
  assert.match(apkTarget(releases, "arm64-v8a"), /0\.4\.2-arm64-v8a\.apk$/);
  assert.match(apkTarget(releases, "universal"), /0\.4\.2-universal\.apk$/);
  assert.equal(apkTarget(releases, "release"), releases[1].html_url);
});

test("the newest desktop-v release wins, and a draft never does", () => {
  assert.equal(newestDesktopRelease(releases).tag_name, "desktop-v0.5.0");
});

test("/mac is the dmg, /windows the msi, /linux the AppImage, /desktop the page", () => {
  assert.match(desktopTarget(releases, "mac"), /0\.5\.0_universal\.dmg$/);
  assert.match(desktopTarget(releases, "windows"), /\.msi$/);
  assert.match(desktopTarget(releases, "linux"), /\.AppImage$/);
  assert.equal(desktopTarget(releases, "release"), releases[4].html_url);
});

test("after the split the apps come from shell-v, never from a Hub-only v release", () => {
  const dl = (tag, name) => ({ name, browser_download_url: `https://github.com/zalify/offdesk/releases/download/${tag}/${name}` });
  const split = [
    // The last release with every component, then a Hub-only one above it.
    { tag_name: "v0.56.1", html_url: "unified", assets: [dl("v0.56.1", "offdesk-0.56.1-arm64-v8a.apk"), dl("v0.56.1", "Offdesk_0.56.1_universal.dmg")] },
    { tag_name: "v0.60.0", html_url: "hub", assets: [dl("v0.60.0", "offdesk-hub-linux-x64")] },
    { tag_name: "app-v0.57.0", html_url: "copy", assets: [dl("app-v0.57.0", "offdesk-0.57.0-arm64-v8a.apk")] },
    { tag_name: "shell-v0.57.0", html_url: "shell", assets: [dl("shell-v0.57.0", "offdesk-0.57.0-arm64-v8a.apk"), dl("shell-v0.57.0", "Offdesk_0.57.0_universal.dmg")] },
    { tag_name: "shell-v0.58.0", draft: true, html_url: "draft", assets: [dl("shell-v0.58.0", "offdesk-0.58.0-arm64-v8a.apk")] },
  ];
  // The shell release wins over its own app-v copy at the same version.
  assert.equal(newestAppRelease(split).tag_name, "shell-v0.57.0");
  assert.equal(newestAppRelease([...split].reverse()).tag_name, "shell-v0.57.0");
  assert.equal(newestDesktopRelease(split).tag_name, "shell-v0.57.0");
  assert.match(apkTarget(split, "arm64-v8a"), /shell-v0\.57\.0\/offdesk-0\.57\.0-arm64-v8a\.apk$/);
  assert.match(desktopTarget(split, "mac"), /shell-v0\.57\.0\/Offdesk_0\.57\.0_universal\.dmg$/);
  // Before the first shell release, the last unified one still serves.
  assert.equal(newestAppRelease(split.slice(0, 2)).tag_name, "v0.56.1");
  assert.equal(newestDesktopRelease(split.slice(0, 2)).tag_name, "v0.56.1");
});

test("after the desktop and mobile lines split, each download follows its own line", () => {
  const dl = (tag, name) => ({ name, browser_download_url: `https://github.com/zalify/offdesk/releases/download/${tag}/${name}` });
  const lines = [
    { tag_name: "shell-v0.57.1", html_url: "shell", assets: [dl("shell-v0.57.1", "offdesk-0.57.1-arm64-v8a.apk"), dl("shell-v0.57.1", "Offdesk_0.57.1_universal.dmg")] },
    { tag_name: "app-v0.57.1", html_url: "copy-1", assets: [dl("app-v0.57.1", "offdesk-0.57.1-arm64-v8a.apk")] },
    { tag_name: "desktop-v0.57.4", html_url: "desktop", assets: [dl("desktop-v0.57.4", "Offdesk_0.57.4_universal.dmg"), dl("desktop-v0.57.4", "latest.json")] },
    { tag_name: "app-v0.57.2", html_url: "copy-2", assets: [dl("app-v0.57.2", "offdesk-0.57.2-arm64-v8a.apk")] },
    { tag_name: "mobile-v0.57.2", html_url: "mobile", assets: [dl("mobile-v0.57.2", "offdesk-0.57.2-arm64-v8a.apk"), dl("mobile-v0.57.2", "offdesk-0.57.2.ipa")] },
    { tag_name: "mobile-v0.57.3", draft: true, html_url: "draft", assets: [dl("mobile-v0.57.3", "offdesk-0.57.3-arm64-v8a.apk")] },
    // The old desktop-v releases, from before 0.23.0, sit far below.
    { tag_name: "desktop-v0.9.0", html_url: "old", assets: [dl("desktop-v0.9.0", "Offdesk_0.9.0_universal.dmg")] },
  ];
  assert.equal(newestDesktopRelease(lines).tag_name, "desktop-v0.57.4");
  assert.match(desktopTarget(lines, "mac"), /desktop-v0\.57\.4\/Offdesk_0\.57\.4_universal\.dmg$/);
  // The mobile release wins over its own app-v copy, whatever the order.
  assert.equal(newestAppRelease(lines).tag_name, "mobile-v0.57.2");
  assert.equal(newestAppRelease([...lines].reverse()).tag_name, "mobile-v0.57.2");
  assert.match(apkTarget(lines, "arm64-v8a"), /mobile-v0\.57\.2\/offdesk-0\.57\.2-arm64-v8a\.apk$/);
  // A desktop release alone never answers /apk, nor a mobile one /mac.
  assert.equal(newestAppRelease(lines.filter((r) => r.tag_name.startsWith("desktop-"))), null);
  assert.equal(newestDesktopRelease(lines.filter((r) => r.tag_name.startsWith("mobile-"))), null);
});

test("date versions follow the 0.x releases: /mac and /apk move to the first date release", () => {
  const dl = (tag, name) => ({ name, browser_download_url: `https://github.com/zalify/offdesk/releases/download/${tag}/${name}` });
  const dated = [
    { tag_name: "shell-v0.57.1", html_url: "shell", assets: [dl("shell-v0.57.1", "offdesk-0.57.1-arm64-v8a.apk"), dl("shell-v0.57.1", "Offdesk_0.57.1_universal.dmg")] },
    { tag_name: "v2026.1221.0", html_url: "hub", assets: [dl("v2026.1221.0", "offdesk-hub-linux-x64")] },
    { tag_name: "desktop-v2026.1221.1", html_url: "desktop-1", assets: [dl("desktop-v2026.1221.1", "Offdesk_2026.1221.1_universal.dmg")] },
    { tag_name: "desktop-v2026.1221.0", html_url: "desktop-0", assets: [dl("desktop-v2026.1221.0", "Offdesk_2026.1221.0_universal.dmg")] },
    { tag_name: "app-v2027.105.0", html_url: "copy", assets: [dl("app-v2027.105.0", "offdesk-2027.105.0-arm64-v8a.apk")] },
    { tag_name: "mobile-v2027.105.0", html_url: "mobile", assets: [dl("mobile-v2027.105.0", "offdesk-2027.105.0-arm64-v8a.apk")] },
    { tag_name: "mobile-v2026.1231.4", html_url: "mobile-old", assets: [dl("mobile-v2026.1231.4", "offdesk-2026.1231.4-arm64-v8a.apk")] },
  ];
  assert.equal(newestDesktopRelease(dated).tag_name, "desktop-v2026.1221.1");
  assert.equal(newestAppRelease(dated).tag_name, "mobile-v2027.105.0");
  assert.match(apkTarget(dated, "arm64-v8a"), /mobile-v2027\.105\.0\//);
});

test("a flavour the release does not carry falls back to the release page", () => {
  assert.equal(apkTarget(releases, "x86_64"), releases[1].html_url);
});

test("the worker redirects /apk and leaves every other path to the static assets", async () => {
  const realFetch = globalThis.fetch;
  globalThis.fetch = async () => new Response(JSON.stringify(releases), { status: 200 });
  try {
    const env = { ASSETS: { fetch: async () => new Response("static") } };
    const redirect = await worker.fetch(new Request("https://offdesk.dev/apk"), env);
    assert.equal(redirect.status, 302);
    assert.match(redirect.headers.get("location"), /arm64-v8a\.apk$/);
    const page = await worker.fetch(new Request("https://offdesk.dev/apk/release"), env);
    assert.equal(page.headers.get("location"), releases[1].html_url);
    const nope = await worker.fetch(new Request("https://offdesk.dev/apk/ios"), env);
    assert.equal(nope.status, 404);
    const mac = await worker.fetch(new Request("https://offdesk.dev/mac"), env);
    assert.equal(mac.status, 302);
    assert.match(mac.headers.get("location"), /_universal\.dmg$/);
    const site = await worker.fetch(new Request("https://offdesk.so/"), env);
    assert.equal(await site.text(), "static");
  } finally {
    globalThis.fetch = realFetch;
  }
});

test("the translated pages, the sitemap and robots.txt are static files, not redirects", async () => {
  const realFetch = globalThis.fetch;
  globalThis.fetch = async () => new Response(JSON.stringify(releases), { status: 200 });
  try {
    const env = { ASSETS: { fetch: async (request) => new Response(`static ${new URL(request.url).pathname}`) } };
    for (const path of [
      "/zh/", "/de/", "/fr/", "/ja/", "/ko/", "/es/",
      "/zh/docs/mac/", "/zh/docs/mac", "/de/tunnel/", "/es/docs/mac/",
      "/sitemap.xml", "/robots.txt",
    ]) {
      const response = await worker.fetch(new Request(`https://offdesk.so${path}`), env);
      assert.equal(response.status, 200, path);
      assert.equal(await response.text(), `static ${path}`, path);
    }
    // The download redirects live at the root only, in every language.
    const mac = await worker.fetch(new Request("https://offdesk.dev/mac"), env);
    assert.equal(mac.status, 302);
    const apk = await worker.fetch(new Request("https://offdesk.dev/apk/universal"), env);
    assert.equal(apk.status, 302);
  } finally {
    globalThis.fetch = realFetch;
  }
});

test("GitHub being down still lands on the releases list, not an error page", async () => {
  const realFetch = globalThis.fetch;
  globalThis.fetch = async () => new Response("rate limited", { status: 403 });
  try {
    const env = { ASSETS: { fetch: async () => new Response("static") } };
    const response = await worker.fetch(new Request("https://offdesk.dev/apk"), env);
    assert.equal(response.status, 302);
    assert.equal(response.headers.get("location"), "https://github.com/zalify/offdesk/releases");
  } finally {
    globalThis.fetch = realFetch;
  }
});

test("downloads still resolve once the app is named Offdesk DEV (GitHub turns the space into a dot)", () => {
  const renamed = [{
    tag_name: "desktop-v0.7.12",
    html_url: "https://github.com/zalify/offdesk/releases/tag/desktop-v0.7.12",
    assets: [
      { name: "Offdesk.DEV_0.7.12_universal.dmg", browser_download_url: "https://github.com/zalify/offdesk/releases/download/desktop-v0.7.12/Offdesk.DEV_0.7.12_universal.dmg" },
      { name: "Offdesk.DEV_0.7.12_x64_en-US.msi", browser_download_url: "https://github.com/zalify/offdesk/releases/download/desktop-v0.7.12/Offdesk.DEV_0.7.12_x64_en-US.msi" },
      { name: "Offdesk.DEV_0.7.12_amd64.AppImage", browser_download_url: "https://github.com/zalify/offdesk/releases/download/desktop-v0.7.12/Offdesk.DEV_0.7.12_amd64.AppImage" },
    ],
  }, ...releases];
  assert.match(desktopTarget(renamed, "mac"), /Offdesk\.DEV_0\.7\.12_universal\.dmg$/);
  assert.match(desktopTarget(renamed, "windows"), /Offdesk\.DEV_0\.7\.12_x64_en-US\.msi$/);
  assert.match(desktopTarget(renamed, "linux"), /Offdesk\.DEV_0\.7\.12_amd64\.AppImage$/);
});

test("downloads resolve after the rename to Offdesk Dev too (Offdesk.Dev_…)", () => {
  const url = (name) => `https://github.com/zalify/offdesk/releases/download/v0.25.0/${name}`;
  const release = { tag_name: "v0.25.0", html_url: "https://github.com/zalify/offdesk/releases/tag/v0.25.0",
    assets: ["Offdesk.Dev_0.25.0_universal.dmg", "Offdesk.Dev_0.25.0_x64_en-US.msi", "Offdesk.Dev_0.25.0_amd64.AppImage"]
      .map((name) => ({ name, browser_download_url: url(name) })) };
  assert.match(desktopTarget([release, ...releases], "mac"), /Offdesk\.Dev_0\.25\.0_universal\.dmg$/);
  assert.match(desktopTarget([release, ...releases], "windows"), /Offdesk\.Dev_0\.25\.0_x64_en-US\.msi$/);
  assert.match(desktopTarget([release, ...releases], "linux"), /Offdesk\.Dev_0\.25\.0_amd64\.AppImage$/);
});

test("from 0.23.0 one release carries everything, and it wins over its transitional app-v copy", () => {
  const url = (tag, name) => `https://github.com/zalify/offdesk/releases/download/${tag}/${name}`;
  const files = (tag, version) => [
    `offdesk-hub-linux-x64`, `offdesk-${version}-arm64-v8a.apk`, `offdesk-${version}-universal.apk`,
    `Offdesk.DEV_${version}_universal.dmg`, `Offdesk.DEV_${version}_x64_en-US.msi`, `Offdesk.DEV_${version}_amd64.AppImage`,
  ].map((name) => ({ name, browser_download_url: url(tag, name) }));
  const unified = { tag_name: "v0.23.0", html_url: "https://github.com/zalify/offdesk/releases/tag/v0.23.0", assets: files("v0.23.0", "0.23.0") };
  const copy = { tag_name: "app-v0.23.0", html_url: "copy", assets: files("app-v0.23.0", "0.23.0").filter((a) => a.name.endsWith(".apk")) };
  // The Hub's own v0.22.0 carries neither, so it is never a download.
  const hubOnly = { tag_name: "v0.22.0", html_url: "hub", assets: [{ name: "offdesk-hub-linux-x64", browser_download_url: "hub" }] };
  const listing = [hubOnly, copy, unified, ...releases];
  assert.equal(newestAppRelease(listing).tag_name, "v0.23.0");
  assert.equal(newestAppRelease([copy, unified]).tag_name, "v0.23.0");
  assert.match(apkTarget(listing, "arm64-v8a"), /\/v0\.23\.0\/offdesk-0\.23\.0-arm64-v8a\.apk$/);
  assert.match(desktopTarget(listing, "mac"), /\/v0\.23\.0\/Offdesk\.DEV_0\.23\.0_universal\.dmg$/);
  assert.equal(desktopTarget(listing, "release"), unified.html_url);
  assert.equal(newestAppRelease([hubOnly, ...releases]).tag_name, "app-v0.4.2");
});

// ── the release mirror ───────────────────────────────────────────────

/** A stand-in for the R2 binding: just the calls worker.js makes. */
function bucket(files) {
  const store = new Map(Object.entries(files).map(([key, text]) => [key, new TextEncoder().encode(text)]));
  const calls = [];
  const meta = (key) => ({ size: store.get(key).length, httpEtag: `"etag-${key.length}"` });
  return {
    calls,
    async head(key) {
      calls.push(["head", key]);
      return store.has(key) ? meta(key) : null;
    },
    async get(key, options) {
      calls.push(["get", key, options]);
      if (!store.has(key)) return null;
      let bytes = store.get(key);
      if (options?.range) bytes = bytes.slice(options.range.offset, options.range.offset + options.range.length);
      return { ...meta(key), body: bytes, json: async () => JSON.parse(new TextDecoder().decode(bytes)) };
    },
  };
}

const assets = () => ({ ASSETS: { fetch: async () => new Response("static") } });
const get = (path, env, init) => worker.fetch(new Request(`https://offdesk.dev${path}`, init), env);

test("a mirrored file is served from R2, with its type, length, ETag and a long cache", async () => {
  const env = { ...assets(), RELEASES: bucket({ "download/v0.24.0/offdesk-0.24.0-arm64-v8a.apk": "apk bytes" }) };
  const response = await get("/download/v0.24.0/offdesk-0.24.0-arm64-v8a.apk", env);
  assert.equal(response.status, 200);
  assert.equal(await response.text(), "apk bytes");
  assert.equal(response.headers.get("content-type"), "application/vnd.android.package-archive");
  assert.equal(response.headers.get("content-length"), "9");
  assert.equal(response.headers.get("accept-ranges"), "bytes");
  assert.match(response.headers.get("etag"), /^"etag-/);
  assert.equal(response.headers.get("cache-control"), "public, max-age=31536000, immutable");
  assert.equal(response.headers.get("content-disposition"), 'attachment; filename="offdesk-0.24.0-arm64-v8a.apk"');
  assert.equal(response.headers.get("access-control-allow-origin"), "*");

  const head = await get("/download/v0.24.0/offdesk-0.24.0-arm64-v8a.apk", env, { method: "HEAD" });
  assert.equal(head.status, 200);
  assert.equal(head.headers.get("content-length"), "9");
  assert.equal(await head.text(), "");
});

test("a range request gets 206 and just those bytes; a resumed download keeps going", async () => {
  const env = { ...assets(), RELEASES: bucket({ "download/v0.24.0/offdesk-hub-linux-x64": "0123456789" }) };
  const part = await get("/download/v0.24.0/offdesk-hub-linux-x64", env, { headers: { range: "bytes=2-5" } });
  assert.equal(part.status, 206);
  assert.equal(part.headers.get("content-range"), "bytes 2-5/10");
  assert.equal(part.headers.get("content-length"), "4");
  assert.equal(await part.text(), "2345");
  assert.deepEqual(env.RELEASES.calls.at(-1), ["get", "download/v0.24.0/offdesk-hub-linux-x64", { range: { offset: 2, length: 4 } }]);

  const rest = await get("/download/v0.24.0/offdesk-hub-linux-x64", env, { headers: { range: "bytes=7-" } });
  assert.equal(await rest.text(), "789");
  const tail = await get("/download/v0.24.0/offdesk-hub-linux-x64", env, { headers: { range: "bytes=-3" } });
  assert.equal(tail.headers.get("content-range"), "bytes 7-9/10");

  const beyond = await get("/download/v0.24.0/offdesk-hub-linux-x64", env, { headers: { range: "bytes=10-" } });
  assert.equal(beyond.status, 416);
  assert.equal(beyond.headers.get("content-range"), "bytes */10");

  // If-Range naming another version of the file: the whole file, not a part.
  const stale = await get("/download/v0.24.0/offdesk-hub-linux-x64", env, { headers: { range: "bytes=2-5", "if-range": '"old"' } });
  assert.equal(stale.status, 200);
  assert.equal(await stale.text(), "0123456789");

  const etag = part.headers.get("etag");
  const cached = await get("/download/v0.24.0/offdesk-hub-linux-x64", env, { headers: { "if-none-match": etag } });
  assert.equal(cached.status, 304);
});

test("ranges parse like HTTP says, and odd ones mean the whole file", () => {
  assert.deepEqual(parseRange("bytes=0-0", 10), { offset: 0, length: 1 });
  assert.deepEqual(parseRange("bytes=5-100", 10), { offset: 5, length: 5 });
  assert.deepEqual(parseRange("bytes=-20", 10), { offset: 0, length: 10 });
  assert.equal(parseRange("bytes=5-2", 10), "unsatisfiable");
  assert.equal(parseRange("bytes=-0", 10), "unsatisfiable");
  assert.equal(parseRange("bytes=0-1,4-5", 10), null);
  assert.equal(parseRange("items=0-1", 10), null);
  assert.equal(parseRange(null, 10), null);
});

test("a file the mirror lacks, or a worker without the bucket, goes to GitHub", async () => {
  const github = "https://github.com/zalify/offdesk/releases/download/v0.24.0/Offdesk.DEV_0.24.0_universal.dmg";
  const missing = await get("/download/v0.24.0/Offdesk.DEV_0.24.0_universal.dmg", { ...assets(), RELEASES: bucket({}) });
  assert.equal(missing.status, 302);
  assert.equal(missing.headers.get("location"), github);
  const unbound = await get("/download/v0.24.0/Offdesk.DEV_0.24.0_universal.dmg", assets());
  assert.equal(unbound.headers.get("location"), github);
  const broken = { head: async () => { throw new Error("R2 is having a day"); } };
  const failing = await get("/download/v0.24.0/Offdesk.DEV_0.24.0_universal.dmg", { ...assets(), RELEASES: broken });
  assert.equal(failing.headers.get("location"), github);
});

test("only plain tag and file names are looked up, never another part of the bucket", async () => {
  const env = { ...assets(), RELEASES: bucket({ "updates/releases.json": "[]", "download/v1/.mirrored.json": "{}" }) };
  for (const path of [
    "/download/v1/.mirrored.json",
    // (A literal "/../" never arrives: URLs resolve it before the worker.)
    "/download/v1%2F..%2F..%2Fupdates/releases.json",
    "/download/v1/..%2Fsecret",
    "/download/v1/a%20b",
    "/download/v1/a..b",
    "/download/v1",
    "/download/v1/a/b",
    "/download/-v1/file",
  ]) {
    const response = await get(path, env);
    assert.equal(response.status, 404, path);
  }
  assert.deepEqual(env.RELEASES.calls, []);
  assert.equal(isSafeSegment("Offdesk.DEV_0.24.0_x64_en-US.msi"), true);
  assert.equal(isSafeSegment("ui-stable"), true);
  assert.equal(isSafeSegment(".mirrored.json"), false);
  assert.equal(isSafeSegment("a..b"), false);
});

test("channel pointers and desktop-latest change under one name, so they cache briefly", async () => {
  const env = { ...assets(), RELEASES: bucket({
    "download/ui-stable/latest.json": "{}",
    "download/ui-stable/bundle-stable-1-1.json": "{}",
  }) };
  const pointer = await get("/download/ui-stable/latest.json", env);
  assert.equal(pointer.headers.get("cache-control"), "public, max-age=60");
  assert.equal(pointer.headers.get("content-type"), "application/json");
  assert.equal(pointer.headers.get("content-disposition"), null);
  const bundle = await get("/download/ui-stable/bundle-stable-1-1.json", env);
  assert.equal(bundle.headers.get("cache-control"), "public, max-age=31536000, immutable");
});

test("update metadata is served from R2 as JSON with a one-minute cache", async () => {
  const listing = [{ tag_name: "v0.24.0" }];
  const env = { ...assets(), RELEASES: bucket({
    "updates/releases.json": JSON.stringify(listing),
    "updates/desktop/latest.json": '{"version":"0.24.0"}',
    "updates/ui/stable/latest.json": '{"payload":"{}","signature":""}',
  }) };
  for (const [path, body] of [
    ["/updates/releases.json", JSON.stringify(listing)],
    ["/updates/desktop/latest.json", '{"version":"0.24.0"}'],
    ["/updates/ui/stable/latest.json", '{"payload":"{}","signature":""}'],
  ]) {
    const response = await get(path, env);
    assert.equal(response.status, 200, path);
    assert.equal(await response.text(), body);
    assert.equal(response.headers.get("content-type"), "application/json; charset=utf-8");
    assert.equal(response.headers.get("cache-control"), "public, max-age=60");
    // The iPhone app reads the listing from its WebView.
    assert.equal(response.headers.get("access-control-allow-origin"), "*");
  }
  const preflight = await get("/updates/releases.json", env, { method: "OPTIONS" });
  assert.equal(preflight.status, 204);
  const post = await get("/updates/releases.json", env, { method: "POST" });
  assert.equal(post.status, 405);
  for (const path of ["/updates/..%2Fdownload/v1/x.json", "/updates/a..b.json", "/updates/releases.txt", "/updates/", "/updates/.hidden.json"]) {
    assert.equal((await get(path, env)).status, 404, path);
  }
});

test("update metadata the mirror lacks falls back to what the apps used before", async () => {
  const realFetch = globalThis.fetch;
  const asked = [];
  globalThis.fetch = async (url) => {
    asked.push(String(url));
    return new Response(JSON.stringify(releases), { status: 200 });
  };
  try {
    const env = { ...assets(), RELEASES: bucket({}) };
    const desktop = await get("/updates/desktop/latest.json", env);
    assert.equal(desktop.status, 302);
    assert.equal(desktop.headers.get("location"), "https://github.com/zalify/offdesk/releases/download/desktop-latest/latest.json");

    const listing = await get("/updates/releases.json", env);
    assert.equal(listing.status, 200);
    assert.deepEqual(await listing.json(), releases);
    assert.equal(listing.headers.get("cache-control"), "public, max-age=60");
    assert.deepEqual(asked, ["https://api.github.com/repos/zalify/offdesk/releases?per_page=100"]);

    // The Web UI pointer has to be signed for offdesk.dev; the apps fall back
    // to GitHub's pointer themselves.
    assert.equal((await get("/updates/ui/stable/latest.json", env)).status, 404);
    assert.equal((await get("/updates/ui/stable/latest.json", assets())).status, 404);

    globalThis.fetch = async () => new Response("rate limited", { status: 403 });
    assert.equal((await get("/updates/releases.json", env)).status, 502);
  } finally {
    globalThis.fetch = realFetch;
  }
});

test("/apk and /mac follow the mirror's listing, so they link to offdesk.dev once it has the files", async () => {
  const realFetch = globalThis.fetch;
  globalThis.fetch = async () => { throw new Error("GitHub should not be asked"); };
  try {
    const mirrored = (name) => ({ name, browser_download_url: `https://offdesk.dev/download/v0.24.0/${name}` });
    const listing = [{
      tag_name: "v0.24.0", html_url: "https://github.com/zalify/offdesk/releases/tag/v0.24.0",
      assets: [mirrored("offdesk-0.24.0-arm64-v8a.apk"), mirrored("Offdesk.DEV_0.24.0_universal.dmg")],
    }];
    const env = { ...assets(), RELEASES: bucket({ "updates/releases.json": JSON.stringify(listing) }) };
    const apk = await get("/apk", env);
    assert.equal(apk.headers.get("location"), "https://offdesk.dev/download/v0.24.0/offdesk-0.24.0-arm64-v8a.apk");
    const mac = await get("/mac", env);
    assert.equal(mac.headers.get("location"), "https://offdesk.dev/download/v0.24.0/Offdesk.DEV_0.24.0_universal.dmg");
    // Asked on offdesk.so, the same files come from offdesk.so.
    const so = await worker.fetch(new Request("https://offdesk.so/mac"), env);
    assert.equal(so.headers.get("location"), "https://offdesk.so/download/v0.24.0/Offdesk.DEV_0.24.0_universal.dmg");
    const soApk = await worker.fetch(new Request("https://offdesk.so/apk"), env);
    assert.equal(soApk.headers.get("location"), "https://offdesk.so/download/v0.24.0/offdesk-0.24.0-arm64-v8a.apk");
  } finally {
    globalThis.fetch = realFetch;
  }
});

test("release files get the Content-Type their kind calls for", () => {
  assert.equal(contentTypeFor("offdesk-0.24.0-universal.apk"), "application/vnd.android.package-archive");
  assert.equal(contentTypeFor("latest.json"), "application/json");
  assert.equal(contentTypeFor("Offdesk.DEV_0.24.0_universal.app.tar.gz"), "application/gzip");
  assert.equal(contentTypeFor("Offdesk.DEV_0.24.0_amd64.AppImage"), "application/octet-stream");
  assert.equal(contentTypeFor("offdesk-hub-linux-x64"), "application/octet-stream");
  assert.equal(contentTypeFor("Offdesk.DEV_0.24.0_x64_en-US.msi.sig"), "text/plain; charset=utf-8");
});

test("offdesk.so canonicalizes www, proxies /api/* & /.well-known/*, and redirects Cloud app pages to app.offdesk.so", async () => {
  const realFetch = globalThis.fetch;
  const proxied = [];
  globalThis.fetch = async (input, init) => {
    if (input instanceof Request) {
      proxied.push({
        url: input.url,
        method: input.method,
        authorization: input.headers.get("authorization"),
        upgrade: input.headers.get("upgrade"),
      });
      return new Response(JSON.stringify({ proxied: true }), {
        status: 200,
        headers: { "content-type": "application/json" },
      });
    }
    proxied.push({ url: String(input), method: init?.method, headers: init?.headers, body: init?.body });
    return new Response(JSON.stringify({ ok: true, already: false }), {
      status: 200,
      headers: { "content-type": "application/json" },
    });
  };
  try {
    const env = { ASSETS: { fetch: async (req) => new Response(`static ${new URL(req.url).pathname}`) } };

    // www -> apex
    const www = await worker.fetch(new Request("https://www.offdesk.so/features?ref=x"), env);
    assert.equal(www.status, 301);
    assert.equal(www.headers.get("location"), "https://offdesk.so/features?ref=x");

    // /api/waitlist proxied to app.offdesk.so with offdesk.so Origin
    const waitlist = await worker.fetch(
      new Request("https://offdesk.so/api/waitlist", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ email: "hi@offdesk.so", lang: "zh" }),
      }),
      env,
    );
    assert.equal(waitlist.status, 200);
    assert.deepEqual(await waitlist.json(), { ok: true, already: false });
    assert.equal(proxied[0].url, "https://app.offdesk.so/api/waitlist");
    assert.equal(proxied[0].headers?.origin, "https://offdesk.so");

    // The email forms are limited per visitor; nothing goes upstream past the limit
    const keys = [];
    const limited = { ...env, FORM_LIMIT: { limit: async ({ key }) => (keys.push(key), { success: false }) } };
    for (const path of ["/api/waitlist", "/api/download-link"]) {
      const res = await worker.fetch(
        new Request(`https://offdesk.so${path}`, { method: "POST", headers: { "cf-connecting-ip": "203.0.113.7" }, body: "{}" }),
        limited,
      );
      assert.equal(res.status, 429);
      assert.deepEqual(await res.json(), { error: "rate_limited" });
    }
    assert.deepEqual(keys, ["203.0.113.7", "203.0.113.7"]);
    assert.equal(proxied.length, 1);

    // Legacy /api/* and /.well-known/* transparently proxied (preserving Authorization & WS Upgrade)
    const apiTasks = await worker.fetch(
      new Request("https://offdesk.so/api/v1/tasks?team=abc", {
        headers: { authorization: "Bearer odk_live_123" },
      }),
      env,
    );
    assert.equal(apiTasks.status, 200);
    assert.equal(proxied[1].url, "https://app.offdesk.so/api/v1/tasks?team=abc");
    assert.equal(proxied[1].authorization, "Bearer odk_live_123");

    const wsBridge = await worker.fetch(
      new Request("https://offdesk.so/api/bridge", {
        headers: { upgrade: "websocket", authorization: "Bearer bridge_key" },
      }),
      env,
    );
    assert.equal(wsBridge.status, 200);
    assert.equal(proxied[2].url, "https://app.offdesk.so/api/bridge");
    assert.equal(proxied[2].upgrade, "websocket");

    const wellKnown = await worker.fetch(
      new Request("https://offdesk.so/.well-known/oauth-authorization-server"),
      env,
    );
    assert.equal(wellKnown.status, 200);
    assert.equal(proxied[3].url, "https://app.offdesk.so/.well-known/oauth-authorization-server");

    // Legacy app browser pages -> 308 to app.offdesk.so
    for (const path of ["/sign-in?next=%2F", "/download", "/download/android", "/invite/inv-1", "/oauth/consent?client_id=1", "/s/doc-1"]) {
      const res = await worker.fetch(new Request(`https://offdesk.so${path}`), env);
      assert.equal(res.status, 308, path);
      assert.equal(res.headers.get("location"), `https://app.offdesk.so${path}`);
    }

    // Marketing pages stay static on offdesk.so
    for (const path of ["/", "/zh", "/features", "/zh/features", "/privacy", "/terms"]) {
      const res = await worker.fetch(new Request(`https://offdesk.so${path}`), env);
      assert.equal(res.status, 200, path);
      assert.equal(await res.text(), `static ${path}`);
    }
  } finally {
    globalThis.fetch = realFetch;
  }
});

test("offdesk.dev's pages move to offdesk.so; its installer, downloads and update files stay", async () => {
  const env = { ...assets(), RELEASES: bucket({ "updates/releases.json": JSON.stringify(releases) }) };
  for (const path of ["/", "/zh/", "/zh/docs/mac", "/features?ref=x", "/sitemap.xml"]) {
    const res = await get(path, env);
    assert.equal(res.status, 301, path);
    assert.equal(res.headers.get("location"), `https://offdesk.so${path}`, path);
  }
  assert.equal(await (await get("/install", env)).text(), "static");
  const ps1 = await get("/install.ps1", env);
  assert.equal(ps1.status, 200);
  assert.equal(ps1.headers.get("content-type"), "text/plain; charset=utf-8");
  assert.equal(await ps1.text(), "static");
  for (const path of ["/mac", "/windows", "/linux", "/desktop", "/apk", "/apk/universal"]) {
    assert.equal((await get(path, env)).status, 302, path);
  }
  assert.equal((await get("/updates/releases.json", env)).status, 200);
});

test("the Mac install guide is a page of the site, not a release file", async () => {
  const env = { ASSETS: { fetch: async () => new Response("guide") } };
  for (const path of ["/download/mac", "/download/mac/"]) {
    const response = await worker.fetch(new Request(`https://offdesk.so${path}`), env);
    assert.equal(await response.text(), "guide", path);
  }
  const other = await worker.fetch(new Request("https://offdesk.so/download/macos"), env);
  assert.equal(other.status, 404);
});

test("/discord goes to the Discord invite, and nothing links to an invite directly", async () => {
  const env = { ASSETS: { fetch: async () => new Response("page") } };
  for (const path of ["/discord", "/discord/"]) {
    const got = await worker.fetch(new Request(`https://offdesk.so${path}`), env);
    assert.equal(got.status, 302, path);
    assert.equal(got.headers.get("location"), DISCORD_INVITE, path);
  }
  const legacy = await worker.fetch(new Request("https://offdesk.dev/discord"), env);
  assert.equal(legacy.headers.get("location"), "https://offdesk.so/discord");
  const root = new URL("../", import.meta.url);
  const readmes = readdirSync(root).filter((name) => /^README.*\.md$/.test(name));
  assert.ok(readmes.length > 1);
  for (const file of [...readmes, "site/src/components/Footer.astro"]) {
    assert.doesNotMatch(readFileSync(new URL(file, root), "utf8"), /discord\.gg/, file);
  }
});
