// Draws the twenty role figures for the site with the library the app draws its Agents with.
//
//   pnpm install                        (repo root)
//   node site/scripts/figures/render.mjs
//
// Needs Google Chrome and cwebp. Writes site/public/_site/agents/<role>.webp, see-through.
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import { ROLE_FIGURES } from "./roles.mjs";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../..");
const { chromium } = createRequire(path.join(root, "package.json"))("@playwright/test");
const core = path.join(fs.realpathSync(path.join(root, "packages/app/node_modules/@meowsora/bloub-react")), "../bloub-core/dist");
const out = path.join(root, "site/public/_site/agents");
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "offdesk-figures-"));
fs.mkdirSync(out, { recursive: true });

const server = http.createServer((req, res) => {
  const file = path.join(core, req.url.split("?")[0]);
  if (req.url === "/") return res.writeHead(200, { "content-type": "text/html" }).end("<!doctype html><style>body{margin:0;background:transparent}canvas{display:block}</style>");
  if (!file.startsWith(core) || !fs.existsSync(file)) return res.writeHead(404).end();
  res.writeHead(200, { "content-type": "text/javascript" }).end(fs.readFileSync(file));
});
await new Promise((done) => server.listen(0, "127.0.0.1", done));

const browser = await chromium.launch({ channel: "chrome" });
const page = await browser.newPage({ viewport: { width: 64, height: 64 }, deviceScaleFactor: 2 });
await page.goto(`http://127.0.0.1:${server.address().port}/`);
for (const [role, figure] of Object.entries(ROLE_FIGURES)) {
  await page.evaluate(async (options) => {
    const { mountAvatar } = await import("/player/index.js");
    window.avatar?.destroy();
    document.body.replaceChildren(document.createElement("canvas"));
    await new Promise((ready, fail) => {
      window.avatar = mountAvatar(document.querySelector("canvas"), { ...options, material: "flat", state: "idle", theme: "light", size: 64, paused: true, onRenderStatus: (status) => (status === "ready" ? ready() : fail(new Error(status))) });
    });
    await new Promise((frame) => requestAnimationFrame(() => requestAnimationFrame(frame)));
  }, figure);
  const png = path.join(tmp, `${role}.png`);
  await page.screenshot({ path: png, omitBackground: true });
  execFileSync("cwebp", ["-quiet", "-q", "90", "-alpha_q", "100", png, "-o", path.join(out, `${role}.webp`)]);
}
await browser.close();
server.close();
console.log(`wrote ${Object.keys(ROLE_FIGURES).length} figures to ${path.relative(root, out)}`);
