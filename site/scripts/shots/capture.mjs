// Takes the homepage's screenshots from the real app, with the sample data in data.mjs.
//
//   pnpm install && pnpm build          (repo root: the app's web bundle)
//   node site/scripts/shots/capture.mjs [name-filter]
//
// Needs Google Chrome and cwebp. Writes site/public/_site/shots/<name>-<lang>.webp.
import http from "node:http";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import { DATA } from "./data.mjs";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../..");
const { chromium } = createRequire(path.join(root, "package.json"))("@playwright/test");
const dist = path.join(root, "packages/app/dist");
const out = path.join(root, "site/public/_site/shots");
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "offdesk-shots-"));
const only = process.argv[2] ?? "";
const TYPES = { ".html": "text/html", ".js": "text/javascript", ".mjs": "text/javascript", ".css": "text/css", ".json": "application/json", ".svg": "image/svg+xml", ".png": "image/png", ".woff2": "font/woff2", ".wasm": "application/wasm" };

const server = http.createServer((req, res) => {
  let file = path.join(dist, decodeURIComponent(req.url.split("?")[0]));
  if (!file.startsWith(dist) || !fs.existsSync(file) || fs.statSync(file).isDirectory()) file = path.join(dist, "index.html");
  res.writeHead(200, { "content-type": TYPES[path.extname(file)] ?? "application/octet-stream" });
  fs.createReadStream(file).pipe(res);
});
await new Promise((done) => server.listen(0, "127.0.0.1", done));
const base = `http://127.0.0.1:${server.address().port}`;

const DAY = "2026-12-22";
const at = (clock, dayOffset = 0) => new Date(`${DAY}T${clock}:00`).getTime() + dayOffset * 86_400_000;
const CHATS = ["pm", "eng", "growth", "design", "mail", "csv"];
const AGENT = { pm: "codex", eng: "claude", growth: "claude", design: "codex", mail: "claude", csv: "claude" };

/** The Hub and Cloud answers the app asks for, at `now`, with `open` as the latest chat. */
function answers(d, open, now) {
  const sec = Math.floor(now / 1000);
  const order = [open, ...CHATS.filter((k) => k !== open)];
  const ago = [60_000, 9 * 60_000, 26 * 60_000, 70 * 60_000, 3 * 3_600_000, 5 * 3_600_000];
  const spaces = d.spaces.map((name, i) => ({ id: `sp-${i}`, name, color: ["#18181b", "#16a34a", "#2563eb"][i], sort_order: i, created_at: sec - 86400, updated_at: sec, cloud_list_id: `team-${i}`, cloud_key: ["OFF", "GRO", "OPS"][i], cloud_org_id: "org-1", cloud_org_name: d.org }));
  const machine = { id: "m1", name: d.machine, os: "macos", status: "online", online: true, connection_visible_to: "all", last_seen: sec, capabilities: { pty: true, fs: true } };
  const terminals = order.map((key, i) => ({
    id: `t-${key}`, machine_id: "m1", title: d.chats[key].title, custom_title: d.chats[key].title, cwd: "/Users/me/work/summer", cols: 120, rows: 36, reachable: true, space_id: "sp-0",
    last_active_at: now - ago[i], last_activity_ms: now - ago[i], last_message_ms: now - ago[i], created_at: sec - 7200 - i * 600,
  }));
  const bots = Object.entries(d.bots).map(([key, b]) => ({
    id: `b-${key}`, ...b, engine: AGENT[key], space_id: "sp-0", machine_id: "m1", terminal_id: `t-${key}`, created_at: sec - 86400 * 20, updated_at: sec - 600, archived_at: null,
    dossier_version: 3, open_items: 1, open_asks: 0, terminal_title: d.chats[key].title, cwd: "/Users/me/work/summer", reachable: true, machine_online: true, agent_present: true, run_status: "idle", run_reporting: true, sleep_state: "active",
    sessions: [{ terminal_id: `t-${key}`, task_ref: null, created_at: sec - 7200 }],
  }));
  const runs = order.map((key, i) => ({ id: `r-${key}`, machine_id: "m1", terminal_id: `t-${key}`, agent: AGENT[key], cwd: "/Users/me/work/summer", status: "idle", started_at_ms: now - 7_200_000, updated_at_ms: now - ago[i] }));
  const messages = (key) => ((key === open && d.chats[key].msgs) || []).map(([clock, role, text, day = 0], i) => ({ id: `${key}-${i}`, role, text, at_ms: at(clock, day) + (now >= at("23:59") ? 86_400_000 : 0) }));
  const draft = (id, title, content, chat) => ({ id, title, content, status: "active", user_id: "u1", project_group: d.spaces[0], space_id: "sp-0", source_terminal_id: `t-${chat}`, source_machine_id: "m1", pinned: false, archived: false, tags: [], cloud_id: `c-${id}`, cloud_ref: null, cloud_synced_at: sec - 120, created_at: sec - 900, updated_at: sec - 180 });
  const drafts = [draft("d0c00001-doc", d.doc.title, d.doc.content, "pm"), draft("d0c00002-canvas", d.canvasTitle, d.canvas, "design")];
  // One table: what customers asked for, ranked
  const names = d.table.columns;
  const table = {
    id: "db-1", name: d.table.name, project_group: d.spaces[0], space_id: "sp-0", row_count: d.table.rows.length, created_at: sec - 7200, updated_at: sec - 300,
    columns: [
      { id: "n", name: names[0], type: "number" },
      { id: "s", name: names[1], type: "select", options: d.table.statuses.map((name, i) => ({ name, color: ["green", "blue", "gray"][i] })) },
      { id: "o", name: names[2], type: "text" },
    ],
    views: [{ id: "v-1", name: names[3], type: "table", filters: [], sorts: [] }],
  };
  const rows = d.table.rows.map(([title, n, s, o], i) => ({ id: `row-${i}`, database_id: "db-1", title, properties: { n, s: d.table.statuses[s], o }, has_content: false, created_at: sec - 7200 + i, updated_at: sec - 300 }));
  const hub = (p) => {
    if (p === "/api/draft-databases") return [table];
    if (p === "/api/draft-databases/db-1") return table;
    if (p === "/api/draft-databases/db-1/rows/query") return { rows, total: rows.length, offset: 0, limit: 100 };
    const bot = p.match(/^\/api\/terminal-bots\/b-(\w+)\/(\w+)$/);
    if (bot) {
      if (bot[2] === "soul") return { bot_id: `b-${bot[1]}`, text: d.soul, version: 3, proposed_text: null, proposed_at: null, updated_at: sec - 86400 };
      if (bot[2] === "rules") return d.rules.map((text, i) => ({ id: `rule-${i}`, bot_id: `b-${bot[1]}`, text, status: "active", source: "ui", created_at: sec - 86400 * (9 - i), decided_at: sec - 86400 }));
      if (bot[2] === "memories") return d.memories.map(([topic, text], i) => ({ id: `mem-${i}`, bot_id: `b-${bot[1]}`, topic, text, created_at: sec - 86400 * 4, updated_at: sec - 86400 * 4, forgotten_at: null }));
      return [];
    }
    const chat = p.match(/\/terminals\/t-(\w+)\/(session-view|transcript)$/);
    if (chat) return { terminal_id: `t-${chat[1]}`, machine_id: "m1", found: true, messages: messages(chat[1]), usage: null, active_run: null, queued_prompts: [], activity: "idle", revision_ms: now };
    const fixed = {
      "/api/auth/me": { id: "u1", email: "me@example.com", name: d.me },
      "/api/bootstrap": { snapshot_seq: 1, last_focused_terminal_id: `t-${open}`, machines: [machine], terminals, workspace_groups: [], workspace_layouts: [], machine_stats: [], control_leases: [], agent_sessions: [], agent_session_seen: {}, agent_browsers: [], agent_runs: runs, side_chats: [], spaces },
      "/api/machines": [machine], "/api/terminals": terminals, "/api/spaces": spaces, "/api/terminal-bots": bots, "/api/drafts": drafts,
      "/api/settings": { settings: { locale: d.locale, "ui.feedbackHintSeen": "1", "cloud.config": JSON.stringify({ baseUrl: "https://cloud.test", token: "t" }) } },
      "/api/version": { version: "2026.1222.2", commit: "site" }, "/api/team-rules": { text: "", updated_at: sec },
    };
    if (p in fixed) return fixed[p];
    return /\/(todos|bots|asks|bot-asks|usage|models|agents|comments|history|versions|channels|vault|devices|integrations|tokens|shares|agent-sessions|local-task-refs|orchestrations|work-items|mcp-servers)$/.test(p) ? [] : {};
  };
  const org = { id: "org-1", name: d.org, slug: "acme", logo: null };
  const teams = d.spaces.map((name, i) => ({ id: `team-${i}`, name, slug: `space-${i}`, key: ["OFF", "GRO", "OPS"][i], org }));
  const tasks = d.tasks.map(([n, name, status, who, due]) => ({
    id: `task-${n}`, ref: `OFF-${n}`, kind: "task", name, description: "", version: 1, status, tags: [], startDate: null, dueDate: due, dueHasTime: due.includes("T"),
    assignee: { id: `p-${who}`, name: who }, team: { id: "team-0", name: d.spaces[0] }, path: "", commentCount: 0, attachmentCount: 0, publicToken: null, source: null, doneAt: status === "done" ? new Date(now - 86_400_000).toISOString() : null, archivedAt: null,
    createdAt: new Date(now - 5 * 86_400_000 + n * 1000).toISOString(), updatedAt: new Date(now - n * 60_000).toISOString(),
  }));
  const cloud = (url, team) => {
    if (url.pathname === "/api/me") return { user: { id: "cu1", name: d.me }, personalKey: "ME" };
    if (url.pathname === "/api/teams") return { teams };
    if (url.pathname === "/api/tasks") return { tasks: url.searchParams.get("kind") === "doc" || team !== "team-0" ? [] : tasks };
    return {};
  };
  return { hub, cloud };
}

const browser = await chromium.launch({ channel: "chrome" });
// An emulated device scale draws the app's canvas frames at half size, so that shot gets a real 2x browser
const realScale = await chromium.launch({ channel: "chrome", args: ["--force-device-scale-factor=2", "--window-size=1280,887"] });

async function shoot(lang, name, { open, now, phone = false, frames = false, size, act, crop }) {
  if (only && !`${name}-${lang}`.includes(only)) return;
  const d = DATA[lang];
  const { hub, cloud } = answers(d, open, now);
  const context = await (frames ? realScale : browser).newContext({
    ...(frames && !phone ? { viewport: null } : { viewport: size, deviceScaleFactor: 2 }), locale: lang === "zh" ? "zh-CN" : "en-US", timezoneId: Intl.DateTimeFormat().resolvedOptions().timeZone, colorScheme: "light", reducedMotion: "reduce", ...(phone ? { hasTouch: true, isMobile: true } : {}),
  });
  const page = await context.newPage();
  page.setDefaultTimeout(8000);
  await page.clock.setSystemTime(now);
  const reply = (route, data, headers = {}) => route.fulfill({ status: 200, contentType: "application/json", headers, body: JSON.stringify(data) });
  await page.route((url) => url.host === new URL(base).host && url.pathname.startsWith("/api/"), (route) => reply(route, hub(new URL(route.request().url()).pathname)));
  await page.route("https://cloud.test/**", (route) => {
    const headers = { "access-control-allow-origin": "*", "access-control-allow-headers": "*, authorization, content-type, x-offdesk-team", "access-control-allow-methods": "*" };
    if (route.request().method() === "OPTIONS") return route.fulfill({ status: 204, headers });
    return reply(route, cloud(new URL(route.request().url()), route.request().headers()["x-offdesk-team"] ?? null), headers);
  });
  try {
    await page.goto(`${base}/?token=site`, { waitUntil: "load" });
    await page.locator('[data-testid="precision-chat-composer"]').first().waitFor();
    await page.waitForTimeout(1500);
    await act?.(page, d);
    await page.mouse.move(0, 0);
    await page.waitForTimeout(500);
    const png = path.join(tmp, `${name}-${lang}.png`);
    // crop "main": everything right of the sidebar; crop "stage": the file open beside the chat
    let clip = frames && !phone ? { x: 0, y: 0, ...size } : undefined;
    if (crop === "stage") clip = await page.locator('[data-testid="draft-artifact-stage"]').boundingBox();
    if (crop === "main") {
      const nav = await page.locator('[data-testid="precision-nav-tasks"]').first().boundingBox();
      const view = page.viewportSize() ?? size;
      clip = { x: nav.x + nav.width + 12, y: 0, width: view.width - (nav.x + nav.width + 12), height: view.height };
    }
    await page.screenshot({ path: png, ...(clip ? { clip } : {}) });
    execFileSync("cwebp", ["-quiet", "-q", "86", png, "-o", path.join(out, `${name}-${lang}.webp`)]);
    console.log("ok", name, lang, png);
  } catch (error) {
    await page.screenshot({ path: path.join(tmp, `FAIL-${name}-${lang}.png`) });
    console.log("FAIL", name, lang, path.join(tmp, `FAIL-${name}-${lang}.png`), String(error).split("\n")[0]);
    process.exitCode = 1;
  } finally {
    await context.close();
  }
}

const openFile = async (page, title) => {
  // The app opens a fresh canvas by itself
  if (await page.locator('[data-testid="draft-artifact-stage"]').isVisible()) return;
  const card = page.getByRole("button", { name: title }).filter({ hasText: "d0c0" });
  if (await card.first().isVisible()) {
    await card.first().click();
    return page.locator('[data-testid="draft-artifact-stage"]').waitFor();
  }
  const bar = page.locator('[data-testid="precision-chat-steps-bar"]');
  if ((await bar.getByRole("button").count()) < 2) await bar.getByRole("button").first().click();
  await bar.getByRole("button").filter({ hasText: title }).last().click();
  await page.locator('[data-testid="draft-artifact-stage"]').waitFor();
};
const DESK = { width: 1280, height: 800 };
const SMALL = { width: 1120, height: 760 };
const widen = (page) => page.getByRole("button", { name: /^(加宽预览|Expand)$/ }).first().click({ timeout: 2500 }).catch(() => {});
const PHONE = { width: 390, height: 780 };

await Promise.all(["zh", "en"].map(async (lang) => {
  const morning = at("08:30", 1);
  await Promise.all([
    // Beside each phone: the part of the desktop window that matters, large enough to read
    shoot(lang, "desk-work", { open: "csv", now: at("14:36"), size: SMALL, crop: "main" }),
    shoot(lang, "desk-tasks", { open: "pm", now: at("19:44"), size: SMALL, crop: "main", act: (p) => p.locator('[data-testid="precision-nav-tasks"]').first().click() }),
    shoot(lang, "desk-canvas", { open: "design", now: at("16:02"), frames: true, size: DESK, crop: "stage", act: async (p, d) => { await openFile(p, d.canvasTitle); await widen(p); } }),
    shoot(lang, "desk-table", { open: "growth", now: at("18:40"), size: SMALL, crop: "main", act: async (p, d) => {
      await p.locator('[data-testid^="precision-nav-"]').filter({ hasText: /^(产出|Artifacts)/ }).first().click();
      await p.locator('[data-testid="artifacts-mode-tables"]').click();
      await p.getByText(d.table.name).first().click();
    } }),
    shoot(lang, "desk-doc", { open: "pm", now: at("19:44"), size: SMALL, crop: "stage", act: async (p, d) => { await openFile(p, d.doc.title); await widen(p); } }),
    shoot(lang, "desk-rules", { open: "eng", now: at("19:30"), size: SMALL, crop: "main", act: async (p) => {
      await p.locator('[data-testid="precision-stage-expand"]').first().click();
      await p.getByText(/^(规则|Rules) \(\d+\)$/).first().click();
    } }),
    shoot(lang, "tasks-small", { open: "pm", now: at("19:44"), phone: true, size: PHONE, act: (p) => p.locator('[data-testid="precision-mobile-dock"]').getByText(/^(任务|Tasks)$/).click() }),
    shoot(lang, "phone-agents", { open: "eng", now: at("19:30"), phone: true, size: PHONE, act: (p) => p.locator('[data-testid="precision-mobile-dock"]').getByText(/^(智能体|Agents)$/).click() }),
    shoot(lang, "phone-eng", { open: "eng", now: at("19:22"), phone: true, size: PHONE }),
    shoot(lang, "phone-canvas", { open: "design", now: at("15:50"), phone: true, frames: true, size: PHONE, act: (p, d) => openFile(p, d.canvasTitle) }),
    shoot(lang, "phone-table", { open: "growth", now: at("18:40"), phone: true, size: PHONE, act: async (p, d) => {
      await p.locator('[data-testid="precision-mobile-dock"]').getByText(/^(产出|Outputs|Artifacts|Results|Work)$/).click();
      await p.getByRole("button", { name: /^(表格|Tables)/ }).first().click();
      await p.getByText(d.table.name).first().click();
    } }),
    shoot(lang, "phone-doc", { open: "pm", now: at("08:30", 1), phone: true, size: PHONE, act: async (p, d) => { await openFile(p, d.doc.title); await widen(p); } }),
  ]);
}));
await browser.close();
await realScale.close();
server.close();
