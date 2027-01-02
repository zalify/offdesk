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
import { ROLE_FIGURES } from "../figures/roles.mjs";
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

const DAY = "2026-07-21";
const at = (clock, dayOffset = 0) => new Date(`${DAY}T${clock}:00`).getTime() + dayOffset * 86_400_000;
const ENGINE = { pm: "codex", eng: "claude", growth: "claude", design: "antigravity" };
// The same figures as on the homepage
const ROLE = { pm: "product", eng: "dev", design: "design", growth: "growth" };
const LOOKS = { "agent.avatarSet": JSON.stringify({ bloub: Object.fromEntries(Object.entries(ROLE).map(([bot, role]) => [`b-${bot}`, ROLE_FIGURES[role]])) }) };

/** The Hub and Cloud answers the app asks for, at `now`, with `open` as the latest chat. */
function answers(d, open, now) {
  const sec = Math.floor(now / 1000);
  const minutes = { pm: 2, eng: 23, growth: 70, design: 160, ...Object.fromEntries(Object.entries(d.others).map(([key, o]) => [key, o[4]])), [open]: 1 };
  const last = (key) => now - minutes[key] * 60_000;
  const chats = Object.keys(minutes).map((key) => {
    const other = d.others[key];
    const msgs = d.chats[key]?.msgs;
    const [role, text] = other ? [other[2], other[3]] : msgs.at(-1).slice(1, 3);
    return { key, bot: other ? other[0] : key, title: other ? other[1] : d.chats[key].title, role, text, ...other?.[5] };
  });
  const spaces = d.spaces.map((name, i) => ({ id: `sp-${i}`, name, color: ["#18181b", "#16a34a", "#2563eb"][i], sort_order: i, created_at: sec - 86400, updated_at: sec, cloud_list_id: `team-${i}`, cloud_key: ["OFF", "GRO", "OPS"][i], cloud_org_id: "org-1", cloud_org_name: d.org }));
  const machine = { id: "m1", name: d.machine, os: "macos", status: "online", online: true, connection_visible_to: "all", last_seen: sec, capabilities: { pty: true, fs: true } };
  const terminals = chats.map(({ key, title, role, text }, i) => ({
    id: `t-${key}`, machine_id: "m1", title, custom_title: title, cwd: "/Users/me/work/summer", cols: 120, rows: 36, reachable: true, space_id: "sp-0",
    last_active_at: last(key), last_activity_ms: last(key), last_message_ms: last(key), created_at: last(key) - 7_200_000 - i * 600_000, last_said: { role, text },
  }));
  const bots = Object.entries(d.bots).map(([key, b]) => ({
    id: `b-${key}`, ...b, engine: ENGINE[key], space_id: "sp-0", machine_id: "m1", terminal_id: `t-${key}`, created_at: sec - 86400 * 20, updated_at: sec - 600, archived_at: null,
    dossier_version: 3, open_items: 1, open_asks: 0, terminal_title: d.chats[key].title, cwd: "/Users/me/work/summer", reachable: true, machine_online: true, agent_present: true, run_status: "idle", run_reporting: true, sleep_state: "active",
    sessions: chats.filter((c) => c.bot === key).map((c) => ({ terminal_id: `t-${c.key}`, task_ref: null, created_at: sec - 7200 })),
  }));
  const runs = chats.map(({ key, bot, text, ask, working }) => ({
    id: `r-${key}`, machine_id: "m1", terminal_id: `t-${key}`, agent: ENGINE[bot], cwd: "/Users/me/work/summer", status: ask ? "waiting" : working ? "working" : "idle", started_at_ms: now - 7_200_000, updated_at_ms: last(key),
    ...(ask ? { request: { id: `q-${key}`, kind: "question", prompt: text, options: ask.map((label, i) => ({ id: `${i}`, label })), source: "hooks", created_at_ms: last(key) } } : {}),
  }));
  const sideChats = chats.filter((c) => c.side).map((c) => ({ terminal_id: `t-${c.key}`, parent_terminal_id: `t-${c.side}`, state: "review", summary: d.handed, title: c.title, machine_id: "m1", created_at_ms: now - 3_000_000, updated_at_ms: last(c.key) }));
  const messages = (key) => ((key === open && d.chats[key].msgs) || []).map(([clock, role, text, day = 0], i) => ({ id: `${key}-${i}`, role, text, at_ms: at(clock, day) + (0) }));
  const draft = (id, title, content, chat, ago = 180) => ({ id, title, content, status: "active", user_id: "u1", project_group: d.spaces[0], space_id: "sp-0", source_terminal_id: `t-${chat}`, source_machine_id: "m1", pinned: false, archived: false, tags: [], cloud_id: `c-${id}`, cloud_ref: null, cloud_synced_at: sec - 120, created_at: now - (ago + 900) * 1000, updated_at: now - ago * 1000 });
  const drafts = [draft("d0c00001", d.doc.title, d.doc.content, "pm"), ...d.docs.map(([bot, title, content], i) => draft(`d0c0001${i}`, title, content, bot, [90_000, 120, 100_000][i]))];
  const design = { id: "oa_homepage", user_id: "u1", artifact_type: "design", title: d.canvasTitle, space_id: "sp-0", terminal_id: "t-design", bot_id: "b-design", created_at: now - 3_600_000, updated_at: now - 240_000 };
  // One table: what customers asked for, ranked
  const names = d.table.columns;
  const table = {
    id: "db-1", name: d.table.name, project_group: d.spaces[0], space_id: "sp-0", row_count: d.table.rows.length, created_at: now - 7_200_000, updated_at: now - 300_000,
    columns: [
      { id: "n", name: names[0], type: "number" },
      { id: "s", name: names[1], type: "select", options: d.table.statuses.map((name, i) => ({ name, color: ["green", "blue", "gray"][i] })) },
      { id: "o", name: names[2], type: "text" },
    ],
    views: [{ id: "v-1", name: names[3], type: "table", filters: [], sorts: [] }],
  };
  const rows = d.table.rows.map(([title, n, s, o], i) => ({ id: `row-${i}`, database_id: "db-1", title, properties: { n, s: d.table.statuses[s], o }, has_content: false, created_at: sec - 7200 + i, updated_at: sec - 300 }));
  const hub = (p, query) => {
    if (p === "/api/open-artifacts") return { artifacts: [design] };
    if (p.startsWith("/api/open-artifacts/")) {
      if (p.endsWith("/files")) return { files: Object.entries(d.canvas).map(([file, text]) => ({ path: file, size: text.length, hash: `${file}:${text.length}`, updated_at: design.updated_at })) };
      if (p.endsWith("/file")) return d.canvas[query.get("path")];
      return { artifact: design, files: [] };
    }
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
    if (/^\/api\/bots\/b-\w+\/skills$/.test(p)) return { bot_id: p.split("/")[3], machine_id: "m1", cwd: null, configured_skills: d.skills.map(([name]) => ({ bot_id: p.split("/")[3], skill_name: name, source_path: `~/.claude/skills/${name}`, enabled: true, updated_at: sec - 86400 })), available_skills: d.skills.map(([name, description]) => ({ name, description, source_path: `~/.claude/skills/${name}`, scope: "user" })), machine_online: true, machine_error: null };
    const chat = p.match(/\/terminals\/t-(\w+)\/(session-view|transcript)$/);
    if (chat) return { terminal_id: `t-${chat[1]}`, machine_id: "m1", found: true, messages: messages(chat[1]), usage: null, active_run: null, queued_prompts: [], activity: "idle", revision_ms: now };
    const fixed = {
      "/api/auth/me": { id: "u1", email: "me@example.com", name: d.me },
      "/api/bootstrap": { snapshot_seq: 1, last_focused_terminal_id: `t-${open}`, machines: [machine], terminals, workspace_groups: [], workspace_layouts: [], machine_stats: [], control_leases: [], agent_sessions: [], agent_session_seen: {}, agent_browsers: [], agent_runs: runs, side_chats: sideChats, spaces },
      "/api/machines": [machine], "/api/terminals": terminals, "/api/spaces": spaces, "/api/terminal-bots": bots, "/api/drafts": drafts,
      "/api/settings": { settings: { locale: d.locale, ...LOOKS, "ui.feedbackHintSeen": "1", "cloud.config": JSON.stringify({ baseUrl: "https://cloud.test", token: "t" }) } },
      "/api/version": { version: "2026.721.1", commit: "site" }, "/api/team-rules": { text: "", updated_at: sec },
    };
    if (p in fixed) return fixed[p];
    return /\/(todos|bots|asks|bot-asks|usage|models|agents|comments|history|versions|channels|vault|devices|integrations|tokens|shares|agent-sessions|local-task-refs|orchestrations|work-items|mcp-servers)$/.test(p) ? [] : {};
  };
  const org = { id: "org-1", name: d.org, slug: "acme", logo: null };
  const teams = d.spaces.map((name, i) => ({ id: `team-${i}`, name, slug: `space-${i}`, key: ["OFF", "GRO", "OPS"][i], org }));
  const tasks = d.tasks.map(([n, name, status, who, due]) => ({
    id: `task-${n}`, ref: `OFF-${n}`, kind: "task", name, description: n === 24 ? d.brief : "", version: 1, status, tags: [], startDate: null, dueDate: due, dueHasTime: due.includes("T"),
    assignee: { id: `p-${who}`, name: who }, team: { id: "team-0", name: d.spaces[0] }, path: "", commentCount: n === 24 ? d.comments.length : 0, attachmentCount: 0, publicToken: null, source: null, doneAt: status === "done" ? new Date(now - 86_400_000).toISOString() : null, archivedAt: null,
    createdAt: new Date(now - 5 * 86_400_000 + n * 1000).toISOString(), updatedAt: new Date(now - n * 60_000).toISOString(),
  }));
  const cloud = (url, team) => {
    if (url.pathname === "/api/me") return { user: { id: "cu1", name: d.me }, personalKey: "ME" };
    if (url.pathname === "/api/teams") return { teams };
    if (url.pathname === "/api/tasks") return { tasks: url.searchParams.get("kind") === "doc" || team !== "team-0" ? [] : tasks };
    const about = url.pathname.match(/^\/api\/tasks\/task-(\d+)\/(comments|attachments)$/);
    if (about) return about[1] === "24" && about[2] === "comments" ? d.comments.map(([who, body, clock], i) => ({ id: `c-${i}`, body, via: d.people.includes(who) ? "app" : "mcp", createdAt: new Date(at(clock)).toISOString(), author: { id: `p-${who}`, name: who }, attachments: [] })) : [];
    return {};
  };
  return { hub, cloud };
}

const browser = await chromium.launch({ channel: "chrome" });
// An emulated device scale draws the app's canvas frames at half size, so that shot gets a real 2x browser
const realScale = await chromium.launch({ channel: "chrome", args: ["--force-device-scale-factor=2", "--window-size=1280,887"] });

async function shoot(lang, name, { open, now, phone = false, frames = false, size, act }) {
  if (only && !`${name}-${lang}`.includes(only)) return;
  const d = DATA[lang];
  const { hub, cloud } = answers(d, open, now);
  const context = await (frames ? realScale : browser).newContext({
    ...(frames && !phone ? { viewport: null } : { viewport: size, deviceScaleFactor: 2 }), locale: lang === "zh" ? "zh-CN" : "en-US", timezoneId: Intl.DateTimeFormat().resolvedOptions().timeZone, colorScheme: "light", reducedMotion: "reduce", ...(phone ? { hasTouch: true, isMobile: true } : {}),
  });
  const page = await context.newPage();
  page.setDefaultTimeout(8000);
  await page.clock.setSystemTime(now);
  // Text is a file of the canvas
  const reply = (route, data, headers = {}) => route.fulfill({ status: 200, contentType: typeof data === "string" ? "text/plain; charset=utf-8" : "application/json", headers, body: typeof data === "string" ? data : JSON.stringify(data) });
  await page.route((url) => url.host === new URL(base).host && url.pathname.startsWith("/api/"), (route) => {
    const url = new URL(route.request().url());
    return reply(route, hub(url.pathname, url.searchParams));
  });
  await page.route("https://cloud.test/**", (route) => {
    const headers = { "access-control-allow-origin": "*", "access-control-allow-headers": "*, authorization, content-type, x-offdesk-team", "access-control-allow-methods": "*" };
    if (route.request().method() === "OPTIONS") return route.fulfill({ status: 204, headers });
    return reply(route, cloud(new URL(route.request().url()), route.request().headers()["x-offdesk-team"] ?? null), headers);
  });
  try {
    await page.goto(`${base}/?token=site`, { waitUntil: "load" });
    // A computer opens the latest chat; a phone opens the list
    await page.locator(phone ? '[data-testid="message-agents-b-eng"], [data-testid^="message-row-"]' : '[data-testid="precision-chat-composer"]').first().waitFor();
    await page.waitForTimeout(1500);
    await act?.(page, d);
    await page.mouse.move(0, 0);
    await page.waitForTimeout(500);
    const png = path.join(tmp, `${name}-${lang}.png`);
    await page.screenshot({ path: png, ...(frames && !phone ? { clip: { x: 0, y: 0, ...size } } : {}) });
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

/** On a phone: an agent's own chat (its picture over the list), or a row of the list. */
const openChat = async (page, d, key) => {
  const row = page.locator(`[data-testid="message-row-t-${key}"]`);
  if (await row.count()) await row.first().click();
  else await page.locator('[data-testid="message-agents"]').getByText(d.bots[key].name).first().click();
  await page.locator('[data-testid="precision-chat-composer"]').first().waitFor();
  await page.waitForTimeout(900);
};
const dock = (page, label) => page.locator('[data-testid="precision-mobile-dock"]').getByText(label).click();
/** 项目 › 全部任务, which the page can also open on by itself. */
const allTasks = async (page) => {
  const link = page.locator('[data-testid="projects-all-tasks"]').first();
  const list = page.locator('[data-testid="cloud-multi-list-view"]').first();
  await link.or(list).first().waitFor();
  if (await link.isVisible()) await link.click();
  await list.waitFor();
  await page.waitForTimeout(600);
};
const canvasShown = async (page) => {
  await page.locator('[data-testid="design-canvas-viewer"] iframe').nth(1).waitFor();
  await page.waitForTimeout(1200);
};
// Both 16:10. The small window keeps the words readable on the page; a screen with a side panel needs the room
const DESK = { width: 1120, height: 700 };
const WIDE = { width: 1280, height: 800 };
const PHONE = { width: 390, height: 780 };

await Promise.all(["zh", "en"].map(async (lang) => {
  const morning = at("08:30", 1);
  await Promise.all([
    shoot(lang, "messages", { open: "eng", now: at("19:44"), size: DESK }),
    shoot(lang, "results", { open: "design", now: at("16:02"), frames: true, size: WIDE, act: async (p, d) => { await p.getByText(d.canvasTitle).last().click(); await canvasShown(p); } }),
    shoot(lang, "tasks", { open: "pm", now: at("19:44"), size: DESK, act: async (p) => { await p.locator('[data-testid="precision-nav-tasks"]').first().click(); await allTasks(p); await p.locator('[data-testid="task-row-OFF-24"]').first().click(); await p.waitForTimeout(800); } }),
    shoot(lang, "profile", { open: "eng", now: at("19:30"), size: WIDE, act: async (p, d) => {
      await p.locator('[data-testid="precision-stage-expand"]').first().click();
      await p.locator('[data-testid="precision-stage-tab-agent"]').first().click();
      await p.getByText(/^(规则|Rules) \(\d+\)$/).first().click();
      await p.waitForTimeout(600);
      await p.getByText(d.rules.at(-1)).last().evaluate((el) => el.scrollIntoView({ block: "center" }));
    } }),
    // The same screens for visitors on a phone, where the desktop ones are too small to read
    shoot(lang, "messages-small", { open: "eng", now: at("19:44"), phone: true, size: PHONE }),
    shoot(lang, "chat-small", { open: "csv", now: at("14:36"), phone: true, size: PHONE, act: (p, d) => openChat(p, d, "csv") }),
    shoot(lang, "tasks-small", { open: "pm", now: at("19:44"), phone: true, size: PHONE, act: async (p) => { await dock(p, /^(项目|Projects)$/); await allTasks(p); } }),
    shoot(lang, "phone-task", { open: "pm", now: at("19:44"), phone: true, size: PHONE, act: async (p) => { await dock(p, /^(项目|Projects)$/); await allTasks(p); await p.locator('[data-testid="task-row-OFF-24"]').first().click(); await p.waitForTimeout(800); } }),
    shoot(lang, "phone-eng", { open: "eng", now: at("19:22"), phone: true, size: PHONE, act: (p, d) => openChat(p, d, "eng") }),
    shoot(lang, "phone-outputs", { open: "growth", now: at("18:40"), phone: true, size: PHONE, act: (p) => dock(p, /^(产出|Artifacts)$/) }),
    shoot(lang, "phone-doc", { open: "pm", now: morning, phone: true, size: PHONE, act: async (p, d) => { await dock(p, /^(产出|Artifacts)$/); await p.locator('[data-testid="output-row-draft:d0c00001"]').getByRole("button").first().click(); } }),
  ]);
}));
await browser.close();
await realScale.close();
server.close();
