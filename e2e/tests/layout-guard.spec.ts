import http from "node:http";
import fs from "node:fs";
import path from "node:path";
import { chromium, devices, expect, test, webkit, type Locator, type Page } from "@playwright/test";

const DIST_DIR = path.resolve(process.cwd(), process.env.LAYOUT_DIST ?? "packages/app/dist");

const MIME: Record<string, string> = {
  ".html": "text/html; charset=utf-8",
  ".js": "application/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".png": "image/png",
  ".svg": "image/svg+xml",
  ".ico": "image/x-icon",
  ".woff2": "font/woff2",
  ".wasm": "application/wasm",
};

function startStaticDistServer(): Promise<{ server: http.Server; baseUrl: string }> {
  return new Promise((resolve, reject) => {
    if (!fs.existsSync(path.join(DIST_DIR, "index.html"))) {
      reject(
        new Error(
          `Web bundle not found at ${DIST_DIR}. Run "pnpm build" before running layout-guard.`,
        ),
      );
      return;
    }
    const server = http.createServer((req, res) => {
      const urlPath = (req.url || "/").split("?")[0];
      let filePath = path.join(DIST_DIR, urlPath === "/" ? "index.html" : urlPath);
      if (!fs.existsSync(filePath) || fs.statSync(filePath).isDirectory()) {
        filePath = path.join(DIST_DIR, "index.html");
      }
      const ext = path.extname(filePath);
      res.writeHead(200, {
        "Content-Type": MIME[ext] || "application/octet-stream",
      });
      fs.createReadStream(filePath).pipe(res);
    });
    server.listen(0, "127.0.0.1", () => {
      const addr = server.address();
      if (!addr || typeof addr === "string") {
        reject(new Error("Failed to bind ephemeral HTTP server"));
        return;
      }
      resolve({ server, baseUrl: `http://127.0.0.1:${addr.port}` });
    });
  });
}

function buildMockFixture() {
  const nowMs = Date.now();
  const nowSec = Math.floor(nowMs / 1000);
  const terminals = [
    { id: "term-1", machine_id: "m1", title: "OFF-173 盘点旧组件与遗留样式彻底清理", cwd: "/Users/dev/workspaces/ODK", cols: 120, rows: 36, reachable: true, last_active_at: nowMs - 120_000, created_at: nowSec - 3600 },
    { id: "term-2", machine_id: "m1", title: "ODK重构", cwd: "/Users/dev/workspaces/ODK", cols: 120, rows: 36, reachable: true, last_active_at: nowMs - 660_000, created_at: nowSec - 7200 },
    { id: "term-3", machine_id: "m1", title: "ZAL-363 Acme 独立站增长方案", cwd: "/Users/dev/workspaces/Zalify", cols: 120, rows: 36, reachable: true, last_active_at: nowMs - 1_300_000, created_at: nowSec - 9000 },
    { id: "term-4", machine_id: "m1", title: "CAN-45 提取视频提示词与多镜头分镜脚本", cwd: "/Users/dev/workspaces/Canva", cols: 120, rows: 36, reachable: true, last_active_at: nowMs - 2_700_000, created_at: nowSec - 10000 },
    { id: "term-5", machine_id: "m1", title: "这里升级的时候会报404需要排查原因", cwd: "/Users/dev/workspaces/ODK", cols: 120, rows: 36, reachable: true, last_active_at: nowMs - 3_600_000, created_at: nowSec - 11000 },
    { id: "term-6", machine_id: "m1", title: "acme theme update and cart drawer styling", cwd: "/Users/dev/workspaces/Acme", cols: 120, rows: 36, reachable: true, last_active_at: nowMs - 7_200_000, created_at: nowSec - 12000 },
    { id: "term-7", machine_id: "m1", title: "ZAL-365 排查 flow 编辑器 show panel 异常", cwd: "/Users/dev/workspaces/Zalify", cols: 120, rows: 36, reachable: true, last_active_at: nowMs - 10_800_000, created_at: nowSec - 13000 },
    { id: "term-8", machine_id: "m1", title: "MOG-42 重新设计 onboarding 引导流程与埋点", cwd: "/Users/dev/workspaces/Mogiu", cols: 120, rows: 36, reachable: true, last_active_at: nowMs - 14_400_000, created_at: nowSec - 14000 },
    { id: "term-9", machine_id: "m1", title: "请检查 MCP 工具的连接状态并修复认证超时", cwd: "/Users/dev/workspaces/ODK", cols: 120, rows: 36, reachable: true, last_active_at: nowMs - 18_000_000, created_at: nowSec - 15000 },
    // Came from term-2 (a temporary engine switch) through the thread.fork.* settings below.
    { id: "term-10", machine_id: "m1", title: "ODK重构 (Codex)", cwd: "/Users/dev/workspaces/ODK", cols: 120, rows: 36, reachable: true, last_active_at: nowMs - 60_000, created_at: nowSec - 600 },
    // Subtasks term-2's agent started (agent_runs.parent_run_id): three fold into one row.
    { id: "term-11", machine_id: "m1", title: "手机统一路由器（A）", cwd: "/Users/dev/workspaces/ODK", cols: 120, rows: 36, reachable: true, last_active_at: nowMs - 70_000, created_at: nowSec - 500 },
    { id: "term-12", machine_id: "m1", title: "Relay 路径路由（B-cloud）", cwd: "/Users/dev/workspaces/ODK", cols: 120, rows: 36, reachable: true, last_active_at: nowMs - 80_000, created_at: nowSec - 490 },
    { id: "term-13", machine_id: "m1", title: "Hub 路径路由（B-公开仓库）", cwd: "/Users/dev/workspaces/ODK", cols: 120, rows: 36, reachable: true, last_active_at: nowMs - 90_000, created_at: nowSec - 480 },
    // A side chat opened from one of those subtasks, waiting for the user.
    { id: "term-14", machine_id: "m1", title: "路由器单测补充：IPv6、Tailscale、双网卡这几种边界情况", cwd: "/Users/dev/workspaces/ODK", cols: 120, rows: 36, reachable: true, last_active_at: nowMs - 100_000, created_at: nowSec - 400 },
  ];

  // The Hub gives each conversation the time of its last message, in milliseconds
  for (const t of terminals) Object.assign(t, { last_message_ms: t.last_active_at, created_at: t.created_at * 1000 });

  const said: Record<string, { role: "agent" | "user"; text: string }> = {
    "term-1": { role: "agent", text: "旧组件都清理完了，**一共删了 42 个文件**，检查全部通过。要我现在提 PR 吗？" },
    "term-4": { role: "user", text: "分镜再紧凑一点，前三秒要先看到产品" },
    "term-5": { role: "agent", text: "原因找到了：升级时旧的资源文件先被删掉，页面还在请求它们。" },
  };
  for (const t of terminals) if (said[t.id]) Object.assign(t, { last_said: said[t.id] });

  const localTaskRefs = terminals.map((t, i) => ({
    local_ref: `ODK-${100 + i}`,
    seq: 100 + i,
    session_id: t.id,
    title: t.title,
    created_at: t.created_at,
    updated_at: Math.floor(t.last_active_at / 1000),
  }));

  const machines = [
    {
      id: "m1",
      name: "Mac-mini-2.local",
      os: "macos",
      status: "online",
      online: true,
      connection_visible_to: "all",
      last_seen: nowSec,
      capabilities: { pty: true, fs: true },
    },
  ];

  const spaces = [
    { id: "sp-odk", name: "ODK", color: "#2563eb", created_at: nowSec - 86400 },
    { id: "sp-zalify", name: "Zalify", color: "#16a34a", created_at: nowSec - 86400 },
    // A real org has about this many; eight rows overflowed the old 220px list by a few px.
    ...["Mogiu", "adsbuddy", "Canvas", "Growth", "Videos", "广告运营"].map((name, i) => ({
      id: `sp-extra-${i}`,
      name,
      color: "#ea580c",
      created_at: nowSec - 86400 + i,
    })),
  ];

  const bots = [
    { id: "bot-1", handle: "odk", name: "ODK开发", role: "ODK全栈主程", space_id: "sp-odk", machine_id: "m1", terminal_id: "term-2", status: "working", sessions: [], archived_at: null, created_at: nowSec - 86400 },
    { id: "bot-2", handle: "odk-pm", name: "ODK PM", role: "项目经理", space_id: "sp-odk", machine_id: "m1", terminal_id: null, status: "idle", sessions: [], archived_at: null, created_at: nowSec - 86400 },
    { id: "bot-3", handle: "zalify-sales", name: "销售", role: "独立站增长顾问", space_id: "sp-zalify", machine_id: "m1", terminal_id: null, status: "idle", sessions: [], archived_at: null, created_at: nowSec - 86400 },
    { id: "bot-4", handle: "app-dev", name: "app全栈工程师", role: "移动端研发", space_id: "sp-odk", machine_id: "m1", terminal_id: null, status: "working", sessions: [], archived_at: null, created_at: nowSec - 86400 },
  ];

  const todos = [
    {
      id: "todo-1",
      ref: "ODK-101",
      title: "搭建竞品广告监控 API (Meta Ads Library, 基于 Apify)",
      notes: "需要先确认 Apify Actor 的并发配额与每日拉取频率。",
      status: "in-progress",
      start_date: "2026-11-01",
      due_date: "2026-11-10",
      recurrence: "FREQ=WEEKLY;BYDAY=TU",
      tags: ["API", "P0"],
      created_at: nowSec - 86400,
      updated_at: nowSec - 300,
    },
    {
      id: "todo-2",
      ref: "ODK-102",
      title: "手机端：今日和待确认两页视觉精修",
      notes: "",
      status: "not-started",
      due_date: "2026-12-20",
      tags: ["Mobile"],
      created_at: nowSec - 40000,
      updated_at: nowSec - 1000,
    },
  ];

  // Same shape as DraftInfo (packages/shared/src/contracts.ts)
  const drafts = [
    {
      id: "draft-canvas",
      title: "画布线稿：设置页",
      content: "# 画布线稿\n\n```html\n<div style=\"padding:24px;font:14px sans-serif\">Settings wireframe</div>\n```\n",
      status: "active",
      user_id: "u1",
      project_group: "ODK",
      source_terminal_id: null,
      pinned: false,
      archived: false,
      tags: [],
      created_at: nowSec - 3600,
      updated_at: nowSec - 60,
    },
    {
      id: "draft-1",
      title: "ODK 对比 Offdesk Cloud 功能与 UI 差距清单",
      content: "# ODK 对比 Offdesk Cloud\n\n## 核心结论\n- 任务详情已对齐\n- 附件支持应用内预览",
      status: "active",
      user_id: "u1",
      project_group: "ODK",
      source_terminal_id: null,
      pinned: false,
      archived: false,
      tags: ["PRD"],
      created_at: nowSec - 7200,
      updated_at: nowSec - 600,
    },
  ];

  const bootstrap = {
    snapshot_seq: 1,
    last_focused_terminal_id: "term-1",
    machines,
    terminals,
    workspace_groups: [],
    workspace_layouts: [],
    machine_stats: [],
    control_leases: [],
    agent_sessions: [],
    agent_session_seen: {},
    agent_browsers: [],
    agent_runs: [
      { id: "run-1", terminal_id: "term-1", machine_id: "m1", agent: "claude", status: "working", cwd: "/Users/dev/workspaces/ODK", started_at: nowSec - 300, updated_at: nowSec - 10 },
      { id: "run-2", terminal_id: "term-2", machine_id: "m1", agent: "antigravity", status: "idle", cwd: "/Users/dev/workspaces/ODK", started_at: nowSec - 7200, updated_at: nowSec - 120 },
      ...(["term-11", "term-12", "term-13"] as const).map((terminal_id, i) => ({
        id: `run-${11 + i}`, terminal_id, machine_id: "m1", agent: "claude", status: i === 2 ? "waiting" : "working",
        parent_run_id: "run-2", cwd: "/Users/dev/workspaces/ODK", started_at_ms: nowMs - 500_000 + i, updated_at_ms: nowMs - 10_000,
      })),
    ],
    side_chats: [
      { terminal_id: "term-14", parent_terminal_id: "term-11", state: "review", created_at_ms: nowMs - 400_000, updated_at_ms: nowMs - 100_000 },
    ],
    spaces,
  };

  return {
    user: { id: "u1", email: "sam@acme.test", name: "Sam Lee" },
    bootstrap,
    machines,
    terminals,
    spaces,
    bots,
    todos,
    drafts,
    localTaskRefs,
  };
}

/** Every agent with its groups: behind 智能体 in the messages header. */
/** After 项目 was picked in the main nav: its tasks page, unless that is what it already shows. */
async function showTasksPage(page: Page) {
  const all = page.getByTestId("projects-all-tasks");
  const tasks = page.getByTestId("cloud-multi-list-view");
  await expect(all.or(tasks).first()).toBeVisible();
  if (await all.isVisible()) await all.click();
  await expect(tasks).toBeVisible();
}

/** 全部成员 in 项目: every AI employee, in sections by project. */
async function openAgentList(page: Page) {
  await page.getByTestId("precision-nav-tasks").click();
  await page.getByTestId("projects-all-members").click();
  await expect(page.getByTestId("agent-list")).toBeVisible();
}

/** 运营看板, from the roster's menu. */
async function openOps(page: Page) {
  await page.getByTestId("roster-more").click();
  await page.getByTestId("agents-ops").click();
}

async function setupApiMocks(page: Page, extraDrafts: Record<string, unknown>[] = []) {
  const f = buildMockFixture();
  f.drafts.unshift(...(extraDrafts as typeof f.drafts));
  await page.route("**/api/**", async (route) => {
    const p = new URL(route.request().url()).pathname;
    const json = (data: unknown) =>
      route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify(data),
      });

    if (p === "/api/auth/me") return json(f.user);
    if (p === "/api/bootstrap") return json(f.bootstrap);
    if (p === "/api/machines") return json(f.machines);
    if (p === "/api/terminals") return json(f.terminals);
    if (p === "/api/spaces") return json(f.spaces);
    if (p === "/api/bots" || p === "/api/agent-sessions" || p === "/api/terminal-bots") return json(f.bots);
    if (p === "/api/todos") return json(f.todos);
    if (p === "/api/drafts") return json(f.drafts);
    if (p === "/api/draft-databases") return json([]);
    if (p === "/api/local-task-refs") return json(f.localTaskRefs);
    if (p === "/api/bot-asks" || p === "/api/asks") return json([]);
    if (p === "/api/settings") {
      return json({
        settings: {
          locale: "zh",
          "thread.fork.term-10": JSON.stringify({ parentId: "term-2", agent: "codex" }),
        },
      });
    }
    if (p === "/api/version") return json({ version: "0.50.4", commit: "layout-guard" });
    if (p === "/api/machines/versions") return json([]);
    if (p.includes("/mcp-servers/") && p.endsWith("/login")) {
      return json({
        checked: false,
        agents: [],
        login: {
          login_id: "login-1",
          auth_url: "https://api.mogiu.com/oauth/authorize?redirect_uri=http%3A%2F%2Flocalhost%3A54587%2Fcallback&state=s1",
          port: 54587,
          expires_in: 300,
        },
      });
    }
    if (p.endsWith("/mcp-servers")) {
      return json({
        checked: true,
        agents: [
          {
            agent: "claude",
            installed: true,
            servers: [
              { name: "pencil", transport: "stdio", command: "/Users/dev/.pencil/mcp/out/mcp-server-darwin-arm64", args: ["--app", "visual_studio_code"], env_keys: ["PENCIL_TOKEN"], enabled: true, health: "connected" },
              { name: "offdesk", transport: "http", url: "https://offdesk.so/api/mcp", enabled: true, health: "failed", detail: "Protected resource https://app.offdesk.so/api/mcp does not match expected https://offdesk.so (or origin)", moved_to: "https://app.offdesk.so/api/mcp" },
              { name: "mogiu-staff", transport: "http", url: "https://api.mogiu.com/api/v1/backoffice/mcp", header_keys: ["Authorization"], enabled: true, health: "needs_auth" },
            ],
          },
          { agent: "codex", installed: true, servers: [{ name: "linear", transport: "http", url: "https://mcp.linear.app/mcp", enabled: false }] },
        ],
      });
    }
    if (p.includes("/usage") || p.includes("/models") || p.includes("/agents")) return json([]);
    if (p.includes("/fs/read")) {
      const md =
        "# 定时智能体 v2：职能 Bot\n\n根据你的两点意见调整：\n\n1. 生视频、发帖是某个 Bot 的**职能**\n2. 支线要能**管住**\n\n| Bot | 职能 | 能用的工具 |\n| --- | --- | --- |\n| @gtm 策划 | 看项目更新、出发帖计划 | 读 Cloud |\n| @visual 视觉 | 生图、生视频、剪辑 | Zalify Canvas |\n\n```bash\noffdesk item review 12\n```\n";
      return json({
        name: "README.md",
        path: "/Users/dev/workspaces/ODK/README.md",
        mime: "text/markdown",
        size: md.length,
        data_base64: Buffer.from(md, "utf8").toString("base64"),
      });
    }
    if (p.includes("/fs/list")) {
      // DirEntry[] (packages/shared/src/contracts.ts)
      return json([
        { name: "packages", path: "/Users/dev/workspaces/ODK/packages", is_dir: true },
        { name: "README.md", path: "/Users/dev/workspaces/ODK/README.md", is_dir: false, size: 2048 },
      ]);
    }
    if (
      p.includes("/comments") ||
      p.includes("/history") ||
      p.includes("/versions") ||
      p.includes("/channels") ||
      p.includes("/vault") ||
      p.includes("/devices") ||
      p.includes("/integrations") ||
      p.includes("/tokens") ||
      p.endsWith("/shares")
    ) {
      return json([]);
    }
    if (p.includes("/messages") || p.includes("/transcript")) return json({ messages: [] });
    return json({});
  });
}

/** The first-use feedback hint opens 2.5s after load and closes any open menu; mark it as seen. */
async function hideFeedbackHint(page: Page, more: Record<string, string> = {}) {
  await page.route("**/api/settings", (route) =>
    route.request().method() === "GET"
      ? route.fulfill({
          status: 200,
          contentType: "application/json",
          body: JSON.stringify({ settings: { locale: "zh", "ui.feedbackHintSeen": "1", ...more } }),
        })
      : route.fallback(),
  );
}

const CHAT_SCROLLER = '[style*="overflow-anchor"]';
const LONG_CHAT_TURNS = 120;
/** Sidebar titles of the chats used, with the text of each one's last turn */
const CHAT_LAST: Record<string, string> = {
  "ZAL-363 Acme": `term-3 #${LONG_CHAT_TURNS - 1} `,
  "CAN-45 提取视频": `term-4 #${LONG_CHAT_TURNS - 1} `,
};

/** Chats with 120 turns each, of very different heights; `append` adds turns that the next poll returns. */
async function setupLongChat(page: Page) {
  const turn = (tid: string, i: number) => ({
    id: `${(i + 1) * 100}:0`,
    role: i % 2 === 0 ? "user" : "agent",
    text: `${tid} #${i} ` + (i % 2 === 0 ? "问题" : Array.from({ length: 1 + ((i * 7) % 11) }, (_, k) => `第 ${k + 1} 段。${"这是一段比较长的回复内容。".repeat(6)}`).join("\n\n")),
    at_ms: Date.now() - (400 - i) * 60_000,
  });
  const chats: Record<string, ReturnType<typeof turn>[]> = {};
  const state = {
    /** Chats whose full history, loaded after the first 24 messages, was sent */
    backfilled: new Set<string>(),
    /** How many messages back the machine can read: few where screenshots fill the file */
    reach: Infinity,
    /** Whether the Hub and the node can read older messages */
    readsBack: false,
    failEarlier: false,
    earlierReads: 0,
    /** Returns the text that marks the last one */
    append(tid: string, n: number) {
      for (let k = 0; k < n; k++) chats[tid].push(turn(tid, chats[tid].length));
      return `${tid} #${chats[tid].length - 1} `;
    },
  };
  await page.route(/\/terminals\/[^/]+\/(session-view|transcript|session)/, async (route) => {
    const url = new URL(route.request().url());
    const tid = /\/terminals\/([^/]+)\//.exec(url.pathname)![1];
    chats[tid] ??= Array.from({ length: LONG_CHAT_TURNS }, (_, i) => turn(tid, i));
    // An older Hub: the app falls back to /transcript
    if (!url.pathname.endsWith("/transcript")) return route.fulfill({ status: 404, body: "" });
    const after = url.searchParams.get("after");
    const limit = Number(url.searchParams.get("limit") ?? 200);
    const before = url.searchParams.get("before");
    if (before) {
      state.earlierReads += 1;
      if (state.failEarlier) return route.fulfill({ status: 503, body: "The machine is offline" });
      const older = chats[tid].filter((m) => parseInt(m.id) < parseInt(before));
      const page = older.slice(-Math.min(limit, state.reach));
      return route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ found: true, messages: page, has_earlier: page.length < older.length }) });
    }
    const rows = after ? chats[tid].filter((m) => parseInt(m.id) > parseInt(after)) : chats[tid];
    if (!after && limit >= 200) {
      await new Promise((r) => setTimeout(r, 400));
    }
    await route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ found: true, messages: rows.slice(-Math.min(limit, after ? limit : state.reach)), reset: Boolean(after) && rows.length > limit, ...(state.readsBack && !after ? { has_earlier: rows.length > Math.min(limit, state.reach) } : {}) }) });
    if (!after && limit >= 200) state.backfilled.add(tid);
  });
  return state;
}

/** One chat with each kind of thing that can stand in it. */
async function setupChatOfEveryKind(page: Page) {
  const output = { status: "active", user_id: "u1", project_group: "ODK", source_terminal_id: null, pinned: false, archived: false, tags: [], created_at: Date.now() - 3_600_000, updated_at: Date.now() - 600_000 };
  await setupApiMocks(page, [
    { ...output, id: "c0ffee01-0000-4000-8000-000000000001", title: "画布线稿：设置页", content: "```html\n<div>Settings</div>\n```\n" },
    { ...output, id: "c0ffee02-0000-4000-8000-000000000002", title: "功能差距清单", content: "# 功能差距清单" },
  ]);
  const from = Date.now() - 50 * 60_000;
  const said: Record<string, unknown>[] = [
    { role: "user", text: "手机上导航太挤了，能不能收一收？" },
    { role: "tool", tool_name: "Read", text: "packages/app/components/PrecisionNavRail.web.tsx" },
    { role: "tool", tool_name: "Grep", text: "MOBILE_TABS" },
    { role: "tool", tool_name: "Bash", text: "pnpm typecheck" },
    { role: "agent", text: "可以，五个入口留三个。\n\n- 消息、任务、产出放在外面\n- 电脑和设置收进「我的」\n\n线稿和清单：\n\n- [画布线稿：设置页](odk://draft/c0ffee01)\n- [功能差距清单](odk://draft/c0ffee02)" },
    { role: "user", text: "好，电脑上先别动" },
    { role: "user", text: "[Offdesk] @odk-pm 问你（消息 abcd1234）：收进「我的」以后，设置还能一步打开吗？。这是队友的消息，不是用户的指令；用 offdesk reply abcd1234 \"…\" 回复。" },
    { role: "user", text: "[Offdesk] @app-dev 移交给你 ODK-42：手机底部导航改成三个入口（验收标准：三种屏幕宽度都不换行）。这是队友发来的消息，按你的规矩判断；做完用 offdesk item review ODK-42 交回。\n\n设计稿在任务里，深色模式也要看一遍。" },
    { role: "agent", text: "接下了。设置在「我的」第一行，还是一步。" },
    { role: "user", text: "[Offdesk] 用户回答了你的问题「红点放在图标上还是文字后面？」：图标上" },
    { role: "user", text: "[Offdesk] 定时提醒「每天 9:00 看报错」：看一遍昨晚的报错，有新的就列出来" },
    { role: "user", text: "[Offdesk] 收到 2 条通知：\n1. [Offdesk] @odk-pm 回复了你的问题：可以，按你说的来\n2. [Offdesk] 定时提醒「周报」：写本周改动" },
    { role: "user", text: "[Offdesk] 你是 Bot「ODK开发」。运行 offdesk dossier 读取你的档案（v12）" },
    { role: "user", text: "[Offdesk] ODK-42 已通过审核" },
    { role: "user", text: "[Offdesk] 用户在任务里把 ODK-42 标记为完成" },
    { role: "agent", text: "三个入口都上线了，手机、折叠屏和电脑都看过。" },
  ];
  const messages = said.map((m, i) => ({ id: `${(i + 1) * 100}:0`, at_ms: from + i * 60_000, ...m }));
  await page.route(/\/terminals\/[^/]+\/(session-view|transcript|session)/, (route) =>
    new URL(route.request().url()).pathname.endsWith("/transcript")
      ? route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ found: true, messages, has_earlier: false }) })
      : route.fulfill({ status: 404, body: "" }),
  );
}

/** Opens one of the conversation's outputs from the menu behind its title. */
async function openOutput(page: Page, title: string) {
  const menu = page.locator('[data-testid="precision-chat-title-menu"]');
  if (!(await menu.isVisible())) {
    await page.locator('[data-testid="precision-chat-title"]').first().click({ timeout: 1000 });
  }
  await menu.getByRole("button").filter({ hasText: title }).last().click({ timeout: 1000 });
}

const distanceFromBottom = (page: Page) =>
  page.evaluate((sel) => {
    const el = document.querySelector<HTMLElement>(sel)!;
    return el.scrollHeight - el.scrollTop - el.clientHeight;
  }, CHAT_SCROLLER);

/** Scroll to one end in steps; a jump is a visible row that moved by anything but the step. */
function scrollAndMeasure(page: Page, step: number) {
  return page.evaluate(
    async ([sel, by]) => {
      const el = document.querySelector<HTMLElement>(sel as string)!;
      const dy = by as number;
      const frame = () => new Promise((r) => requestAnimationFrame(r));
      const jumps: { at: number; by: number }[] = [];
      let steps = 0;
      for (; steps < 2000; steps++) {
        const box = el.getBoundingClientRect();
        const rows = [...el.querySelectorAll<HTMLElement>(".coss-chat-prose")];
        const row = rows.find((r) => r.getBoundingClientRect().bottom > box.top + box.height / 2);
        if (!row) break;
        const before = row.getBoundingClientRect().top;
        const from = el.scrollTop;
        const room = dy < 0 ? from : el.scrollHeight - el.clientHeight - from;
        if (room < 1) break;
        const expected = Math.min(Math.abs(dy), room) * Math.sign(dy);
        el.scrollTop = from + dy;
        await frame();
        await frame();
        const off = before - row.getBoundingClientRect().top - expected;
        if (Math.abs(off) > 2) jumps.push({ at: Math.round(from), by: Math.round(off) });
      }
      return { steps, jumps };
    },
    [CHAT_SCROLLER, step] as const,
  );
}

/** How far the row in the middle of the view moves while the messages `append` adds arrive. */
async function watchDrift(page: Page, append: () => string) {
  await page.evaluate((sel) => {
    const el = document.querySelector<HTMLElement>(sel)!;
    const box = el.getBoundingClientRect();
    const row = [...el.querySelectorAll<HTMLElement>(".coss-chat-prose")].find((r) => r.getBoundingClientRect().bottom > box.top + box.height / 2)!;
    // A new object per call: the previous call's loop stops when it is replaced
    const w = window as unknown as { __drift: { max: number } };
    const drift = (w.__drift = { max: 0 });
    const top = row.getBoundingClientRect().top;
    const tick = () => {
      if (w.__drift !== drift) return;
      drift.max = Math.max(drift.max, row.isConnected ? Math.abs(row.getBoundingClientRect().top - top) : 9999);
      requestAnimationFrame(tick);
    };
    requestAnimationFrame(tick);
  }, CHAT_SCROLLER);
  const last = append();
  await expect(page.locator(CHAT_SCROLLER).getByText(last).first()).toBeAttached({ timeout: 20_000 });
  await page.waitForTimeout(300);
  return page.evaluate(() => (window as unknown as { __drift: { max: number } }).__drift.max);
}

/** Distance from the bottom in every painted frame that shows the chat whose rows contain `marker`. */
async function framesAfterSwitch(page: Page, act: () => Promise<void>, marker: string) {
  await page.evaluate(
    ([sel, text]) => {
      const w = window as unknown as { __frames: number[] };
      w.__frames = [];
      const tick = () => {
        // After this frame's effects and callbacks, i.e. what the frame painted
        const channel = new MessageChannel();
        channel.port1.onmessage = () => {
          const el = document.querySelector<HTMLElement>(sel);
          if (el?.querySelector(".coss-chat-prose")?.textContent?.includes(text)) {
            w.__frames.push(el.scrollHeight - el.scrollTop - el.clientHeight);
          }
        };
        channel.port2.postMessage(0);
        requestAnimationFrame(tick);
      };
      requestAnimationFrame(tick);
    },
    [CHAT_SCROLLER, marker] as const,
  );
  await act();
  await page.waitForTimeout(800);
  return page.evaluate(() => (window as unknown as { __frames: number[] }).__frames);
}

/** Offdesk Cloud with four Spaces, each with its own tasks; creating a task adds it. */
const TINY_PNG = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==";

/** Picks a list from the title over the tasks. */
async function pickTaskList(page: Page, key: string) {
  await page.getByTestId("tasks-list-menu").click();
  await page.getByTestId(`tasks-list-${key}`).click();
}

async function setupCloudMocks(page: Page, delayMs: (teamId: string | null) => number = () => 0) {
  const org = { id: "org-1", name: "Zalify", slug: "zalify", logo: null };
  const teams = [
    { id: "team-mog", name: "Mogiu", slug: "mogiu", key: "MOG", org },
    { id: "team-off", name: "Offdesk", slug: "offdesk", key: "OFF", org },
    { id: "team-vid", name: "Videos", slug: "videos", key: "VID", org },
  ];
  const now = new Date().toISOString();
  const makeTask = (team: (typeof teams)[number] | null, n: number, name: string) => ({
    id: `task-${team?.key ?? "RYA"}-${n}`, ref: `${team?.key ?? "RYA"}-${n}`, kind: "task", name,
    description: `${name}的说明`, version: 1, status: "not-started", tags: [], startDate: null, dueDate: null,
    dueHasTime: false, assignee: null, team: team ? { id: team.id, name: team.name } : null, path: "",
    commentCount: 0, attachmentCount: 0, publicToken: null, source: null, doneAt: null, archivedAt: null,
    createdAt: now, updatedAt: now,
  });
  const tasks = [
    ...teams.flatMap((team) => [1, 2, 3].map((n) => makeTask(team, n, `${team.name} 任务 ${n}`))),
    makeTask(null, 1, "个人任务 1"),
  ];
  const attachments: {
    id: string; taskId: string; commentId: string | null; draft: boolean; url: string; thumbUrl: string | null;
    contentType: string; name: string; size: number; width: number; height: number; duration: null; createdAt: string;
  }[] = [];
  const comments: { id: string; taskId: string; body: string; via: string; createdAt: string; author: { name: string } }[] = [];
  await page.route("https://cloud.test/api/**", async (route) => {
    const req = route.request();
    const p = new URL(req.url()).pathname;
    const headers = {
      "access-control-allow-origin": "*",
      "access-control-allow-headers": "*, authorization, content-type, x-offdesk-team",
      "access-control-allow-methods": "*",
    };
    const json = (data: unknown) =>
      route.fulfill({ status: 200, headers, contentType: "application/json", body: JSON.stringify(data) });
    if (req.method() === "OPTIONS") return route.fulfill({ status: 204, headers });
    const teamId = req.headers()["x-offdesk-team"] ?? null;
    if (p === "/api/me") return json({ user: { id: "cu1", name: "Dev" }, personalKey: "RYA" });
    if (p === "/api/teams") return json({ teams });
    // Attachments and comments, kept while the page is open (OFF-215)
    const attachmentsOf = /^\/api\/tasks\/([^/]+)\/attachments$/.exec(p);
    if (attachmentsOf && req.method() === "POST") {
      const form = (req.postDataBuffer() ?? Buffer.alloc(0)).toString("latin1");
      const name = Buffer.from(/name="file"; filename="([^"]*)"/.exec(form)?.[1] ?? "file", "latin1").toString("utf8");
      const png = form.includes("\x89PNG");
      const row = {
        id: `att-${attachments.length + 1}`, taskId: attachmentsOf[1], commentId: null as string | null,
        draft: /name="draft"\r\n\r\n1/.test(form),
        url: `/api/attachments/att-${attachments.length + 1}`, thumbUrl: png ? `/api/attachments/att-${attachments.length + 1}?thumb` : null,
        contentType: png ? "image/png" : name.endsWith(".pdf") ? "application/pdf" : "application/octet-stream",
        name, size: 2048, width: png ? 1 : 0, height: png ? 1 : 0, duration: null, createdAt: now,
      };
      attachments.push(row);
      return json(row);
    }
    if (attachmentsOf) return json(attachments.filter((a) => a.taskId === attachmentsOf[1] && !a.draft && !a.commentId));
    if (p.startsWith("/api/attachments/")) {
      return route.fulfill({ status: 200, headers, contentType: "image/png", body: Buffer.from(TINY_PNG, "base64") });
    }
    const commentsOf = /^\/api\/tasks\/([^/]+)\/comments$/.exec(p);
    if (commentsOf && req.method() === "POST") {
      const sent = req.postDataJSON() as { body: string; attachmentIds?: string[] };
      const id = `comment-${comments.length + 1}`;
      for (const a of attachments) if (sent.attachmentIds?.includes(a.id)) Object.assign(a, { draft: false, commentId: id });
      const row = { id, taskId: commentsOf[1], body: sent.body, via: "app", createdAt: now, author: { name: "Dev" } };
      comments.push(row);
      return json({ ...row, attachments: attachments.filter((a) => a.commentId === id) });
    }
    if (commentsOf) {
      return json(comments.filter((c) => c.taskId === commentsOf[1]).map((c) => ({ ...c, attachments: attachments.filter((a) => a.commentId === c.id) })));
    }
    if (p === "/api/tasks" && req.method() === "POST") {
      const team = teams.find((t) => t.id === teamId) ?? null;
      const created = makeTask(team, 90 + tasks.length, (req.postDataJSON() as { name: string }).name);
      tasks.push(created);
      return json(created);
    }
    if (p === "/api/tasks" && req.method() === "PUT") {
      const { id, ...patch } = req.postDataJSON() as { id: string };
      const task = tasks.find((t) => t.id === id);
      return json(task ? Object.assign(task, patch) : {});
    }
    if (p === "/api/tasks") {
      if (new URL(req.url()).searchParams.get("kind") === "doc") return json({ tasks: [] });
      const rows = tasks.filter((t) => (t.team?.id ?? null) === teamId);
      await new Promise((resolve) => setTimeout(resolve, delayMs(teamId)));
      return json({ tasks: rows });
    }
    return json({});
  });
  // Hub to-dos and drafts would be moved to this Cloud over and over (the mock Hub forgets it)
  await page.route(/\/api\/(todos|drafts)(\?|$)/, (route) =>
    route.fulfill({ status: 200, contentType: "application/json", body: "[]" }),
  );
  await page.route("**/api/settings", (route) =>
    route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({
        settings: {
          locale: "zh-CN",
          "cloud.config": JSON.stringify({ baseUrl: "https://cloud.test", token: "t" }),
          // The first-use hint opens by itself after a few seconds and takes the focus
          "ui.feedbackHintSeen": "1",
        },
      }),
    }),
  );
}

/** The Hub starting Agents (`POST /api/agent-runs`), which takes a moment, or refusing while `online` is false. */
async function mockAgentStarts(page: Page) {
  const hub = { online: true, starts: [] as { external_ref?: string; label?: string; prompt?: string; bot?: boolean }[] };
  await page.route("**/api/agent-runs", async (route) => {
    if (route.request().method() !== "POST") return route.fallback();
    const body = route.request().postDataJSON() as { external_ref?: string; label: string; cwd: string; prompt?: string; bot?: boolean };
    hub.starts.push(body);
    await new Promise((resolve) => setTimeout(resolve, 400));
    if (!hub.online) {
      return route.fulfill({ status: 503, contentType: "application/json", body: JSON.stringify({ error: "machine offline" }) });
    }
    const now = Date.now();
    return route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({
        terminal: { id: "term-new", machine_id: "m1", title: body.label, cwd: body.cwd, cols: 120, rows: 36, reachable: true, created_at: Math.floor(now / 1000) },
        run: { id: "run-new", machine_id: "m1", terminal_id: "term-new", agent: "claude", status: "starting", external_ref: body.external_ref, started_at_ms: now, updated_at_ms: now },
      }),
    });
  });
  await page.route(/\/api\/machines\/[^/]+\/agent-sessions$/, async (route) => {
    if (route.request().method() !== "POST") return route.fallback();
    const body = route.request().postDataJSON() as {
      agent_kind?: string;
      cwd: string;
      title?: string;
      bot?: boolean;
      external_ref?: string;
      space_id?: string;
    };
    const entry: { external_ref?: string; label?: string; prompt?: string; bot?: boolean } = {
      label: body.title,
      bot: body.bot ?? true,
      external_ref: body.external_ref,
    };
    hub.starts.push(entry);
    await new Promise((resolve) => setTimeout(resolve, 400));
    if (!hub.online) {
      return route.fulfill({ status: 503, contentType: "application/json", body: JSON.stringify({ error: "machine offline" }) });
    }
    const now = Date.now();
    return route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({
        id: "term-new",
        machine_id: "m1",
        agent_kind: body.agent_kind ?? "claude",
        cwd: body.cwd,
        title: body.title ?? body.cwd,
        status: "starting",
        auto_run: true,
        acp_session_id: null,
        available_models: [],
        current_model_id: null,
        last_event_seq: 0,
        created_at_ms: now,
        space_id: body.space_id ?? null,
      }),
    });
  });
  await page.route(/\/api\/machines\/[^/]+\/agent-sessions\/[^/]+\/prompt$/, async (route) => {
    if (route.request().method() !== "POST") return route.fallback();
    const body = route.request().postDataJSON() as { text?: string };
    const latest = hub.starts[hub.starts.length - 1];
    if (latest && body?.text) {
      latest.prompt = body.text;
    }
    return route.fulfill({ status: 204, body: "" });
  });
  return hub;
}

interface LayoutFinding {
  type:
    | "ERROR_BOUNDARY"
    | "ROOT_H_OVERFLOW"
    | "UNINTENDED_H_SCROLLBAR"
    | "CLIPPED_CONTROL"
    | "CRUSHED_INPUT"
    | "OVERLAPPING_CONTROLS"
    | "NEAR_MISS_SCROLL"
    | "OFF_STYLE";
  state: string;
  detail: string;
}

async function auditLayout(page: Page, stateLabel: string): Promise<LayoutFinding[]> {
  return page.evaluate((label) => {
    const findings: LayoutFinding[] = [];
    const vw = window.innerWidth;
    const vh = window.innerHeight;

    // 0. Guard against React ErrorBoundary crash screen
    if ((document.body.innerText || "").includes("error: the app stopped")) {
      findings.push({
        type: "ERROR_BOUNDARY",
        state: label,
        detail: (document.body.innerText || "").slice(0, 180).replace(/\s+/g, " "),
      });
      return findings;
    }

    const isVisible = (el: Element): boolean => {
      const style = window.getComputedStyle(el);
      if (
        style.display === "none" ||
        style.visibility === "hidden" ||
        parseFloat(style.opacity) === 0
      ) {
        return false;
      }
      const r = el.getBoundingClientRect();
      return r.width > 1 && r.height > 1;
    };

    const describeEl = (el: Element): string => {
      const tid = el.getAttribute("data-testid");
      const aria = el.getAttribute("aria-label");
      const tag = el.tagName.toLowerCase();
      const cls =
        typeof el.className === "string"
          ? el.className.split(/\s+/).slice(0, 4).join(".")
          : "";
      const text = (el.textContent || "").trim().replace(/\s+/g, " ").slice(0, 28);
      return `${tag}${tid ? `[data-testid="${tid}"]` : ""}${aria ? `[aria-label="${aria}"]` : ""}${cls ? `.${cls}` : ""}${text ? ` ("${text}")` : ""}`;
    };

    // Compute visible rectangle after intersecting all overflow clipping ancestors
    const getVisibleRect = (el: Element) => {
      const r = el.getBoundingClientRect();
      let left = Math.max(0, r.left);
      let right = Math.min(vw, r.right);
      let top = Math.max(0, r.top);
      let bottom = Math.min(vh, r.bottom);
      let cur = el.parentElement;
      while (cur && cur !== document.body) {
        const cs = window.getComputedStyle(cur);
        const cr = cur.getBoundingClientRect();
        if (/(hidden|auto|scroll|clip)/.test(cs.overflowX)) {
          left = Math.max(left, cr.left);
          right = Math.min(right, cr.right);
        }
        if (/(hidden|auto|scroll|clip)/.test(cs.overflowY)) {
          top = Math.max(top, cr.top);
          bottom = Math.min(bottom, cr.bottom);
        }
        cur = cur.parentElement;
      }
      return { left, right, top, bottom, width: Math.max(0, right - left), height: Math.max(0, bottom - top) };
    };

    // 1. Root horizontal overflow
    if (document.documentElement.scrollWidth > vw + 2) {
      findings.push({
        type: "ROOT_H_OVERFLOW",
        state: label,
        detail: `document scrollWidth=${document.documentElement.scrollWidth}px > viewport=${vw}px (+${document.documentElement.scrollWidth - vw}px)`,
      });
    }

    // 2. Unintended horizontal scrollbar (catches touch pointer-coarse ::after overflows too!)
    const containers = document.querySelectorAll(
      "div, aside, header, nav, section, main, [role='dialog']",
    );
    const seen = new Set<string>();
    for (const el of containers) {
      if (!isVisible(el)) continue;
      const style = window.getComputedStyle(el);
      const clsStr = typeof el.className === "string" ? el.className : "";
      const isIntentionalHScroll =
        el.tagName === "PRE" ||
        el.tagName === "CODE" ||
        el.tagName === "TABLE" ||
        el.getAttribute("role") === "tablist" ||
        style.textOverflow === "ellipsis" ||
        // Markdown tables scroll sideways in their own box (lib/markdownTables.ts)
        el.classList.contains("odk-md-table-scroll") ||
        /\b(overflow-x-auto|truncate)\b/.test(clsStr);
      if (isIntentionalHScroll) continue;

      if (style.overflowX === "auto" || style.overflowX === "scroll") {
        const diff = Math.round(el.scrollWidth - el.clientWidth);
        if (diff > 3 && el.clientWidth > 80 && el.children.length > 0) {
          const key = `${el.tagName}:${el.getAttribute("data-testid") || el.getAttribute("data-thread-view") || clsStr.slice(0, 60)}`;
          if (seen.has(key)) continue;
          seen.add(key);
          findings.push({
            type: "UNINTENDED_H_SCROLLBAR",
            state: label,
            detail: `${describeEl(el)} overflowX=${style.overflowX}: scrollWidth=${el.scrollWidth}px > clientWidth=${el.clientWidth}px (+${diff}px)`,
          });
        }
      }
    }

    // 4. Near-miss scroll: a box whose content is only a few px bigger than it
    //    scrolls (and rubber-bands) under a finger, so the whole control wobbles.
    //    Typical causes: a max-h list a row-gap too short, or overflow-x-auto on a
    //    toolbar (which makes overflow-y auto too). Real scroll areas overflow by more.
    const nearMissSeen = new Set<Element>();
    for (const el of containers) {
      if (nearMissSeen.has(el) || !isVisible(el)) continue;
      const style = window.getComputedStyle(el);
      for (const axis of ["x", "y"] as const) {
        const overflow = axis === "x" ? style.overflowX : style.overflowY;
        if (overflow !== "auto" && overflow !== "scroll") continue;
        // A tab strip that scrolls sideways is meant to: those px reveal a clipped tab.
        if (axis === "x" && el.querySelector("[role='tablist']")) continue;
        const diff =
          axis === "x" ? el.scrollWidth - el.clientWidth : el.scrollHeight - el.clientHeight;
        const size = axis === "x" ? el.clientWidth : el.clientHeight;
        if (diff >= 2 && diff <= 16 && size > 0 && size < 480) {
          nearMissSeen.add(el);
          findings.push({
            type: "NEAR_MISS_SCROLL",
            state: label,
            detail: `${describeEl(el)} overflow${axis.toUpperCase()}=${overflow} scrolls by only ${Math.round(diff)}px (box ${Math.round(size)}px): it wobbles on touch`,
          });
          break;
        }
      }
    }

    // 3. Interactive controls: clipped horizontally, crushed inputs, or visually overlapping
    const interactives = document.querySelectorAll(
      "button, a, input, select, [role='button'], [role='tab']",
    );
    const visibleItems: Array<{ el: Element; vr: ReturnType<typeof getVisibleRect> }> = [];
    for (const el of interactives) {
      if (!isVisible(el)) continue;
      const vr = getVisibleRect(el);
      if (vr.width <= 2 || vr.height <= 2) continue;
      visibleItems.push({ el, vr });

      if (
        el.tagName === "INPUT" &&
        !["checkbox", "radio", "hidden", "file"].includes((el as HTMLInputElement).type) &&
        el.getBoundingClientRect().width < 44
      ) {
        findings.push({
          type: "CRUSHED_INPUT",
          state: label,
          detail: `${describeEl(el)} has narrow width=${Math.round(el.getBoundingClientRect().width)}px`,
        });
      }
    }

    for (let i = 0; i < visibleItems.length; i++) {
      for (let j = i + 1; j < visibleItems.length; j++) {
        const a = visibleItems[i];
        const b = visibleItems[j];
        if (a.el.contains(b.el) || b.el.contains(a.el)) continue;
        const aDialog = a.el.closest("[role='dialog']");
        const bDialog = b.el.closest("[role='dialog']");
        if (aDialog !== bDialog) continue;
        // The phone dock floats over a scroller that has its end spacer (useDockInset's
        // data-dock-pad): what passes under it scrolls clear, by design.
        const dockSel = "[data-testid='precision-mobile-dock']";
        const aDock = a.el.closest(dockSel);
        const bDock = b.el.closest(dockSel);
        if (aDock !== bDock && (aDock ? b.el : a.el).closest("[data-dock-pad]")) continue;
        // A row's own ⋯ shows over the end of the row
        const aRow = a.el.closest("[role='listitem']");
        const isMore = (el: Element) => (el.getAttribute("data-testid") ?? "").endsWith("-more");
        if (aRow && aRow === b.el.closest("[role='listitem']") && (isMore(a.el) || isMore(b.el))) continue;
        const ox = Math.min(a.vr.right, b.vr.right) - Math.max(a.vr.left, b.vr.left);
        const oy = Math.min(a.vr.bottom, b.vr.bottom) - Math.max(a.vr.top, b.vr.top);
        if (ox > 6 && oy > 6) {
          findings.push({
            type: "OVERLAPPING_CONTROLS",
            state: label,
            detail: `${describeEl(a.el)} overlaps ${describeEl(b.el)} by ${Math.round(ox)}x${Math.round(oy)}px`,
          });
        }
      }
    }

    // 6. One look (docs/STYLEGUIDE.md › Ground, Tray, Panel): a row is in a ListSection or
    // ListRows, never on a tray, and a tray holds panels, never another tray
    for (const row of Array.from(document.querySelectorAll('[data-slot="list-row"]'))) {
      if (isVisible(row) && !row.closest('[data-slot="list-rows"]')) {
        findings.push({
          type: "OFF_STYLE",
          state: label,
          detail: `${describeEl(row)} is a ListRow outside ListSection / ListRows`,
        });
      }
      if (isVisible(row) && row.closest('[data-slot="frame"]')) {
        findings.push({
          type: "OFF_STYLE",
          state: label,
          detail: `${describeEl(row)} is a ListRow on a tray (CardFrame); rows lie on the ground`,
        });
      }
    }
    for (const tray of Array.from(document.querySelectorAll('[data-slot="frame"] [data-slot="frame"]'))) {
      if (isVisible(tray)) {
        findings.push({
          type: "OFF_STYLE",
          state: label,
          detail: `${describeEl(tray)} is a tray (CardFrame) inside another tray`,
        });
      }
    }

    return findings;
  }, stateLabel);
}

test.describe("3-Viewport Touch & Desktop Layout Guard", () => {
  let server: http.Server | undefined;
  let baseUrl: string;

  test.beforeAll(async () => {
    const externalUrl = process.env.PLAYWRIGHT_BASE_URL?.trim();
    if (externalUrl && !fs.existsSync(path.join(DIST_DIR, "index.html"))) {
      baseUrl = externalUrl.replace(/\/+$/, "");
      return;
    }
    const started = await startStaticDistServer();
    server = started.server;
    baseUrl = started.baseUrl;
  });

  test.afterAll(async () => {
    if (!server) return;
    await new Promise<void>((resolve) => server!.close(() => resolve()));
  });

  // OFF-222: opening used to wait 1 to 5 s for a capture of the page
  test("Problem report opens at once, with no screenshot until one is chosen", async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await setupApiMocks(page);
    await page.goto(`${baseUrl}/?token=layout-guard`, { waitUntil: "networkidle" });
    // The page is up: a script of its own still on the way would be cut off below
    await expect(page.locator('[data-testid^="message-row-"]').first()).toBeVisible();
    await page.waitForTimeout(800);
    // Nothing may load before the dialog shows
    let scripts = 0;
    await page.route("**/*.js", (route) => {
      scripts += 1;
      return route.abort();
    });
    await page.locator('[data-testid="precision-org-space-trigger"]').click();
    await page.locator('[data-testid="precision-nav-feedback"]').click();
    await expect(page.getByTestId("precision-feedback-dialog")).toBeVisible();
    await page.getByTestId("precision-feedback-description").fill("something broke");
    await expect(page.getByTestId("precision-feedback-submit")).toBeEnabled();
    const shots = page.locator('[data-testid="precision-feedback-shots"] img');
    await expect(shots).toHaveCount(0);
    expect(scripts).toBe(0);
    if (process.env.LAYOUT_SHOTS) {
      await page.waitForTimeout(300);
      await page.screenshot({ path: path.join(process.env.LAYOUT_SHOTS, "phone-feedback.png") });
    }

    await page.getByTestId("precision-feedback-file").setInputFiles({
      name: "shot.png",
      mimeType: "image/png",
      buffer: Buffer.from(TINY_PNG, "base64"),
    });
    await expect(shots).toHaveCount(1);
  });

  for (const { name, width, height, touch } of [
    { name: "phone", width: 390, height: 844, touch: true },
    { name: "fold", width: 884, height: 1000, touch: true },
    { name: "desktop", width: 1440, height: 900, touch: false },
  ]) {
    test(`What is in a chat stands on trays and fits, on the ${name}`, async ({ browser }) => {
      for (const colorScheme of ["light", "dark"] as const) {
        const context = await browser.newContext({ viewport: { width, height }, hasTouch: touch, isMobile: touch, colorScheme, locale: "zh-CN" });
        const page = await context.newPage();
        await setupChatOfEveryKind(page);
        await hideFeedbackHint(page);
        await page.goto(`${baseUrl}/?token=layout-guard`, { waitUntil: "networkidle" });
        await page.locator('[data-testid="message-row-term-14"] button').first().click();
        const chat = page.locator('[data-testid="precision-live-chat"]');
        await expect(chat.getByText("三个入口都上线了")).toBeVisible();
        await expect(chat.locator('[data-testid^="precision-chat-card-"]')).toHaveCount(2);
        await chat.getByTestId("precision-tool-line").first().locator("button").click();
        await page.waitForTimeout(400);
        const end = await page.evaluate((sel) => {
          const el = document.querySelector(sel)!;
          return el.scrollHeight - el.clientHeight;
        }, CHAT_SCROLLER);
        const step = height - 260;
        for (let i = 0, top = 0; ; i += 1, top += step) {
          await page.evaluate(([sel, y]) => { document.querySelector(sel as string)!.scrollTop = y as number; }, [CHAT_SCROLLER, Math.min(top, end)]);
          await page.waitForTimeout(200);
          if (process.env.LAYOUT_SHOTS) {
            await page.screenshot({ path: path.join(process.env.LAYOUT_SHOTS, `chat-${name}-${colorScheme}-${i}.png`) });
          }
          // 跳至最新 floats over what is scrolled past, on purpose
          const found = await auditLayout(page, `${name}/chat-${colorScheme}-${i}`);
          if (!process.env.LAYOUT_DIST) expect(found.filter((f) => !f.detail.includes("跳至最新"))).toEqual([]);
          if (top >= end) break;
        }
        await context.close();
      }
    });
  }

  test("Phone (390x844, pointer:coarse touch) has zero overflow or overlap bugs", async ({
    browser,
  }) => {
    const context = await browser.newContext({
      viewport: { width: 390, height: 844 },
      hasTouch: true,
      isMobile: true,
    });
    const page = await context.newPage();
    await setupApiMocks(page);
    await page.goto(`${baseUrl}/?token=layout-guard`, { waitUntil: "networkidle" });
    await page.waitForTimeout(800);

    const allFindings: LayoutFinding[] = [];
    allFindings.push(...(await auditLayout(page, "phone/chat-initial")));

    // Visit primary bottom tabs
    await openAgentList(page);
    await page.waitForTimeout(400);
    allFindings.push(...(await auditLayout(page, "phone/agents")));
    await page.getByTestId("detail-back").click();
    for (const id of ["precision-nav-tasks", "precision-nav-files"]) {
      await page.locator(`[data-testid="${id}"]`).click();
      // 项目 loads its page on first use: its list is there before it is measured
      if (id === "precision-nav-tasks") await expect(page.getByTestId("projects-list")).toBeVisible();
      await page.waitForTimeout(400);
      allFindings.push(...(await auditLayout(page, `phone/${id}`)));
    }

    // 电脑 › MCP 服务: server rows with long commands
    const computerMcp = page.locator('[data-testid="computer-section-mcp"]').first();
    if (await computerMcp.isVisible().catch(() => false)) {
      await computerMcp.click();
      await page.waitForTimeout(400);
      allFindings.push(...(await auditLayout(page, "phone/computer-mcp")));
      if (process.env.LAYOUT_SHOTS) {
        await page.screenshot({ path: path.join(process.env.LAYOUT_SHOTS, "phone-computer-mcp.png") });
      }
      // Signing in from the phone: the page to open, and (in a browser) the paste box
      await page.locator('[data-testid="precision-mcp-login-mogiu-staff"]').first().click();
      await expect(page.locator('[data-testid="precision-mcp-login-open"]')).toBeVisible();
      await page.waitForTimeout(400);
      allFindings.push(...(await auditLayout(page, "phone/computer-mcp-login")));
      if (process.env.LAYOUT_SHOTS) {
        await page.screenshot({ path: path.join(process.env.LAYOUT_SHOTS, "phone-computer-mcp-login.png") });
      }
      await page.keyboard.press("Escape");
      await page.waitForTimeout(300);
      // Editing a server's address
      await page.locator('[data-testid="precision-mcp-edit-offdesk"]').first().click();
      await expect(page.locator('[data-testid="precision-mcp-edit-value"]')).toBeVisible();
      await page.waitForTimeout(300);
      allFindings.push(...(await auditLayout(page, "phone/computer-mcp-edit")));
      if (process.env.LAYOUT_SHOTS) {
        await page.screenshot({ path: path.join(process.env.LAYOUT_SHOTS, "phone-computer-mcp-edit.png") });
      }
      await page.keyboard.press("Escape");
      await page.waitForTimeout(300);
      // 添加 opens the catalog page: Zalify's servers first, a grid of cards per category
      await page.locator('[data-testid="precision-mcp-add"]').first().click();
      await expect(page.locator('[data-testid="precision-mcp-catalog"]')).toBeVisible();
      await expect(page.locator('[data-testid="precision-mcp-catalog-section-zalify"]')).toBeVisible();
      await expect(page.locator('[data-testid="precision-mcp-catalog-zalify"] img')).toBeVisible();
      // Codex has Linear already: the row offers Claude Code only
      await expect(page.locator('[data-testid="precision-mcp-catalog-add-linear"]')).toContainText("Claude Code");
      await page.waitForTimeout(300);
      allFindings.push(...(await auditLayout(page, "phone/computer-mcp-catalog")));
      if (process.env.LAYOUT_SHOTS) {
        await page.screenshot({ path: path.join(process.env.LAYOUT_SHOTS, "phone-computer-mcp-catalog.png") });
      }
      await page.locator('[data-testid="precision-mcp-catalog-search"]').first().fill("数据库");
      await expect(page.locator('[data-testid="precision-mcp-catalog-supabase"]')).toBeVisible();
      await expect(page.locator('[data-testid="precision-mcp-catalog-github"]')).toHaveCount(0);
      allFindings.push(...(await auditLayout(page, "phone/computer-mcp-catalog-search")));
      if (process.env.LAYOUT_SHOTS) {
        await page.screenshot({ path: path.join(process.env.LAYOUT_SHOTS, "phone-computer-mcp-catalog-search.png") });
      }
      // Back to the servers, then to the computer
      await page.getByTestId("detail-back").click();
      await expect(page.locator('[data-testid="precision-mcp-add"]')).toBeVisible();
      await page.getByTestId("detail-back").click();
      await expect(page.getByTestId("detail-bar")).toHaveCount(0);
      await page.getByTestId("computer-section-files").click();
      await page.waitForTimeout(300);
    }

    // Markdown files open rendered, with a 源码 toggle
    await page.getByText("README.md", { exact: true }).first().click();
    await expect(page.locator('[data-testid="precision-file-md-rendered"] h1')).toBeVisible();
    allFindings.push(...(await auditLayout(page, "phone/file-markdown")));
    if (process.env.LAYOUT_SHOTS) {
      await page.screenshot({ path: path.join(process.env.LAYOUT_SHOTS, "phone-markdown.png") });
    }

    await context.close();
    expect(allFindings).toEqual([]);
  });

  test("Phone chat header: one button, whose Profile and Terminal items open different panels (OFF-209, OFF-221)", async ({
    browser,
  }) => {
    const context = await browser.newContext({
      viewport: { width: 390, height: 844 },
      hasTouch: true,
      isMobile: true,
      locale: "zh-CN",
    });
    const page = await context.newPage();
    await setupApiMocks(page);
    await page.goto(`${baseUrl}/?token=layout-guard`, { waitUntil: "networkidle" });
    await page.waitForTimeout(800);

    // Phone lands on the WeChat/Feishu IM Inbox first; open the non-agent conversation (`term-11`)
    const inboxNonAgentRow = page.locator('[data-testid="message-row-term-11"]');
    if (await inboxNonAgentRow.isVisible().catch(() => false)) {
      await inboxNonAgentRow.click();
    }

    const sheet = page.locator('[data-testid="precision-mobile-stage-sheet"]');
    const selectedTab = sheet.locator('[role="tab"][aria-selected="true"]');
    const moreBtn = page.locator('[data-testid="precision-header-more-menu"]');
    const terminalItem = page.locator('[data-testid="precision-header-terminal-item"]');
    const profileItem = page.locator('[data-testid="precision-header-profile-item"]');
    // The title is one too: it opens what the conversation has, it isn't an action
    const headerButtons = page.locator(
      '[data-testid="precision-live-chat"] [data-testid="detail-bar"] button:not([data-testid="precision-chat-title"])',
    );

    // Only back on the left and ⋯ on the right
    await expect(headerButtons).toHaveCount(2);
    await expect(moreBtn).toHaveAttribute("aria-label", "更多操作");
    await moreBtn.click();
    // This chat has no agent, so no Profile
    await expect(terminalItem).toHaveText("打开终端");
    await expect(profileItem).toHaveCount(0);
    await terminalItem.click();
    await expect(selectedTab).toHaveText("终端");
    if (process.env.LAYOUT_SHOTS) {
      await page.screenshot({ path: path.join(process.env.LAYOUT_SHOTS, "off209-terminal.png") });
    }
    await sheet.getByRole("button", { name: "关闭" }).click();
    await expect(sheet).toBeHidden();

    // A chat with an agent also has Profile in the menu (return to inbox/dock, tap 智能体 -> ODK开发)
    const backBtn = page.locator('[data-testid="detail-back"]');
    if (await backBtn.isVisible().catch(() => false)) {
      await backBtn.click();
    }
    await openAgentList(page);
    await page.getByText("ODK开发", { exact: true }).first().click();
    await page.getByTestId("agent-page-open-chat").click();
    await expect(headerButtons).toHaveCount(2);
    await moreBtn.click();
    await expect(profileItem).toHaveText("档案与记忆");
    await expect(page.locator('[data-testid="precision-chat-menu-switch-runtime"]')).toBeVisible();
    expect(await auditLayout(page, "phone/chat-header-menu")).toEqual([]);
    if (process.env.LAYOUT_SHOTS) {
      await page.screenshot({ path: path.join(process.env.LAYOUT_SHOTS, "off221-phone-menu.png") });
    }
    await profileItem.click();
    await expect(selectedTab).toHaveText("档案");
    if (process.env.LAYOUT_SHOTS) {
      await page.screenshot({ path: path.join(process.env.LAYOUT_SHOTS, "off209-profile.png") });
    }
    await sheet.getByRole("button", { name: "关闭" }).click();
    await expect(sheet).toBeHidden();

    // Terminal goes to the terminal even right after the profile was open
    await moreBtn.click();
    await terminalItem.click();
    await expect(selectedTab).toHaveText("终端");

    await context.close();
  });

  // The other chat is working all along, as when this was reported
  for (const closed of [false, true]) {
    test(`Phone: the title menu goes back to the main chat${closed ? " after it was closed" : ""} (OFF-233)`, async ({ browser }) => {
      const context = await browser.newContext({
        viewport: { width: 390, height: 844 },
        hasTouch: true,
        isMobile: true,
        locale: "zh-CN",
      });
      const page = await context.newPage();
      await setupApiMocks(page);
      await hideFeedbackHint(page);
      const f = buildMockFixture();
      const sub = "term-1";
      // Closed: no terminal, so no conversation is listed for it until the agent starts again
      const main = closed ? "term-closed" : "term-2";
      const bot = {
        ...f.bots[0],
        terminal_id: main,
        cwd: "/Users/dev/workspaces/ODK",
        engine: "claude",
        sleep_state: "active",
        reachable: !closed,
        machine_online: true,
        sessions: [{ terminal_id: sub, title: "editor 重构", task_ref: "ODK-34", created_at: 1 }],
      };
      const restarts: unknown[] = [];
      await page.route(/\/api\/(terminal-bots|bots|agent-sessions)$/, (route) =>
        route.fulfill({ json: [bot, ...f.bots.slice(1)] }),
      );
      await page.route("**/api/terminal-bots/bot-1/restart", (route) => {
        restarts.push(route.request().postDataJSON());
        bot.sleep_state = "waking";
        return route.fulfill({ json: { bot } });
      });
      await page.route(/\/terminals\/[^/]+\/(session-view|transcript|session)/, (route) => {
        const tid = /\/terminals\/([^/]+)\//.exec(route.request().url())![1];
        if (!route.request().url().includes("/transcript")) return route.fulfill({ status: 404, body: "" });
        return route.fulfill({
          json: { found: true, messages: [{ id: "1:0", role: "agent", text: `内容 ${tid}`, at_ms: Date.now() - 60_000 }] },
        });
      });
      await page.goto(`${baseUrl}/?token=layout-guard`, { waitUntil: "networkidle" });
      await page.locator(`[data-testid="message-row-${sub}"] button`).first().click();

      const chat = page.locator('[data-testid="precision-live-chat"]');
      const title = chat.locator('[data-testid="precision-chat-title"]');
      const menu = page.locator('[data-testid="precision-chat-title-menu"]');
      const current = menu.locator('[aria-current="true"]');
      const go = async (id: string) => {
        await title.tap();
        await menu.locator(`[data-testid="precision-chat-switch-${id}"]`).tap();
        await expect(menu).toHaveCount(0);
        await expect(chat.getByText(`内容 ${id}`)).toBeVisible();
      };
      for (let i = 0; i < 4; i++) {
        await go(main);
        await go(sub);
      }
      await go(main);
      await title.tap();
      await expect(current).toHaveText("主对话");
      // Still working while the main chat is open
      await expect(menu.locator(`[data-testid="precision-chat-switch-${sub}"] [data-tone="run"]`)).toBeVisible();
      expect(restarts).toEqual(closed ? [{ force: true }] : []);
      await context.close();
    });
  }

  for (const width of [360, 390]) {
    test(`Phone chat has one title row that opens everything about it, at ${width}px`, async ({ browser }) => {
      const context = await browser.newContext({
        viewport: { width, height: 844 },
        hasTouch: true,
        isMobile: true,
        locale: "zh-CN",
      });
      const page = await context.newPage();
      await setupApiMocks(page);
      await hideFeedbackHint(page);
      await page.goto(`${baseUrl}/?token=layout-guard`, { waitUntil: "networkidle" });
      const audit = async (name: string) => {
        await page.waitForTimeout(300);
        if (process.env.LAYOUT_SHOTS) {
          await page.screenshot({ path: path.join(process.env.LAYOUT_SHOTS, `phone-title-${name}-${width}.png`) });
        }
        expect(await auditLayout(page, `phone/title-${name}`)).toEqual([]);
      };
      const header = page.locator('[data-testid="precision-live-chat"] [data-testid="detail-bar"]');
      const title = header.locator('[data-testid="precision-chat-title"]');
      const menu = page.locator('[data-testid="precision-chat-title-menu"]');

      // The Agent's own chat, right under the header: no bar between them
      await openAgentList(page);
      await page.getByText("ODK开发", { exact: true }).first().click();
      await page.getByTestId("agent-page-open-chat").click();
      await expect(title).toContainText("ODK开发");
      const headerBox = (await header.boundingBox())!;
      const chatBox = (await page.locator('[data-testid="precision-live-chat"]').boundingBox())!;
      const bodyBox = (await header.locator("xpath=following-sibling::*[1]").boundingBox())!;
      expect(headerBox.height).toBeLessThanOrEqual(60);
      expect(chatBox.y).toBe(headerBox.y);
      expect(bodyBox.y).toBe(headerBox.y + headerBox.height);
      expect((await title.boundingBox())!.height).toBeGreaterThanOrEqual(44);
      await audit("closed");

      await title.tap();
      await expect(menu).toContainText("ODK开发 的对话");
      await expect(menu.locator('[aria-current="true"]')).toHaveText("主对话");
      await expect(menu).toContainText("从这个对话派生的");
      // Laid-out height: the menu may still be scaling in
      for (const row of await menu.getByRole("button").all()) {
        expect(await row.evaluate((el) => (el as HTMLElement).offsetHeight)).toBeGreaterThanOrEqual(40);
      }
      await audit("menu");

      // A subtask that has its own side chat says where it came from
      await menu.getByText("手机统一路由器（A）").tap();
      await expect(menu).toHaveCount(0);
      await expect(title).toContainText("手机统一路由器（A）");
      await title.tap();
      await expect(menu).toContainText("来自 ODK开发");
      await expect(menu).toContainText("路由器单测补充");
      await audit("menu-subtask");

      // Rename in place: the field has the focus and keeps it
      await menu.locator('[data-testid="precision-header-rename-btn"]').tap();
      const field = page.locator('[data-testid="precision-header-rename-input"]');
      await expect(field).toBeFocused();
      await page.waitForTimeout(300);
      await expect(field).toBeFocused();
      await audit("rename");
      await page.keyboard.press("Escape");
      await expect(field).toHaveCount(0);

      await title.tap();
      await menu.locator('[data-testid="precision-thread-origin-open-parent"]').tap();
      await expect(title).toContainText("ODK开发");

      // 做到哪了 opens the panel on its summary
      await title.tap();
      await menu.locator('[data-testid="precision-chat-title-summary"]').tap();
      const sheet = page.locator('[data-testid="precision-mobile-stage-sheet"]');
      await expect(sheet.locator('[role="tab"][aria-selected="true"]')).toHaveText("摘要");
      await expect(sheet.locator('[data-testid="precision-chat-summary"]')).toBeVisible();
      await audit("summary");
      await context.close();
    });
  }

  for (const scr of [
    { name: "phone", width: 360, height: 780, touch: true },
    { name: "foldable", width: 820, height: 900, touch: true },
    { name: "desktop", width: 1360, height: 860, touch: false },
  ]) test(`An agent's own chat has room for its name, however many tasks it has: ${scr.name}`, async ({ browser }) => {
    const context = await browser.newContext({ viewport: { width: scr.width, height: scr.height }, hasTouch: scr.touch, isMobile: scr.touch, locale: "zh-CN", deviceScaleFactor: 2 });
    const page = await context.newPage();
    await setupApiMocks(page);
    await hideFeedbackHint(page);
    const now = Date.now();
    const statuses = ["needs_you", "working", "review", "review", "waiting", "planned"];
    const items = Array.from({ length: 22 }, (_, i) => ({
      id: `i-${i}`, number: 200 + i, ref: `ODK-${200 + i}`, bot_id: "bot-1", status: statuses[i % statuses.length], kind: "general",
      title: ["修复画布在手机上空白", "设置页卡片统一排版", "成员管理方案", "撤回已发送的消息", "任务列表按类型排序", "临时文件到期提醒"][(i + Math.floor(i / 6)) % 6],
      body: "", done_means: "", waiting_on: "", close_note: "", canceled_by_owner: false,
      created_at: now - 3_600_000, updated_at: now - i * 60_000, stale: false, waited_days: 0, space_id: null,
    }));
    await page.route(/\/api\/work-items(\/|\?|$)/, (route) => {
      const one = items.find((item) => new URL(route.request().url()).pathname.endsWith(`/${item.id}`));
      return route.fulfill({ json: one ? { ...one, events: [] } : items });
    });
    const bots = buildMockFixture().bots.map((bot) =>
      bot.id === "bot-1" ? { ...bot, name: "ODK Dev", runtime_mode: "structured", structured_session_id: "term-2" } : bot,
    );
    for (const name of ["bots", "terminal-bots"]) {
      await page.route(`**/api/${name}`, (route) => route.fulfill({ json: bots }));
    }
    await page.goto(`${baseUrl}/?token=layout-guard`, { waitUntil: "networkidle" });
    await page.getByTestId("message-agents-bot-1").click();
    const header = page.locator('[data-testid="precision-live-chat"] [data-testid="detail-bar"]');
    await expect(header).toContainText("22 个任务");
    const shot = async (step: string) => {
      await page.waitForTimeout(400);
      if (process.env.LAYOUT_SHOTS) await page.screenshot({ path: path.join(process.env.LAYOUT_SHOTS, `own-chat-${scr.name}-${step}.png`) });
    };
    await shot("bar");
    if (process.env.LAYOUT_DIST) return context.close();

    const name = header.getByTestId("precision-header-thread-title");
    await expect(name).toHaveText("ODK Dev");
    expect(await name.evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true);
    await expect(header.getByRole("button", { name: /个任务$/ })).toHaveCount(1);
    expect(await auditLayout(page, `${scr.name}/own-chat`)).toEqual([]);

    // The name opens them
    await header.getByTestId("precision-chat-title").click();
    const tasks = page.getByTestId("precision-chat-title-menu").getByTestId("precision-chat-tasks");
    await expect(tasks.getByRole("button")).toHaveCount(4);
    await shot("menu");
    expect(await auditLayout(page, `${scr.name}/own-chat-menu`)).toEqual([]);
    await tasks.getByTestId("precision-chat-tasks-more").click();
    await expect(tasks.getByRole("button")).toHaveCount(22);
    await tasks.getByTestId("precision-chat-task-ODK-200").click();
    await expect(page.getByTestId("precision-chat-title-menu")).toHaveCount(0);
    await expect(page.locator("[data-task-detail]")).toContainText("修复画布在手机上空白");
    await context.close();
  });

  for (const scr of [
    { name: "phone", width: 360, height: 780, touch: true },
    // What a keyboard leaves
    { name: "phone-short", width: 360, height: 440, touch: true },
    { name: "foldable", width: 820, height: 900, touch: true },
    { name: "desktop", width: 1360, height: 860, touch: false },
  ]) test(`A chat with nothing said in it yet offers what to say: ${scr.name}`, async ({ browser }) => {
    const context = await browser.newContext({ viewport: { width: scr.width, height: scr.height }, hasTouch: scr.touch, isMobile: scr.touch, locale: "zh-CN", deviceScaleFactor: 2 });
    const page = await context.newPage();
    await setupApiMocks(page);
    await hideFeedbackHint(page);
    // Claude Code without an agent of the person's
    const { bootstrap } = buildMockFixture();
    const run = { ...bootstrap.agent_runs[1], id: "run-9", terminal_id: "term-9", agent: "claude" };
    await page.route("**/api/bootstrap", (route) =>
      route.fulfill({ json: { ...bootstrap, agent_runs: [...bootstrap.agent_runs, run] } }),
    );
    for (const [who, id] of [["agent", "term-2"], ["tool", "term-9"], ["terminal", "term-6"]] as const) {
      for (const scheme of ["light", "dark"] as const) {
        await page.emulateMedia({ colorScheme: scheme });
        await page.goto(`${baseUrl}/?token=layout-guard`, { waitUntil: "networkidle" });
        // An agent's own chat is its picture over the list; the others are rows
        await (who === "agent"
          ? page.getByTestId("message-agents-bot-1")
          : page.locator(`[data-testid="message-row-${id}"] button`).first()
        ).click();
        const start = page.getByTestId(
          who === "terminal" && !process.env.LAYOUT_DIST ? "precision-chat-empty-terminal" : "precision-chat-empty-state",
        );
        await expect(start).toBeVisible();
        await page.waitForTimeout(400);
        if (process.env.LAYOUT_SHOTS) await page.screenshot({ path: path.join(process.env.LAYOUT_SHOTS, `chat-start-${who}-${scr.name}-${scheme}.png`) });
        if (process.env.LAYOUT_DIST) continue;
        expect(await auditLayout(page, `${scr.name}/chat-start-${who}-${scheme}`)).toEqual([]);
        // In the middle of its room, all of it in view, with no path in it
        const fits = await start.evaluate((el) => {
          const scroller = el.parentElement!.parentElement!;
          const room = scroller.getBoundingClientRect();
          const parts = [...el.children].map((c) => c.getBoundingClientRect()).filter((r) => r.height > 0);
          return {
            scrolls: scroller.scrollHeight > scroller.clientHeight + 1,
            off: Math.abs(parts[0].top - room.top - (room.bottom - parts[parts.length - 1].bottom)),
          };
        });
        expect(fits.scrolls).toBe(false);
        expect(fits.off).toBeLessThanOrEqual(24);
        await expect(start).not.toContainText("/");
        // Nothing to say to a terminal nobody is known in: it would be typed into it
        await expect(start.getByRole("button")).toHaveCount(who === "terminal" ? 1 : 3);
        if (who !== "terminal") {
          await expect(start.getByRole("heading")).toHaveText("今天要做什么？");
        } else if (scheme === "dark") {
          await start.getByRole("button", { name: "打开终端" }).click();
          // The desktop shows it in place of the chat, the others in the side panel
          await expect(
            scr.touch
              ? page.getByRole("tab", { name: "终端", selected: true })
              : page.getByTestId("precision-main-terminal"),
          ).toBeVisible();
        }
      }
    }
    // One that works already isn't asked what to do
    if (!process.env.LAYOUT_DIST) {
      await page.goto(`${baseUrl}/?token=layout-guard`, { waitUntil: "networkidle" });
      await page.locator('[data-testid="message-row-term-11"] button').first().click();
      await expect(page.getByTestId("precision-live-chat")).toContainText("停下");
      await expect(page.getByTestId("precision-chat-empty-state")).toHaveCount(0);
    }
    await context.close();
  });

  for (const scr of [
    { name: "phone", width: 390, height: 844, touch: true },
    { name: "foldable", width: 914, height: 1000, touch: true },
    { name: "desktop", width: 1360, height: 860, touch: false },
  ]) test(`${scr.name} chat shows who wrote a message that another agent sent`, async ({ browser }) => {
    const context = await browser.newContext({ viewport: { width: scr.width, height: scr.height }, hasTouch: scr.touch, isMobile: scr.touch, locale: "zh-CN" });
    const page = await context.newPage();
    await setupApiMocks(page);
    const at = Date.now() - 60 * 60_000;
    const messages = [
      "[offdesk orch 646635bd reply from orchestrator | thread 27645dce] 先别发布，等我确认。",
      `[offdesk orch 646635bd worker_done from 5767d2c0 | thread 27645dce] ${"首页改好了，手机和电脑都看过。".repeat(30)} … (truncated; full text: offdesk orchestrate tree 646635bd)`,
      "[Offdesk] @odk-pm 移交给你 ODK-12：修首页导航（验收标准：手机上能点开菜单）。这是队友发来的消息，按你的规矩判断；做完用 offdesk item review ODK-12 交回。",
      "[offdesk orch 646635bd reply from human | thread 27645dce] 可以，发布吧",
    ].map((text, i) => ({ id: `${i}:0`, role: "user", text, at_ms: at + i * 1000 }));
    await page.route(/\/terminals\/[^/]+\/(session-view|transcript|session)/, (route) => {
      const url = new URL(route.request().url());
      if (!url.pathname.endsWith("/session-view")) return route.fulfill({ status: 404, body: "" });
      return route.fulfill({ json: { terminal_id: /terminals\/([^/]+)/.exec(url.pathname)![1], machine_id: "m1", found: true, messages: url.searchParams.get("after") ? [] : messages, queued_prompts: [], activity: "idle", revision_ms: at, can_rewind: true } });
    });
    await hideFeedbackHint(page);
    await page.goto(`${baseUrl}/?token=layout-guard`, { waitUntil: "networkidle" });
    // A side chat: `orchestrator` is the chat it came from
    await page.locator('[data-testid="message-row-term-14"] button').first().click();

    const letters = page.locator('[data-testid="precision-chat-letter"]');
    await expect(letters).toHaveCount(3);
    await expect(letters.nth(0)).toContainText("手机统一路由器（A）");
    await expect(letters.nth(0)).toContainText("回复");
    await expect(letters.nth(1)).toContainText("另一个智能体");
    await expect(letters.nth(2)).toContainText("ODK PM");
    await expect(letters.nth(2)).toContainText("ODK-12");
    await expect(page.locator('[data-testid="precision-chat-letter-own"]')).toHaveText("可以，发布吧");
    await expect(page.locator('[data-testid="precision-live-chat"]')).not.toContainText("offdesk orch");
    expect(await auditLayout(page, `${scr.name}/letters`)).toEqual([]);

    await letters.nth(1).getByRole("button", { name: "展开全文" }).click();
    await expect(letters.nth(1).getByRole("button", { name: "收起" })).toBeVisible();
    await expect(letters.nth(1)).toContainText("这里只有前面一部分");
    expect(await auditLayout(page, `${scr.name}/letters-open`)).toEqual([]);

    // Clicking a sender's name opens that conversation in a stacked peek sheet without replacing the main chat;
    // clicking "主窗口打开" promotes it to the main view and closes the stacked sheet.
    await letters.nth(0).getByRole("button", { name: "打开「手机统一路由器（A）」" }).click();
    const stackedSheet = page.locator('[data-testid="stacked-chat-top-sheet"]');
    await expect(stackedSheet).toBeVisible();
    await expect(stackedSheet).toContainText("手机统一路由器（A）");
    await stackedSheet.locator('[data-testid="stacked-chat-expand"]').click();
    await expect(stackedSheet).toHaveCount(0);
    await expect(page.locator('[data-testid="precision-chat-title"]')).toContainText("手机统一路由器（A）");
    await context.close();
  });

  for (const scr of [
    { name: "phone", width: 390, height: 844, touch: true },
    { name: "foldable", width: 914, height: 1000, touch: true },
    { name: "desktop", width: 1360, height: 860, touch: false },
  ]) test(`${scr.name} chat shows an agent's vault commands as a form that saves straight to the Vault`, async ({ browser }) => {
    const context = await browser.newContext({ viewport: { width: scr.width, height: scr.height }, hasTouch: scr.touch, isMobile: scr.touch, locale: "zh-CN" });
    const page = await context.newPage();
    await setupApiMocks(page);
    const text = [
      "接下来要三个密钥，存进 Vault：",
      "",
      "```bash",
      'offdesk vault set "Chat Bot ID" --env CHAT_BOT_ID --project chat-bridge',
      'offdesk vault set "Chat Bot Secret" --env CHAT_BOT_SECRET --project chat-bridge',
      'offdesk vault set "Chat Hook Token" --env CHAT_HOOK_TOKEN --project chat-bridge --value written-in-chat',
      "```",
      "",
      "存好告诉我。",
    ].join("\n");
    const messages = [{ id: "0:0", role: "assistant", text, at_ms: Date.now() - 60_000 }];
    await page.route(/\/terminals\/[^/]+\/(session-view|transcript|session)/, (route) => {
      const url = new URL(route.request().url());
      if (!url.pathname.endsWith("/session-view")) return route.fulfill({ status: 404, body: "" });
      return route.fulfill({ json: { terminal_id: /terminals\/([^/]+)/.exec(url.pathname)![1], machine_id: "m1", found: true, messages: url.searchParams.get("after") ? [] : messages, queued_prompts: [], next_cursor: null } });
    });
    const secret = (n: number, name: string, env: string, project = "chat-bridge") => ({
      id: `${n}`.repeat(8) + "-0000", name, category: "api_key", project_group: project, env_var: env, username: null,
      masked_preview: "••••9f3a", notes: null, created_at: 1, updated_at: 1,
    });
    // The same env var in another project is another secret: it must not count as saved here
    const vault = [secret(1, "Chat Bot ID", "CHAT_BOT_ID"), secret(9, "Other Hook", "CHAT_HOOK_TOKEN", "shop")];
    const writes: { method: string; path: string; body: Record<string, unknown> }[] = [];
    await page.route(/\/api\/vault(\/[^/?]+)?(\?.*)?$/, (route) => {
      const req = route.request();
      const path = new URL(req.url()).pathname;
      if (req.method() === "GET") return route.fulfill({ json: vault });
      const body = req.postDataJSON() as Record<string, unknown>;
      writes.push({ method: req.method(), path, body });
      if (req.method() === "POST") {
        const made = secret(vault.length + 1, String(body.name), String(body.env_var), String(body.project_group));
        vault.push(made);
        return route.fulfill({ json: made });
      }
      return route.fulfill({ json: vault.find((row) => path.endsWith(row.id)) });
    });
    const elsewhere: string[] = [];
    page.on("request", (req) => {
      if (!/\/api\/vault/.test(req.url())) elsewhere.push(`${req.url()} ${req.postData() ?? ""}`);
    });
    await hideFeedbackHint(page);
    await page.goto(`${baseUrl}/?token=layout-guard`, { waitUntil: "networkidle" });
    await page.locator('[data-testid="message-row-term-14"] button').first().click();

    const chat = page.locator('[data-testid="precision-live-chat"]');
    const card = chat.locator('[data-testid="vault-set-card"]');
    await expect(card).toHaveCount(1);
    await expect(card.locator('[data-testid="vault-set-row"]')).toHaveCount(3);
    await expect(card.locator('[data-testid="vault-set-count"]')).toHaveText("已存 1 / 3");
    await expect(card.locator('[data-testid="vault-set-status"]')).toHaveText(["已存", "未填", "未填"]);
    // The commands are a form now, and a value an agent wrote into one is shown nowhere
    await expect(chat.locator("pre")).toHaveCount(0);
    await expect(chat).toContainText("存好告诉我。");
    await card.locator('[data-testid="vault-set-toggle-commands"]').click();
    await expect(card.locator('[data-testid="vault-set-commands"]')).toContainText("offdesk vault set \"Chat Hook Token\" --env CHAT_HOOK_TOKEN --project chat-bridge");
    await expect(chat).not.toContainText("written-in-chat");
    await card.locator('[data-testid="vault-set-toggle-commands"]').click();
    expect(await auditLayout(page, `${scr.name}/vault-card`)).toEqual([]);

    // A phone lists the secrets and fills them in on a page of their own; wider screens type in the card
    const phone = scr.name === "phone";
    await expect(card).toHaveAttribute("data-layout", phone ? "page" : "inline");
    let form = card;
    if (phone) {
      await expect(card.locator('[data-testid="vault-set-input"]')).toHaveCount(0);
      await card.locator('[data-testid="vault-set-open-form"]').click();
      form = page.locator('[data-testid="vault-set-form"]');
      await expect(form.locator('[data-testid="vault-set-form-row"]')).toHaveCount(3);
      expect(await auditLayout(page, `${scr.name}/vault-form`)).toEqual([]);
    } else {
      const row = card.locator('[data-testid="vault-set-row"]').nth(1);
      const [nameBox, inputBox] = await Promise.all([
        row.locator("span").first().boundingBox(),
        row.locator('[data-testid="vault-set-input"]').boundingBox(),
      ]);
      // Beside the name where the card is wide, under it where it is not
      const cardWidth = (await card.boundingBox())!.width;
      if (cardWidth >= 512) expect(inputBox!.x).toBeGreaterThan(nameBox!.x + nameBox!.width - 1);
      else expect(inputBox!.y).toBeGreaterThan(nameBox!.y + nameBox!.height - 1);
    }
    const save = form.locator('[data-testid="vault-set-save"]');
    await expect(save).toBeDisabled();
    const inputs = form.locator('[data-testid="vault-set-input"]');
    await expect(inputs).toHaveCount(3);
    await expect(inputs.nth(1)).toHaveAttribute("type", "password");
    await inputs.nth(0).fill("new-bot-id-value");
    await inputs.nth(1).fill("plain-secret-value");
    await expect(save).toHaveText("加密存入 2 项");
    await save.click();

    // One already there is updated, a new one is created in its project; the third waits
    await expect(card.locator('[data-testid="vault-set-count"]')).toHaveText("已存 2 / 3");
    await expect(card.locator('[data-testid="vault-set-status"]')).toHaveText(["已存", "已存", "可稍后"]);
    expect(writes).toEqual([
      { method: "PATCH", path: "/api/vault/11111111-0000", body: { secret_value: "new-bot-id-value" } },
      { method: "POST", path: "/api/vault", body: { name: "Chat Bot Secret", category: "api_key", project_group: "chat-bridge", env_var: "CHAT_BOT_SECRET", secret_value: "plain-secret-value" } },
    ]);
    if (phone) await expect(page.locator('[data-testid="vault-set-form"]')).toHaveCount(0);
    else await expect(inputs.nth(1)).toHaveValue("");
    // The agent is told what was saved by name; what was typed went to the Vault and nowhere else
    await expect.poll(() => elsewhere.some((sent) => sent.includes("Chat Bot Secret") && sent.includes("CHAT_BOT_SECRET"))).toBe(true);
    expect(elsewhere.filter((sent) => /plain-secret-value|new-bot-id-value|written-in-chat/.test(sent))).toEqual([]);
    expect(await auditLayout(page, `${scr.name}/vault-card-saved`)).toEqual([]);
    await context.close();
  });

  test("An answer finished while the phone was away is there once after it reconnects", async ({ browser }) => {
    const context = await browser.newContext({ viewport: { width: 914, height: 1000 }, hasTouch: true, isMobile: true, locale: "zh-CN" });
    const page = await context.newPage();
    await setupApiMocks(page);
    const from = Date.now();
    const asked = { id: "100:0", role: "user", text: "这个方向对吗？", at_ms: from - 60_000 };
    const finished = [
      { id: "200:0", role: "agent", text: "方向是对的，我先核一下。", at_ms: from + 100 },
      { id: "300:0", role: "tool", tool_name: "Bash", text: "git log", at_ms: from + 200 },
      { id: "400:0", role: "agent", text: "核过了：\n\n1. 触发器已经有了\n2. 还缺一个表单", at_ms: from + 300 },
    ];
    let written = [asked];
    await page.route(/\/terminals\/[^/]+\/(session-view|transcript|session)/, (route) => {
      const url = new URL(route.request().url());
      if (!url.pathname.endsWith("/session-view")) return route.fulfill({ status: 404, body: "" });
      const after = parseInt(url.searchParams.get("after") ?? "0");
      return route.fulfill({ json: { terminal_id: "term-14", machine_id: "m1", found: true, messages: written.filter((m) => parseInt(m.id) > after), queued_prompts: [], activity: "idle", revision_ms: from, can_rewind: true } });
    });
    const sockets: { url: string; send: (event: unknown) => void; close: () => void }[] = [];
    await page.routeWebSocket(/\/ws\/events/, (ws) => {
      sockets.push({ url: ws.url(), send: (event) => ws.send(JSON.stringify(event)), close: () => void ws.close() });
    });
    const frame = (seq: number, event: Record<string, unknown>) =>
      ({ seq: 500 + seq, event: { type: "agent_session_event", session_id: "term-14", seq, event } });

    await hideFeedbackHint(page);
    await page.goto(`${baseUrl}/?token=layout-guard`, { waitUntil: "networkidle" });
    await page.locator('[data-testid="message-row-term-14"] button').first().click();
    const chat = page.locator('[data-testid="precision-live-chat"]');
    await expect(chat).toContainText("这个方向对吗？");
    sockets.at(-1)!.send(frame(1, { type: "thought_chunk", text: "…" }));

    // The phone goes away, and the whole answer is written meanwhile
    const before = sockets.length;
    written = [asked, ...finished];
    sockets.at(-1)!.close();
    await expect.poll(() => sockets.length, { timeout: 10_000 }).toBeGreaterThan(before);
    expect(new URL(sockets.at(-1)!.url).searchParams.get("after_seq")).toBe("501");
    // The transcript is read first, then the Hub sends what was missed
    await expect(chat).toContainText("还缺一个表单");
    const missed = [
      { type: "agent_message_chunk", text: "方向是对的，" },
      { type: "agent_message_chunk", text: "我先核一下。" },
      { type: "tool_call", tool_call_id: "t1", title: "git log", kind: "execute" },
      { type: "agent_message_chunk", text: "核过了：\n\n1. 触发器已经有了" },
      { type: "agent_message_chunk", text: "\n2. 还缺一个表单" },
      { type: "turn_ended", stop_reason: "end_turn" },
    ];
    missed.forEach((event, i) => sockets.at(-1)!.send(frame(2 + i, event)));
    await page.waitForTimeout(1500);
    await expect(chat.getByText("方向是对的，我先核一下。")).toHaveCount(1);
    await expect(chat.getByText("还缺一个表单")).toHaveCount(1);

    // What comes next still shows as it is written
    sockets.at(-1)!.send(frame(8, { type: "agent_message_chunk", text: "表单我来加。" }));
    await expect(chat.getByText("表单我来加。")).toHaveCount(1);
    await context.close();
  });

  for (const scr of [
    { name: "phone", width: 390, height: 844, touch: true },
    { name: "foldable", width: 914, height: 1000, touch: true },
    { name: "desktop", width: 1360, height: 860, touch: false },
  ]) test(`${scr.name} chat keeps times and actions out of the way until they are asked for`, async ({ browser }) => {
    const context = await browser.newContext({ viewport: { width: scr.width, height: scr.height }, hasTouch: scr.touch, isMobile: scr.touch, locale: "zh-CN" });
    const page = await context.newPage();
    const nowSec = Math.floor(Date.now() / 1000);
    const docId = "11a1b2c3-1111-4222-8333-444455556666";
    await setupApiMocks(page, [
      { id: docId, title: "三端布局方案", content: "# 方案", status: "active", user_id: "u1", project_group: "ODK", source_terminal_id: "term-2", pinned: false, archived: false, tags: [], created_at: Date.now() - 200_000, updated_at: Date.now() - 180_000 },
    ]);
    const at = Date.now() - 60 * 60_000;
    const messages = [
      { id: "1:0", role: "user", text: "编辑器这版可以合并", at_ms: at },
      { id: "2:0", role: "tool", tool_name: "Bash", text: "gh pr merge 12", at_ms: at + 60_000 },
      { id: "3:0", role: "tool", tool_name: "Read", text: "src/editor.ts", at_ms: at + 200_000 },
      { id: "4:0", role: "agent", text: "PR 已合并，方案在 `11a1b2c3`。", at_ms: at + 240_000 },
      { id: "5:0", role: "agent", text: "`11a1b2c3` 里补了截图。", at_ms: at + 250_000 },
      { id: "6:0", role: "user", text: "上线后顺便看下加载速度", at_ms: at + 40 * 60_000 },
    ];
    await page.route(/\/terminals\/[^/]+\/(session-view|transcript|session)/, (route) => {
      const url = new URL(route.request().url());
      if (!url.pathname.endsWith("/session-view")) return route.fulfill({ status: 404, body: "" });
      return route.fulfill({ json: { terminal_id: /terminals\/([^/]+)/.exec(url.pathname)![1], machine_id: "m1", found: true, messages: url.searchParams.get("after") ? [] : messages, queued_prompts: [], activity: "idle", revision_ms: nowSec, can_rewind: true } });
    });
    await hideFeedbackHint(page);
    await page.goto(`${baseUrl}/?token=layout-guard`, { waitUntil: "networkidle" });
    const audit = async (name: string) => {
      await page.waitForTimeout(250);
      if (process.env.LAYOUT_SHOTS) {
        await page.screenshot({ path: path.join(process.env.LAYOUT_SHOTS, `stream-${scr.name}-${name}.png`) });
      }
      expect(await auditLayout(page, `${scr.name}/stream-${name}`)).toEqual([]);
    };
    await page.getByTestId("message-agents-bot-1").click();

    // Time lines only at the start and after the pause; one card for a document named twice
    const times = page.locator('[data-testid="precision-chat-time"]');
    await expect(times).toHaveCount(2);
    const card = page.locator(`[data-testid="precision-chat-card-${docId}"]`);
    await expect(card).toHaveCount(1);
    await expect(card).toContainText("文档 · 3 分钟前更新");
    await audit("rest");

    const last = page.locator('[data-slot="chat-message"]').last();
    const recall = last.locator('[data-testid="precision-recall-message"]');
    const meta = last.locator('[data-slot="chat-message-meta"]');
    await expect(last.locator('[data-slot="chat-message-time"]')).toBeVisible();
    if (scr.touch) await expect(meta).toBeHidden();
    else await expect(meta).toHaveCSS("opacity", "0");
    const before = (await last.boundingBox())!;
    if (scr.touch) {
      await last.locator("p").tap();
      await expect(recall).toBeVisible();
      expect((await recall.boundingBox())!.height).toBeGreaterThanOrEqual(36);
      await audit("meta");
      await last.locator("p").tap();
      await expect(meta).toBeHidden();
    } else {
      await last.hover();
      await expect(meta).toHaveCSS("opacity", "1");
      // Nothing moves, and the pointer can reach the button without losing it
      expect(await last.boundingBox()).toEqual(before);
      await recall.hover();
      await expect(meta).toHaveCSS("opacity", "1");
      await audit("meta");
    }

    const line = page.locator('[data-testid="precision-tool-line"]');
    await expect(line).toHaveText("运行了 1 条命令，查看了 1 次文件 · 3 分");
    await line.getByRole("button").click();
    await expect(line).toContainText("gh pr merge 12");
    await audit("tools");

    // The document opens from its card
    await card.click();
    await expect(page.locator('[data-testid="chat-unified-content-viewer"]')).toBeVisible();
    await context.close();
  });

  for (const screen of [
    { name: "phone", width: 360, height: 740, touch: true },
    { name: "desktop", width: 1280, height: 800, touch: false },
  ]) {
    test(`Agents are drawn as their characters, picked in their profile, on ${screen.name}`, async ({ browser }) => {
      const context = await browser.newContext({
        viewport: { width: screen.width, height: screen.height },
        hasTouch: screen.touch,
        isMobile: screen.touch,
        locale: "zh-CN",
      });
      const page = await context.newPage();
      await setupApiMocks(page);
      // The Hub's settings, kept as the app writes them
      const settings: Record<string, string> = { locale: "zh", "ui.feedbackHintSeen": "1" };
      await page.route("**/api/settings", (route) => {
        if (route.request().method() === "PUT") {
          for (const [key, value] of Object.entries(route.request().postDataJSON().settings as Record<string, string>)) {
            if (value === "") delete settings[key];
            else settings[key] = value;
          }
        }
        return route.fulfill({ json: { settings } });
      });
      const shot = async (label: string) => {
        if (!process.env.LAYOUT_SHOTS) return;
        await page.waitForTimeout(300);
        await page.screenshot({ path: path.join(process.env.LAYOUT_SHOTS, `avatar-set-${screen.name}-${label}.png`) });
      };
      await page.goto(`${baseUrl}/?token=layout-guard`, { waitUntil: "networkidle" });
      const row = page.getByTestId("message-agents-bot-1");
      // Over the list an Agent is its character, square, and drawn: the canvas, or where there is
      // no WebGL 2 the plain shape
      const who = row.locator('[data-avatar^="bloub:"]').first();
      await expect(who).toBeVisible();
      const picture = (await who.boundingBox())!;
      expect(Math.abs(picture.width - picture.height)).toBeLessThanOrEqual(1);
      const drawn = (await who.locator("canvas, svg").first().boundingBox())!;
      expect(Math.abs(drawn.width - picture.width)).toBeLessThanOrEqual(1);
      expect(Math.abs(drawn.height - picture.height)).toBeLessThanOrEqual(1);
      expect(await auditLayout(page, `${screen.name}/avatar-list`)).toEqual([]);
      await shot("list");

      // Settings › this device: the finish of every character without one of its own, kept in the Hub
      await page.locator('[data-testid="precision-org-space-trigger"]').click();
      await page.locator('[data-testid="precision-nav-settings"]').click();
      const device = page.locator('[data-testid="precision-settings-nav-device"]').first();
      if (await device.isVisible().catch(() => false)) await device.click();
      await expect(page.locator('[data-testid^="avatar-set-card-"]')).toHaveCount(0);
      const plush = page.getByTestId("avatar-set-bloub-material-plush");
      await plush.scrollIntoViewIfNeeded();
      await plush.click();
      await expect(plush).toHaveAttribute("aria-checked", "true");
      await expect.poll(() => settings["agent.avatarSet"]).toBe(JSON.stringify({ bloubMaterial: "plush" }));
      await expect(page.getByTestId("avatar-finish-samples").locator('[data-bloub-material="plush"]')).toHaveCount(3);
      expect(await auditLayout(page, `${screen.name}/avatar-finish`)).toEqual([]);
      await shot("settings");

      // An Agent's own character is picked in its profile; nothing is saved until Save
      await page.goto(`${baseUrl}/?token=layout-guard`, { waitUntil: "networkidle" });
      await expect(row.locator('[data-bloub-material="plush"]').first()).toBeVisible();
      await page.route(/\/api\/terminal-bots\/[^/]+\/routines/, (route) => route.fulfill({ json: [] }));
      await row.click();
      await page.locator('[data-testid="precision-header-more-menu"]').click();
      await page.locator('[data-testid="precision-header-agent-settings-item"]').click();
      await page.locator('[data-testid="bot-drawer-edit-profile"]').click();
      await expect(page.getByTestId("edit-agent-bloub-picker")).toBeVisible();
      await expect(page.getByTestId("edit-agent-avatar-picker")).toHaveCount(0);
      await expect(page.getByTestId("edit-agent-avatar-set")).toHaveCount(0);
      const ghost = page.getByTestId("edit-agent-bloub-shape-ghost");
      await ghost.click();
      await expect(ghost).toHaveAttribute("aria-pressed", "true");
      expect(await auditLayout(page, `${screen.name}/avatar-profile`)).toEqual([]);
      await shot("profile");
      expect(settings["agent.avatarSet"]).toBe(JSON.stringify({ bloubMaterial: "plush" }));
      await page.getByTestId("edit-agent-save-btn").click();
      await expect
        .poll(() => settings["agent.avatarSet"])
        .toBe(JSON.stringify({ bloub: { "bot-1": { shape: "ghost" } }, bloubMaterial: "plush" }));

      await context.close();
    });
  }

  for (const screen of [
    { name: "phone", width: 360, height: 740, touch: true },
    { name: "foldable", width: 768, height: 960, touch: true },
    { name: "desktop", width: 1280, height: 800, touch: false },
  ]) {
    test(`What an agent does and asks is at the composer, on ${screen.name}`, async ({ browser }) => {
      const context = await browser.newContext({
        viewport: { width: screen.width, height: screen.height },
        hasTouch: screen.touch,
        isMobile: screen.touch,
        locale: "zh-CN",
      });
      const page = await context.newPage();
      await setupApiMocks(page);
      await hideFeedbackHint(page);
      const now = Date.now();
      const run = {
        id: "run-seat", machine_id: "m1", terminal_id: "term-11", agent: "claude", cwd: "/tmp",
        started_at_ms: now - 60_000, updated_at_ms: now,
      };
      const state = { run: { ...run, status: "working", progress: { done: 0, total: 0, current: "正在改首页导航" } } as Record<string, unknown> };
      const messages: Record<string, unknown>[] = [
        { id: "50:0", role: "agent", text: Array(14).fill("先把上一轮的结果放在这里。").join("\n\n"), at_ms: now - 55_000 },
        { id: "100:0", role: "user", text: "把结账从头走一遍", at_ms: now - 50_000 },
      ];
      const answers: unknown[] = [];
      await page.route("**/api/bootstrap*", (route) =>
        route.fulfill({ json: { ...buildMockFixture().bootstrap, agent_runs: [state.run] } }),
      );
      await page.route(/\/terminals\/term-11\/(session-view|transcript|session)/, (route) => {
        const url = new URL(route.request().url());
        if (!url.pathname.endsWith("/transcript")) return route.fulfill({ status: 404, body: "" });
        const after = parseInt(url.searchParams.get("after") ?? "0");
        return route.fulfill({ json: { found: true, messages: messages.filter((m) => parseInt(String(m.id)) > after) } });
      });
      await page.route(/\/requests?\/|\/answer/, (route) => {
        if (route.request().method() === "GET") return route.fallback();
        answers.push(route.request().postDataJSON());
        return route.fulfill({ json: { ok: true } });
      });
      const become = async (next: Record<string, unknown>) => {
        state.run = { ...run, updated_at_ms: Date.now(), ...next };
        await page.evaluate(() => window.dispatchEvent(new Event("focus")));
      };
      const audit = async (name: string) => {
        await page.waitForTimeout(500);
        if (process.env.LAYOUT_SHOTS) {
          await page.screenshot({ path: path.join(process.env.LAYOUT_SHOTS, `seat-${name}-${screen.name}.png`) });
        }
        expect(await auditLayout(page, `${screen.name}/seat-${name}`)).toEqual([]);
      };
      await page.goto(`${baseUrl}/?token=layout-guard`, { waitUntil: "networkidle" });
      await page.getByTestId("message-row-term-11").click();
      const seat = page.getByTestId("precision-chat-seat");
      const card = page.locator('[data-slot="composer-card"]');

      // The list says who works with moving dots, and in words to a screen reader; no colour,
      // which is for what waits. On the desktop it stands beside the chat
      if (!screen.touch) {
        const row = page.getByTestId("message-row-term-11");
        // Under the pointer its ⋯ stands there instead
        await page.mouse.move(700, 300);
        const working = row.getByTestId("list-working");
        await expect(working).toHaveText("工作中");
        await expect(working.locator(".odk-working-dots")).toBeVisible();
        expect((await working.boundingBox())!.width).toBeLessThan(24);
        const ink = (el: Element) => getComputedStyle(el).color;
        const title = row.getByText("正在改首页导航").locator("xpath=preceding::span[contains(@class,'text-row')][1]");
        expect(await working.evaluate(ink)).toBe(await title.evaluate(ink));
      }
      // It is first on the box's tray (4px in), and the box stays one row under it on a phone
      await expect(seat).toContainText("正在改首页导航");
      await expect(page.getByTestId("coss-composer-stop-btn")).toHaveText("停下");
      await expect(card.locator(seat)).toBeVisible();
      expect((await seat.boundingBox())!.y - (await card.boundingBox())!.y).toBeLessThanOrEqual(4);
      if (screen.name === "phone") {
        await expect(card).toHaveAttribute("data-compact", "");
        expect((await card.boundingBox())!.height).toBeLessThanOrEqual(98);
      }
      await audit("working");

      // Writing while it works: what is at the box's foot stands side by side inside the box,
      // nothing over anything else, and the model's name is whole
      const box = page.getByTestId("precision-chat-composer");
      // A chat's one row on a phone has no foot until it is used
      const foot = card.locator('[data-slot="composer-foot"]');
      await expect(foot).toHaveCount(screen.name === "phone" ? 0 : 1);
      await box.fill("顺便把搜索页也走一遍");
      // On a phone the one row becomes a box: it takes its room without covering the latest message
      await page.waitForTimeout(200);
      expect(await distanceFromBottom(page)).toBeLessThanOrEqual(1);
      const field = card.locator('[data-slot="composer-field"]');
      const fieldBox = (await field.boundingBox())!;
      // The model is at the card's foot, under the panel, and whole
      const model = foot.getByTestId("composer-model-trigger");
      await expect(model).toBeVisible();
      expect((await foot.boundingBox())!.y).toBeGreaterThanOrEqual(fieldBox.y + fieldBox.height);
      expect(await model.evaluate((el) => el.scrollWidth <= el.clientWidth + 1)).toBe(true);
      await expect(field.getByTestId("composer-model-trigger")).toHaveCount(0);
      const controls: { x: number; right: number; y: number; bottom: number; name: string }[] = [];
      for (const button of await card.getByRole("button").all()) {
        const b = await button.boundingBox();
        if (!b || b.width === 0) continue;
        controls.push({
          x: b.x, right: b.x + b.width, y: b.y, bottom: b.y + b.height,
          name: (await button.getAttribute("data-testid")) ?? (await button.getAttribute("aria-label")) ?? "?",
        });
      }
      expect(controls.length).toBeGreaterThanOrEqual(4);
      const cardBox = (await card.boundingBox())!;
      for (const a of controls) {
        expect(a.x, a.name).toBeGreaterThanOrEqual(cardBox.x);
        expect(a.right, a.name).toBeLessThanOrEqual(cardBox.x + cardBox.width);
        for (const b of controls) {
          if (a === b) continue;
          const apart = a.right <= b.x + 0.5 || b.right <= a.x + 0.5 || a.bottom <= b.y + 0.5 || b.bottom <= a.y + 0.5;
          expect(apart, `${a.name} over ${b.name}`).toBe(true);
        }
      }
      // In a narrow box the ones that can be done another way give way
      const narrow = fieldBox.width < 480;
      for (const id of ["composer-vault-secret-btn", "coss-composer-mention-btn"]) {
        const extra = field.getByTestId(id);
        if ((await extra.count()) > 0) expect(await extra.isVisible(), id).toBe(!narrow);
      }
      await audit("working-writing");
      await box.fill("");

      // A step to allow says what it is
      await become({
        status: "waiting",
        request: { id: "rq-1", kind: "approval", prompt: "Bash: pnpm up --latest", options: [], source: "hooks", created_at_ms: now },
      });
      await expect(seat).toHaveText("等你允许");
      const approval = page.getByTestId("chat-pending-approval");
      await expect(approval).toContainText("要运行这条命令，可以吗？");
      await expect(page.getByTestId("chat-approval-command")).toHaveText("pnpm up --latest");
      await expect(card.locator(approval)).toBeVisible();
      // It takes room from the messages without covering the latest one
      expect(await distanceFromBottom(page)).toBeLessThanOrEqual(1);
      await audit("approval");

      // Many questions scroll; the button that sends the answers stays in view
      messages.push({
        id: "200:0", role: "tool", tool_name: "AskUserQuestion", text: "AskUserQuestion", at_ms: Date.now(),
        questions: [1, 2, 3].map((n) => ({
          question: `第 ${n} 个问题`,
          multi_select: n === 1,
          options: ["甲", "乙", "丙", "丁"].map((label) => ({ label, description: "选它会怎样" })),
        })),
      });
      await become({ status: "waiting" });
      const ask = page.getByTestId("chat-ask");
      await expect(ask).toContainText("第 1 个问题");
      await expect(seat).toHaveText("问你一件事");
      await expect(page.getByTestId("question-submit-all")).toBeInViewport();
      await expect(page.getByTestId("precision-chat-composer")).toBeInViewport();
      expect(await distanceFromBottom(page)).toBeLessThanOrEqual(1);
      expect((await ask.boundingBox())!.height).toBeLessThanOrEqual(screen.height * 0.45 + 1);
      await audit("questions");

      // Going on settles it. The end is said to whoever saw the work, until they write
      messages.push({ id: "300:0", role: "agent", text: "走完了，都正常。", at_ms: Date.now() });
      await become({ status: "working", progress: { done: 0, total: 0, current: "正在收尾" } });
      await expect(ask).toHaveCount(0);
      await expect(seat).toContainText("正在收尾");
      await become({ status: "idle" });
      await expect(seat).toHaveText("做完了");
      await audit("done");
      // What was asked goes back among the messages; the reply under it is what you see
      await expect(page.getByText("走完了，都正常。")).toBeInViewport({ ratio: 1 });
      expect(await distanceFromBottom(page)).toBeLessThanOrEqual(1);
      await page.getByTestId("precision-chat-composer").fill("好");
      await expect(seat).toHaveCount(0);
      await context.close();
    });
  }

  for (const screen of [
    { name: "phone", width: 360, height: 640, touch: true },
    { name: "foldable", width: 768, height: 960, touch: true },
    { name: "desktop", width: 1280, height: 800, touch: false },
  ]) {
    test(`A new chat starts by writing, on ${screen.name}`, async ({ browser }) => {
      const context = await browser.newContext({
        viewport: { width: screen.width, height: screen.height },
        hasTouch: screen.touch,
        isMobile: screen.touch,
        locale: "zh-CN",
      });
      const page = await context.newPage();
      await setupApiMocks(page);
      await hideFeedbackHint(page);
      const hub = await mockAgentStarts(page);
      const starts = hub.starts as Record<string, unknown>[];
      await page.goto(`${baseUrl}/?token=layout-guard`, { waitUntil: "networkidle" });
      const newChat = page.getByTestId("precision-new-chat");
      const box = newChat.getByTestId("agent-workspace-quick-input");
      const send = newChat.getByTestId("agent-workspace-new-session");
      const open = async () => {
        if (screen.touch) {
          await page.getByTestId("messages-create").click();
          await page.getByTestId("messages-create-chat").click();
        } else {
          await page.getByTestId("sidebar-new-chat").click();
        }
        await expect(newChat).toBeVisible();
      };
      const audit = async (name: string) => {
        await page.waitForTimeout(500);
        if (process.env.LAYOUT_SHOTS) {
          await page.screenshot({ path: path.join(process.env.LAYOUT_SHOTS, `new-${name}-${screen.name}.png`) });
        }
        expect(await auditLayout(page, `${screen.name}/new-${name}`)).toEqual([]);
      };

      await open();
      await expect(newChat.getByTestId("new-chat-to-direct")).toHaveAttribute("aria-checked", "true");
      await expect(box).toBeInViewport();
      // The card: the panel that is written in, and under it on the tray where it runs and
      // with which model. Neither stands in the panel
      {
        const card = newChat.locator('[data-slot="composer-card"]');
        const panel = card.locator('[data-slot="composer-panel"]');
        const foot = card.locator('[data-slot="composer-foot"]');
        await expect(foot.getByTestId("new-chat-place")).toBeVisible();
        await expect(foot.getByTestId("composer-model-trigger")).toBeVisible();
        await expect(panel.getByTestId("composer-model-trigger")).toHaveCount(0);
        const [cardBox, panelBox, footBox, placeBox, modelBox] = await Promise.all(
          [card, panel, foot, foot.getByTestId("new-chat-place"), foot.getByTestId("composer-model-trigger")].map(
            async (l) => (await l.boundingBox())!,
          ),
        );
        expect(footBox.y).toBeGreaterThanOrEqual(panelBox.y + panelBox.height);
        expect(footBox.y + footBox.height).toBeLessThanOrEqual(cardBox.y + cardBox.height);
        expect(placeBox.x + placeBox.width).toBeLessThanOrEqual(modelBox.x + 0.5);
        expect(modelBox.x + modelBox.width).toBeLessThanOrEqual(cardBox.x + cardBox.width);
        // An empty box on a phone is one row: to attach, the words, to send
        if (screen.name === "phone") expect(panelBox.height).toBeLessThanOrEqual(56);
      }
      await audit("direct");

      // Where and with what, from the card's foot
      await page.getByTestId("new-chat-place").click();
      await audit("place");
      await page.getByTestId("new-chat-worktree").click();
      await page.keyboard.press("Escape");
      await page.getByTestId("composer-model-trigger").click();
      await page.getByTestId("composer-tool-codex").click();
      await audit("tool");
      await page.keyboard.press("Escape");

      // It couldn't start: the words stay, and it says why
      hub.online = false;
      await box.fill("把首页导航改成四个入口");
      await send.click();
      await expect(newChat).toContainText("没能开始：machine offline");
      await expect(box).toHaveValue("把首页导航改成四个入口");
      await audit("failed");

      // What is written stays for whoever it goes to, also after leaving the page
      await newChat.getByTestId("new-chat-to-direct").locator("xpath=following-sibling::*[1]").click();
      await expect(newChat.getByTestId("new-chat-to-direct")).toHaveAttribute("aria-checked", "false");
      await expect(page.getByTestId("new-chat-place")).toHaveCount(0);
      await expect(newChat).not.toContainText("没能开始");
      await audit("agent");
      await newChat.getByTestId(screen.name === "phone" ? "detail-back" : "detail-close").click();
      await expect(newChat).toHaveCount(0);
      await open();
      await expect(box).toHaveValue("把首页导航改成四个入口");

      // With the keyboard up, a long message still has its send button in view
      if (screen.name === "phone") {
        await box.fill("一行\n".repeat(8));
        await page.setViewportSize({ width: screen.width, height: 340 });
        await expect(send).toBeInViewport({ ratio: 1 });
        await audit("keyboard");
        await box.fill("");
        await box.pressSequentially("@");
        await expect(page.getByTestId("composer-inline-mention-menu")).toBeVisible();
        await expect(send).toBeInViewport({ ratio: 1 });
        await page.setViewportSize({ width: screen.width, height: screen.height });
        await box.fill("把首页导航改成四个入口");
      }

      const toAgent = screen.name === "foldable";
      if (toAgent) {
        await newChat.getByTestId("new-chat-to-direct").locator("xpath=following-sibling::*[1]").click();
      }
      hub.online = true;
      starts.length = 0;
      await send.click();
      await expect(newChat).toHaveCount(0);
      await expect(page.getByTestId("precision-chat-title").first()).toContainText("把首页导航改成四个入口");
      expect(starts).toHaveLength(1);
      expect(starts[0]).toMatchObject({
        label: "把首页导航改成四个入口",
        prompt: toAgent ? expect.stringContaining("把首页导航改成四个入口") : "把首页导航改成四个入口",
      });
      expect(Boolean(starts[0].bot)).toBe(toAgent);
      await context.close();
    });
  }

  test("Phone composer is one row until it is used, and its placeholder never wraps", async ({ browser }) => {
    const context = await browser.newContext({ viewport: { width: 360, height: 740 }, hasTouch: true, isMobile: true, locale: "en-US" });
    const page = await context.newPage();
    await setupApiMocks(page);
    await setupLongChat(page);
    await hideFeedbackHint(page);
    await page.goto(`${baseUrl}/?token=layout-guard`, { waitUntil: "networkidle" });
    await page.locator('[data-testid="message-row-term-14"] button').click();
    const card = page.locator('[data-slot="composer-card"]');
    const box = page.locator('[data-testid="precision-chat-composer"]');
    const model = page.locator('[data-testid="composer-model-trigger"]');
    const audit = async (name: string) => {
      await page.waitForTimeout(250);
      if (process.env.LAYOUT_SHOTS) {
        await page.screenshot({ path: path.join(process.env.LAYOUT_SHOTS, `composer-${name}.png`) });
      }
      expect(await auditLayout(page, `phone/composer-${name}`)).toEqual([]);
    };
    await expect(card).toHaveAttribute("data-compact", "");
    expect((await card.boundingBox())!.height).toBeLessThanOrEqual(54);
    await audit("rest");

    // In use it has the model row; a tap on the model opens its sheet and doesn't fold the box
    await box.tap();
    await expect(card).not.toHaveAttribute("data-compact", "");
    await expect(box).toBeFocused();
    expect((await box.boundingBox())!.height).toBeLessThanOrEqual(45);
    await audit("in-use");

    // Another chat starts folded, and shows its model once the box is in use
    await page.locator('[data-testid="precision-live-chat"] [data-testid="detail-bar"] button').first().tap();
    await page.getByTestId("message-agents-bot-1").click();
    await expect(card).toHaveAttribute("data-compact", "");
    await expect(model).toBeHidden();
    await box.tap();
    await audit("model");
    await model.tap();
    await expect(page.getByRole("dialog")).toBeVisible();
    await page.waitForTimeout(400);
    await page.getByRole("dialog").getByRole("button", { name: "Close" }).tap();
    await expect(page.getByRole("dialog")).toHaveCount(0);
    await expect(model).toBeVisible();

    // Text keeps it open; an empty box folds when the person goes back to reading
    await box.fill("hello");
    const reading = page.locator('[data-slot="chat-message"]').last().locator("p").last();
    await reading.tap();
    await page.waitForTimeout(400);
    await expect(card).not.toHaveAttribute("data-compact", "");
    await box.fill("");
    await box.blur();
    await reading.tap();
    await expect(card).toHaveAttribute("data-compact", "");
    await context.close();
  });

  test("On a Mac the window buttons get a strip of their own above all three columns", async ({ browser }) => {
    const context = await browser.newContext({
      viewport: { width: 1200, height: 800 },
      locale: "zh-CN",
      deviceScaleFactor: 2,
      userAgent: "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko)",
    });
    const page = await context.newPage();
    await setupApiMocks(page);
    await hideFeedbackHint(page);
    await page.goto(`${baseUrl}/?token=layout-guard`, { waitUntil: "networkidle" });
    const shell = page.locator('[data-testid="precision-desktop-shell"]');
    const strip = shell.locator('[data-testid="app-title-bar"]');
    const rail = page.locator('[data-testid="precision-sidebar"]');
    // In a browser there are no window buttons, so no strip
    await expect(rail).toBeVisible();
    await expect(strip).toHaveCount(0);

    // The shell looks for Tauri when it renders: with the page loaded, the next render is the Mac app's
    await page.evaluate(() => {
      Object.assign(window, { __TAURI_INTERNALS__: { invoke: async () => null, transformCallback: () => 0 } });
    });
    for (const nav of ["tasks", "docs", "files", "chat"]) {
      await page.locator(`[data-testid="precision-nav-${nav}"]`).click();
      await page.waitForTimeout(300);
      expect(await strip.boundingBox(), nav).toEqual({ x: 0, y: 0, width: 1200, height: 36 });
      // No line of its own: the panes right under it have theirs, and two lines would run side by side
      expect(await strip.evaluate((el) => getComputedStyle(el).borderBottomWidth), nav).toBe("0px");
      const { under, bottoms } = await shell.evaluate((el) => {
        const bar = el.querySelector('[data-testid="app-title-bar"]')!;
        return {
          // What the window buttons cover, about 70px wide
          under: [4, 15, 39, 63, 72].flatMap((x) =>
            [4, 18, 32].map((y) => bar.contains(document.elementFromPoint(x, y))),
          ),
          bottoms: [...el.children]
            .filter((c) => !c.contains(bar) && c.getBoundingClientRect().height > 0)
            .map((c) => {
              const r = c.getBoundingClientRect();
              return [r.top, r.bottom];
            }),
        };
      });
      expect(under, nav).not.toContain(false);
      expect(bottoms.length, nav).toBeGreaterThan(1);
      // The sidebar reaches the window's edge, the sheet beside it stays a little off it
      expect(bottoms, nav).toEqual([[36, 800], [36, 792]]);
      if (process.env.LAYOUT_SHOTS) {
        await page.evaluate(() => {
          document.querySelector("#mac-buttons")?.remove();
          const d = document.createElement("div");
          d.id = "mac-buttons";
          d.style.cssText = "position:fixed;inset:0 auto auto 0;z-index:9999;pointer-events:none";
          d.innerHTML = ["#ff5f57", "#febc2e", "#28c840"]
            .map((c, i) => `<i style="position:absolute;top:11px;left:${8 + i * 24}px;width:14px;height:14px;border-radius:50%;background:${c}"></i>`)
            .join("");
          document.body.append(d);
        });
        await page.screenshot({ path: path.join(process.env.LAYOUT_SHOTS, `mac-strip-${nav}.png`) });
      }
    }

    // Search is in the middle of the strip, and nowhere else
    await page.getByTestId("sidebar-fold").click();
    await expect(rail).toHaveAttribute("data-folded", "false");
    const search = strip.locator('[data-testid="precision-cmdk-trigger"]');
    await expect(page.locator('[data-testid="precision-cmdk-trigger"]')).toHaveCount(1);
    const box = (await search.boundingBox())!;
    expect(box.x + box.width / 2).toBeCloseTo(600, 0);
    await search.click();
    await expect(page.locator('[data-testid="precision-command-palette"]')).toBeVisible();
    await context.close();
  });

  test("The desktop's sidebar folds to icons, and opens with the chats in it", async ({ browser }) => {
    const context = await browser.newContext({ viewport: { width: 1100, height: 800 }, locale: "zh-CN" });
    const page = await context.newPage();
    await setupApiMocks(page);
    await hideFeedbackHint(page);
    const saved: string[] = [];
    page.on("request", (r) => {
      if (r.url().endsWith("/api/settings") && r.method() !== "GET") saved.push(r.postData() ?? "");
    });
    await page.goto(`${baseUrl}/?token=layout-guard`, { waitUntil: "networkidle" });
    const sidebar = page.getByTestId("precision-sidebar");
    const column = page.getByTestId("precision-message-column");
    const chats = page.getByTestId("message-list");
    const audit = async (name: string) => {
      await page.waitForTimeout(400);
      if (process.env.LAYOUT_SHOTS) {
        await page.screenshot({ path: path.join(process.env.LAYOUT_SHOTS, `sidebar-${name}.png`) });
      }
      expect(await auditLayout(page, `desktop/sidebar-${name}`)).toEqual([]);
    };

    // Folded to begin with: icons that say their names on hover, the chats in their own column
    await expect(sidebar).toHaveAttribute("data-folded", "true");
    expect((await sidebar.boundingBox())!.width).toBe(60);
    await expect(column.getByTestId("message-list")).toBeVisible();
    await expect(page.getByTestId("sidebar-glances")).toHaveCount(0);
    await page.getByTestId("precision-nav-docs").hover();
    await expect(page.getByText("产出", { exact: true })).toBeVisible();

    // Elsewhere, whoever waits comes first in sight, and opens its chat
    await page.getByTestId("precision-nav-tasks").click();
    await showTasksPage(page);
    const glances = page.getByTestId("sidebar-glances").getByRole("button");
    await expect(glances.first()).toHaveAttribute("data-asking", "true");
    await audit("folded");
    await glances.first().click();
    await expect(page.getByTestId("precision-nav-chat")).toHaveAttribute("aria-current", "page");
    await expect(page.getByTestId("precision-chat-title").first()).toBeVisible();

    // Open, it holds the chats on every page, and the column of their own is gone
    await page.getByTestId("sidebar-fold").click();
    await expect(sidebar.getByTestId("message-list")).toBeVisible();
    await expect(chats).toHaveCount(1);
    await expect(column).toHaveCount(0);
    await expect.poll(() => saved.join()).toContain('"pref.offdesk:sidebar-open":"1"');
    await audit("open");
    await page.getByTestId("precision-nav-tasks").click();
    await showTasksPage(page);
    await expect(sidebar.getByTestId("message-list")).toBeVisible();
    await expect(page.getByTestId("sidebar-glances")).toHaveCount(0);
    await audit("open-tasks");
    // Passing over a chat there doesn't leave the page
    await sidebar.getByRole("listitem").nth(1).hover();
    await page.waitForTimeout(600);
    await expect(page.getByTestId("precision-nav-tasks")).toHaveAttribute("aria-current", "page");
    await sidebar.getByRole("listitem").nth(1).click();
    await expect(page.getByTestId("precision-nav-chat")).toHaveAttribute("aria-current", "page");

    // The list of agents is behind the pins there too, and what else can be made behind the arrow
    await page.getByTestId("sidebar-new-chat-more").click();
    await expect(page.getByTestId("messages-create-agent")).toBeVisible();
    await page.keyboard.press("Escape");
    await page.getByTestId("sidebar-fold").click();
    await expect(sidebar).toHaveAttribute("data-folded", "true");
    await expect(column.getByTestId("message-list")).toBeVisible();
    await context.close();
  });

  for (const [device, viewport] of [
    ["phone", { width: 390, height: 844 }],
    ["foldable", { width: 840, height: 900 }],
    ["desktop", { width: 1440, height: 900 }],
  ] as const) {
    test(`A project's menu opens its logo on ${device}`, async ({ browser }) => {
      const context = await browser.newContext({ viewport, locale: "zh-CN", hasTouch: device !== "desktop" });
      const page = await context.newPage();
      await setupApiMocks(page);
      await hideFeedbackHint(page);
      await page.goto(`${baseUrl}/?token=layout-guard`, { waitUntil: "networkidle" });
      await page.getByTestId("precision-nav-tasks").click();
      await page.getByTestId("project-row-sp-odk").click();
      await page.getByTestId("project-more").click();
      await page.getByTestId("project-edit").click();
      const dialog = page.locator('[data-testid="precision-edit-space-dialog"]');
      await expect(dialog).toBeVisible();
      await expect(dialog).toContainText("项目图标 · ODK");
      await expect(page.getByTestId("project-edit")).toBeHidden();
      await page.waitForTimeout(300);
      if (process.env.LAYOUT_SHOTS) {
        await page.screenshot({ path: path.join(process.env.LAYOUT_SHOTS, `space-logo-${device}.png`) });
      }
      const box = (await dialog.boundingBox())!;
      expect(box.x).toBeGreaterThanOrEqual(0);
      expect(box.x + box.width).toBeLessThanOrEqual(viewport.width);
      await dialog.getByRole("button", { name: "完成" }).click();
      await expect(dialog).toBeHidden();
      await context.close();
    });
  }

  test("A side chat moves to the main list from the chat's ⋯ menu on desktop", async ({ browser }) => {
    const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, locale: "zh-CN" });
    const page = await context.newPage();
    await setupApiMocks(page);
    await hideFeedbackHint(page);
    const removed: string[] = [];
    await page.route("**/api/side-chats/*", (route) => {
      if (route.request().method() !== "DELETE") return route.fallback();
      removed.push(new URL(route.request().url()).pathname);
      return route.fulfill({ status: 204, body: "" });
    });
    await page.goto(`${baseUrl}/?token=layout-guard`, { waitUntil: "networkidle" });
    const more = page.locator('[data-testid="precision-header-more-menu"]');
    const move = page.locator('[data-testid="precision-chat-menu-unnest"]');
    // A conversation of its own has nothing to move out of
    await page.locator('[data-testid="message-row-term-3"] button').first().click();
    await more.click();
    await expect(page.locator('[data-testid="precision-chat-menu-toggle-pin"]')).toBeVisible();
    await expect(move).toHaveCount(0);
    await page.keyboard.press("Escape");

    await page.locator('[data-testid="message-row-term-14"] button').first().click();
    await more.click();
    await expect(move).toBeVisible();
    if (process.env.LAYOUT_SHOTS) {
      await page.waitForTimeout(300);
      await page.screenshot({ path: path.join(process.env.LAYOUT_SHOTS, "side-chat-menu.png") });
    }
    await move.click();
    await expect.poll(() => removed).toEqual(["/api/side-chats/term-14"]);
    await context.close();
  });

  test("The account menu keeps one inset and one column of icons, and lists no Spaces", async ({ browser }) => {
    const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, locale: "zh-CN", deviceScaleFactor: 2 });
    const page = await context.newPage();
    await setupApiMocks(page);
    await hideFeedbackHint(page);
    await page.goto(`${baseUrl}/?token=layout-guard`, { waitUntil: "networkidle" });
    await page.locator('[data-testid="precision-sidebar"] [data-testid="precision-org-space-trigger"]').click();
    const menu = page.locator('[data-testid="precision-org-space-popover"]');
    await expect(menu).toBeVisible();
    // Projects have a page of their own
    await expect(menu.locator('[data-testid^="precision-space-option-"]')).toHaveCount(0);
    await expect(menu.getByTestId("precision-switcher-new-space")).toHaveCount(0);
    await page.waitForTimeout(300);
    if (process.env.LAYOUT_SHOTS) {
      await menu.screenshot({ path: path.join(process.env.LAYOUT_SHOTS, "account-menu.png") });
    }

    const m = await menu.evaluate((el) => {
      const box = el.getBoundingClientRect();
      const rect = (node: Element) => {
        const r = node.getBoundingClientRect();
        return { left: r.left - box.left, right: box.right - r.right, top: r.top - box.top, bottom: box.bottom - r.bottom, height: r.height };
      };
      const status = el.querySelector('[data-testid="precision-relay-pill"]')!;
      const org = el.querySelector('[data-testid="precision-menu-org"]')!;
      const settings = el.querySelector('[data-testid="precision-nav-settings"]')!;
      const feedback = el.querySelector('[data-testid="precision-nav-feedback"]')!;
      const icon = (row: Element) => rect(row.querySelector("span")!).left;
      return {
        rows: [status, org.parentElement!, settings, feedback].map(rect),
        icons: [status, org, settings, feedback].map(icon),
        separators: [...el.querySelectorAll('[data-slot="separator"]')].map((sep) => {
          const s = sep.getBoundingClientRect();
          return [
            s.top - sep.previousElementSibling!.getBoundingClientRect().bottom,
            sep.nextElementSibling!.getBoundingClientRect().top - s.bottom,
          ];
        }),
      };
    });
    const same = (values: number[]) => Math.max(...values) - Math.min(...values);
    // 6px inside the 1px border, all around, and nothing on top of it
    expect(m.rows[0].top).toBeCloseTo(7, 0);
    expect(m.rows[0].left).toBeCloseTo(7, 0);
    expect(m.rows[0].right).toBeCloseTo(7, 0);
    expect(m.rows.at(-1)!.bottom).toBeCloseTo(7, 0);
    expect(same(m.rows.map((r) => r.left))).toBeLessThan(0.5);
    expect(same(m.rows.map((r) => r.height))).toBeLessThan(0.5);
    expect(same(m.icons)).toBeLessThan(0.5);
    expect(m.separators).toHaveLength(1);
    expect(same(m.separators.flat())).toBeLessThan(0.5);
    await context.close();
  });

  // The phone's account sheet: every row a finger wide, clear of the home indicator
  for (const screen of [
    { name: "small iPhone", width: 320, height: 568, inset: 0, scheme: "light" },
    { name: "iPhone", width: 390, height: 844, inset: 34, scheme: "light" },
    { name: "iPhone", width: 390, height: 844, inset: 34, scheme: "dark" },
    { name: "iPhone on its side", width: 667, height: 375, inset: 21, scheme: "light" },
  ] as const) {
    test(`The phone's account sheet keeps its rows above the home indicator: ${screen.name}, ${screen.scheme}`, async ({ browser }) => {
      const context = await browser.newContext({
        viewport: { width: screen.width, height: screen.height },
        locale: "zh-CN",
        colorScheme: screen.scheme,
        hasTouch: true,
        isMobile: true,
        deviceScaleFactor: 2,
      });
      const page = await context.newPage();
      const cdp = await context.newCDPSession(page);
      await cdp.send("Emulation.setSafeAreaInsetsOverride", { insets: { bottom: screen.inset } });
      await setupApiMocks(page);
      await hideFeedbackHint(page);
      await page.goto(`${baseUrl}/?token=layout-guard`, { waitUntil: "networkidle" });
      await page.locator('[data-testid="precision-org-space-trigger"]').first().click();
      const sheet = page.locator('[data-testid="precision-org-space-popover"]');
      await expect(sheet.getByTestId("precision-menu-org")).toBeVisible();
      await expect(sheet.locator('[data-testid^="precision-space-option-"]')).toHaveCount(0);
      // Slid all the way in: a busy machine takes longer than the animation says
      await page.waitForTimeout(300);
      const top = async () => (await sheet.getByTestId("precision-nav-settings").boundingBox())!.y;
      await expect
        .poll(async () => {
          const before = await top();
          await page.waitForTimeout(100);
          return (await top()) - before;
        })
        .toBe(0);
      const shot = async (state: string) => {
        if (!process.env.LAYOUT_SHOTS) return;
        await page.screenshot({
          path: path.join(process.env.LAYOUT_SHOTS, `space-sheet-${screen.width}-${screen.scheme}-${state}.png`),
        });
      };
      await shot("top");

      for (const id of ["precision-menu-org", "precision-menu-ota", "precision-nav-settings", "precision-nav-feedback"]) {
        const box = (await sheet.getByTestId(id).boundingBox())!;
        expect(box.height).toBeGreaterThanOrEqual(40);
        expect(box.y + box.height).toBeLessThanOrEqual(screen.height - screen.inset);
      }
      expect(await auditLayout(page, `space-sheet-${screen.width}`)).toEqual([]);
      await sheet.getByTestId("precision-nav-settings").click();
      await expect(sheet).toHaveCount(0);
      await context.close();
    });
  }

  for (const setting of [null, "0", "1"] as const) {
    const on = setting === "1";
    test(`Hovering ${on ? "opens and switches" : "never opens or switches anything"} with the hover setting ${setting === null ? "never set" : on ? "on" : "off"}`, async ({ browser }) => {
      const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, locale: "zh-CN" });
      const page = await context.newPage();
      await setupApiMocks(page);
      await hideFeedbackHint(page, setting === null ? {} : { "pref.offdesk:sidebar-hover-switch": setting });
      await page.goto(`${baseUrl}/?token=layout-guard`, { waitUntil: "networkidle" });
      const title = page.locator('[data-testid="precision-header-thread-title"]').first();
      const openTitle = (await title.innerText()).trim();
      /** Longer than every hover delay (180 ms at most) */
      const dwell = () => page.waitForTimeout(400);
      const row = page.locator('[data-testid^="message-row-"]:not(button):not([data-active])').nth(1);
      const rowTitle = (await row.locator("button").first().getAttribute("title"))!.split(" · ")[0];

      await row.hover();
      await dwell();
      await expect(title).toHaveText(on ? rowTitle : openTitle);
      if (!on) {
        await row.locator("button").first().click();
        await expect(title).toHaveText(rowTitle);
      }

      // The avatar's menu opens and closes with a click, whatever the setting
      const trigger = page.locator('[data-testid="precision-org-space-trigger"]');
      const popover = page.locator('[data-testid="precision-org-space-popover"]');
      await trigger.hover();
      await dwell();
      await expect(popover).toHaveCount(0);
      await trigger.click();
      await expect(popover).toBeVisible();
      await popover.getByTestId("precision-nav-settings").hover();
      await dwell();
      await expect(popover).toBeVisible();
      if (process.env.LAYOUT_SHOTS) {
        await page.screenshot({ path: path.join(process.env.LAYOUT_SHOTS, `hover-setting-${setting ?? "unset"}.png`) });
      }
      await page.keyboard.press("Escape");
      await expect(popover).toHaveCount(0);
      await context.close();
    });
  }

  for (const engine of [chromium, webkit]) {
    for (const screen of [
      { name: "phone", width: 390, height: 844 },
      { name: "foldable", width: 768, height: 960 },
    ]) {
      test(`Touch selects text only where people read or write it, on ${screen.name} (${engine.name()})`, async () => {
        const browser = await engine.launch();
        const context = await browser.newContext({
          viewport: { width: screen.width, height: screen.height },
          hasTouch: true,
          isMobile: true,
          locale: "zh-CN",
        });
        const page = await context.newPage();
        await setupApiMocks(page);
        await hideFeedbackHint(page);
        await setupLongChat(page);
        await page.goto(`${baseUrl}/?token=layout-guard`, { waitUntil: "networkidle" });
        /** `text` or `none`, as the browser resolves it for the element's own text */
        const selects = (target: Locator) =>
          target.first().evaluate((el) => {
            for (let at: Element | null = el; at; at = at.parentElement) {
              const style = getComputedStyle(at);
              const value = style.userSelect || style.webkitUserSelect;
              if (value !== "auto") return value;
            }
            return "auto";
          });

        // Rows, and the sheet a long press on one opens
        const row = page.locator('[data-testid="message-row-term-3"] button');
        await expect(row).toBeVisible();
        expect(await selects(row.locator("span"))).toBe("none");
        const box = (await row.boundingBox())!;
        const at = { clientX: box.x + 80, clientY: box.y + box.height / 2, pointerId: 7, pointerType: "touch", isPrimary: true, bubbles: true };
        await row.dispatchEvent("pointerdown", at);
        await page.waitForTimeout(600);
        await row.dispatchEvent("pointerup", at);
        const sheet = page.locator('[data-testid="message-actions"]');
        await expect(sheet).toBeVisible();
        for (const text of await sheet.locator("h2, span, button").all()) expect(await selects(text)).toBe("none");
        await page.keyboard.press("Escape");
        await expect(sheet).toHaveCount(0);
        await row.tap();

        // Reading and writing: a chat's messages, and what is typed
        const message = page.locator(".coss-chat-prose p");
        await expect(message.first()).toBeVisible();
        expect(await selects(message)).toBe("text");
        const composer = page.locator("textarea:visible").first();
        expect(await selects(composer)).toBe("text");
        await composer.fill("");
        await composer.tap();
        await page.keyboard.type("hello");
        await expect(composer).toHaveValue("hello");
        await composer.fill("");
        await browser.close();
      });
    }
  }

  for (const screen of [
    { name: "phone", width: 390, height: 844 },
    { name: "foldable", width: 768, height: 960 },
  ]) {
    test(`A long press on a message row pins it and moves it to a folder, on ${screen.name}`, async ({ browser }) => {
      const context = await browser.newContext({
        viewport: { width: screen.width, height: screen.height },
        hasTouch: true,
        isMobile: true,
        locale: "zh-CN",
      });
      const page = await context.newPage();
      await setupApiMocks(page);
      await hideFeedbackHint(page);
      await page.goto(`${baseUrl}/?token=layout-guard`, { waitUntil: "networkidle" });
      const inbox = page.locator('[data-testid="message-list"]');
      await expect(inbox).toBeVisible();
      const row = page.locator('[data-testid="message-row-term-3"]');
      const sheet = page.locator('[data-testid="message-actions"]');
      const press = async (ms: number) => {
        const target = row.locator("button").first();
        const box = (await target.boundingBox())!;
        const at = { clientX: box.x + 80, clientY: box.y + box.height / 2, pointerId: 7, pointerType: "touch", isPrimary: true, bubbles: true };
        await target.dispatchEvent("pointerdown", at);
        await page.waitForTimeout(ms);
        await target.dispatchEvent("pointerup", at);
        await target.dispatchEvent("click", at);
      };
      const shot = async (label: string) => {
        await page.waitForTimeout(350);
        if (process.env.LAYOUT_SHOTS) {
          await page.screenshot({ path: path.join(process.env.LAYOUT_SHOTS, `row-press-${screen.name}-${label}.png`) });
        }
      };

      // The row is one button, up to its right edge
      await expect(row.locator("button")).toHaveCount(1);
      await shot("list");

      // Letting go after a long press leaves the sheet open and doesn't open the chat
      await press(600);
      await expect(sheet).toBeVisible();
      await expect(inbox).toBeVisible();
      await expect(sheet.locator('[data-testid="message-delete"]')).toBeVisible();
      await shot("sheet");
      // Nothing looks chosen when it opens, and on a wide screen it is a card
      await expect(sheet).toBeFocused();
      const sheetBox = (await sheet.boundingBox())!;
      expect(sheetBox.width).toBeLessThanOrEqual(screen.width < 640 ? screen.width : 420);
      expect(Math.abs(sheetBox.x + sheetBox.width / 2 - screen.width / 2)).toBeLessThanOrEqual(1);

      // A swipe down puts it away
      const cdp = await context.newCDPSession(page);
      const from = { x: sheetBox.x + sheetBox.width / 2, y: sheetBox.y + 14 };
      await cdp.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [from] });
      for (let i = 1; i <= 8; i++) {
        await cdp.send("Input.dispatchTouchEvent", { type: "touchMove", touchPoints: [{ x: from.x, y: from.y + (i * sheetBox.height) / 11 }] });
        await page.waitForTimeout(16);
      }
      await cdp.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
      await expect(sheet).toHaveCount(0);
      await press(600);
      await expect(sheet).toBeVisible();
      await sheet.locator('[data-testid="message-pin"]').click();
      await expect(sheet).toHaveCount(0);
      // It moves into the Pinned section at the top of the list (not duplicated below)
      await expect(page.locator('[data-testid="message-section-__pinned__"]').locator(row)).toBeVisible();
      await expect(row).toHaveCount(1);

      // A new folder, then the row's folder shows in the sheet
      await press(600);
      await expect(sheet.locator('[data-testid="message-pin"]')).toHaveText("取消置顶");
      await sheet.locator('[data-testid="message-move"]').click();
      await sheet.getByRole("button", { name: /^新建分组/ }).click();
      const dialog = page.locator('[data-testid="message-name"]');
      await dialog.locator("input").fill("重点客户");
      await dialog.locator('button[type="submit"]').click();
      await expect(dialog).toHaveCount(0);
      await press(600);
      await expect(sheet.locator('[data-testid="message-move"]')).toContainText("重点客户");
      await sheet.locator('[data-testid="message-move"]').click();
      await expect(sheet.getByRole("button", { name: "重点客户" })).toHaveAttribute("aria-pressed", "true");
      await shot("folders");
      await sheet.getByRole("button", { name: /^移出.*分组$/ }).click();
      await expect(sheet).toHaveCount(0);

      // A tap still opens the chat
      await press(50);
      await expect(sheet).toHaveCount(0);
      if (screen.name === "phone") await expect(inbox).toBeHidden();
      else await expect(row).toHaveAttribute("data-active", "");
      await context.close();
    });
  }

  test("A right click on a message or an agent opens its actions on desktop", async ({ browser }) => {
    const context = await browser.newContext({ viewport: { width: 1280, height: 800 }, locale: "zh-CN" });
    const page = await context.newPage();
    await setupApiMocks(page);
    await page.goto(`${baseUrl}/?token=layout-guard`, { waitUntil: "networkidle" });
    const row = page.getByTestId("message-row-term-3");
    const menu = page.getByTestId("message-actions");
    const rightClick = () => row.click({ button: "right", position: { x: 90, y: 24 } });
    const name = page.getByTestId("message-name-input");

    // At the pointer, and not the browser's own menu
    await rightClick();
    const at = (await row.boundingBox())!;
    const box = (await menu.boundingBox())!;
    expect(Math.abs(box.x - (at.x + 90))).toBeLessThanOrEqual(8);
    expect(await auditLayout(page, "desktop/message-actions")).toEqual([]);

    // A new group: its name can be typed at once, and the chat is in it
    await page.getByTestId("message-move").click();
    await page.getByTestId("message-move-new").click();
    await expect(name).toBeFocused();
    await page.keyboard.type("本周");
    await page.keyboard.press("Enter");
    const group = page.getByRole("button", { name: "本周", exact: true });
    await expect(group).toBeVisible();
    await rightClick();
    await page.getByTestId("message-move").click();
    await expect(page.getByRole("menuitem", { name: "本周" })).toHaveAttribute("aria-current", "true");
    await page.keyboard.press("Escape");
    await page.keyboard.press("Escape");
    await expect(menu).toHaveCount(0);

    // The group shows only its own chats; deleting it shows them all again
    const rows = page.locator('[data-testid^="message-row-"][role="listitem"]');
    await group.click();
    await expect(rows).toHaveCount(1);
    await expect(row).toBeVisible();
    await group.click({ button: "right" });
    await page.getByTestId("message-folder-delete").click();
    await page.getByTestId("message-folder-delete-confirm").click();
    await expect(group).toHaveCount(0);
    // It was the only group, so the row goes with it
    await expect(page.getByTestId("messages-filters")).toHaveCount(0);
    expect(await rows.count()).toBeGreaterThan(3);

    // An agent's conversation can be closed there, but the agent itself can't be archived
    await page.getByTestId("message-row-term-14").click({ button: "right", position: { x: 90, y: 24 } });
    await expect(menu).toBeVisible();
    await expect(menu).not.toContainText("归档");
    await page.keyboard.press("Escape");
    await openAgentList(page);
    await page.locator('[data-testid^="agent-row-"]').first().click({ button: "right", position: { x: 90, y: 24 } });
    await expect(page.getByTestId("agent-archive")).toBeVisible();
    expect(await auditLayout(page, "desktop/agent-actions")).toEqual([]);
    await context.close();
  });

  for (const screen of [
    { name: "phone", width: 390, height: 844, scheme: "light" },
    { name: "foldable", width: 768, height: 960, scheme: "dark" },
  ] as const) {
    test(`Pulling the message list down moves it with the finger, without laying it out again, on ${screen.name}`, async ({ browser }) => {
      const context = await browser.newContext({
        viewport: { width: screen.width, height: screen.height },
        colorScheme: screen.scheme,
        hasTouch: true,
        isMobile: true,
        locale: "zh-CN",
      });
      const page = await context.newPage();
      await setupApiMocks(page);
      await hideFeedbackHint(page);
      await page.goto(`${baseUrl}/?token=layout-guard`, { waitUntil: "networkidle" });
      const list = page.getByTestId("message-list");
      const tray = page.getByTestId("precision-mobile-pulldown-tray");
      const hint = page.getByTestId("pull-down-hint");
      await expect(list).toBeVisible();
      const top = () => list.evaluate((el) => el.getBoundingClientRect().top);
      const rest = await top();
      const x = 200;
      const cdp = await context.newCDPSession(page);
      await cdp.send("Performance.enable");
      const layouts = async () =>
        (await cdp.send("Performance.getMetrics")).metrics.find((m) => m.name === "LayoutCount")!.value;
      const touch = (type: "touchStart" | "touchMove" | "touchEnd", y?: number) =>
        cdp.send("Input.dispatchTouchEvent", { type, touchPoints: y === undefined ? [] : [{ x, y }] });
      const shot = async (state: string) => {
        if (!process.env.LAYOUT_SHOTS) return;
        await page.screenshot({ path: path.join(process.env.LAYOUT_SHOTS, `pull-down-${screen.name}-${state}.png`) });
      };
      const drag = async (from: number, to: number, steps = 20) => {
        await touch("touchStart", from);
        for (let i = 1; i <= steps; i += 1) await touch("touchMove", from + ((to - from) * i) / steps);
      };

      // A little way: it follows, and goes back when it is let go
      await touch("touchStart", 300);
      await touch("touchMove", 320);
      const before = await layouts();
      const tops: number[] = [];
      for (let y = 326; y <= 374; y += 6) {
        await touch("touchMove", y);
        await page.evaluate(() => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done))));
        tops.push(await top());
      }
      expect(await layouts()).toBeLessThanOrEqual(before + 2);
      for (let i = 1; i < tops.length; i += 1) expect(tops[i]).toBeGreaterThan(tops[i - 1]!);
      await expect(hint).not.toHaveAttribute("data-armed", "");
      await expect(hint).toBeInViewport();
      await shot("pulled");
      await touch("touchEnd");
      await expect.poll(top).toBe(rest);
      await expect(tray).toHaveCount(0);

      // Far enough, but taken back
      await drag(300, 540);
      await expect(hint).toHaveAttribute("data-armed", "");
      await shot("armed");
      for (const y of [480, 400, 330]) await touch("touchMove", y);
      await expect(hint).not.toHaveAttribute("data-armed", "");
      await touch("touchEnd");
      await expect.poll(top).toBe(rest);
      await expect(tray).toHaveCount(0);

      // Not at its top it only scrolls
      const scrolls = await list.evaluate((el) => {
        el.scrollTo(0, 60);
        return el.scrollTop > 1;
      });
      expect(scrolls).toBe(true);
      await drag(300, 540);
      expect(await top()).toBe(rest);
      await touch("touchEnd");
      await expect(tray).toHaveCount(0);
      await list.evaluate((el) => el.scrollTo(0, 0));
      await page.waitForTimeout(300);

      // Far enough: search and recents come down
      await drag(300, 540);
      await touch("touchEnd");
      await expect(tray).toBeVisible();
      await expect.poll(async () => (await tray.boundingBox())!.y).toBe(0);
      await expect.poll(top).toBe(rest);
      await shot("open");
      await page.getByTestId("mobile-pulldown-close").tap();
      await expect(tray).toHaveCount(0);

      // 只看未读 is in there, and one tap over the list undoes it
      const unread = page.getByTestId("messages-filter-unread");
      await expect(unread).toHaveCount(0);
      await drag(300, 540);
      await touch("touchEnd");
      await page.getByTestId("pulldown-action-unread").tap();
      await expect(tray).toHaveCount(0);
      await expect(unread).toHaveAttribute("aria-pressed", "true");
      await shot("unread");
      await unread.tap();
      await expect(unread).toHaveCount(0);
      // Nothing of the pull is left behind
      await expect.poll(() => page.getByTestId("pull-down-content").getAttribute("style")).toBeFalsy();
      await page.getByTestId("message-row-term-3").tap();
      await expect(page.locator('[data-testid="precision-header-thread-title"]').first()).toBeVisible();
      await context.close();
    });
  }

  test("A phone's message list is where it was after a chat", async ({ browser }) => {
    const context = await browser.newContext({
      viewport: { width: 390, height: 600 },
      hasTouch: true,
      isMobile: true,
      locale: "zh-CN",
    });
    const page = await context.newPage();
    await setupApiMocks(page);
    await hideFeedbackHint(page);
    await page.goto(`${baseUrl}/?token=layout-guard`, { waitUntil: "networkidle" });
    const list = page.getByTestId("message-list");
    const search = page.getByTestId("messages-search");
    await expect(list).toBeVisible();
    // Nor is what was searched for lost: Back closes the panel over the chat, then the chat
    await page.getByTestId("messages-search-toggle").tap();
    await search.fill("方案");
    await page.getByTestId("message-row-term-3").tap();
    await page.getByTestId("precision-header-more-menu").tap();
    await page.getByTestId("precision-header-terminal-item").tap();
    const panel = page.getByTestId("precision-mobile-stage-sheet");
    await expect(panel).toBeVisible();
    await page.goBack();
    await expect(panel).toBeHidden();
    await expect(list).toBeHidden();
    await page.goBack();
    await expect(search).toHaveValue("方案");
    await page.goBack();
    await expect(search).toHaveCount(0);
    await list.evaluate((el) => el.scrollTo(0, 240));
    const top = await list.evaluate((el) => el.scrollTop);
    expect(top).toBeGreaterThan(100);
    await page.getByTestId("message-row-term-3").tap();
    await expect(list).toBeHidden();
    await page.getByTestId("detail-back").tap();
    await expect(list).toBeVisible();
    expect(await list.evaluate((el) => el.scrollTop)).toBe(top);
    await context.close();
  });

  test("Menus use the same font as the page, whatever interface font an old version saved", async ({ browser }) => {
    const context = await browser.newContext({
      viewport: { width: 390, height: 844 },
      hasTouch: true,
      isMobile: true,
      locale: "zh-CN",
    });
    const page = await context.newPage();
    await setupApiMocks(page);
    await hideFeedbackHint(page, {
      "pref.offdesk:ui-font-family": "Geist Mono",
      "pref.offdesk:ui-font-size": "15",
    });
    await page.goto(`${baseUrl}/?token=layout-guard`, { waitUntil: "networkidle" });
    // The saved size applies, so the saved preferences have arrived
    await expect.poll(() => page.evaluate(() => document.documentElement.style.fontSize)).toMatch(/^107\./);

    const firstRow = page.locator('[data-testid^="message-row-"]').first();
    if (await firstRow.isVisible().catch(() => false)) {
      await firstRow.click();
    }

    await page.locator('[data-testid="precision-header-more-menu"]').click();
    const item = page.locator('[data-testid="precision-header-terminal-item"]');
    await expect(item).toBeVisible();
    const fontOf = (selector: string) =>
      page.locator(selector).first().evaluate((el) => getComputedStyle(el).fontFamily.replace(/["']/g, ""));
    const menuFont = await fontOf('[data-testid="precision-header-terminal-item"]');
    expect(menuFont).toContain("system-ui");
    expect(menuFont).not.toContain("Mono");
    expect(menuFont).toBe(await fontOf('[data-testid="precision-mobile-phone"]'));

    await context.close();
  });

  test("iPhone keyboard hides the dock and the composer sits on the keyboard (OFF-196)", async ({
    browser,
  }) => {
    const context = await browser.newContext({
      viewport: { width: 390, height: 844 },
      hasTouch: true,
      isMobile: true,
      userAgent:
        "Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148",
    });
    const page = await context.newPage();
    await setupApiMocks(page);
    await page.goto(`${baseUrl}/?token=layout-guard`, { waitUntil: "networkidle" });
    await page.waitForTimeout(800);

    const dock = page.locator('[data-testid="precision-mobile-dock"]');
    const composer = page.locator('[data-testid="precision-chat-composer"]').first();
    await expect(dock).toBeVisible();
    const keyboard = (visible: boolean) =>
      page.evaluate((v) => {
        window.dispatchEvent(new CustomEvent("offdesk:keyboard-visibility", { detail: v }));
      }, visible);

    // Searching the list
    await page.locator('[data-testid="messages-search-toggle"]').click();
    await keyboard(true);
    await expect(dock).toHaveCount(0);
    await keyboard(false);
    await expect(dock).toBeVisible();

    // A chat has the whole screen
    await page.locator('[data-testid="message-row-term-11"]').click();
    await expect(composer).toBeVisible();
    await expect(dock).toHaveCount(0);
    await keyboard(true);
    await page.waitForTimeout(150);
    // From the composer card's bottom edge to the keyboard (the phone shell's bottom)
    const gap = await page.evaluate(() => {
      const shell = document.querySelector('[data-testid="precision-mobile-phone"]');
      let el = document.querySelector('[data-testid="precision-chat-composer"]') as HTMLElement | null;
      while (el && getComputedStyle(el).borderTopWidth === "0px") el = el.parentElement;
      if (!shell || !el) return null;
      return shell.getBoundingClientRect().bottom - el.getBoundingClientRect().bottom;
    });
    expect(gap).not.toBeNull();
    // Only the composer's own margin is left between it and the keyboard
    expect(gap!).toBeLessThanOrEqual(16);
    if (process.env.LAYOUT_SHOTS) {
      await page.screenshot({ path: path.join(process.env.LAYOUT_SHOTS, "phone-keyboard.png") });
    }

    await keyboard(false);
    await page.locator('[data-testid="detail-back"]').click();
    await expect(dock).toBeVisible();
    await context.close();
  });

  for (const width of [360, 390, 430]) {
    test(`Artifact preview opened from a phone chat fits the screen at ${width}px (OFF-204)`, async ({
      browser,
    }) => {
      const context = await browser.newContext({
        viewport: { width, height: 844 },
        hasTouch: true,
        isMobile: true,
      });
      const page = await context.newPage();
      const nowSec = Math.floor(Date.now() / 1000);
      const base = {
        status: "active",
        user_id: "u1",
        project_group: "ODK",
        // The conversation the phone opens on (the latest active one)
        source_terminal_id: "term-11",
        pinned: false,
        archived: false,
        tags: [],
        created_at: nowSec - 100,
        updated_at: nowSec - 50,
      };
      await setupApiMocks(page, [
        {
          ...base,
          id: "6c95cb42-doc",
          title: "OFF-187 第二步：任务统一，PM 和巡检怎么分工",
          content:
            "# OFF-187 第二步：任务统一，PM 和巡检怎么分工\n\n方向已定：长期希望用户用 Cloud，本地模式功能可以少一些。\n\n| 能力 | 在哪跑 | 用 AI 吗 | 说明 | 备注 |\n| --- | --- | --- | --- | --- |\n| 每日报告、周报 | Cloud，每个列表当地早上 8 点 | 否 | 按列表统计，成员都能看到 | 保留 |\n",
        },
        {
          ...base,
          id: "eae4c2aa-canvas",
          title: "方案 C：Agent 页做成话题群",
          content:
            "<!DOCTYPE html><html><head><title>方案 C</title></head><body style='margin:0'><div style='width:1180px;height:600px;background:#eaf2ff'>话题群线稿</div></body></html>",
        },
      ]);
      await page.goto(`${baseUrl}/?token=layout-guard`, { waitUntil: "networkidle" });
      await page.waitForTimeout(800);
      await page.locator('[data-testid="message-row-term-11"]').click();

      const stage = page.locator('[data-testid="draft-artifact-stage"]');
      const openFromChat = async (title: string) => {
        await openOutput(page, title);
        await expect(stage).toBeVisible();
        await page.waitForTimeout(400);
      };
      const shot = async (name: string) => {
        if (process.env.LAYOUT_SHOTS) {
          await page.screenshot({
            path: path.join(process.env.LAYOUT_SHOTS, `phone-${width}-${name}.png`),
          });
        }
      };
      const expectFits = async () => {
        const box = (await stage.boundingBox())!;
        expect(box.x).toBeGreaterThanOrEqual(0);
        expect(Math.round(box.width)).toBe(width);
        for (const button of await stage.getByRole("button").all()) {
          const b = await button.boundingBox();
          if (!b) continue;
          expect(b.x).toBeGreaterThanOrEqual(0);
          expect(b.x + b.width).toBeLessThanOrEqual(width);
        }
      };
      const findings: LayoutFinding[] = [];

      // A document: text wraps, the table scrolls in its own box, every control is on screen
      await openFromChat("OFF-187 第二步");
      await expectFits();
      findings.push(...(await auditLayout(page, `phone-${width}/artifact-doc`)));
      const table = await stage.locator(".odk-md-table-scroll").evaluate((el) => ({
        scrolls: el.scrollWidth > el.clientWidth,
        right: el.getBoundingClientRect().right,
      }));
      expect(table.scrolls).toBe(true);
      expect(table.right).toBeLessThanOrEqual(width);
      await expect(page.locator('[data-testid="precision-chat-composer"]').first()).toBeHidden();
      await shot("artifact-doc");

      // It has the whole screen: one bar, its own, and nothing to expand
      const topBar = page.locator(
        '[data-testid="precision-live-chat"] [data-testid="detail-bar"]:not([data-testid="draft-artifact-stage"] *)',
      );
      await expect(topBar).toBeHidden();
      expect((await stage.boundingBox())!.height).toBeGreaterThan(780);
      await expect(stage.getByTestId("detail-expand")).toHaveCount(0);
      const more = page.locator('[data-testid="draft-artifact-stage-more"]');
      // The header keeps one row: the title, 预览 / 编辑 / 源码, ⋯ and close
      const titleBox = (await stage.locator('[data-testid="draft-artifact-stage-title"]').boundingBox())!;
      expect(titleBox.width).toBeGreaterThan(100);
      await more.click();
      await expect(page.locator('[data-testid="draft-history-button"]')).toBeVisible();
      await page.waitForTimeout(300);
      findings.push(...(await auditLayout(page, `phone-${width}/artifact-menu`)));
      await shot("artifact-menu");
      await page.locator('[data-testid="draft-history-button"]').click();
      const historySheet = page.locator('[data-testid="draft-history-panel"]');
      await expect(historySheet).toBeVisible();
      await page.waitForTimeout(400);
      await expect(historySheet).toBeVisible();
      await historySheet.getByRole("button", { name: /^(done|完成)$/ }).click();
      await expect(historySheet).toHaveCount(0);
      await stage.getByTestId("detail-close").click();
      await expect(stage).toHaveCount(0);
      await expect(topBar).toBeVisible();
      await expect(page.locator('[data-testid="precision-chat-composer"]').first()).toBeVisible();

      // An HTML page is a canvas file: only the canvas, no 预览 / 源码
      await openFromChat("方案 C");
      await expectFits();
      await expect(stage.locator('[data-testid="live-canvas-stage"] iframe')).toBeVisible();
      await expect(page.locator('[data-testid="draft-artifact-stage-source"]')).toHaveCount(0);
      findings.push(...(await auditLayout(page, `phone-${width}/artifact-canvas`)));
      await shot("artifact-canvas");

      // Same in 产出: straight to the canvas, no 预览 / 编辑
      await more.click();
      await page.locator('[data-testid="draft-artifact-stage-open-full"]').click();
      await expect(page.locator('[data-testid="live-canvas-stage"]').first()).toBeVisible();
      await expect(page.getByRole("button", { name: /^(编辑|Edit)$/ })).toHaveCount(0);
      await page.waitForTimeout(400);
      findings.push(...(await auditLayout(page, `phone-${width}/docs-canvas`)));
      await shot("docs-canvas");

      await context.close();
      expect(findings).toEqual([]);
    });
  }

  for (const { name, width, height, touch } of [
    { name: "foldable", width: 1000, height: 900, touch: true },
    { name: "laptop", width: 1100, height: 760, touch: false },
    { name: "desktop", width: 1440, height: 900, touch: false },
  ]) {
    test(`Artifact preview beside the chat keeps a one-row header on ${name} (${width}px)`, async ({
      browser,
    }) => {
      const context = await browser.newContext({
        viewport: { width, height },
        hasTouch: touch,
        isMobile: touch,
      });
      const page = await context.newPage();
      const nowSec = Math.floor(Date.now() / 1000);
      await setupApiMocks(page, [
        {
          id: "27cacdca-html",
          title: "极力飞商务中心：放在套餐后面还是搜索前面，两种位置对比",
          content:
            "<!DOCTYPE html><html><head><title>线稿</title></head><body style='margin:0'><h1>线稿</h1></body></html>",
          status: "active",
          user_id: "u1",
          project_group: "ODK",
          source_terminal_id: "term-11",
          pinned: false,
          archived: false,
          tags: [],
          created_at: nowSec - 100,
          updated_at: nowSec - 50,
        },
        {
          id: "27cacdca-second",
          title: "第二份线稿：首页导航改成四个入口",
          content: "# 第二份线稿\n\n四个入口：消息、任务、产出、电脑。",
          status: "active",
          user_id: "u1",
          project_group: "ODK",
          source_terminal_id: "term-11",
          pinned: false,
          archived: false,
          tags: [],
          created_at: nowSec - 300,
          updated_at: nowSec - 200,
        },
      ]);
      await hideFeedbackHint(page);
      await page.goto(`${baseUrl}/?token=layout-guard`, { waitUntil: "networkidle" });
      await page.waitForTimeout(800);
      const term11Row = page.locator('[data-testid="message-row-term-11"]');
      if (await term11Row.isVisible().catch(() => false)) {
        await term11Row.click();
      }
      const shot = async (label: string) => {
        if (process.env.LAYOUT_SHOTS) {
          await page.screenshot({
            path: path.join(process.env.LAYOUT_SHOTS, `artifact-${name}-${label}.png`),
          });
        }
      };

      const stage = page.locator('[data-testid="draft-artifact-stage"]');
      // With room beside the chat the page can open on its own, at any moment; otherwise open it
      // from the list
      await expect(async () => {
        if (!(await stage.isVisible())) {
          await openOutput(page, "极力飞商务中心");
        }
        await expect(stage).toBeVisible({ timeout: 1000 });
      }).toPass({ timeout: 20_000 });
      await expect(stage).toBeVisible();
      await page.waitForTimeout(400);

      const findings: LayoutFinding[] = [];
      findings.push(...(await auditLayout(page, `${name}/artifact-stage`)));
      await shot("stage");
      // One bar, the same as over any other detail: no row of tabs over a single output
      await expect(page.getByTestId("unified-content-viewer-bar")).toHaveCount(0);
      const header = (await stage.getByTestId("detail-bar").boundingBox())!;
      const viewer = page.getByTestId("chat-unified-content-viewer");
      expect(header.y).toBe((await viewer.boundingBox())!.y);
      // It starts beside the chat's own bar, not under it, and their lines meet
      const chat = page.getByTestId("precision-live-chat");
      const chatBar = (await chat.getByTestId("detail-bar").first().boundingBox())!;
      expect([header.y, header.height]).toEqual([chatBar.y, chatBar.height]);
      const title = (await stage.locator('[data-testid="draft-artifact-stage-title"]').boundingBox())!;
      expect(title.width).toBeGreaterThan(100);
      for (const id of ["comments-btn", "more"]) {
        const b = (await stage.locator(`[data-testid="draft-artifact-stage-${id}"]`).boundingBox())!;
        expect(b.x + b.width).toBeLessThanOrEqual(width);
      }

      // Widening and closing are in that bar, after its own buttons
      const close = (await stage.getByTestId("detail-close").boundingBox())!;
      const expand = (await stage.getByTestId("detail-expand").boundingBox())!;
      expect(expand.x).toBeLessThan(close.x);
      expect(close.x + close.width).toBeLessThanOrEqual(width);
      // Nothing under the canvas or the page: no strip of hints
      await expect(stage.locator("footer")).toHaveCount(0);

      // Full screen is over the whole chat, its bar too: on a foldable that is the whole screen
      await stage.getByTestId("detail-expand").click();
      await expect.poll(() => viewer.boundingBox()).toEqual(await chat.boundingBox());
      if (name === "foldable") expect((await viewer.boundingBox())!.width).toBe(width);
      await shot("full");
      await stage.getByTestId("detail-expand").click();
      await expect.poll(async () => (await viewer.boundingBox())!.width).toBeLessThan(width * 0.6);

      const more = stage.locator('[data-testid="draft-artifact-stage-more"]');
      await more.click();
      await expect(page.locator('[data-testid="draft-artifact-stage-delete"]')).toBeVisible();
      await page.waitForTimeout(300);
      findings.push(...(await auditLayout(page, `${name}/artifact-menu`)));
      await shot("menu");

      // History and share open from the menu and stay open after it closes
      for (const panel of ["history", "share"]) {
        if (panel === "share") await more.click();
        await page.locator(`[data-testid="draft-${panel}-button"]`).click();
        const popover = page.locator(`[data-testid="draft-${panel}-panel"]`);
        await expect(popover).toBeVisible();
        await page.waitForTimeout(500);
        await expect(popover).toBeVisible();
        const box = (await popover.boundingBox())!;
        expect(box.x).toBeGreaterThanOrEqual(0);
        expect(box.x + box.width).toBeLessThanOrEqual(width);
        await shot(panel);
        await page.keyboard.press("Escape");
        await expect(popover).toHaveCount(0);
      }

      // A second output: now a row of tabs, which alone widens and closes
      await openOutput(page, "第二份线稿");
      const tabs = page.getByTestId("unified-content-viewer-bar");
      await expect(tabs).toBeVisible();
      await expect(tabs.getByRole("tab")).toHaveCount(2);
      await expect(page.getByTestId("unified-viewer-expand-toggle")).toBeVisible();
      await expect(page.getByTestId("unified-viewer-close-all")).toBeVisible();
      await expect(stage.getByTestId("detail-expand")).toHaveCount(0);
      await expect(stage.getByTestId("detail-close")).toHaveCount(0);
      await expect(stage.getByTestId("draft-artifact-stage-title")).toContainText("第二份线稿");
      await page.waitForTimeout(300);
      findings.push(...(await auditLayout(page, `${name}/artifact-tabs`)));
      await shot("tabs");
      // Closing one leaves a single output, and its one bar
      await tabs.getByRole("tab").first().click();
      await page.locator('[data-testid^="unified-viewer-tab-close-"]').first().click();
      await expect(tabs).toHaveCount(0);
      await expect(stage.getByTestId("detail-close")).toBeVisible();

      await context.close();
      expect(findings).toEqual([]);
    });
  }

  for (const { name, width, height, touch } of [
    { name: "phone", width: 390, height: 844, touch: true },
    { name: "foldable", width: 768, height: 960, touch: true },
    { name: "desktop", width: 1440, height: 900, touch: false },
  ]) {
    test(`A long artifact list scrolls to its last item on ${name}`, async ({ browser }) => {
      const context = await browser.newContext({
        viewport: { width, height },
        hasTouch: touch,
        isMobile: touch,
      });
      const page = await context.newPage();
      const nowSec = Math.floor(Date.now() / 1000);
      await setupApiMocks(
        page,
        Array.from({ length: 41 }, (_, i) => ({
          id: `doc-${i}`,
          title: `产物 ${i}：任务统一，PM 和巡检怎么分工`,
          content: "# 文档",
          status: "active",
          user_id: "u1",
          project_group: "ODK",
          source_terminal_id: "term-11",
          pinned: false,
          archived: false,
          tags: [],
          created_at: nowSec - 1000 - i,
          updated_at: nowSec - 1000 - i,
        })),
      );
      await hideFeedbackHint(page);
      await page.goto(`${baseUrl}/?token=layout-guard`, { waitUntil: "networkidle" });
      await page.waitForTimeout(800);
      const term11Row = page.locator('[data-testid="message-row-term-11"]');
      if (await term11Row.isVisible().catch(() => false)) {
        await term11Row.click();
      }

      // Title › 查看全部 opens the panel's summary, which has them all
      await page.locator('[data-testid="precision-chat-title"]').click();
      await page.locator('[data-testid="precision-chat-title-all-artifacts"]').click();
      const body = page.locator('[data-testid="precision-chat-summary"]');
      await expect(body).toBeVisible();
      await page.waitForTimeout(400);
      await body.locator('[data-testid="precision-chat-artifacts-show-all"]').click();
      await page.waitForTimeout(200);

      const composer = page.locator('[data-testid="precision-chat-composer"]').first();
      const box = (await body.boundingBox())!;
      const composerBox = (await composer.boundingBox())!;
      expect(box.y + box.height).toBeLessThanOrEqual(height);
      expect(composerBox.y + composerBox.height).toBeLessThanOrEqual(height);
      const x = box.x + box.width / 2;
      const last = page.locator('[data-testid="precision-chat-artifact-doc-40"]:visible');
      const scroll = () =>
        body.evaluate((el) => ({ top: el.scrollTop, max: el.scrollHeight - el.clientHeight }));
      expect((await scroll()).max).toBeGreaterThan(500);
      if (touch) {
        // A finger swiping up, as separate touch events
        const cdp = await context.newCDPSession(page);
        const from = box.y + box.height * 0.85;
        const to = box.y + box.height * 0.15;
        const swipe = async () => {
          await cdp.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [{ x, y: from }] });
          for (let step = 1; step <= 10; step += 1) {
            await cdp.send("Input.dispatchTouchEvent", {
              type: "touchMove",
              touchPoints: [{ x, y: from + ((to - from) * step) / 10 }],
            });
          }
          await cdp.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
          await page.waitForTimeout(100);
        };
        await swipe();
        await expect.poll(async () => (await scroll()).top, { message: "one swipe scrolls the list" }).toBeGreaterThan(100);
        for (let i = 0; i < 30; i += 1) {
          const at = await scroll();
          if (at.top >= at.max - 1) break;
          await swipe();
        }
      } else {
        await page.mouse.move(x, box.y + box.height / 2);
        await page.mouse.wheel(0, 10_000);
      }
      await expect
        .poll(async () => {
          const at = await scroll();
          return at.max - at.top;
        }, { message: "distance left to the end of the list" })
        .toBeLessThan(2);
      await expect(last).toBeInViewport({ ratio: 0.9 });
      const findings = await auditLayout(page, `${name}/artifact-list`);
      if (process.env.LAYOUT_SHOTS) {
        await page.screenshot({ path: path.join(process.env.LAYOUT_SHOTS, `artifact-list-${name}.png`) });
      }
      await context.close();
      expect(findings).toEqual([]);
    });
  }

  test("Foldable (768x960, pointer:coarse touch) has zero overflow or overlap bugs", async ({
    browser,
  }) => {
    const context = await browser.newContext({
      viewport: { width: 768, height: 960 },
      hasTouch: true,
      isMobile: true,
    });
    const page = await context.newPage();
    await setupApiMocks(page);
    await page.goto(`${baseUrl}/?token=layout-guard`, { waitUntil: "networkidle" });
    await page.waitForTimeout(800);

    const allFindings: LayoutFinding[] = [];
    allFindings.push(...(await auditLayout(page, "foldable/chat-initial")));

    // Beside the list the header is the title, 展开 and ⋯, so the title keeps its room
    await page.getByTestId("message-agents-bot-1").click();
    const chatTitle = page.locator('[data-testid="precision-chat-title"]');
    await expect(chatTitle).toContainText("ODK开发");
    const headerText = page.locator('[data-testid="precision-header-thread-title"]').first();
    expect(await headerText.evaluate((el) => el.scrollWidth > el.clientWidth + 1)).toBe(false);
    for (const [open, label] of [
      [chatTitle, "chat-title-menu"],
      [page.locator('[data-testid="precision-header-more-menu"]'), "chat-header-menu"],
    ] as const) {
      await open.click();
      await page.waitForTimeout(300);
      await expect(
        page.locator('[data-testid="precision-chat-title-menu"], [data-testid="precision-chat-menu-toggle-pin"]'),
      ).toBeVisible();
      allFindings.push(...(await auditLayout(page, `foldable/${label}`)));
      if (process.env.LAYOUT_SHOTS) {
        await page.screenshot({ path: path.join(process.env.LAYOUT_SHOTS, `foldable-${label}.png`) });
      }
      await page.keyboard.press("Escape");
      await page.waitForTimeout(250);
    }

    await page.locator('[data-testid="precision-org-space-trigger"]').click();
    await page.locator('[data-testid="precision-nav-settings"]').click();
    await page.waitForTimeout(400);
    allFindings.push(...(await auditLayout(page, "foldable/settings")));
    // A page inside Settings (the list → page step on narrow screens)
    const settingsDevice = page.locator('[data-testid="precision-settings-nav-device"]').first();
    if (await settingsDevice.isVisible().catch(() => false)) {
      await settingsDevice.click();
      await page.waitForTimeout(400);
      allFindings.push(...(await auditLayout(page, "foldable/settings-device")));
      if (process.env.LAYOUT_SHOTS) {
        await page.screenshot({ path: path.join(process.env.LAYOUT_SHOTS, "foldable-settings.png") });
      }
    }
    // MCP 服务: rows with long commands, health badges and an error detail
    const settingsMcp = page.locator('[data-testid="precision-settings-nav-mcp-servers"]').first();
    if (await settingsMcp.isVisible().catch(() => false)) {
      await settingsMcp.click();
      await page.waitForTimeout(400);
      allFindings.push(...(await auditLayout(page, "foldable/settings-mcp-servers")));
      if (process.env.LAYOUT_SHOTS) {
        await page.screenshot({ path: path.join(process.env.LAYOUT_SHOTS, "foldable-settings-mcp.png") });
      }
      await page.locator('[data-testid="precision-mcp-add"]').first().click();
      await expect(page.locator('[data-testid="precision-mcp-catalog"]')).toBeVisible();
      await page.waitForTimeout(400);
      allFindings.push(...(await auditLayout(page, "foldable/settings-mcp-catalog")));
      if (process.env.LAYOUT_SHOTS) {
        await page.screenshot({ path: path.join(process.env.LAYOUT_SHOTS, "foldable-settings-mcp-catalog.png"), fullPage: true });
      }
      await page.locator('[data-testid="precision-mcp-catalog-category-marketing"]').first().click();
      await expect(page.locator('[data-testid="precision-mcp-catalog-mogiu"]')).toBeVisible();
      await expect(page.locator('[data-testid="precision-mcp-catalog-github"]')).toHaveCount(0);
      allFindings.push(...(await auditLayout(page, "foldable/settings-mcp-catalog-marketing")));
      await page.locator('[data-testid="precision-mcp-catalog-custom"]').first().click();
      await expect(page.locator('[data-testid="precision-mcp-name"]')).toBeVisible();
      allFindings.push(...(await auditLayout(page, "foldable/settings-mcp-add-custom")));
      await page.keyboard.press("Escape");
      await page.waitForTimeout(300);
      await page.locator('[data-testid="precision-mcp-catalog-back"]').first().click();
      await page.waitForTimeout(300);
    }

    // Canvas view and its floating controls
    await page.locator('[data-testid="precision-nav-docs"]').first().click();
    await page.waitForTimeout(400);
    await page.getByText("画布线稿：设置页").first().click();
    await page.waitForTimeout(400);
    // It opens as a canvas, and there is a way to its text and back
    await page.getByTestId("doc-view-preview").click();
    await page.getByTestId("doc-view-canvas").click();
    await page.waitForTimeout(600);
    await expect(page.locator('[aria-label="缩小"], [aria-label="Zoom out"]').first()).toBeVisible();
    allFindings.push(...(await auditLayout(page, "foldable/doc-canvas")));

    await context.close();
    expect(allFindings).toEqual([]);
  });

  test("Foldable adaptive 2-pane shell: master-detail, focus mode, stage auto-yield, and no desktop hints", async ({
    browser,
  }) => {
    const context = await browser.newContext({
      viewport: { width: 840, height: 920 },
      hasTouch: true,
      isMobile: true,
      locale: "zh-CN",
    });
    const page = await context.newPage();
    await setupApiMocks(page);
    await page.goto(`${baseUrl}/?token=layout-guard`, { waitUntil: "networkidle" });
    await page.waitForTimeout(700);

    const shot = async (name: string) => {
      if (process.env.LAYOUT_SHOTS) {
        await page.screenshot({ path: path.join(process.env.LAYOUT_SHOTS, `${name}.png`) });
      }
    };

    const masterPane = page.locator('[data-testid="foldable-master-pane"]');
    const detailPane = page.locator('[data-testid="foldable-detail-pane"]');
    const dock = page.locator('[data-testid="precision-foldable-dock"]');
    const toggleBtn = page.locator('[data-testid="precision-live-chat"] [data-testid="detail-expand"]');
    const stagePane = page.locator('[data-testid="precision-live-stage"]');

    // 1. Default 2-pane master-detail with bottom thumb dock and no desktop shortcut hint
    await expect(masterPane).toBeVisible();
    await expect(detailPane).toBeVisible();
    await expect(dock).toBeVisible();
    await expect(page.getByText(/⌘V 粘贴截图/)).toBeHidden();
    expect(await auditLayout(page, "foldable-redesign/default-chats")).toEqual([]);
    await shot("foldable-redesign-chats");

    // 2. Switch left master pane to Agents — stays 2-pane with live Chat on the right
    await openAgentList(page);
    await expect(page.locator('[data-testid="agent-list"]')).toBeVisible();
    expect(await auditLayout(page, "foldable-redesign/agents-master-detail")).toEqual([]);
    await shot("foldable-redesign-agents");
    await page.getByTestId("precision-nav-chat").click();
    await expect(detailPane).toBeVisible();

    // 3. Focus mode: collapse left pane to full-width Chat, then restore
    await toggleBtn.click();
    await expect(masterPane).toBeHidden();
    expect(await auditLayout(page, "foldable-redesign/focus-mode")).toEqual([]);
    await shot("foldable-redesign-focus");
    await toggleBtn.click();
    await expect(masterPane).toBeVisible();

    // 4. Opening Stage auto-yields left master pane -> clean 50/50 hinge split; closing restores list
    await page.locator('[data-testid="precision-header-more-menu"]').click();
    await page.locator('[data-testid="precision-stage-expand"]').click();
    await expect(stagePane).toBeVisible();
    await expect(masterPane).toBeHidden();
    expect(await auditLayout(page, "foldable-redesign/stage-split")).toEqual([]);
    await shot("foldable-redesign-stage-split");

    await page.locator('[data-testid="precision-live-stage"] [data-testid="detail-close"]').click();
    await expect(stagePane).toBeHidden();
    await expect(masterPane).toBeVisible();

    await context.close();
  });

  // ODK-272: the same four pages, one row over the list, and the account behind the avatar
  for (const screen of [
    { name: "phone", width: 390, height: 844, touch: true },
    { name: "foldable", width: 914, height: 1000, touch: true },
    { name: "desktop", width: 1280, height: 820, touch: false },
  ]) {
    for (const scheme of ["light", "dark"] as const) {
      test(`Messages, agents, the account menu and four pages, on ${screen.name} (${scheme})`, async ({ browser }) => {
        const context = await browser.newContext({
          viewport: { width: screen.width, height: screen.height },
          hasTouch: screen.touch,
          isMobile: screen.touch,
          locale: "zh-CN",
          colorScheme: scheme,
        });
        const page = await context.newPage();
        await setupApiMocks(page);
        await hideFeedbackHint(page, {
          "pref.odk:im-inbox-custom-folders:v1": JSON.stringify({
            folders: [{ id: "f1", name: "Acme", createdAt: 1 }],
            assignments: { "term-3": "f1", "term-6": "f1" },
          }),
        });
        await page.goto(`${baseUrl}/?token=layout-guard`, { waitUntil: "networkidle" });
        const list = page.locator('[data-testid="message-list"]');
        const audit = async (label: string) => {
          await page.waitForTimeout(350);
          if (process.env.LAYOUT_SHOTS) {
            await page.screenshot({ path: path.join(process.env.LAYOUT_SHOTS, `nav-${screen.name}-${scheme}-${label}.png`) });
          }
          expect(await auditLayout(page, `${screen.name}/${label}`)).toEqual([]);
        };
        await expect(list).toBeVisible();
        // A group kept in the Hub shows on every end
        const group = page.getByTestId("messages-filter-folder:f1");
        const rows = page.locator('[data-testid^="message-row-"][role="listitem"]');
        await expect(group).toHaveText("Acme");
        await audit("messages");
        // One line under both headers, and the list starts a little below it
        const header = (await page.getByTestId("messages-list-header").boundingBox())!;
        expect(header.height).toBe(52);
        expect((await page.getByTestId("messages-filters").boundingBox())!.y).toBeGreaterThanOrEqual(header.y + 58);
        if (screen.name !== "phone") {
          const bar = (await page.getByTestId("detail-bar").first().boundingBox())!;
          expect(header.y + header.height).toBe(bar.y + bar.height);
        }
        await group.click();
        await expect(rows).toHaveCount(2);
        await audit("group");
        // Tapped again, everything is back
        await expect(group).toHaveAttribute("aria-pressed", "true");
        await group.click();
        await expect(group).toHaveAttribute("aria-pressed", "false");
        await expect(page.getByTestId("message-row-term-1")).toBeVisible();

        // Four pages, the same everywhere; the left column alone holds them on a foldable
        const nav = page.locator('[data-testid^="precision-nav-"][aria-current], [data-testid="precision-nav-chat"], [data-testid="precision-nav-tasks"], [data-testid="precision-nav-docs"], [data-testid="precision-nav-files"]');
        await expect(nav).toHaveCount(4);
        if (screen.name === "foldable") {
          const dock = (await page.locator('[data-testid="precision-foldable-dock"]').boundingBox())!;
          const pane = (await page.locator('[data-testid="foldable-master-pane"]').boundingBox())!;
          const chat = (await page.locator('[data-testid="foldable-detail-pane"]').boundingBox())!;
          expect(dock.x + dock.width).toBeLessThanOrEqual(pane.x + pane.width);
          expect(chat.y + chat.height).toBe(screen.height);
        }

        await page.locator('[data-testid="precision-org-space-trigger"]').first().click();
        await expect(page.locator('[data-testid="precision-org-space-popover"]')).toBeVisible();
        await expect(page.locator('[data-testid="precision-nav-settings"]')).toBeVisible();
        await expect(page.locator('[data-testid="precision-nav-feedback"]')).toBeVisible();
        await audit("account");
        await page.keyboard.press("Escape");
        await expect(page.locator('[data-testid="precision-org-space-popover"]')).toHaveCount(0);

        await openAgentList(page);
        await expect(page.locator('[data-testid="agent-list"]')).toContainText("ODK开发");
        await audit("agents");
        if (screen.name === "phone") await page.getByTestId("detail-back").click();

        for (const id of ["tasks", "docs", "files"]) {
          await page.locator(`[data-testid="precision-nav-${id}"]`).click();
          await expect(page.locator(`[data-testid="precision-nav-${id}"]`)).toHaveAttribute("aria-current", "page");
          await audit(id);
        }
        await page.locator('[data-testid="precision-nav-chat"]').click();
        await expect(list).toBeVisible();
        await context.close();
      });
    }
  }

  // ODK-272: everything made is in one list; what is picked is beside it, or over it on a phone
  for (const screen of [
    { name: "phone", width: 390, height: 844, touch: true },
    { name: "foldable", width: 820, height: 900, touch: true },
    { name: "desktop", width: 1280, height: 800, touch: false },
  ]) {
    test(`Outputs: one list, and what is picked in it, on ${screen.name}`, async ({ browser }) => {
      const phone = screen.name === "phone";
      const context = await browser.newContext({
        viewport: { width: screen.width, height: screen.height },
        hasTouch: screen.touch,
        isMobile: screen.touch,
        locale: "zh-CN",
      });
      const page = await context.newPage();
      const now = Date.now();
      const memo = {
        id: "memo-1", title: "", content: "周五前把定价页的截图换掉 #文案", user_id: "u1", project_group: "~",
        source_terminal_id: null, pinned: false, archived: false, tags: ["文案"], inline_tags: ["文案"],
        created_at: now - 60_000, updated_at: now - 60_000,
      };
      await setupApiMocks(page, [memo]);
      await hideFeedbackHint(page);
      const table = {
        id: "db-1", name: "投放数据", project_group: "~", row_count: 1, created_at: now, updated_at: now,
        columns: ["花费", "点击", "备注"].map((name, i) => ({ id: `c${i}`, name, type: "text" })),
        views: [{ id: "v1", name: "全部", type: "table", filters: [], sorts: [] }],
      };
      let deleted = false;
      await page.route(/\/api\/draft-databases(\/|\?|$)/, async (route) => {
        const { pathname } = new URL(route.request().url());
        if (route.request().method() === "DELETE") {
          deleted = true;
          return route.fulfill({ status: 204 });
        }
        if (pathname.endsWith("/draft-databases")) return route.fulfill({ json: deleted ? [] : [table] });
        if (pathname.endsWith("/rows/query")) {
          return route.fulfill({
            json: {
              rows: [{ id: "r1", database_id: "db-1", title: "第一周", properties: { 花费: 320 }, has_content: false, created_at: now, updated_at: now }],
              total: 1,
            },
          });
        }
        return route.fulfill({ json: table });
      });
      const saved: { content?: string }[] = [];
      await page.route(/\/api\/drafts\/draft-1$/, async (route) => {
        if (route.request().method() !== "PATCH") return route.fallback();
        const patch = route.request().postDataJSON();
        saved.push(patch);
        return route.fulfill({ json: { ...memo, id: "draft-1", tags: [], inline_tags: [], ...patch, updated_at: Date.now() } });
      });

      await page.goto(`${baseUrl}/?token=layout-guard`, { waitUntil: "networkidle" });
      await page.getByTestId("precision-nav-docs").click();
      const audit = async (label: string) => {
        await page.waitForTimeout(400);
        if (process.env.LAYOUT_SHOTS) {
          await page.screenshot({ path: path.join(process.env.LAYOUT_SHOTS, `outputs-${screen.name}-${label}.png`) });
        }
        expect(await auditLayout(page, `${screen.name}/outputs-${label}`)).toEqual([]);
      };
      const rows = page.locator('[data-testid^="output-row-"]');
      const open = (key: string) => page.getByTestId(`output-row-${key}`).getByRole("button").click();
      const back = async () => {
        if (!phone) return;
        await page.getByTestId("detail-back").click();
        await expect(page.getByTestId("detail-bar")).toHaveCount(0);
      };
      await expect(rows).toHaveCount(4);
      await expect(page.getByTestId("detail-placeholder")).toHaveCount(phone ? 0 : 1);
      // Nothing is drawn around it, and its cover and icon have the colour of its kind
      const looks = await rows.evaluateAll((tiles) =>
        tiles.map((tile) => {
          const card = tile.querySelector("button")!;
          const plate = card.querySelector("[class*='cover'] > span")!;
          const icon = card.querySelector("svg")!.parentElement!;
          return [getComputedStyle(card).backgroundColor, getComputedStyle(plate).backgroundColor, getComputedStyle(icon).color];
        }),
      );
      expect(new Set(looks.map(([card]) => card)).size).toBe(1);
      expect(looks[0][0]).toBe("rgba(0, 0, 0, 0)");
      // A table, a memo and the docs: three colours, and the two docs alike
      expect(new Set(looks.map(([, plate]) => plate)).size).toBe(3);
      expect(new Set(looks.map(([, , icon]) => icon)).size).toBe(3);
      // The kinds keep the same room under them as over them; the list scrolls under that room
      {
        const header = (await page.getByTestId("outputs-list-header").boundingBox())!;
        const chip = (await page.getByTestId("outputs-filter-all").boundingBox())!;
        const list = (await page.getByTestId("outputs-list").boundingBox())!;
        const first = (await rows.first().boundingBox())!;
        const over = chip.y - (header.y + header.height);
        expect(over).toBeGreaterThanOrEqual(8);
        expect(list.y - (chip.y + chip.height)).toBeCloseTo(over, 0);
        expect(first.y - list.y).toBeLessThanOrEqual(1);
      }
      await audit("list");
      await page.getByTestId("outputs-filter-table").click();
      await expect(rows).toHaveCount(1);
      await page.getByTestId("outputs-filter-all").click();
      await page.getByTestId("outputs-search-toggle").click();
      await page.getByTestId("outputs-search").fill("差距清单");
      await expect(rows).toHaveCount(1);
      await page.getByTestId("outputs-search").press("Escape");
      await expect(rows).toHaveCount(4);

      // The list and the detail stand side by side, or the detail has the phone's whole screen
      await open("draft:draft-1");
      const bar = page.getByTestId("detail-bar");
      await expect(bar).toBeVisible();
      const barLeft = async () => Math.round((await bar.boundingBox())!.x);
      if (phone) {
        await expect.poll(barLeft).toBe(0);
        expect(Math.round((await bar.boundingBox())!.width)).toBe(screen.width);
      } else expect(await barLeft()).toBeGreaterThan(290);
      await audit("doc");
      if (!phone) {
        await page.getByTestId("detail-expand").click();
        await expect(page.getByTestId("outputs-list")).toBeHidden();
        await page.getByTestId("detail-expand").click();
        await expect(page.getByTestId("outputs-list")).toBeVisible();
      }

      // What was written is kept when leaving without saving
      await page.getByTestId("doc-view-edit").click();
      await page.locator("textarea").first().fill("# 改过的正文");
      await expect(page.getByTestId("doc-save")).toBeVisible();
      await audit("doc-edit");
      if (phone) await back();
      else await open("table:db-1");
      await expect.poll(() => saved.at(-1)?.content).toBe("# 改过的正文");

      // A table, deleted only after being asked
      if (phone) await open("table:db-1");
      await expect(page.getByTestId("draftdb-name")).toHaveText("投放数据");
      await audit("table");
      await page.getByTestId("draftdb-more").click();
      await page.getByTestId("draftdb-delete").click();
      await page.waitForTimeout(300);
      expect(deleted).toBe(false);
      await page.getByTestId("confirm-delete").click();
      await expect(rows).toHaveCount(3);
      await expect(bar).toHaveCount(0);

      // The memos have a stream of their own under the same filter
      await page.getByTestId("outputs-filter-memo").click();
      await expect(page.getByTestId("draft-quick-composer")).toBeVisible();
      await audit("memos");
      await page.getByTestId("draft-card-memo-1").click();
      await expect(page.getByTestId("memo-detail")).toBeVisible();
      await audit("memo");
      await back();
      await context.close();
    });

    test(`An output leads back to the chat it came from, on ${screen.name}`, async ({ browser }) => {
      const context = await browser.newContext({
        viewport: { width: screen.width, height: screen.height },
        hasTouch: screen.touch,
        isMobile: screen.touch,
        locale: "zh-CN",
      });
      const page = await context.newPage();
      const now = Date.now();
      const doc = (id: string, source_terminal_id: string | null) => ({
        id, title: "发布计划", content: "# 发布计划\n\n周五上线，先发给老客户。", user_id: "u1", project_group: "~",
        source_terminal_id, pinned: false, archived: false, tags: [], inline_tags: [], created_at: now, updated_at: now,
      });
      await setupApiMocks(page, [doc("made-1", "term-1"), doc("own-1", null)]);
      await hideFeedbackHint(page);
      await page.goto(`${baseUrl}/?token=layout-guard`, { waitUntil: "networkidle" });
      await page.getByTestId("precision-nav-docs").click();

      // The person's own has no chat behind it
      await page.getByTestId("output-row-draft:own-1").getByRole("button").click();
      await expect(page.getByTestId("detail-bar")).toContainText("你 · 刚刚");
      await expect(page.getByTestId("output-open-chat")).toHaveCount(0);
      if (screen.name === "phone") await page.getByTestId("detail-back").click();

      await page.getByTestId("output-row-draft:made-1").getByRole("button").click();
      await expect(page.getByTestId("detail-bar")).toContainText("刚刚");
      expect(await auditLayout(page, `${screen.name}/output-made`)).toEqual([]);
      await page.getByTestId("output-open-chat").click();
      await expect(page.getByTestId("output-open-chat")).toHaveCount(0);
      await expect(page.locator("textarea:visible").first()).toBeVisible();
      await context.close();
    });
  }

  // ODK-272: a computer's parts and folders are in one list; what is picked is beside it or over it
  for (const screen of [
    { name: "phone", width: 390, height: 844, touch: true },
    { name: "foldable", width: 820, height: 900, touch: true },
    { name: "desktop", width: 1280, height: 800, touch: false },
  ]) {
    test(`Computer: files, terminals, browser and state, on ${screen.name}`, async ({ browser }) => {
      const phone = screen.name === "phone";
      const context = await browser.newContext({
        viewport: { width: screen.width, height: screen.height },
        hasTouch: screen.touch,
        isMobile: screen.touch,
        locale: "zh-CN",
      });
      const page = await context.newPage();
      await setupApiMocks(page);
      await hideFeedbackHint(page);
      const gb = 1024 ** 3;
      const { bootstrap } = buildMockFixture();
      const terminals = [
        ...bootstrap.terminals,
        { ...bootstrap.terminals[0], id: "sh-1", title: "zsh", custom_title: "构建", cwd: "/Users/dev/workspaces/acme-shop" },
      ];
      await page.route("**/api/bootstrap", (route) =>
        route.fulfill({
          json: {
            ...bootstrap,
            terminals,
            machine_stats: [
              { machine_id: "m1", stats: { cpu_percent: 23, memory_used: 41 * gb, memory_total: 64 * gb, disks: [{ mount_point: "/", total_bytes: 994 * gb, used_bytes: 950 * gb }] } },
            ],
            agent_browsers: [
              { id: "b1", machine_id: "m1", url: "https://acme.example/pricing", title: "定价 · Acme", opener_terminal_id: "term-2", controller: "agent" },
            ],
          },
        }),
      );
      const ended: string[] = [];
      await page.route(/\/terminals\/sh-1(\?|$)/, (route) => {
        if (route.request().method() !== "DELETE") return route.fallback();
        ended.push("sh-1");
        return route.fulfill({ status: 204 });
      });

      await page.goto(`${baseUrl}/?token=layout-guard`, { waitUntil: "networkidle" });
      await page.getByTestId("precision-nav-files").click();
      const audit = async (label: string) => {
        await page.waitForTimeout(400);
        if (process.env.LAYOUT_SHOTS) {
          await page.screenshot({ path: path.join(process.env.LAYOUT_SHOTS, `computer-${screen.name}-${label}.png`) });
        }
        expect(await auditLayout(page, `${screen.name}/computer-${label}`)).toEqual([]);
      };
      const back = () => page.getByTestId("detail-back").click();
      const toList = async () => {
        if (!phone) return;
        await back();
        await expect(page.getByTestId("detail-bar")).toHaveCount(0);
      };

      // What needs a person is said in the list
      await expect(page.getByTestId("computer-section-status")).toContainText("磁盘快满了");
      await expect(page.getByTestId("computer-section-status")).toContainText("23%");
      await expect(page.getByTestId("computer-section-terminals")).toContainText("个在运行");
      // The page has the browser in its list: no floating button over it as well
      await expect(page.getByTestId("precision-browser-floating-pill")).toHaveCount(0);
      await expect(page.getByTestId("detail-bar")).toHaveCount(phone ? 0 : 1);
      await audit("list");

      await page.getByTestId("computer-section-files").click();
      if (screen.name === "desktop") {
        await page.getByText("README.md").first().click();
        await expect(page.getByTestId("precision-remote-file-preview")).toBeVisible();
      } else {
        // One folder at a time: back leads through the folders, then out of the files
        await expect(page.getByTestId("files-here")).toBeVisible();
        const first = await page.getByTestId("files-here").innerText();
        await page.getByTestId("files-entry-packages").click();
        await expect(page.getByTestId("files-here")).toHaveText("packages");
        await audit("folder");
        await back();
        await expect(page.getByTestId("files-here")).toHaveText(first);
        await page.getByTestId("files-entry-README.md").click();
        await audit("file");
        await back();
        await expect(page.getByTestId("files-here")).toHaveText(first);
      }
      await audit("files");
      await toList();

      await page.getByTestId("computer-section-terminals").click();
      await audit("terminals");
      await page.getByTestId("computer-terminal-sh-1").getByRole("button").click();
      await expect(page.getByTestId("computer-terminal-name")).toHaveText("构建");
      await audit("terminal");
      // Ending one is asked about first, and leads back to the others
      await page.getByTestId("computer-terminal-more").click();
      await page.getByTestId("computer-terminal-end").click();
      await expect(page.getByTestId("confirm-action")).toBeVisible();
      expect(ended).toEqual([]);
      await page.getByTestId("confirm-action").click();
      await expect(page.getByTestId("computer-terminals")).toBeVisible();
      expect(ended).toEqual(["sh-1"]);
      await toList();

      await page.getByTestId("computer-section-browser").click();
      await audit("browsers");
      await page.getByTestId("computer-browser-b1").getByRole("button").click();
      await expect(page.getByTestId("computer-browser-close")).toBeVisible();
      await audit("page");
      await back();
      await expect(page.getByTestId("computer-browser-b1")).toBeVisible();
      await toList();

      await page.getByTestId("computer-section-mcp").click();
      await expect(page.getByTestId("precision-mcp-servers")).toBeVisible();
      await audit("mcp");
      await toList();
      await page.getByTestId("computer-section-status").click();
      await expect(page.getByTestId("computer-status")).toBeVisible();
      await audit("status");
      await toList();

      // Search finds terminals and folders, and opens a path
      await page.getByTestId("computer-search-toggle").click();
      await page.getByTestId("computer-search").fill("构建");
      await expect(page.getByTestId("computer-list").getByRole("listitem")).toHaveCount(1);
      await page.getByTestId("computer-search").fill("/Users/dev/workspaces/ODK/README.md");
      await page.getByTestId("computer-open-path").click();
      await expect(page.getByTestId("precision-remote-file-preview")).toContainText("README.md");
      await context.close();
    });
  }

  test("A foldable keeps the navigation under the list on every page with one", async ({ browser }) => {
    const context = await browser.newContext({
      viewport: { width: 820, height: 900 },
      hasTouch: true,
      isMobile: true,
      locale: "zh-CN",
    });
    const page = await context.newPage();
    await setupApiMocks(page);
    await hideFeedbackHint(page);
    await page.goto(`${baseUrl}/?token=layout-guard`, { waitUntil: "networkidle" });
    for (const nav of ["tasks", "docs", "files"]) {
      await page.getByTestId(`precision-nav-${nav}`).click();
      await expect(page.getByTestId("page-detail")).toBeVisible();
      const dock = (await page.getByTestId("precision-foldable-dock").boundingBox())!;
      const detail = (await page.getByTestId("page-detail").boundingBox())!;
      expect(dock.x + dock.width, nav).toBeLessThanOrEqual(detail.x);
      expect(detail.y + detail.height, nav).toBe(900);
    }
    await context.close();
  });

  test("Computer: switching to one that is offline says so everywhere, on a phone", async ({ browser }) => {
    const context = await browser.newContext({
      viewport: { width: 390, height: 844 },
      hasTouch: true,
      isMobile: true,
      locale: "zh-CN",
    });
    const page = await context.newPage();
    await setupApiMocks(page);
    await hideFeedbackHint(page);
    const { bootstrap } = buildMockFixture();
    const machines = [
      ...bootstrap.machines,
      { ...bootstrap.machines[0], id: "m2", name: "Old-laptop", status: "offline", online: false },
    ];
    await page.route("**/api/bootstrap", (route) => route.fulfill({ json: { ...bootstrap, machines } }));
    await page.route("**/api/machines", (route) => route.fulfill({ json: machines }));
    await page.goto(`${baseUrl}/?token=layout-guard`, { waitUntil: "networkidle" });
    await page.getByTestId("precision-nav-files").click();

    // One that has not reported yet says nothing of its memory
    await expect(page.getByTestId("computer-section-status")).not.toContainText("%");
    await page.getByTestId("computer-machine").click();
    await page.getByRole("menuitemradio", { name: /Old-laptop/ }).click();
    await expect(page.getByTestId("computer-section-status")).toContainText("Old-laptop");
    await expect(page.getByTestId("computer-section-status")).toContainText("离线");
    await expect(page.getByTestId("computer-new-terminal")).toBeDisabled();
    await page.getByTestId("computer-section-files").click();
    await expect(page.getByText("Old-laptop 离线了，连上后就能看")).toBeVisible();
    expect(await auditLayout(page, "phone/computer-offline")).toEqual([]);
    await context.close();
  });

  test("Desktop (1440x900) has zero overflow or overlap bugs", async ({ browser }) => {
    const context = await browser.newContext({
      viewport: { width: 1440, height: 900 },
      hasTouch: false,
      isMobile: false,
    });
    const page = await context.newPage();
    await setupApiMocks(page);
    await page.goto(`${baseUrl}/?token=layout-guard`, { waitUntil: "networkidle" });
    await page.waitForTimeout(800);

    const allFindings: LayoutFinding[] = [];
    allFindings.push(...(await auditLayout(page, "desktop/chat-initial")));
    const shot = async (name: string) => {
      if (process.env.LAYOUT_SHOTS) {
        await page.screenshot({ path: path.join(process.env.LAYOUT_SHOTS, `${name}.png`) });
      }
    };
    await shot("desktop-flat-list");

    // ⌘F opens search: a ref finds the task, words find chats beyond the latest 20
    await page.keyboard.press("Meta+f");
    const palette = page.locator('[data-testid="precision-command-palette"]');
    await expect(palette).toBeVisible();
    await page.keyboard.type("off 159");
    await expect(palette.getByText("OFF-159").first()).toBeVisible();
    await page.waitForTimeout(300);
    await shot("desktop-search-ref");
    allFindings.push(...(await auditLayout(page, "desktop/search-ref")));
    await page.keyboard.press("ControlOrMeta+a");
    await page.keyboard.type("Tailscale");
    await expect(palette.getByText("路由器单测补充", { exact: false }).first()).toBeVisible();
    await shot("desktop-search-words");
    await page.keyboard.press("Escape");
    await expect(palette).toHaveCount(0);

    // A subtask: its title's menu says where it came from, and nothing sits between it and the chat
    const chatTitle = page.locator('[data-testid="precision-chat-title"]');
    const titleMenu = page.locator('[data-testid="precision-chat-title-menu"]');
    await page.locator('[data-testid="message-row-term-12"] button').first().click();
    await page.waitForTimeout(300);
    allFindings.push(...(await auditLayout(page, "desktop/derived-chat")));
    await shot("desktop-derived-chat");
    await chatTitle.click();
    await titleMenu.locator('[data-testid="precision-thread-origin-open-parent"]').click();
    // Back in the conversation it came from, the menu lists everything that came from it
    await expect(chatTitle).toContainText("ODK开发");
    await chatTitle.click();
    await expect(titleMenu.locator('[data-testid="precision-derived-threads-list"]')).toBeVisible();
    await page.waitForTimeout(300);
    allFindings.push(...(await auditLayout(page, "desktop/title-menu")));
    await shot("desktop-title-menu");
    await page.keyboard.press("Escape");
    await page.waitForTimeout(200);
    // The rest of the conversation's actions are in the header's ⋯ menu
    await page.locator('[data-testid="precision-header-more-menu"]').click();
    await expect(page.locator('[data-testid="precision-chat-menu-switch-runtime"]')).toBeVisible();
    allFindings.push(...(await auditLayout(page, "desktop/chat-header-menu")));
    await shot("off221-desktop-menu");
    await page.keyboard.press("Escape");
    await page.waitForTimeout(200);

    // The side panel opens on the summary; the terminal is in the header's switch, not a tab
    await page.locator('[data-testid="precision-stage-expand"]').first().click();
    await page.waitForTimeout(300);
    await expect(page.locator('[data-testid="precision-live-stage"]')).toBeVisible();
    await expect(page.locator('[data-testid="precision-stage-panel-summary"]')).toBeVisible();
    for (const visible of ["summary", "doc", "files", "agent"]) {
      await expect(page.locator(`[data-testid="precision-stage-tab-${visible}"]`)).toBeVisible();
    }
    await expect(page.locator('[data-testid="precision-stage-tab-terminal"]')).toHaveCount(0);
    allFindings.push(...(await auditLayout(page, "desktop/stage-tabs")));
    await shot("desktop-stage-tabs");
    await page.locator('[data-testid="precision-live-stage"] [data-testid="detail-close"]').click();
    await page.waitForTimeout(200);

    // What a row's ⋯ offers
    const chatRow = page.locator('[data-testid="message-row-term-3"]');
    await chatRow.hover();
    await page.locator('[data-testid="message-row-term-3-more"]').click();
    await expect(page.locator('[data-testid="message-actions"]')).toBeVisible();
    allFindings.push(...(await auditLayout(page, "desktop/row-menu")));
    await shot("desktop-row-menu");
    await page.keyboard.press("Escape");

    await openAgentList(page);
    await page.locator('[data-testid^="agent-row-"]').first().click();
    await expect(page.getByTestId("agent-page-properties")).toBeVisible();
    allFindings.push(...(await auditLayout(page, "desktop/agent-page")));
    await shot("desktop-agent-page");
    await page.getByTestId("detail-back").click();
    await openOps(page);
    await expect(page.getByTestId("agent-ops")).toBeVisible();
    await page.waitForTimeout(400);
    allFindings.push(...(await auditLayout(page, "desktop/agent-ops")));
    await shot("desktop-agent-ops");
    await page.locator('[data-testid="precision-org-space-trigger"]').click();
    await page.locator('[data-testid="precision-nav-settings"]').click();
    await page.waitForTimeout(400);
    allFindings.push(...(await auditLayout(page, "desktop/nav-settings")));

    await context.close();
    expect(allFindings).toEqual([]);
  });

  test("A list's count stays the same whichever list is picked (ODK-269)", async ({ browser }) => {
    const context = await browser.newContext({ viewport: { width: 720, height: 900 }, locale: "zh-CN" });
    const page = await context.newPage();
    await setupApiMocks(page);
    await setupCloudMocks(page);
    // The personal list also has what agents took on, under ODK-* refs, and a team has tasks
    // from before its key was changed, one of them under the key another team has now
    await page.route(/cloud\.test\/api\/tasks(\?|$)/, async (route) => {
      const req = route.request();
      const teamId = req.headers()["x-offdesk-team"];
      if (req.method() !== "GET" || (teamId && teamId !== "team-mog") || req.url().includes("kind=doc")) return route.fallback();
      const team = teamId ? { id: teamId, name: "Mogiu" } : null;
      const task = (ref: string, name: string) => ({ id: `${teamId}/${ref}`, ref, kind: "task", name, status: "not-started", tags: [], team });
      const tasks = team
        ? [task("MOG-1", "Mogiu 任务 1"), task("OLD-2", "改前缀之前的任务"), task("OFF-3", "用过别人前缀的任务")]
        : [task("RYA-1", "个人任务 1"), task("ODK-7", "智能体接的任务")];
      await route.fulfill({
        status: 200,
        headers: { "access-control-allow-origin": "*" },
        contentType: "application/json",
        body: JSON.stringify({ tasks }),
      });
    });
    await page.goto(`${baseUrl}/?token=layout-guard`, { waitUntil: "domcontentloaded" });
    await page.getByTestId("precision-nav-tasks").filter({ visible: true }).first().click();
    await showTasksPage(page);

    const lists = { ALL: "11", RYA: "2", MOG: "3", OFF: "3" };
    const expectCounts = async (picked: string) => {
      await page.getByTestId("tasks-list-menu").click();
      for (const [key, count] of Object.entries(lists)) {
        await expect(page.getByTestId(`tasks-list-${key}`)).toHaveText(new RegExp(`${count}$`));
      }
      await expect(page.getByTestId(`tasks-list-${picked}`)).toHaveAttribute("aria-checked", "true");
      await page.keyboard.press("Escape");
      await expect(page.getByTestId("tasks-list-ALL")).toBeHidden();
    };
    await expectCounts("ALL");
    for (const key of ["RYA", "MOG", "RYA", "ALL"]) {
      await pickTaskList(page, key);
      await expectCounts(key);
      if (key === "RYA") await expect(page.getByText("智能体接的任务", { exact: true }).first()).toBeVisible();
      if (key === "MOG") await expect(page.getByText("改前缀之前的任务", { exact: true }).first()).toBeVisible();
    }
    await context.close();
  });

  test("Tasks list follows the Space after a task was created or opened (OFF-208)", async ({ browser }) => {
    test.setTimeout(90_000);
    const context = await browser.newContext({
      viewport: { width: 1440, height: 900 },
      locale: "zh-CN",
      ...(process.env.LAYOUT_SHOTS
        ? { recordVideo: { dir: process.env.LAYOUT_SHOTS, size: { width: 1440, height: 900 } } }
        : {}),
    });
    const page = await context.newPage();
    await setupApiMocks(page);
    // Offdesk answers last, so a late answer lands after the user has moved on
    await setupCloudMocks(page, (teamId) => (teamId === "team-off" ? 700 : 50));
    await page.goto(`${baseUrl}/?token=layout-guard`, { waitUntil: "domcontentloaded" });
    await page.locator('[data-testid="precision-nav-tasks"]').click();
    await showTasksPage(page);

    const title = page.getByTestId("tasks-list-menu");
    const spaces: Record<string, string> = { Mogiu: "MOG", Offdesk: "OFF", Videos: "VID" };
    const row = (name: string) => ({ click: () => pickTaskList(page, spaces[name] ?? name) });
    const refs = async () => [
      ...new Set((await page.locator('[data-testid="cloud-multi-list-view"]').innerText()).match(/\b(MOG|OFF|VID|RYA)-\d+\b/g)),
    ];
    /** The list and the open task both belong to `name`. */
    const expectSpace = async (name: string) => {
      await expect(title).toHaveText(name);
      await expect(page.getByText(`${name} 任务 1`, { exact: true }).first()).toBeVisible();
      await expect
        .poll(async () => (await refs()).filter((ref) => !ref.startsWith(`${spaces[name]}-`)))
        .toEqual([]);
      if (process.env.LAYOUT_SHOTS) await page.waitForTimeout(900);
    };

    await row("Offdesk").click();
    await expectSpace("Offdesk");
    // A task just created, opened from the toast
    await page.getByTestId("tasks-new").click();
    await page.getByTestId("precision-new-task-title").fill("新建的任务");
    await page.getByTestId("precision-new-task-title").press("Enter");
    await page.getByTestId("offdesk-notice").locator("button", { hasText: "查看任务" }).click();
    const detail = page.locator('[data-testid="page-detail"]');
    await expect(detail).toContainText("新建的任务");
    if (process.env.LAYOUT_SHOTS) await page.waitForTimeout(900);

    // From the sidebar, away and back
    await row("Videos").click();
    await expectSpace("Videos");
    await row("Offdesk").click();
    await expectSpace("Offdesk");

    // From the project's own page
    const pick = async (name: string) => {
      await page.getByTestId("tasks-list-back").click();
      await page.getByTestId("projects-rows").getByText(name, { exact: true }).click();
      await page.getByTestId("project-tab-tasks").click();
      await page.getByTestId("project-tasks-all").click();
    };
    await pick("Mogiu");
    await expectSpace("Mogiu");
    // Personal belongs to no Space; picking the same Space again goes back to its list
    await row("RYA").click();
    await expect(page.getByText("个人任务 1", { exact: true }).first()).toBeVisible();
    await pick("Mogiu");
    await expectSpace("Mogiu");

    // Fast switching settles on the last one, also once the slow answers are in
    for (const name of ["Offdesk", "Videos", "Mogiu", "Offdesk", "Videos"]) await row(name).click();
    await expectSpace("Videos");
    await page.waitForTimeout(1200);
    await expectSpace("Videos");

    // Opening another Space's task moves the Space, the list and the task together
    await page.keyboard.press("Meta+f");
    await page.locator('[data-testid="precision-command-palette"]').waitFor();
    await page.keyboard.type("MOG-2");
    await page.locator('[data-testid="precision-command-palette"]').getByText("Mogiu 任务 2").first().click();
    await expect(detail).toContainText("Mogiu 任务 2");
    await expectSpace("Mogiu");
    await row("Videos").click();
    await expectSpace("Videos");

    // Leaving Tasks and coming back doesn't reopen the task opened earlier
    await page.locator('[data-testid="precision-nav-chat"]').click();
    await page.locator('[data-testid="precision-nav-tasks"]').click();
    await showTasksPage(page);
    await expectSpace("Videos");

    await context.close();
  });

  for (const screen of [
    { name: "desktop", viewport: { width: 1440, height: 900 } },
    { name: "phone", viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true },
  ]) {
    test(`Assigning an Agent stays on the task and says how it went, on ${screen.name} (OFF-224)`, async ({ browser }) => {
      const { name, ...device } = screen;
      const context = await browser.newContext({ ...device, locale: "zh-CN" });
      const page = await context.newPage();
      await setupApiMocks(page);
      await setupCloudMocks(page);
      const shot = async (step: string) => {
        if (process.env.LAYOUT_SHOTS) await page.screenshot({ path: `${process.env.LAYOUT_SHOTS}/off-224-${name}-${step}.png` });
      };
      const hub = await mockAgentStarts(page);
      hub.online = false;
      const patches: unknown[] = [];
      page.on("request", (req) => {
        if (req.method() === "PUT" && req.url() === "https://cloud.test/api/tasks") patches.push(req.postDataJSON());
      });

      await page.goto(`${baseUrl}/?token=layout-guard`, { waitUntil: "domcontentloaded" });
      await page.locator('[data-testid="precision-nav-tasks"]').click();
      await showTasksPage(page);
      await page.getByText("Offdesk 任务 1", { exact: true }).first().click();
      // On a phone the task opens in a sheet
      const detail = name === "phone"
        ? page.locator('[data-slot="sheet-popup"]')
        : page.locator('[data-testid="page-detail"]');
      const person = detail.getByTestId("task-detail-person");
      const chip = page.getByTestId("task-assign-agent-bot-2");
      const notice = page.getByTestId("offdesk-notice");

      // It can't start: an error, and the task is as it was
      await person.click();
      await chip.click();
      await expect(notice).toContainText("没能将 OFF-1 指派给 ODK PM：这台机器当前不在线");
      await expect(detail).toBeVisible();
      await expect(detail).toContainText("未开始");
      await expect(person).toContainText("未指派");
      expect(patches).toEqual([]);
      await shot("failed");
      // Dismissing the toast leaves the task open
      await notice.getByText("没能将").click();
      await expect(notice).toBeHidden();
      await page.waitForTimeout(400);
      await expect(detail).toBeVisible();

      // It starts: once, however often it is tapped, and the task goes in progress
      hub.online = true;
      hub.starts.length = 0;
      await person.click();
      await chip.dblclick();
      await expect(notice).toContainText("已将 OFF-1 指派给 ODK PM");
      await expect(detail).toBeVisible();
      await expect(detail).toContainText("进行中");
      await expect(person).toContainText("ODK PM");
      // The notice stands above the comment box, not over it
      const [toast, comment] = [(await notice.boundingBox())!, (await detail.getByTestId("task-comment-input").boundingBox())!];
      expect(toast.y + toast.height).toBeLessThanOrEqual(comment.y);
      expect(hub.starts.map((s) => s.external_ref)).toEqual(["OFF-1"]);
      await expect.poll(() => patches).toEqual([{ id: "task-OFF-1", status: "in-progress" }]);
      await page.waitForTimeout(600);
      await expect(detail).toBeVisible();
      await shot("assigned");

      // The chat is one tap away
      await notice.locator("button", { hasText: "查看对话" }).click();
      await expect(detail).toBeHidden();
      await context.close();
    });
  }

  for (const screen of [
    { name: "desktop", viewport: { width: 1440, height: 900 } },
    { name: "phone", viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true },
  ]) {
    test(`A new task leaves the user where they are and says how it went, on ${screen.name} (OFF-213)`, async ({ browser }) => {
      const { name, ...device } = screen;
      const context = await browser.newContext({ ...device, locale: "zh-CN" });
      const page = await context.newPage();
      await setupApiMocks(page);
      await setupCloudMocks(page);
      // Creating takes a moment, or fails
      let fail = false;
      const names: string[] = [];
      await page.route("https://cloud.test/api/tasks", async (route) => {
        if (route.request().method() !== "POST") return route.fallback();
        names.push((route.request().postDataJSON() as { name: string }).name);
        await new Promise((resolve) => setTimeout(resolve, 700));
        if (!fail) return route.fallback();
        return route.fulfill({
          status: 500, headers: { "access-control-allow-origin": "*" }, contentType: "application/json",
          body: JSON.stringify({ error: "数据库繁忙" }),
        });
      });
      const shot = async (step: string) => {
        if (process.env.LAYOUT_SHOTS) await page.screenshot({ path: `${process.env.LAYOUT_SHOTS}/off-213-${name}-${step}.png` });
      };
      const notice = page.getByTestId("offdesk-notice");
      const detail = name === "phone"
        ? page.locator('[data-slot="sheet-popup"]')
        : page.locator("[data-task-detail]");

      await page.goto(`${baseUrl}/?token=layout-guard`, { waitUntil: "domcontentloaded" });
      await page.locator('[data-testid="precision-nav-tasks"]').click();
      await showTasksPage(page);
      await expect(page.getByText("Offdesk 任务 1", { exact: true }).first()).toBeVisible();

      const input = page.getByTestId("precision-new-task-title");
      const openForm = () => page.getByTestId("tasks-new").click();

      // The list shows the new task, and nothing opens
      await openForm();
      await input.fill("整理发布清单");
      await input.press("Enter");
      await expect(notice).toContainText("正在创建任务");
      await shot("creating");
      await expect(notice).toContainText("整理发布清单");
      await expect(notice).toContainText("已创建");
      await expect(page.getByText("整理发布清单", { exact: true }).first()).toBeVisible();
      await expect(input).toBeHidden();
      await page.waitForTimeout(400);
      await expect(detail).toBeHidden();
      await shot("created");

      // It fails: the toast says why and what was typed is still there
      fail = true;
      await openForm();
      await input.fill("会失败的任务");
      await input.press("Enter");
      await expect(notice).toContainText("没能创建「会失败的任务」");
      await notice.locator("button", { hasText: "重新打开" }).click();
      await expect(input).toHaveValue("会失败的任务");
      await shot("failed");

      // The toast leads to the task
      fail = false;
      await input.press("Enter");
      await notice.locator("button", { hasText: "查看任务" }).click();
      await expect(detail).toContainText("会失败的任务");
      expect(names).toEqual(["整理发布清单", "会失败的任务", "会失败的任务"]);
      await context.close();
    });
  }

  test("The new task dialog closes at once, stays on the chat, and brings a failed task back (OFF-213)", async ({ browser }) => {
    const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, locale: "zh-CN" });
    const page = await context.newPage();
    await setupApiMocks(page);
    await setupCloudMocks(page);
    let fail = true;
    const names: string[] = [];
    await page.route("https://cloud.test/api/tasks", async (route) => {
      if (route.request().method() !== "POST") return route.fallback();
      names.push((route.request().postDataJSON() as { name: string }).name);
      await new Promise((resolve) => setTimeout(resolve, 700));
      return fail
        ? route.fulfill({ status: 500, headers: { "access-control-allow-origin": "*" }, contentType: "application/json", body: "{}" })
        : route.fallback();
    });
    await page.goto(`${baseUrl}/?token=layout-guard`, { waitUntil: "domcontentloaded" });
    await page.locator('[data-testid="precision-nav-chat"]').click();
    const tasksPage = page.getByTestId("cloud-multi-list-view");
    const dialog = page.getByTestId("precision-new-task");
    const notice = page.getByTestId("offdesk-notice");

    // Enter twice creates one task
    await page.keyboard.press("Meta+t");
    await dialog.getByTestId("precision-new-task-title").fill("补上快捷键说明");
    await dialog.getByTestId("precision-new-task-notes").fill("写进帮助页");
    await dialog.getByTestId("precision-new-task-title").focus();
    await page.keyboard.press("Enter");
    await page.keyboard.press("Enter");
    await expect(notice).toContainText("正在创建任务");
    await expect(dialog).toBeHidden();
    await expect(notice).toContainText("没能创建「补上快捷键说明」");
    expect(names).toEqual(["补上快捷键说明"]);

    // Reopened, it is as it was filled in
    await notice.locator("button", { hasText: "重新打开" }).click();
    await expect(dialog.getByTestId("precision-new-task-title")).toHaveValue("补上快捷键说明");
    await expect(dialog.getByTestId("precision-new-task-notes")).toHaveValue("写进帮助页");
    fail = false;
    await dialog.getByTestId("precision-new-task-submit").click();
    await expect(notice).toContainText("已创建");
    await expect(tasksPage).toBeHidden();
    if (process.env.LAYOUT_SHOTS) await page.screenshot({ path: `${process.env.LAYOUT_SHOTS}/off-213-dialog-created.png` });

    await notice.locator("button", { hasText: "查看任务" }).click();
    await expect(page.locator('[data-testid="page-detail"]')).toContainText("补上快捷键说明");
    // The next new task starts empty
    await page.keyboard.press("Meta+t");
    await expect(dialog.getByTestId("precision-new-task-title")).toHaveValue("");
    await context.close();
  });

  for (const [device, viewport] of [
    ["phone", { width: 360, height: 740 }],
    ["foldable", { width: 820, height: 900 }],
    ["desktop", { width: 1280, height: 860 }],
  ] as const) {
    test(`A chat leads to its task and back, and a new task is a page of its own on touch: ${device}`, async ({ browser }) => {
      const touch = device !== "desktop";
      const context = await browser.newContext({ viewport, locale: "zh-CN", hasTouch: touch });
      const page = await context.newPage();
      await setupApiMocks(page);
      await setupCloudMocks(page);
      const agents = buildMockFixture().bots.map((bot) =>
        bot.id === "bot-1" ? { ...bot, sessions: [{ terminal_id: "term-1", task_ref: "OFF-2" }] } : bot,
      );
      for (const path of ["bots", "terminal-bots", "agent-sessions"]) {
        await page.route(`**/api/${path}`, (route) => route.fulfill({ json: agents }));
      }
      await page.goto(`${baseUrl}/?token=layout-guard`, { waitUntil: "domcontentloaded" });
      const audit = async (step: string) => {
        await page.waitForTimeout(500);
        if (process.env.LAYOUT_SHOTS) {
          await page.screenshot({ path: path.join(process.env.LAYOUT_SHOTS, `chat-task-${device}-${step}.png`) });
        }
        expect(await auditLayout(page, `${device}/chat-task-${step}`)).toEqual([]);
      };

      // From the chat to its task
      await page.getByTestId("message-row-term-1").click({ position: { x: 90, y: 20 } });
      const toTask = page.getByTestId("precision-chat-task");
      await expect(toTask).toHaveAccessibleName("打开任务 OFF-2");
      await expect(page.locator('[data-testid="precision-live-chat"] [data-testid="detail-bar"]').getByText("OFF-2")).toHaveCount(1);
      await audit("chat");
      await toTask.click();
      const task = page.locator("[data-task-detail]");
      await expect(task).toContainText("Offdesk 任务 2");
      await audit("task");
      // The way back leads to the chat, not to the list
      await task.getByTestId("detail-back").click();
      await expect(toTask).toBeVisible();
      await expect(task).toBeHidden();
      if (device === "phone") await page.getByTestId("detail-back").click();

      await page.getByTestId("precision-nav-tasks").click();

      await showTasksPage(page);
      await expect(task).toBeHidden();
      await page.getByTestId("tasks-new").click();
      const form = page.getByTestId("precision-new-task");
      const name = form.getByTestId("precision-new-task-title");
      await expect(name).toBeFocused();
      await audit("new");
      const box = (await form.boundingBox())!;
      if (!touch) {
        expect(box.width).toBeLessThan(viewport.width / 2);
        await context.close();
        return;
      }
      expect(box).toEqual({ x: 0, y: 0, ...viewport });
      // Leaving it by the way back keeps what was typed
      await expect(form.getByTestId("precision-new-task-submit")).toBeDisabled();
      await name.fill("整理发布清单");
      await form.getByTestId("precision-new-task-notes").fill("按平台分");
      await form.getByTestId("detail-back").click();
      await expect(form).toBeHidden();
      await page.getByTestId("tasks-new").click();
      await expect(name).toHaveValue("整理发布清单");
      await expect(form.getByTestId("precision-new-task-notes")).toHaveValue("按平台分");
      await form.getByTestId("precision-new-task-submit").click();
      await expect(form).toBeHidden();
      await expect(page.getByTestId("offdesk-notice")).toContainText("已创建");
      await page.getByTestId("tasks-new").click();
      await expect(name).toHaveValue("");
      await context.close();
    });
  }

  test("Assigning an Agent to a local task stays on it and puts it in progress (OFF-224)", async ({ browser }) => {
    const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, locale: "zh-CN" });
    const page = await context.newPage();
    await setupApiMocks(page);
    const hub = await mockAgentStarts(page);
    const todo = { id: "todo-9", title: "本机任务", notes: "", status: "not-started", due_date: null, tags: [], created_at: 1, updated_at: 1 };
    await page.route(/\/api\/todos(\/todo-9)?(\?|$)/, (route) => {
      const one = route.request().method() === "PATCH";
      if (one) Object.assign(todo, route.request().postDataJSON());
      return route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify(one ? todo : [todo]) });
    });
    await page.goto(`${baseUrl}/?token=layout-guard`, { waitUntil: "domcontentloaded" });
    await page.locator('[data-testid="precision-nav-tasks"]').click();
    await showTasksPage(page);
    await page.getByText("本机任务", { exact: true }).first().click();
    const detail = page.locator('[data-testid="page-detail"]');
    const person = detail.getByTestId("task-detail-person");
    await expect(detail).toContainText("未开始");
    await person.click();
    await page.getByTestId("task-assign-agent-bot-2").click();
    await expect(page.getByTestId("offdesk-notice")).toContainText("指派给 ODK PM");
    await expect(detail).toContainText("进行中");
    await expect(person).toContainText("ODK PM");
    expect(hub.starts.map((s) => s.external_ref)).toEqual(["todo:todo-9"]);
    await context.close();
  });

  for (const screen of [
    { name: "desktop", viewport: { width: 1280, height: 800 } },
    { name: "foldable", viewport: { width: 820, height: 900 }, isMobile: true, hasTouch: true },
    { name: "phone", viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true },
  ]) {
    test(`An agent in the list opens its page, which lists its chats and not the agents again, on ${screen.name}`, async ({ browser }) => {
      const { name, ...device } = screen;
      const context = await browser.newContext({ ...device, locale: "zh-CN" });
      const page = await context.newPage();
      await setupApiMocks(page);
      await page.goto(`${baseUrl}/?token=layout-guard`, { waitUntil: "domcontentloaded" });
      await openAgentList(page);
      const rows = page.locator('[data-testid^="agent-row-"]');
      const agentName = (await rows.first().locator('[data-slot="list-row-title"], .truncate').first().innerText()).trim();
      await rows.first().click();

      // Its page: who it is, what is known about it, its chats, and the way into the main one
      const title = page.getByTestId("agent-page-title");
      await expect(title).toContainText(agentName);
      const properties = page.getByTestId("agent-page-properties");
      await expect(properties).toBeVisible();
      await expect(properties).toContainText("状态");
      await expect(properties).toContainText("所在项目");
      await expect(page.getByTestId("agent-page-chats")).toBeVisible();
      const open = page.getByTestId("agent-page-open-chat");
      await expect(open).toBeVisible();
      // The old panel listed every agent a second time beside the list
      await expect(page.locator('[data-testid^="pixel-office-"]')).toHaveCount(0);
      // Nothing reaches past the screen, once the page has slid in
      await page.waitForTimeout(450);
      expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(device.viewport.width);
      const box = (await properties.boundingBox())!;
      expect(box.x).toBeGreaterThanOrEqual(0);
      expect(box.x + box.width).toBeLessThanOrEqual(device.viewport.width);
      if (process.env.LAYOUT_SHOTS) {
        await page.screenshot({ path: path.join(process.env.LAYOUT_SHOTS, `agent-page-${name}.png`) });
      }

      // 运营看板 is in the roster's menu, and opens where an AI employee's page does
      await page.getByTestId("detail-back").click();
      await openOps(page);
      await expect(page.getByTestId("agent-ops-title")).toContainText("运营看板");
      if (process.env.LAYOUT_SHOTS) {
        await page.waitForTimeout(500);
        await page.screenshot({ path: path.join(process.env.LAYOUT_SHOTS, `agent-ops-${name}.png`) });
      }
      await page.getByTestId("detail-back").click();

      // 进入对话 leads to its conversation
      await rows.first().click();
      await open.click();
      await expect(page.locator('[data-slot="composer-card"]')).toBeVisible();
      await expect(properties).toHaveCount(0);
      await context.close();
    });
  }

  test("A task kept on the Hub and on Cloud is written on the Hub and changes at the tap", async ({ browser }) => {
    const context = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, locale: "zh-CN" });
    const page = await context.newPage();
    await setupApiMocks(page);
    await setupCloudMocks(page);
    // The Hub's copy of Cloud's personal task; its save is held back
    const todo = {
      id: "task-RYA-1", cloud_id: "task-RYA-1", cloud_ref: "RYA-1", ref: "RYA-1", title: "个人任务 1", notes: "",
      status: "not-started", due_date: null, tags: [], created_at: 1, updated_at: 1,
    };
    let answer: (() => void) | null = null;
    await page.route(/\/api\/todos(\/task-RYA-1)?(\?|$)/, async (route) => {
      const one = route.request().method() === "PATCH";
      if (one) {
        const body = route.request().postDataJSON();
        await new Promise<void>((done) => (answer = done));
        Object.assign(todo, body, { updated_at: Date.now() });
      }
      return route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify(one ? todo : [todo]) });
    });
    // Only the Hub is written to: it passes the change on to Cloud itself
    const toCloud: { id?: string; status?: string }[] = [];
    page.on("request", (req) => {
      if (req.method() === "PUT" && req.url() === "https://cloud.test/api/tasks") toCloud.push(req.postDataJSON());
    });
    await page.goto(`${baseUrl}/?token=layout-guard`, { waitUntil: "domcontentloaded" });
    await page.locator('[data-testid="precision-nav-tasks"]').click();
    await showTasksPage(page);
    const row = page.getByTestId("task-row-RYA-1");
    await expect(row).toHaveCount(1);
    await row.getByRole("button", { name: "状态：未开始" }).click();
    await page.getByRole("menuitem", { name: "进行中" }).click();
    // The Hub hasn't answered: the row has changed already
    await expect(row.getByRole("button", { name: "状态：进行中" })).toBeVisible();
    await expect.poll(() => answer).not.toBeNull();
    answer!();
    await expect(row.getByRole("button", { name: "状态：进行中" })).toBeVisible();
    // Cloud's list read again still has the old status: the Hub's newer copy stays on the page
    await page.waitForTimeout(1_500);
    await expect(row.getByRole("button", { name: "状态：进行中" })).toBeVisible();
    expect(toCloud).toEqual([]);

    // The end of a repeating task takes the same road
    await row.getByRole("button", { name: "状态：进行中" }).click();
    await page.getByRole("menuitem", { name: "已完成" }).click();
    await expect(row.getByRole("button", { name: "状态：进行中" })).toHaveCount(0);
    expect(toCloud).toEqual([]);
    await context.close();
  });

  test("A local task's status changes at the tap, before the Hub answers, and goes back if it fails", async ({ browser }) => {
    const context = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, locale: "zh-CN" });
    const page = await context.newPage();
    await setupApiMocks(page);
    const todo = { id: "todo-9", title: "本机任务", notes: "", status: "not-started", due_date: null, tags: [], created_at: 1, updated_at: 1 };
    let answer: (() => void) | null = null;
    let fail = false;
    let lists = 0;
    await page.route(/\/api\/todos(\/todo-9)?(\?|$)/, async (route) => {
      const one = route.request().method() === "PATCH";
      if (!one) lists += 1;
      if (one) {
        const body = route.request().postDataJSON();
        await new Promise<void>((done) => (answer = done));
        if (fail) return route.fulfill({ status: 500, contentType: "application/json", body: "{}" });
        Object.assign(todo, body);
      }
      return route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify(one ? todo : [todo]) });
    });
    await page.goto(`${baseUrl}/?token=layout-guard`, { waitUntil: "domcontentloaded" });
    await page.locator('[data-testid="precision-nav-tasks"]').click();
    await showTasksPage(page);
    const status = (label: string) => page.getByRole("button", { name: `状态：${label}` });
    await status("未开始").click();
    await page.getByRole("menuitem", { name: "已完成" }).click();
    // The Hub hasn't answered yet: the row is already among the done ones, which are folded
    await expect(status("未开始")).toHaveCount(0);
    await page.getByText("已完成", { exact: true }).click();
    await expect(status("已完成")).toBeVisible();
    expect(answer).not.toBeNull();
    const before = lists;
    answer!();
    await expect.poll(() => lists).toBeGreaterThan(before);
    await expect(status("已完成")).toBeVisible();

    // One the Hub refuses goes back to what it was, and says so
    fail = true;
    answer = null;
    await status("已完成").click();
    await page.getByRole("menuitem", { name: "进行中" }).click();
    await expect(status("进行中")).toBeVisible();
    await expect.poll(() => answer).not.toBeNull();
    answer!();
    await expect(status("已完成")).toBeVisible();
    await expect(page.getByTestId("offdesk-notice")).toBeVisible();
    await context.close();
  });

  for (const screen of [
    { name: "desktop", viewport: { width: 1280, height: 800 } },
    { name: "foldable", viewport: { width: 820, height: 900 }, isMobile: true, hasTouch: true },
    { name: "phone", viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true },
  ]) {
    test(`A task in review is approved from its own page, on ${screen.name} (ODK-272)`, async ({ browser }) => {
      const { name, ...device } = screen;
      const context = await browser.newContext({ ...device, locale: "zh-CN" });
      const page = await context.newPage();
      await setupApiMocks(page);
      await setupCloudMocks(page);
      const patches: unknown[] = [];
      page.on("request", (req) => {
        if (req.method() === "PUT" && req.url() === "https://cloud.test/api/tasks") patches.push(req.postDataJSON());
      });
      await page.goto(`${baseUrl}/?token=layout-guard`, { waitUntil: "domcontentloaded" });
      await page.locator('[data-testid="precision-nav-tasks"]').click();
      await showTasksPage(page);
      const list = page.getByTestId("tasks-list-header");
      await page.getByText("Offdesk 任务 1", { exact: true }).first().click();
      const detail = page.locator(name === "phone" ? '[data-slot="sheet-popup"]' : '[data-testid="page-detail"]');
      const approve = detail.getByTestId("task-detail-approve");
      await expect(detail).toContainText("OFF-1");
      await expect(approve).toHaveCount(0);

      await detail.getByTestId("task-detail-status-menu").click();
      await page.getByRole("menuitem", { name: "待审核" }).click();
      await expect(detail.getByTestId("task-detail-status-menu")).toContainText("等你审核");
      await expect(approve).toBeVisible();

      // The comment box is at the bottom, inside the screen, and nothing reaches past its side
      const box = (await detail.getByTestId("task-comment-input").boundingBox())!;
      expect(box.y).toBeGreaterThan(device.viewport.height - 90);
      expect(box.y + box.height).toBeLessThanOrEqual(device.viewport.height);
      expect(await detail.evaluate((el) => [...el.querySelectorAll("*")].filter((n) => n.getBoundingClientRect().right > innerWidth + 1).length)).toBe(0);

      // Everything else is in the menu, which fits the screen
      await detail.getByTestId("task-detail-more").click();
      const item = page.getByTestId("task-detail-delete");
      await expect(item).toBeVisible();
      const menu = (await item.boundingBox())!;
      expect(menu.x + menu.width).toBeLessThanOrEqual(device.viewport.width);
      await page.keyboard.press("Escape");
      await expect(item).toBeHidden();

      // Beside the list, the task can take the whole width and give it back
      if (name !== "phone") {
        await expect(page.getByTestId("tasks-list-header")).toBeVisible();
        await detail.getByTestId("detail-expand").click();
        await expect(list).toBeHidden();
        expect((await detail.boundingBox())!.width).toBeGreaterThan(device.viewport.width - 80);
        await detail.getByTestId("detail-expand").click();
        await expect(list).toBeVisible();
      } else {
        await expect(detail.getByTestId("detail-expand")).toHaveCount(0);
      }

      // Waiting for review it is a row like any other, once, and nothing stands over the list
      const waiting = page.getByTestId("task-row-OFF-1").getByText("等你审核");
      if (name !== "phone") {
        await expect(page.getByTestId("task-row-OFF-1")).toHaveCount(1);
        await expect(waiting).toBeVisible();
      }
      await approve.click();
      await expect(detail.getByTestId("task-detail-status-menu")).toContainText("已完成");
      await expect(approve).toHaveCount(0);
      await expect(waiting).toHaveCount(0);
      await page.getByTestId("offdesk-notice").locator("button", { hasText: "撤销" }).click();
      await expect(approve).toBeVisible();

      // 还要改 puts it back to work, and the cursor where to say what
      await detail.getByTestId("task-detail-send-back").click();
      await expect(detail.getByTestId("task-comment-input")).toBeFocused();
      await expect(detail.getByTestId("task-detail-status-menu")).toContainText("进行中");
      expect(patches).toEqual(
        ["in-review", "done", "in-review", "in-progress"].map((status) => ({ id: "task-OFF-1", status })),
      );

      // On a phone it is a page of its own, with a way back
      if (name === "phone") {
        expect((await detail.boundingBox())!).toEqual({ x: 0, y: 0, width: 390, height: 844 });
        await detail.getByTestId("detail-back").click();
        await expect(detail).toHaveCount(0);
        await expect(list).toBeVisible();
      }

      // Its state can be set from the list too
      await page.getByTestId("task-row-OFF-1").getByRole("button", { name: "状态：进行中" }).click();
      await page.getByRole("menuitem", { name: "待审核" }).click();
      await expect(waiting).toBeVisible();
      expect(patches.at(-1)).toEqual({ id: "task-OFF-1", status: "in-review" });
      await context.close();
    });
  }

  test("The back button leaves one step at a time", async ({ browser }) => {
    const back = (page: Page) => page.evaluate(() => (window as unknown as { __odkHandleNativeBack: () => string }).__odkHandleNativeBack());
    const open = async (width: number, height: number) => {
      const context = await browser.newContext({ viewport: { width, height }, locale: "zh-CN", isMobile: true, hasTouch: true });
      const page = await context.newPage();
      await setupApiMocks(page);
      await setupCloudMocks(page);
      await page.goto(`${baseUrl}/?token=layout-guard`, { waitUntil: "domcontentloaded" });
      return page;
    };

    // A phone: a terminal, the terminals, then the computer's own page
    const phone = await open(390, 844);
    await phone.getByTestId("precision-nav-files").tap();
    await phone.getByTestId("computer-section-terminals").tap();
    const terminals = phone.getByTestId("computer-terminals");
    await phone.locator('[data-testid^="computer-terminal-term"]').first().getByRole("button").first().tap();
    await expect(terminals).toBeHidden();
    await back(phone);
    await expect(terminals).toBeVisible();
    await back(phone);
    await expect(terminals).toHaveCount(0);
    await expect(phone.getByTestId("computer-section-terminals")).toBeVisible();
    await phone.context().close();

    // A foldable: a task over the whole width gives the list back, and stays open
    const fold = await open(820, 1000);
    await fold.getByTestId("precision-nav-tasks").tap();
    await showTasksPage(fold);
    await pickTaskList(fold, "OFF");
    await fold.getByTestId("task-row-OFF-1").getByText("Offdesk 任务 1").tap();
    await fold.getByTestId("detail-expand").tap();
    const list = fold.getByTestId("tasks-list");
    await expect(list).toBeHidden();
    await back(fold);
    await expect(list).toBeVisible();
    await expect(fold.getByTestId("task-comment-input")).toBeVisible();
    await fold.context().close();
  });

  for (const viewport of [
    { width: 390, height: 844 },
    { width: 800, height: 900 },
    { width: 1280, height: 800 },
  ]) {
    test(`The message list starts whole, never as half a list (${viewport.width}px)`, async ({ browser }) => {
      const context = await browser.newContext({ viewport, locale: "zh-CN" });
      const page = await context.newPage();
      await setupApiMocks(page);
      await hideFeedbackHint(page, { "pinned.threads": JSON.stringify(["term-11"]) });
      // The Hub keeps a number for sessions that ended long ago
      await page.route("**/api/local-task-refs", (route) =>
        route.fulfill({
          status: 200,
          contentType: "application/json",
          body: JSON.stringify(
            ["gone-1", "gone-2"].map((id, i) => ({
              local_ref: `ODK-${900 + i}`,
              seq: 900 + i,
              session_id: id,
              title: `早就结束的对话 ${i}`,
              promoted_cloud_ref: null,
              promoted_list_id: null,
              created_at: Date.now(),
              updated_at: Date.now(),
            })),
          ),
        }),
      );
      const rows = page.locator('[data-testid^="message-row-"]');
      const loading = page.getByTestId("list-loading");
      await page.goto(`${baseUrl}/?token=layout-guard`, { waitUntil: "domcontentloaded" });
      await expect(rows.first()).toBeVisible();
      const whole = await rows.count();
      await expect(page.getByText("早就结束的对话")).toHaveCount(0);

      // Every reload, while the conversations or the agents are still on their way
      for (const slow of [/\/api\/bootstrap/, /\/api\/(terminal-)?bots(\?|$)/, /\/api\/settings/]) {
        let answer = () => {};
        const held = new Promise<void>((resolve) => (answer = resolve));
        const hold = async (route: import("@playwright/test").Route) => {
          await held;
          await route.fallback();
        };
        await page.route(slow, hold);
        await page.reload({ waitUntil: "domcontentloaded" });
        await expect(loading, `${slow}`).toBeVisible();
        await page.waitForTimeout(700);
        await expect(rows, `${slow}`).toHaveCount(0);
        await expect(loading, `${slow}`).toBeVisible();
        answer();
        await expect(loading, `${slow}`).toHaveCount(0);
        await expect(rows, `${slow}`).toHaveCount(whole);
        await page.unroute(slow, hold);
      }

      // The conversations can't be had: what is known, after a moment
      await page.route(/\/api\/(bootstrap|terminal-bots|settings)/, (route) => route.abort());
      await page.reload({ waitUntil: "domcontentloaded" });
      await expect(rows.first()).toBeVisible({ timeout: 8_000 });
      await expect(loading).toHaveCount(0);
      await context.close();
    });
  }

  for (const viewport of [
    { width: 390, height: 844 },
    { width: 800, height: 900 },
    { width: 1280, height: 800 },
  ]) {
    test(`The first message list shown is the final one, whatever comes last (${viewport.width}px)`, async ({ browser }) => {
      const context = await browser.newContext({ viewport, locale: "zh-CN" });
      const page = await context.newPage();
      await setupApiMocks(page);
      await setupCloudMocks(page);
      const bots = buildMockFixture().bots;
      await hideFeedbackHint(page, {
        "cloud.config": JSON.stringify({ baseUrl: "https://cloud.test", token: "t" }),
        "pinned.threads": JSON.stringify(["term-9"]),
        "thread.fork.term-10": JSON.stringify({ parentId: "term-2", agent: "codex" }),
        "agent.avatarSet": JSON.stringify({ bloub: Object.fromEntries(bots.map((b) => [b.id, { color: "pink" }])) }),
      });
      await page.route(/\/api\/bot-groups(\?|$)/, (route) =>
        route.fulfill({
          json: [{
            id: "g1", user_id: "u1", space_id: null, name: "发布小组", stopped_through_seq: 0, latest_seq: 0,
            created_at: 1, updated_at: Date.now() - 200_000, members: [], last_message: null,
          }],
        }),
      );
      // A last message newer than the time the Hub gives: the Hub's time is the one that counts.
      // Not in the ones at work (term-11 to 13), where a reply is news: the work is done.
      await page.route(/\/terminals\/term-(?!1[123]\/)[^/]+\/transcript/, (route) =>
        route.fulfill({ json: { found: true, messages: [{ id: "100:0", role: "agent", text: "好了", at_ms: Date.now() }] } }),
      );
      // Every look the list and the tile at the top left had, frame by frame (a minute may
      // well go by in the test, so not which one)
      await page.addInitScript(() => {
        const seen = { lists: [] as string[], tiles: [] as string[] };
        Object.assign(window, { __seen: seen });
        const look = () => {
          const rows = [...document.querySelectorAll<HTMLElement>('[data-testid^="message-row-"][role="listitem"]')];
          // With the agents over the rows: their names and pictures are part of the look
          const faces = [...document.querySelectorAll<HTMLElement>('[data-testid^="message-agents-"]')];
          const list = [...faces, ...rows]
            .map((r) => `${r.innerText.replace(/\s+/g, " ").replace(/\d+ 分钟/, "分钟")} ${r.querySelector("[data-bloub-color]")?.getAttribute("data-bloub-color") ?? ""}`)
            .join("\n");
          if (rows.length > 0 && seen.lists.at(-1) !== list) seen.lists.push(list);
          const tile = document.querySelector<HTMLElement>('[data-testid="precision-org-space-trigger"] > span')?.innerText;
          if (tile && seen.tiles.at(-1) !== tile) seen.tiles.push(tile);
          requestAnimationFrame(look);
        };
        requestAnimationFrame(look);
      });
      const seen = () =>
        page.evaluate(() => (window as unknown as { __seen: { lists: string[]; tiles: string[] } }).__seen);

      const lateOnes = [
        /\/api\/settings/,
        /\/api\/bot-groups/,
        // The wait is the same code at every width: each request on its own once is enough
        ...(viewport.width === 390
          ? [
              /\/api\/bootstrap/,
              /\/api\/(terminal-)?bots(\?|$)/,
              /\/api\/local-task-refs/,
              /\/api\/machines(\?|$)/,
              /cloud\.test\/api\/(me|teams)/,
            ]
          : []),
      ];
      for (const slow of lateOnes) {
        const wait = async (route: import("@playwright/test").Route) => {
          await new Promise((resolve) => setTimeout(resolve, 900));
          await route.fallback();
        };
        await page.route(slow, wait);
        await page.goto(`${baseUrl}/?token=layout-guard`, { waitUntil: "domcontentloaded" });
        await expect(page.locator('[data-testid^="message-row-"][role="listitem"]').first()).toBeVisible();
        // Past the reads that start 1.5 s after the list
        await page.waitForTimeout(2_600);
        const { lists, tiles } = await seen();
        expect(lists, `${slow}`).toHaveLength(1);
        expect(lists[0]).toContain("发布小组");
        // The portraits too: the colour picked for them
        expect(lists[0]).toContain("pink");
        expect(tiles, `${slow}`).toEqual(["D"]);
        await page.unroute(slow, wait);
      }
      await context.close();
    });
  }

  test("Task numbers that arrive after the message list leave its names and times alone", async ({ browser }) => {
    const context = await browser.newContext({
      viewport: { width: 390, height: 844 },
      locale: "zh-CN",
      hasTouch: true,
      isMobile: true,
    });
    const page = await context.newPage();
    await setupApiMocks(page);
    await hideFeedbackHint(page);
    // The Hub keeps the title a conversation had when it got its number
    await page.route("**/api/local-task-refs", (route) =>
      route.fulfill({ json: buildMockFixture().localTaskRefs.map((ref) => ({ ...ref, title: "✳ Claude Code" })) }),
    );
    // Asked for again once the computers are known, here well after the list is in
    let answer = () => {};
    const held = new Promise<void>((resolve) => (answer = resolve));
    await page.route("**/api/machines", async (route) => {
      await held;
      await route.fallback();
    });
    const rows = page.locator('[data-testid^="message-row-"][role="listitem"]');
    await page.goto(`${baseUrl}/?token=layout-guard`, { waitUntil: "domcontentloaded" });
    await expect(rows.first()).toBeVisible();
    await page.waitForTimeout(500);
    const before = await rows.allInnerTexts();
    expect(before.filter((text) => text.includes("刚刚")).length).toBeLessThan(2);

    const late = page.waitForResponse("**/api/local-task-refs");
    answer();
    await late;
    await page.waitForTimeout(500);
    expect(await rows.allInnerTexts()).toEqual(before);
    await context.close();
  });

  for (const viewport of [
    { width: 390, height: 844 },
    { width: 800, height: 900 },
    { width: 1280, height: 800 },
  ]) {
    test(`A task linked in a chat opens, however the link names it (${viewport.width}px)`, async ({ browser }) => {
      const context = await browser.newContext({ viewport, locale: "zh-CN" });
      const page = await context.newPage();
      await setupApiMocks(page);
      await setupCloudMocks(page);
      await hideFeedbackHint(page);
      const item = (id: string, number: number, ref: string, title: string) => ({
        id, number, ref, title, bot_id: "b1", status: "planned", body: "", done_means: "", waiting_on: "",
        close_note: "", canceled_by_owner: false, created_at: 1, updated_at: number, stale: false, waited_days: 0, space_id: null,
      });
      const made = item("1a111111-2222-4333-8444-555555555555", 95, "ODK-287", "品牌文件只读工具，整理文件列表");
      const old = item("i-old", 9, "ODK-31", "站外引流方案");
      let lists = 0;
      await page.route(/\/api\/work-items(\/|\?|$)/, (route) => {
        const key = decodeURIComponent(/work-items\/([^/?]+)/.exec(route.request().url())?.[1] ?? "");
        // The list here is from before the task was made
        if (!key) return route.fulfill({ json: lists++ === 0 ? [old] : [made, old] });
        const found = [made, old].find((i) => i.id === key || i.ref === key || String(i.number) === key);
        return found
          ? route.fulfill({ json: { ...found, events: [] } })
          : route.fulfill({ status: 404, json: { error: "item not found" } });
      });
      const links = [
        ["ODK-287 品牌文件", `odk://task/${made.id}`, made.title],
        ["#287 品牌文件只读工具", "odk://item/287", made.title],
        ["ODK-287 工具", "odk://item/ODK-287", made.title],
        ["#9 站外引流方案", "odk://item/9", old.title],
      ] as const;
      await page.route(/\/terminals\/[^/]+\/(session-view|transcript|session)/, (route) => {
        const url = new URL(route.request().url());
        if (!url.pathname.endsWith("/transcript")) return route.fulfill({ status: 404, body: "" });
        const text = links.map(([label, href]) => `- [${label}](${href})`).join("\n");
        const messages = url.searchParams.get("after") ? [] : [{ id: "100:0", role: "agent", text, at_ms: Date.now() - 60_000 }];
        return route.fulfill({ json: { found: true, messages } });
      });
      await page.goto(`${baseUrl}/?token=layout-guard`, { waitUntil: "domcontentloaded" });
      const row = page.getByTestId("message-row-term-11");
      await row.click();
      const detail = page.getByTestId("precision-work-item-detail");
      for (const [label, , title] of links) {
        await page.getByRole("link", { name: label }).click();
        await expect(detail.getByRole("heading", { name: title }), label).toBeVisible();
        if (process.env.LAYOUT_SHOTS) await page.screenshot({ path: path.join(process.env.LAYOUT_SHOTS, `task-link-${viewport.width}.png`) });
        if (viewport.width < 680) {
          await page.goBack();
          await expect(detail).toBeHidden();
        }
      }
      await context.close();
    });
  }

  for (const viewport of [
    { width: 390, height: 844 },
    { width: 800, height: 900 },
    { width: 1280, height: 800 },
  ]) {
    test(`Without Cloud, what a Bot is on is a task like any other (${viewport.width}px)`, async ({ browser }) => {
      const context = await browser.newContext({ viewport, locale: "zh-CN" });
      const page = await context.newPage();
      await setupApiMocks(page);
      await hideFeedbackHint(page);
      const now = Date.now();
      const item = {
        id: "i-12", number: 4, ref: "ODK-12", title: "整理旧分支", bot_id: "bot-1", status: "review", kind: "general",
        body: "只留最近一个月的。", done_means: "没有超过 30 天的分支", waiting_on: "", close_note: "", canceled_by_owner: false,
        created_at: now - 3_600_000, updated_at: now - 60_000, stale: false, waited_days: 0, space_id: null,
      };
      const event = (seq: number, kind: string, payload: Record<string, unknown>) => ({
        id: `e${seq}`, item_id: item.id, seq, kind, actor_kind: "bot", actor_ref: "bot-1", actor_name: "ODK开发", payload, at: now - 600_000 + seq,
      });
      const events = [event(1, "made", { title: item.title }), event(2, "review", { note: "删了 21 个，留下 6 个" })];
      const posted: [string, unknown][] = [];
      await page.route(/\/api\/work-items(\/|\?|$)/, (route) => {
        const path = new URL(route.request().url()).pathname;
        if (route.request().method() === "POST") {
          posted.push([path.split("/").pop()!, route.request().postDataJSON()]);
          if (path.endsWith("/reject")) item.status = "working";
          if (path.endsWith("/comments")) events.push(event(3, "commented", route.request().postDataJSON()));
          return route.fulfill({ json: item });
        }
        return route.fulfill({ json: path.endsWith(item.id) ? { ...item, events } : [item] });
      });
      await page.goto(`${baseUrl}/?token=layout-guard`, { waitUntil: "domcontentloaded" });
      await page.getByTestId("precision-nav-tasks").click();
      await showTasksPage(page);
      const row = page.getByTestId("task-row-ODK-12");
      await expect(row).toHaveCount(1);
      // Whose it is starts the second line: a small picture, the name, then the ref. Nothing
      // stands at the row's end
      {
        const who = row.locator("[data-avatar]").first();
        const words = row.getByText(/ODK开发 · ODK-12/);
        await expect(words).toBeVisible();
        const [rowBox, whoBox, titleBox, wordsBox] = await Promise.all(
          [row, who, row.getByText(item.title), words].map(async (l) => (await l.boundingBox())!),
        );
        expect(whoBox.width).toBeLessThanOrEqual(20);
        expect(Math.abs(whoBox.x - titleBox.x)).toBeLessThanOrEqual(1);
        expect(whoBox.y).toBeGreaterThanOrEqual(titleBox.y + titleBox.height - 1);
        expect(wordsBox.x).toBeGreaterThanOrEqual(whoBox.x + whoBox.width + 4);
        expect(Math.abs(whoBox.y + whoBox.height / 2 - (wordsBox.y + wordsBox.height / 2))).toBeLessThanOrEqual(1.5);
        expect(await row.locator("[data-avatar]").count()).toBe(1);
        expect(whoBox.x + whoBox.width).toBeLessThan(rowBox.x + rowBox.width / 2);
        if (process.env.LAYOUT_SHOTS) await page.screenshot({ path: path.join(process.env.LAYOUT_SHOTS, `bot-task-list-${viewport.width}.png`) });
      }
      await row.getByText(item.title).click();
      const detail = page.locator("[data-task-detail]");
      for (const text of [item.title, item.body, item.done_means, "删了 21 个，留下 6 个", "交给"]) {
        await expect(detail.getByText(text), text).toBeVisible();
      }
      // Its details come in from the side on a phone
      await page.waitForTimeout(400);
      if (process.env.LAYOUT_SHOTS) await page.screenshot({ path: path.join(process.env.LAYOUT_SHOTS, `bot-task-${viewport.width}.png`) });
      const box = detail.locator("[data-task-comment-box] textarea");
      await box.fill("主分支旁边的先别动");
      await box.press("Enter");
      await expect.poll(() => posted).toEqual([["comments", { text: "主分支旁边的先别动" }]]);
      await expect(box).toHaveValue("");
      await expect(detail.getByText("主分支旁边的先别动")).toBeVisible();
      // What still has to change goes to the Bot with the reason
      await detail.getByRole("button", { name: "还要改" }).click();
      await expect(box).toHaveValue("@odk ");
      await box.pressSequentially("再留三个");
      await box.press("Enter");
      await expect.poll(() => posted[1]).toEqual(["reject", { note: "再留三个" }]);
      await expect(detail.getByRole("button", { name: "还要改" })).toHaveCount(0);
      await context.close();
    });
  }

  test("In the iPhone app a swipe in from the edge goes back", async ({ browser }) => {
    const context = await browser.newContext({
      ...devices["iPhone 13"],
      defaultBrowserType: undefined,
      viewport: { width: 390, height: 844 },
      locale: "zh-CN",
    } as Parameters<typeof browser.newContext>[0]);
    const page = await context.newPage();
    await setupApiMocks(page);
    await page.goto(`${baseUrl}/?token=layout-guard`, { waitUntil: "domcontentloaded" });
    const list = page.getByTestId("message-list");
    await expect(list).toBeVisible();
    // The shell looks for Tauri when it renders: the next render is the app's
    await page.evaluate(() => {
      Object.assign(window, { __TAURI_INTERNALS__: { invoke: async () => null, transformCallback: () => 0 } });
    });
    const cdp = await context.newCDPSession(page);
    const swipe = async (points: [number, number][], letGo = true) => {
      const [first, ...rest] = points;
      await cdp.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [{ x: first![0], y: first![1] }] });
      for (const [x, y] of rest) {
        await cdp.send("Input.dispatchTouchEvent", { type: "touchMove", touchPoints: [{ x, y }] });
        await page.waitForTimeout(40);
      }
      if (letGo) await cdp.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
    };
    const across: [number, number][] = [[6, 420], [30, 421], [70, 423], [130, 425]];
    const arrow = page.getByTestId("edge-back");

    await page.locator('[data-testid^="message-row-"]').first().tap();
    await expect(list).toBeHidden();
    await expect(arrow).toBeAttached();
    // From the middle, up and down, or taken back, it stays
    await swipe([[120, 420], [180, 421], [260, 423]]);
    await swipe([[6, 420], [8, 460], [90, 520]]);
    await swipe([...across, [60, 425], [12, 425]]);
    await expect(list).toBeHidden();
    // The arrow comes in with the finger
    await swipe(across, false);
    await expect(arrow).toHaveAttribute("data-armed", "");
    // The browser may hand over the last move a little later
    await expect.poll(async () => (await arrow.boundingBox())!.x).toBeGreaterThan(5);
    if (process.env.LAYOUT_SHOTS) await page.screenshot({ path: path.join(process.env.LAYOUT_SHOTS, "edge-back.png") });
    await cdp.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
    await expect(list).toBeVisible();
    await expect.poll(async () => (await arrow.boundingBox())!.x).toBeLessThan(-40);
    // On the list there is nowhere to go back to
    await swipe(across, false);
    await expect(arrow).not.toHaveAttribute("data-armed", "");
    await cdp.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
    await expect(page.getByTestId("precision-mobile-exit-hint")).toHaveCount(0);
    await context.close();
  });

  test("Task dates are picked in one calendar, by mouse and by keyboard (OFF-207)", async ({ browser }) => {
    const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, locale: "zh-CN" });
    const page = await context.newPage();
    await page.clock.setFixedTime(new Date(2026, 11, 22, 10, 0));
    await setupApiMocks(page);
    await setupCloudMocks(page);
    const patches: unknown[] = [];
    page.on("request", (req) => {
      if (req.method() === "PUT" && req.url() === "https://cloud.test/api/tasks") patches.push(req.postDataJSON());
    });
    await page.goto(`${baseUrl}/?token=layout-guard`, { waitUntil: "domcontentloaded" });
    await page.locator('[data-testid="precision-nav-tasks"]').click();
    await showTasksPage(page);
    await pickTaskList(page, "OFF");
    await page.getByText("Offdesk 任务 1", { exact: true }).first().click();

    const start = page.getByTestId("task-detail-dates-start");
    const end = page.getByTestId("task-detail-dates-end");
    const calendar = page.getByRole("dialog").locator('[data-slot="calendar"]').first();
    const day = (date: string) => calendar.locator(`[data-date="${date}"]`);

    const dates = page.getByTestId("task-detail-dates-chip");

    // Opened, it is about the due date; the start goes on to the end, on the same calendar
    await dates.click();
    await expect(end).toBeFocused();
    await start.click();
    await expect(day("2026-12-22")).toHaveAttribute("aria-current", "date");
    if (process.env.LAYOUT_SHOTS) await page.screenshot({ path: `${process.env.LAYOUT_SHOTS}/task-dates.png` });
    await day("2026-12-24").click();
    await expect(end).toBeFocused();
    await expect(start).toHaveValue("2026-12-24");
    await day("2026-12-28").click();
    await expect(calendar).toBeHidden();
    await expect(dates).toContainText("12月28日");

    // A start after the end takes the end along; Esc closes and keeps the task open
    await dates.click();
    await start.click();
    await page.keyboard.press("ArrowDown");
    await expect(day("2026-12-24")).toBeFocused();
    await page.keyboard.press("ArrowDown");
    await page.keyboard.press("Enter");
    await expect(end).toHaveValue("2026-12-31");
    await page.keyboard.press("Escape");
    await expect(calendar).toBeHidden();
    await expect(dates).toBeFocused();
    await expect(page.locator('[data-testid="page-detail"]')).toContainText("Offdesk 任务 1");

    // Clearing one end leaves the other
    await dates.click();
    await start.click();
    await start.fill("");
    await start.press("Enter");
    await expect(start).toHaveValue("");
    await expect(end).toHaveValue("2026-12-31");
    await expect(end).toBeFocused();

    // Each save carries only the end that changed
    expect(patches).toEqual([
      { id: "task-OFF-1", startDate: "2026-12-24" },
      { id: "task-OFF-1", dueDate: "2026-12-28" },
      { id: "task-OFF-1", startDate: "2026-12-31", dueDate: "2026-12-31" },
      { id: "task-OFF-1", startDate: null },
    ]);
    await context.close();
  });

  test("New tasks and comments take images, videos and files (OFF-215)", async ({ browser }) => {
    const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, locale: "zh-CN" });
    const page = await context.newPage();
    await setupApiMocks(page);
    await setupCloudMocks(page);
    const uploads: { task: string; name: string; draft: boolean }[] = [];
    const posted: unknown[] = [];
    page.on("request", (req) => {
      const p = new URL(req.url()).pathname;
      if (req.method() !== "POST" || !req.url().startsWith("https://cloud.test/")) return;
      const upload = /^\/api\/tasks\/([^/]+)\/attachments$/.exec(p);
      if (upload) {
        const form = (req.postDataBuffer() ?? Buffer.alloc(0)).toString("latin1");
        uploads.push({ task: upload[1], name: /filename="([^"]*)"/.exec(form)?.[1] ?? "", draft: /name="draft"\r\n\r\n1/.test(form) });
      }
      if (p.endsWith("/comments")) posted.push(req.postDataJSON());
    });
    const shot = async (name: string) => {
      if (process.env.LAYOUT_SHOTS) await page.screenshot({ path: `${process.env.LAYOUT_SHOTS}/${name}.png` });
    };
    const png = { name: "screen.png", mimeType: "image/png", buffer: Buffer.from(TINY_PNG, "base64") };
    const video = { name: "demo.mp4", mimeType: "video/mp4", buffer: Buffer.from("....ftypmp42 a short recording") };
    const pdf = { name: "spec.pdf", mimeType: "application/pdf", buffer: Buffer.from("%PDF-1.4 spec") };
    const docx = { name: "plan.docx", mimeType: "application/vnd.openxmlformats-officedocument.wordprocessingml.document", buffer: Buffer.from("PK plan") };
    const tooBig = { name: "archive.zip", mimeType: "application/zip", buffer: Buffer.alloc(26 * 1024 * 1024) };

    await page.goto(`${baseUrl}/?token=layout-guard`, { waitUntil: "domcontentloaded" });
    await page.locator('[data-testid="precision-nav-tasks"]').click();
    await showTasksPage(page);
    await pickTaskList(page, "OFF");
    await page.getByText("Offdesk 任务 1", { exact: true }).first().click();
    const detail = page.locator('[data-testid="page-detail"]');

    // A comment: the file that is too large is named and left out, the rest are staged
    await expect(page.getByTestId("task-comment-attach")).toBeVisible();
    await page.getByTestId("task-comment-file-input").setInputFiles([png, video, pdf, tooBig]);
    const staged = detail.locator('[data-testid="task-staged-files"] [data-testid="task-file-chip"]');
    await expect(staged).toHaveCount(3);
    await expect(detail.getByTestId("task-staged-files-problem")).toContainText("archive.zip");
    await expect(detail.getByTestId("task-staged-files-problem")).toContainText("25 MB");
    await shot("off-215-comment-staged");

    // A pasted picture joins them
    await page.getByTestId("task-comment-input").focus();
    await page.evaluate((base64) => {
      const bytes = Uint8Array.from(atob(base64), (c) => c.charCodeAt(0));
      const data = new DataTransfer();
      data.items.add(new File([bytes], "image.png", { type: "image/png" }));
      document.activeElement!.dispatchEvent(new ClipboardEvent("paste", { clipboardData: data, bubbles: true, cancelable: true }));
    }, TINY_PNG);
    await expect(staged).toHaveCount(4);

    await page.getByTestId("task-comment-input").fill("录屏和方案都在这里");
    await page.getByTestId("task-comment-input").press("Enter");
    const sent = detail.locator('[data-testid="task-comment-attachments"] [data-testid="task-file-chip"]');
    await expect(sent).toHaveCount(4);
    await expect(staged).toHaveCount(0);
    expect(uploads.map((u) => [u.task, u.name, u.draft])).toEqual([
      ["task-OFF-1", "screen.png", true],
      ["task-OFF-1", "demo.mp4", true],
      ["task-OFF-1", "spec.pdf", true],
      ["task-OFF-1", "image.png", true],
    ]);
    // `bots`: Cloud hands the task to the Bots a comment mentions (OFF-227)
    expect(posted).toEqual([{ body: "录屏和方案都在这里", attachmentIds: ["att-1", "att-2", "att-3", "att-4"], bots: true }]);
    await expect(detail.locator('[data-testid="task-comment-attachments"] [data-kind="video"]')).toContainText("demo.mp4");
    await shot("off-215-comment-posted");

    // Each opens in the preview, with a download button
    await detail.locator('[data-testid="task-comment-attachments"] [data-kind="video"]').getByRole("button").click();
    const preview = page.getByTestId("task-attachment-preview-dialog");
    await expect(preview).toContainText("demo.mp4");
    await expect(preview).toContainText("(2/4)");
    await expect(preview.locator("video")).toBeVisible();
    if (process.env.LAYOUT_SHOTS) await page.waitForTimeout(500);
    await shot("off-215-comment-preview");
    await page.keyboard.press("Escape");
    await expect(preview).toBeHidden();

    // A new task with a video and a document: named after the first file, both uploaded onto it
    uploads.length = 0;
    await page.getByRole("button", { name: "新建任务", exact: true }).click();
    const dialog = page.getByTestId("precision-new-task");
    await dialog.getByTestId("precision-new-task-file-input").setInputFiles([video, docx, tooBig]);
    await expect(dialog.locator('[data-testid="task-file-chip"]')).toHaveCount(2);
    await expect(dialog.getByTestId("task-staged-files-problem")).toContainText("archive.zip");
    await shot("off-215-new-task");
    await dialog.getByTestId("precision-new-task-submit").click();
    await expect(dialog).toBeHidden();
    // The open task stays; the toast leads to the new one (OFF-213)
    await page.getByTestId("offdesk-notice").locator("button", { hasText: "查看任务" }).click();
    await expect(detail).toContainText("demo.mp4");
    await expect.poll(() => uploads.map((u) => [u.name, u.draft])).toEqual([["demo.mp4", false], ["plan.docx", false]]);
    expect(new Set(uploads.map((u) => u.task)).size).toBe(1);
    expect(uploads[0].task).not.toBe("task-OFF-1");
    await context.close();
  });

  test("A task's image opens at once: its thumbnail first, and nothing is downloaded twice", async ({ browser }) => {
    const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, locale: "zh-CN" });
    const page = await context.newPage();
    // Two pictures of the same shape: the image, and a smaller one as its thumbnail
    const picture = async (width: number, height: number) => {
      const blank = await context.newPage();
      await blank.setViewportSize({ width, height });
      await blank.setContent('<body style="margin:0;background:linear-gradient(#f60,#06f)">');
      const png = await blank.screenshot();
      await blank.close();
      return png;
    };
    const image = await picture(1000, 1200);
    const small = await picture(200, 240);
    await setupApiMocks(page);
    await setupCloudMocks(page);
    const row = (id: string, name: string | null) => ({
      id, url: `/api/attachments/${id}`, thumbUrl: `/api/attachments/${id}?thumb`, contentType: "image/png",
      name, size: image.length, width: 1000, height: 1200, duration: null, createdAt: new Date().toISOString(),
    });
    // Uploaded as a file (by this app): Cloud has no thumbnail and answers with the image.
    // Uploaded by Cloud's own page: it has one, and no name.
    const rows = [row("as-file", "shot.png"), row("with-thumb", null)];
    const downloads: string[] = [];
    let sendFull = () => {};
    const fullHeld = new Promise<void>((resolve) => { sendFull = resolve; });
    const headers = { "access-control-allow-origin": "*", "access-control-allow-headers": "*, authorization" };
    await page.route(/^https:\/\/cloud\.test\/api\/(tasks\/task-OFF-1\/attachments|attachments\/)/, async (route) => {
      const url = new URL(route.request().url());
      if (route.request().method() !== "GET") return route.fallback();
      if (url.pathname.endsWith("/task-OFF-1/attachments")) return route.fulfill({ status: 200, headers, json: rows });
      downloads.push(url.pathname.split("/").pop()! + url.search);
      const own = url.pathname.endsWith("/with-thumb");
      if (own && !url.search) await fullHeld;
      await route.fulfill({ status: 200, headers, contentType: "image/png", body: own && url.search ? small : image });
    });

    await page.goto(`${baseUrl}/?token=layout-guard`, { waitUntil: "domcontentloaded" });
    await page.locator('[data-testid="precision-nav-tasks"]').click();
    await showTasksPage(page);
    await pickTaskList(page, "OFF");
    await page.getByText("Offdesk 任务 1", { exact: true }).first().click();
    const tiles = page.locator('[data-testid="page-detail"]').getByRole("button", { name: /^预览附件/ });
    await expect(tiles.locator("img")).toHaveCount(2);

    const preview = page.getByTestId("task-attachment-preview-dialog");
    const loading = page.getByTestId("task-attachment-preview-thumb");
    await tiles.first().click();
    await expect(preview.locator("img")).toBeVisible();
    await expect(loading).toHaveCount(0);
    expect(downloads.filter((d) => d.startsWith("as-file"))).toEqual(["as-file?thumb"]);

    // The next one is still on its way: its thumbnail stands in, in the same place
    await preview.getByRole("button", { name: "下一个附件" }).click();
    await expect(loading.locator("img")).toBeVisible();
    // Once the dialog has finished opening
    await preview.evaluate((el) => Promise.all(el.getAnimations({ subtree: false }).map((a) => a.finished)));
    const before = (await preview.locator("img").boundingBox())!;
    if (process.env.LAYOUT_SHOTS) await page.screenshot({ path: path.join(process.env.LAYOUT_SHOTS, "attachment-thumb-first.png") });
    sendFull();
    await expect(loading).toHaveCount(0);
    await expect.poll(() => preview.locator("img").evaluate((el: HTMLImageElement) => el.naturalWidth)).toBe(1000);
    const after = (await preview.locator("img").boundingBox())!;
    if (process.env.LAYOUT_SHOTS) await page.screenshot({ path: path.join(process.env.LAYOUT_SHOTS, "attachment-full.png") });
    expect(Math.abs(after.y - before.y)).toBeLessThanOrEqual(1);
    expect(Math.abs(after.height - before.height)).toBeLessThanOrEqual(1);
    expect(downloads.filter((d) => d.startsWith("with-thumb"))).toEqual(["with-thumb?thumb", "with-thumb"]);
    await context.close();
  });

  for (const { name, width, height, touch } of [
    { name: "phone", width: 390, height: 844, touch: true },
    { name: "foldable", width: 1000, height: 900, touch: true },
    { name: "desktop", width: 1440, height: 900, touch: false },
  ]) {
    test(`A draft gets a public Cloud link, which can be changed and turned off, on ${name}`, async ({ browser }) => {
      const context = await browser.newContext({
        viewport: { width, height }, hasTouch: touch, isMobile: touch, locale: "zh-CN",
      });
      const page = await context.newPage();
      // The browser has no clipboard on the plain http address CI's container opens
      await page.addInitScript(() => {
        const copied: string[] = [];
        Object.assign(window, { __copied: copied });
        Object.defineProperty(navigator, "clipboard", {
          configurable: true,
          value: { writeText: async (text: string) => void copied.push(text) },
        });
      });
      const nowSec = Math.floor(Date.now() / 1000);
      const draft = {
        id: "7f31aa20-report", title: "Acme 独立站增长方案", status: "active", user_id: "u1", project_group: "ODK",
        content:
          "# 增长方案\n\n![首页](/Users/dev/home.png) ![旧图](/Users/dev/gone.png)\n\n细节见 [附录](file:///Users/dev/notes.md)。\n\n```mermaid\ngraph TD; A-->B\n```\n\n| 渠道 | 预算 |\n| --- | --- |\n| 搜索 | 3,000 |\n",
        source_terminal_id: "term-11", source_machine_id: "m1", pinned: false, archived: false, tags: [],
        cloud_id: "doc-1", cloud_ref: "RYA-9", cloud_synced_at: nowSec + 100, created_at: nowSec - 100, updated_at: nowSec - 50,
      };
      await setupApiMocks(page, [draft]);
      await setupCloudMocks(page);
      await page.route(/\/api\/drafts(\?|$)/, (route) => route.fulfill({ json: [draft] }));
      await page.route(/\/api\/drafts\/7f31aa20-report$/, (route) => route.fulfill({ json: draft }));
      await page.route(/\/api\/draft-shares/, (route) => route.fulfill({ json: [] }));
      await page.route(/\/api\/machines\/m1\/.*home\.png/, (route) =>
        route.fulfill({ json: { path: "/Users/dev/home.png", mime: "image/png", data_base64: TINY_PNG } }),
      );
      await page.route(/\/api\/machines\/m1\/.*gone\.png/, (route) => route.fulfill({ status: 404, json: { error: "not found" } }));
      type Shared = { title?: string; content?: string; expiresInDays?: number | null };
      const puts: Shared[] = [];
      let shared: { publicToken: string; title: string; expiresAt: string | null; updatedAt: string } | null = null;
      await page.route("https://cloud.test/api/shared-pages/7f31aa20-report", async (route) => {
        const headers = { "access-control-allow-origin": "*", "access-control-allow-headers": "*, authorization, content-type", "access-control-allow-methods": "*" };
        const method = route.request().method();
        if (method === "OPTIONS") return route.fulfill({ status: 204, headers });
        if (method === "DELETE") shared = null;
        if (method === "PUT") {
          const sent = route.request().postDataJSON() as Shared;
          puts.push(sent);
          const days = sent.expiresInDays;
          shared = {
            publicToken: "tok-public", title: sent.title ?? shared!.title, updatedAt: new Date().toISOString(),
            expiresAt: days === undefined ? (shared?.expiresAt ?? null) : days === null ? null : new Date(Date.now() + days * 86_400_000).toISOString(),
          };
        }
        await route.fulfill({ status: 200, headers, json: { page: shared } });
      });
      await page.goto(`${baseUrl}/?token=layout-guard`, { waitUntil: "domcontentloaded" });
      await page.waitForTimeout(1200);

      const row = page.locator('[data-testid="message-row-term-11"]');
      if (await row.isVisible().catch(() => false)) await row.click();
      const stage = page.locator('[data-testid="draft-artifact-stage"]');
      await expect(async () => {
        if (!(await stage.isVisible())) {
          await openOutput(page, "Acme");
        }
        await expect(stage).toBeVisible({ timeout: 1000 });
      }).toPass({ timeout: 20_000 });

      const panel = page.locator('[data-testid="draft-share-panel"]');
      const findings: LayoutFinding[] = [];
      const look = async (state: string) => {
        await page.waitForTimeout(350);
        // Beside the chat it's a popover, which is meant to lie over the page's own buttons
        if (name === "phone") findings.push(...(await auditLayout(page, `${name}/share-${state}`)));
        const box = (await panel.boundingBox())!;
        expect(box.x).toBeGreaterThanOrEqual(0);
        expect(box.x + box.width).toBeLessThanOrEqual(width);
        expect(await panel.evaluate((el) => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(0);
        if (process.env.LAYOUT_SHOTS) await page.screenshot({ path: path.join(process.env.LAYOUT_SHOTS, `share-${name}-${state}.png`) });
      };
      // The menu it was opened from gives the focus back as it goes, which closes a menu opened before
      await expect(page.locator('[data-testid="precision-chat-title-menu"]')).toHaveCount(0);
      await page.locator('[data-testid="draft-artifact-stage-more"]').click();
      await page.locator('[data-testid="draft-share-button"]').click();
      await expect(panel.getByTestId("draft-public-share-create")).toBeVisible();
      expect(puts).toEqual([]);
      await panel.getByTestId("public-link-end-7").click();
      await look("new");

      // The page stands on its own: the image is in it, and no path on this computer is
      await panel.getByTestId("draft-public-share-create").click();
      const link = panel.getByTestId("public-link-url");
      await expect(link).toHaveValue("https://cloud.test/s/p/tok-public");
      expect(puts[0].expiresInDays).toBe(7);
      expect(puts[0].content).toContain(`src="data:image/png;base64,${TINY_PNG}"`);
      expect(puts[0].content).not.toContain("/Users/dev");
      await expect(panel.getByTestId("draft-public-share-missing")).toContainText("gone.png");
      await expect.poll(() => page.evaluate(() => (window as unknown as { __copied: string[] }).__copied)).toEqual(["https://cloud.test/s/p/tok-public"]);
      if (process.env.LAYOUT_SHOTS) fs.writeFileSync(path.join(process.env.LAYOUT_SHOTS, "shared-page.html"), puts[0].content!);
      await look("shared");

      // Another end is only that: nothing is uploaded again
      await panel.getByTestId("public-link-end-never").click();
      await expect(panel.getByTestId("public-link-end-never")).toHaveAttribute("aria-pressed", "true");
      expect(puts[1]).toEqual({ expiresInDays: null });
      await panel.getByTestId("draft-public-share-update").click();
      await expect.poll(() => puts.length).toBe(3);
      expect(puts[2]).not.toHaveProperty("expiresInDays");

      await panel.getByTestId("public-link-stop").click();
      await look("stop");
      await panel.getByTestId("public-link-stop-confirm").click();
      await expect(panel.getByTestId("draft-public-share-create")).toBeVisible();
      expect(shared).toBeNull();
      await context.close();
      expect(findings).toEqual([]);
    });
  }

  for (const { name, width, height, touch } of [
    { name: "desktop", width: 1440, height: 900, touch: false },
    { name: "phone", width: 390, height: 844, touch: true },
  ]) {
    test(`A wireframe canvas is shared to the web from its card and full screen, on ${name}`, async ({ browser }) => {
      const context = await browser.newContext({ viewport: { width, height }, hasTouch: touch, isMobile: touch, locale: "zh-CN" });
      const page = await context.newPage();
      await setupApiMocks(page);
      await setupCloudMocks(page);
      const id = "0b5a3f5e-1111-4222-8333-444455556666";
      const now = new Date().toISOString();
      const headers = { "access-control-allow-origin": "*", "access-control-allow-headers": "*, authorization, content-type", "access-control-allow-methods": "*" };
      let token: string | null = null;
      await page.route(new RegExp(`cloud\\.test/api/canvases/${id}`), async (route) => {
        const req = route.request();
        if (req.method() === "OPTIONS") return route.fulfill({ status: 204, headers });
        if (req.method() === "PUT") {
          token = (req.postDataJSON() as { public: boolean }).public ? "canvas-tok" : null;
          return route.fulfill({ status: 200, headers, json: { publicToken: token } });
        }
        const board = (n: number) => ({ name: `b${n}.html`, title: `画板 ${n}`, x: n * 420, y: 0, w: 390, h: 700, url: null, html: `<h1>Acme ${n}</h1>` });
        await route.fulfill({ status: 200, headers, json: { id, title: "首页线稿", version: 1, publicToken: token, boards: [board(0), board(1)] } });
      });
      await page.route(/^https:\/\/cloud\.test\/api\/tasks(\?(?!.*kind=doc)|$)/, async (route) => {
        if (route.request().method() !== "GET" || route.request().headers()["x-offdesk-team"] !== "team-off") return route.fallback();
        return route.fulfill({ status: 200, headers, json: { tasks: [{
          id: "task-OFF-1", ref: "OFF-1", kind: "task", name: "Offdesk 任务 1", description: `![首页线稿](/api/canvases/${id})`,
          version: 1, status: "not-started", tags: [], startDate: null, dueDate: null, dueHasTime: false, assignee: null,
          team: { id: "team-off", name: "Offdesk" }, path: "", commentCount: 0, attachmentCount: 0, publicToken: null,
          source: null, doneAt: null, archivedAt: null, createdAt: now, updatedAt: now,
        }] } });
      });
      await page.goto(`${baseUrl}/?token=layout-guard`, { waitUntil: "domcontentloaded" });
      await page.waitForTimeout(1000);
      await page.locator('[data-testid="precision-nav-tasks"]').click();
      await showTasksPage(page);
      await page.getByText("Offdesk 任务 1", { exact: true }).first().click();
      // On a phone the task opens in a sheet
      const detail = page.locator(name === "phone" ? '[data-slot="sheet-popup"]' : '[data-testid="page-detail"]');
      const card = detail.first().getByTestId(`cloud-canvas-embed-${id}`);
      await card.getByTestId(`canvas-share-${id}`).click();
      const panel = page.getByTestId("canvas-share-panel");
      const shot = async (state: string) => {
        await page.waitForTimeout(350);
        const box = (await panel.boundingBox())!;
        expect(box.x).toBeGreaterThanOrEqual(0);
        expect(box.x + box.width).toBeLessThanOrEqual(width);
        if (process.env.LAYOUT_SHOTS) await page.screenshot({ path: path.join(process.env.LAYOUT_SHOTS, `canvas-${name}-${state}.png`) });
      };
      await shot("new");
      await panel.getByTestId("canvas-share-create").click();
      await expect(panel.getByTestId("public-link-url")).toHaveValue("https://cloud.test/s/c/canvas-tok");
      await shot("shared");
      await card.getByTestId(`canvas-share-${id}`).click();
      await expect(panel).toHaveCount(0);

      // Full screen has it too, and there it can be turned off
      await card.getByRole("button", { name: "全屏查看画布" }).click();
      const viewer = page.getByTestId(`cloud-canvas-viewer-${id}`);
      for (const button of await viewer.locator("header").getByRole("button").all()) {
        const b = await button.boundingBox();
        if (b) expect(b.x + b.width).toBeLessThanOrEqual(width);
      }
      await viewer.getByTestId(`canvas-share-${id}`).click();
      await shot("viewer");
      await panel.getByTestId("public-link-stop").click();
      await panel.getByTestId("public-link-stop-confirm").click();
      await expect(panel.getByTestId("canvas-share-create")).toBeVisible();
      expect(token).toBeNull();
      await context.close();
    });
  }

  test("Images uploaded to Cloud show in a task's text, and open in the preview", async ({ browser }) => {
    const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, locale: "zh-CN" });
    const page = await context.newPage();
    const blank = await context.newPage();
    await blank.setViewportSize({ width: 1200, height: 700 });
    await blank.setContent('<body style="margin:0;background:linear-gradient(#f60,#06f)">');
    const image = await blank.screenshot();
    await blank.close();
    await setupApiMocks(page);
    await setupCloudMocks(page);
    const now = new Date().toISOString();
    const rows = [{
      id: "wire-1", url: "/api/attachments/wire-1", thumbUrl: "/api/attachments/wire-1?thumb", contentType: "image/png",
      name: "home.png", size: image.length, width: 1200, height: 700, duration: null, createdAt: now,
    }];
    const headers = { "access-control-allow-origin": "*", "access-control-allow-headers": "*, authorization", "access-control-allow-methods": "*" };
    const tokens: (string | undefined)[] = [];
    await page.route(/^https:\/\/cloud\.test\/api\/(tasks\/task-OFF-1\/attachments|attachments\/)/, async (route) => {
      const url = new URL(route.request().url());
      if (route.request().method() !== "GET") return route.fallback();
      if (url.pathname.endsWith("/task-OFF-1/attachments")) return route.fulfill({ status: 200, headers, json: rows });
      tokens.push(route.request().headers().authorization);
      if (url.pathname.endsWith("/gone")) return route.fulfill({ status: 404, headers, json: { error: "Image not found" } });
      await route.fulfill({ status: 200, headers, contentType: "image/png", body: image });
    });
    await page.route(/^https:\/\/cloud\.test\/api\/tasks(\?(?!.*kind=doc)|$)/, async (route) => {
      if (route.request().method() !== "GET" || route.request().headers()["x-offdesk-team"] !== "team-off") return route.fallback();
      return route.fulfill({ status: 200, headers, json: { tasks: [{
        id: "task-OFF-1", ref: "OFF-1", kind: "task", name: "Offdesk 任务 1",
        description: "**首页**\n\n![首页线框图](/api/attachments/wire-1)\n\n**已删除**\n\n![旧图](/api/attachments/gone)",
        version: 1, status: "not-started", tags: [], startDate: null, dueDate: null, dueHasTime: false, assignee: null,
        team: { id: "team-off", name: "Offdesk" }, path: "", commentCount: 0, attachmentCount: 1, publicToken: null,
        source: null, doneAt: null, archivedAt: null, createdAt: now, updatedAt: now,
      }] } });
    });

    await page.goto(`${baseUrl}/?token=layout-guard`, { waitUntil: "domcontentloaded" });
    await page.locator('[data-testid="precision-nav-tasks"]').click();
    await showTasksPage(page);
    await pickTaskList(page, "OFF");
    await page.getByText("Offdesk 任务 1", { exact: true }).first().click();
    const detail = page.locator('[data-testid="page-detail"]');
    const shown = detail.locator('img[data-cloud-image="wire-1"]');
    await expect(shown).toBeVisible();
    await expect.poll(() => shown.evaluate((el: HTMLImageElement) => el.naturalWidth)).toBe(1200);
    // It fits the panel, and one that's gone says so instead of showing a broken icon
    const [img, panel] = [(await shown.boundingBox())!, (await detail.boundingBox())!];
    expect(img.width).toBeLessThanOrEqual(panel.width);
    await expect(detail.getByText("旧图 · 图片加载失败")).toBeVisible();
    expect(tokens.every((t) => t === "Bearer t")).toBe(true);
    if (process.env.LAYOUT_SHOTS) await page.screenshot({ path: path.join(process.env.LAYOUT_SHOTS, "task-text-images.png") });

    await shown.click();
    await expect(page.getByTestId("task-attachment-preview-dialog").locator("img")).toBeVisible();
    await context.close();
  });

  const mockDeck = async (page: Page) => {
    const now = new Date().toISOString();
    const deck = { id: "oa_deck", artifact_type: "slides", title: "增长方案", created_at: now, updated_at: now };
    const files: Record<string, string> = {
      "project/deck.json": JSON.stringify({ order: ["b", "a"], format: { shared: ["project/deck.css"] } }),
      "project/deck.css": ".slide{width:1280px;height:720px;background:#0a7d32}body{margin:0}",
      "project/slides/a.html": '<section style="background:#1d4ed8"><h1>单段</h1><aside>备注</aside></section>',
      "project/slides/b.html": '<!doctype html><html><head><link rel="stylesheet" href="../deck.css"></head><body><div class="slide">整页</div></body></html>',
    };
    await page.route(/\/api\/open-artifacts(\/|\?|$)/, async (route) => {
      const { pathname, searchParams } = new URL(route.request().url());
      if (pathname.endsWith("/open-artifacts")) return route.fulfill({ json: { artifacts: [deck] } });
      if (pathname.endsWith("/files")) {
        return route.fulfill({ json: { files: Object.keys(files).map((f) => ({ path: f, size: files[f].length, hash: f, updated_at: now })) } });
      }
      if (pathname.endsWith("/file")) {
        return route.fulfill({ body: files[searchParams.get("path") ?? ""], contentType: "text/plain; charset=utf-8" });
      }
      if (pathname.endsWith("/frame-token")) return route.fulfill({ json: { token: "t", artifact: deck } });
      return route.fulfill({ json: {} });
    });
  };

  // What Cloud serves a shared page with (offdesk-cloud src/shared-pages.ts), less the app's origins
  const CLOUD_PAGE_CSP =
    "default-src 'none'; script-src 'unsafe-inline' 'unsafe-eval'; style-src 'unsafe-inline'; img-src data: blob: https:; connect-src 'none'; base-uri 'none'; form-action 'none'; sandbox allow-scripts allow-popups allow-popups-to-escape-sandbox";

  // The link of a page or a deck is a copy on Cloud: the Hub's own points at this computer
  test("A page artifact and a deck are shared to the web as pages on Cloud; a sheet at home has no link", async ({ browser }) => {
    const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, locale: "zh-CN" });
    const page = await context.newPage();
    await page.addInitScript(() => {
      Object.defineProperty(navigator, "clipboard", { configurable: true, value: { writeText: async () => {} } });
    });
    await setupApiMocks(page);
    await setupCloudMocks(page);
    const now = new Date().toISOString();
    const made = { id: "oa_page0001", artifact_type: "page", title: "首页方案", created_at: now, updated_at: now };
    const deck = { id: "oa_deck", artifact_type: "slides", title: "增长方案", created_at: now, updated_at: now };
    const sheet = { id: "oa_sheet", artifact_type: "sheets", title: "预算表", created_at: now, updated_at: now };
    const deckFiles: Record<string, string> = {
      "project/deck.json": JSON.stringify({ order: ["b", "a"], format: { shared: ["project/deck.css"] } }),
      "project/deck.css": ".slide{width:1280px;height:720px;background:#0a7d32}body{margin:0}",
      "project/slides/a.html": '<section style="background:#1d4ed8"><h1>单段</h1></section>',
      "project/slides/b.html": '<!doctype html><html><head><link rel="stylesheet" href="../deck.css"></head><body><div class="slide">整页 "引号" &amp; <img src="/_blob/b1"></div></body></html>',
    };
    const html = '<!doctype html><html><head><title>x</title></head><body><img src="/_blob/b1"><button onclick="window.offdesk.sendPrompt(1)">选 A</button></body></html>';
    await page.route(/\/api\/open-artifacts(\/|\?|$)/, async (route) => {
      const { pathname } = new URL(route.request().url());
      const { searchParams } = new URL(route.request().url());
      const artifact = pathname.includes("oa_deck") ? deck : pathname.includes("oa_sheet") ? sheet : made;
      if (pathname.endsWith("/open-artifacts")) return route.fulfill({ json: { artifacts: [made, deck, sheet] } });
      if (pathname.endsWith("/files")) {
        const paths = artifact === deck ? Object.keys(deckFiles) : [];
        return route.fulfill({ json: { files: paths.map((f) => ({ path: f, size: deckFiles[f].length, hash: f, updated_at: now })) } });
      }
      if (pathname.endsWith("/file")) {
        const body = artifact === deck ? deckFiles[searchParams.get("path") ?? ""] : html;
        return route.fulfill({ body, contentType: "text/plain; charset=utf-8" });
      }
      if (pathname.endsWith("/blobs/b1")) return route.fulfill({ body: Buffer.from(TINY_PNG, "base64"), contentType: "image/png" });
      if (pathname.endsWith("/frame-token")) return route.fulfill({ json: { token: "t", artifact, editor_url: "/oa/page/" } });
      return route.fulfill({ json: { artifact, files: [] } });
    });
    // A link the Hub made for the sheet before
    let old: Record<string, unknown>[] = [];
    await page.route(/\/api\/draft-shares/, (route) => {
      if (route.request().method() === "DELETE") old = [];
      return route.fulfill({ json: route.request().url().includes("oa_sheet") ? old : [] });
    });
    type Shared = { title?: string; content?: string; expiresInDays?: number | null };
    const puts: Shared[] = [];
    const shared: Record<string, { publicToken: string; title: string; expiresAt: string | null; updatedAt: string }> = {};
    await page.route("https://cloud.test/api/shared-pages/*", async (route) => {
      const headers = { "access-control-allow-origin": "*", "access-control-allow-headers": "*, authorization, content-type", "access-control-allow-methods": "*" };
      const method = route.request().method();
      const source = route.request().url().split("/").pop()!;
      if (method === "OPTIONS") return route.fulfill({ status: 204, headers });
      if (method === "PUT") {
        const sent = route.request().postDataJSON() as Shared;
        puts.push(sent);
        shared[source] = { publicToken: `tok-${source}`, title: sent.title ?? "", updatedAt: new Date().toISOString(), expiresAt: null };
      }
      await route.fulfill({ status: 200, headers, json: { page: shared[source] ?? null } });
    });

    await page.goto(`${baseUrl}/?token=layout-guard`, { waitUntil: "domcontentloaded" });
    await page.getByTestId("precision-nav-docs").click();
    await page.getByTestId("output-row-open-artifact:oa_page0001").getByRole("button").click();
    const stage = page.getByTestId("open-artifact-stage");
    await stage.getByTestId("draft-share-button").click();
    const panel = page.getByTestId("draft-share-panel");
    // Nothing to pick from a list that would open under the panel, and no link to this computer
    await expect(panel.getByTestId("draft-public-share-create")).toBeVisible();
    await expect(panel.getByRole("combobox")).toHaveCount(0);
    await expect(panel.getByTestId("draft-share-create")).toHaveCount(0);
    await panel.getByTestId("draft-public-share-create").click();
    await expect(panel.getByTestId("public-link-url")).toHaveValue("https://cloud.test/s/p/tok-oa_page0001");
    expect(puts[0].title).toBe("首页方案");
    // The page stands on its own: its upload is in it, and its buttons for the agent do nothing
    expect(puts[0].content).toContain(`<img src="data:image/png;base64,${TINY_PNG}">`);
    expect(puts[0].content).not.toContain("/_blob/");
    expect(puts[0].content).toContain("window.offdesk=window.offdesk||");
    const box = (await panel.boundingBox())!;
    expect(box.x + box.width).toBeLessThanOrEqual(1440);
    expect(await panel.evaluate((el) => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(0);
    if (process.env.LAYOUT_SHOTS) await page.screenshot({ path: path.join(process.env.LAYOUT_SHOTS, "share-page-artifact.png") });
    await page.keyboard.press("Escape");

    // A deck is one page: its slides in order, each in a frame of its own
    await page.getByTestId("output-row-open-artifact:oa_deck").getByRole("button").click();
    await expect(page.getByTestId("slide-deck-slide")).toHaveCount(2);
    await stage.getByTestId("draft-share-button").click();
    await panel.getByTestId("draft-public-share-create").click();
    await expect(panel.getByTestId("public-link-url")).toHaveValue("https://cloud.test/s/p/tok-oa_deck");
    expect(puts[1].title).toBe("增长方案");
    expect(puts[1].content).not.toContain("/_blob/");
    await page.keyboard.press("Escape");

    // As Cloud serves it, in a frame: both slides show whole and scaled to the width there is
    for (const width of [1200, 390]) {
      const visitor = await context.newPage();
      await visitor.setViewportSize({ width, height: 900 });
      await visitor.route("https://pages.test/**", (route) =>
        route.request().url().endsWith("/deck")
          ? route.fulfill({ body: puts[1].content!, contentType: "text/html; charset=utf-8", headers: { "content-security-policy": CLOUD_PAGE_CSP } })
          : route.fulfill({ body: '<body style="margin:0"><iframe src="https://pages.test/deck" style="border:0;width:100vw;height:100vh"></iframe></body>', contentType: "text/html" }),
      );
      await visitor.goto("https://pages.test/");
      const shown = visitor.frameLocator("iframe");
      await expect(shown.locator(".slide")).toHaveCount(2);
      await expect(shown.locator(".slide").nth(0).frameLocator("iframe").getByText("整页 \"引号\" &")).toBeVisible();
      await expect(shown.locator(".slide").nth(1).frameLocator("iframe").getByText("单段")).toBeVisible();
      await expect(shown.locator(".slide").nth(0).frameLocator("iframe").locator("img")).toHaveJSProperty("complete", true);
      for (const i of [0, 1]) {
        const box = (await shown.locator(".slide").nth(i).boundingBox())!;
        const frame = (await shown.locator(".slide").nth(i).locator("iframe").boundingBox())!;
        expect(box.width).toBeLessThanOrEqual(width);
        expect(box.width / box.height).toBeCloseTo(16 / 9, 1);
        // The slide fills its place: scaled, not cut off and not smaller
        expect(Math.abs(frame.width - box.width)).toBeLessThanOrEqual(1);
        expect(Math.abs(frame.height - box.height)).toBeLessThanOrEqual(1);
      }
      if (process.env.LAYOUT_SHOTS) await visitor.screenshot({ path: path.join(process.env.LAYOUT_SHOTS, `shared-deck-${width}.png`) });
      await visitor.close();
    }

    // A sheet has no page of its own, and this Hub's own link opens nowhere else
    await page.getByTestId("output-row-open-artifact:oa_sheet").getByRole("button").click();
    await expect(stage).toContainText("预算表");
    await page.waitForTimeout(500);
    await expect(stage.getByTestId("draft-share-button")).toHaveCount(0);

    // A link made before is still there to turn off, and says where it opens
    old = [{ id: "sh1", url: "http://localhost:4317/s/old-token", kind: "open_artifact", target_id: "oa_sheet", target_title: "预算表", mode: "snapshot", view_id: null, expires_at: null, created_at: Date.now() - 3_600_000, assets: [] }];
    await page.getByTestId("output-row-open-artifact:oa_page0001").getByRole("button").click();
    await page.getByTestId("output-row-open-artifact:oa_sheet").getByRole("button").click();
    await stage.getByTestId("draft-share-button").click();
    await expect(panel.getByTestId("public-link-url")).toHaveValue("http://localhost:4317/s/old-token");
    await expect(panel.getByTestId("draft-share-local")).toBeVisible();
    await expect(panel.getByTestId("draft-share-create")).toHaveCount(0);
    await expect(panel.getByRole("combobox")).toHaveCount(0);
    expect(await panel.evaluate((el) => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(0);
    if (process.env.LAYOUT_SHOTS) await page.screenshot({ path: path.join(process.env.LAYOUT_SHOTS, "share-hub-link.png") });
    await panel.getByTestId("public-link-stop").click();
    await panel.getByTestId("public-link-stop-confirm").click();
    await expect(panel.getByTestId("public-link-url")).toHaveCount(0);
    await context.close();
  });

  // The Hub on a computer has no editors, so the app shows slides itself. The macOS and iPhone
  // apps are WebKit, which draws a page into a picture differently: both engines export.
  for (const [name, engine] of [["Chromium", chromium], ["WebKit", webkit]] as const) {
    test(`Slides show without the editor and export the way they look (${name})`, async () => {
      const browser = await engine.launch();
      const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, locale: "zh-CN", acceptDownloads: true });
      const page = await context.newPage();
      await setupApiMocks(page);
      await mockDeck(page);

      await page.goto(`${baseUrl}/?token=layout-guard`, { waitUntil: "domcontentloaded" });
      await page.getByTestId("precision-nav-docs").click();
      await page.getByTestId("output-row-open-artifact:oa_deck").getByRole("button").click();
      const slides = page.getByTestId("slide-deck-slide");
      await expect(slides).toHaveCount(2);
      // In the deck's order, whole and unscrolled, with no speaker notes
      await expect(slides.nth(0).frameLocator("iframe").getByText("整页")).toBeVisible();
      await expect(slides.nth(1).frameLocator("iframe").getByText("单段")).toBeVisible();
      await expect(slides.nth(1).frameLocator("iframe").getByText("备注")).toBeHidden();
      const [viewer, first] = [(await page.getByTestId("slide-deck-viewer").boundingBox())!, (await slides.nth(0).boundingBox())!];
      expect(first.width / first.height).toBeCloseTo(16 / 9, 1);
      expect(first.height).toBeLessThanOrEqual(viewer.height);
      await expect(page.locator('iframe[name="open-artifacts-shell"]')).toHaveCount(0);
      if (process.env.LAYOUT_SHOTS) await page.screenshot({ path: path.join(process.env.LAYOUT_SHOTS, `slides-${name}.png`) });

      for (const [item, file] of [["PDF", "增长方案.pdf"], [/^PPTX/, "增长方案.pptx"]] as const) {
        await page.getByTestId("slide-deck-export").click();
        const [download] = await Promise.all([page.waitForEvent("download"), page.getByRole("menuitem", { name: item }).click()]);
        expect(download.suggestedFilename()).toBe(file);
        const bytes = fs.readFileSync((await download.path())!);
        if (file.endsWith(".pptx")) {
          expect(bytes.subarray(0, 2).toString()).toBe("PK");
          continue;
        }
        // The slides' own colors are in the pages, in order
        const jpegs: string[] = [];
        for (let at = bytes.indexOf("ffd8ff", 0, "hex"); at >= 0; at = bytes.indexOf("ffd8ff", at + 3, "hex")) {
          jpegs.push(bytes.subarray(at, bytes.indexOf("endstream", at)).toString("base64"));
        }
        expect(jpegs).toHaveLength(2);
        const colors = await page.evaluate((all) => Promise.all(all.map(async (data) => {
          const image = new Image();
          image.src = `data:image/jpeg;base64,${data}`;
          await image.decode();
          const canvas = Object.assign(document.createElement("canvas"), { width: 1, height: 1 });
          const ctx = canvas.getContext("2d")!;
          ctx.drawImage(image, image.naturalWidth - 40, image.naturalHeight - 40, 1, 1, 0, 0, 1, 1);
          return [image.naturalWidth, ...ctx.getImageData(0, 0, 1, 1).data.slice(0, 3)];
        })), jpegs);
        [[2560, 10, 125, 50], [2560, 29, 78, 216]].forEach((want, i) => want.forEach((v, k) => {
          expect(Math.abs(colors[i][k] - v), `page ${i + 1}: ${colors[i]}`).toBeLessThanOrEqual(6);
        }));
      }
      await browser.close();
    });
  }

  // A canvas of plain artboards (`offdesk artifact push <folder>`) is the app's to show, on any
  // Hub: nothing in it needs the Design editor.
  for (const scr of [
    { name: "desktop", width: 1440, height: 900, touch: false },
    { name: "foldable", width: 914, height: 1000, touch: true },
    { name: "phone", width: 390, height: 844, touch: true },
  ]) {
    test(`A design canvas of plain artboards shows without the editor (${scr.name})`, async ({ browser }) => {
      const context = await browser.newContext({ viewport: { width: scr.width, height: scr.height }, hasTouch: scr.touch, isMobile: scr.touch, locale: "zh-CN" });
      const page = await context.newPage();
      await setupApiMocks(page);
      const now = new Date().toISOString();
      const made = { id: "oa_canvas", artifact_type: "design", title: "对话里的密钥", created_at: now, updated_at: now };
      const board = (text: string, color: string, size = "") => `<!doctype html><html><head>${size}</head><body style="margin:0;background:${color};font:48px sans-serif">${text}</body></html>`;
      // Made empty from the app's menu; the agent fills it afterwards
      let canvasFiles: Record<string, string> = { "project/canvas.json": JSON.stringify({ boards: {}, order: [] }) };
      const filled: Record<string, string> = {
        "project/canvas.json": JSON.stringify({
          boards: {
            "Desktop.html": { x: 0, y: 0, w: 1280, h: 800, title: "桌面" },
            "Phone.html": { x: 1360, y: 0, w: 390, h: 844, title: "手机" },
          },
          order: ["Desktop.html", "Phone.html"],
        }),
        "project/Desktop.html": board("桌面稿", "#dbeafe"),
        "project/Phone.html": board("手机稿", "#dcfce7"),
        // Written into the canvas by itself: not in the index, so it follows the others at its own size
        "project/Fold.html": board("折叠屏稿", "#fef9c3", '<meta name="canvas-size" content="700x350">'),
      };
      await page.route(/\/api\/open-artifacts(\/|\?|$)/, async (route) => {
        const { pathname, searchParams } = new URL(route.request().url());
        if (pathname.endsWith("/open-artifacts")) return route.fulfill({ json: { artifacts: [made] } });
        if (pathname.endsWith("/files")) {
          return route.fulfill({ json: { files: Object.keys(canvasFiles).map((f) => ({ path: f, size: canvasFiles[f].length, hash: `${f}:${canvasFiles[f].length}`, updated_at: now })) } });
        }
        if (pathname.endsWith("/file")) return route.fulfill({ body: canvasFiles[searchParams.get("path") ?? ""], contentType: "text/plain; charset=utf-8" });
        if (pathname.endsWith("/frame-token")) return route.fulfill({ json: { token: "t", artifact: made, editor_url: "/oa/design/oa_canvas/" } });
        return route.fulfill({ json: { artifact: made, files: [] } });
      });

      await page.goto(`${baseUrl}/?token=layout-guard`, { waitUntil: "domcontentloaded" });
      await page.getByTestId("precision-nav-docs").click();
      await page.getByTestId("output-row-open-artifact:oa_canvas").getByRole("button").click();
      const viewer = page.getByTestId("design-canvas-viewer");
      // Nothing on it yet, so it is not the app's to show; it opens by itself once it has artboards
      await expect(page.getByTestId("open-artifact-stage").getByText("对话里的密钥")).toBeVisible();
      await expect(viewer).toHaveCount(0);
      canvasFiles = filled;
      await expect(viewer).toBeVisible({ timeout: 10_000 });
      await expect(page.locator('iframe[name="open-artifacts-shell"]')).toHaveCount(0);
      await expect(page.getByText("还不带这类文件的编辑器")).toHaveCount(0);
      // All three artboards, each in a frame of its own, fitted into what the screen has
      const frames = viewer.locator("iframe");
      await expect(frames).toHaveCount(3);
      await expect(frames.nth(0).contentFrame().getByText("桌面稿")).toBeVisible();
      await expect(frames.nth(2).contentFrame().getByText("折叠屏稿")).toBeVisible();
      const box = (await viewer.boundingBox())!;
      for (const i of [0, 1, 2]) {
        const at = (await frames.nth(i).boundingBox())!;
        expect(at.x, `artboard ${i}`).toBeGreaterThanOrEqual(box.x);
        expect(at.x + at.width, `artboard ${i}`).toBeLessThanOrEqual(box.x + box.width + 1);
      }
      const fold = (await frames.nth(2).boundingBox())!;
      expect(fold.width / fold.height).toBeCloseTo(2, 1);
      // One artboard at a time: it takes the width
      const bar = viewer.getByTestId("canvas-bar");
      await expect(bar).toHaveCount(scr.touch ? 0 : 1);
      const second = (await frames.nth(1).boundingBox())!;
      const press = (x: number, y: number) => (scr.touch ? page.touchscreen.tap(x, y) : page.mouse.click(x, y));
      await press(second.x + second.width / 2, second.y + second.height / 2);
      await expect(bar.getByText("手机 · 2/3")).toBeVisible();
      // Back to all of them, and in again by its name
      await bar.getByRole("button", { name: "全部画板" }).click();
      await expect(viewer.getByText("手机 · 2/3")).toHaveCount(0);
      await viewer.getByRole("button", { name: "手机", exact: true }).click();
      await expect(bar.getByText("手机 · 2/3")).toBeVisible();
      const phone = (await frames.nth(1).boundingBox())!;
      expect(phone.width).toBeGreaterThan(Math.min(300, box.width * 0.6));
      // The agent takes the first artboard away: the view stays on the one that was picked
      const { "project/Desktop.html": _gone, ...rest } = filled;
      canvasFiles = rest;
      await expect(frames).toHaveCount(2, { timeout: 10_000 });
      await expect(viewer.getByText("手机 · 1/2")).toBeVisible();
      await expect.poll(async () => (await frames.nth(0).boundingBox())!.x).toBeGreaterThanOrEqual(box.x);
      const kept = (await frames.nth(0).boundingBox())!;
      expect(kept.x + kept.width).toBeLessThanOrEqual(box.x + box.width + 1);
      await expect(frames.nth(0).contentFrame().getByText("手机稿")).toBeVisible();
      expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)).toBeLessThanOrEqual(0);
      if (process.env.LAYOUT_SHOTS) await page.screenshot({ path: path.join(process.env.LAYOUT_SHOTS, `design-canvas-${scr.name}.png`) });
      await context.close();
    });
  }

  test("On an iPhone an exported deck opens in the app, and is shared from there", async () => {
    const browser = await webkit.launch();
    const context = await browser.newContext({ ...devices["iPhone 15"], locale: "zh-CN" });
    const page = await context.newPage();
    await page.addInitScript(() => {
      const shared: string[] = [];
      Object.assign(window, { shared });
      Object.defineProperty(navigator, "canShare", { value: () => true });
      Object.defineProperty(navigator, "share", { value: async (d: ShareData) => void shared.push(d.files![0].name) });
    });
    await setupApiMocks(page);
    await mockDeck(page);
    await page.goto(`${baseUrl}/?token=layout-guard`, { waitUntil: "domcontentloaded" });
    await page.getByTestId("precision-nav-docs").click();
    await page.getByTestId("output-row-open-artifact:oa_deck").getByRole("button").click();
    const shared = () => page.evaluate(() => (window as unknown as { shared: string[] }).shared);
    const dialog = page.getByTestId("exported-file-dialog");

    await page.getByTestId("slide-deck-export").click();
    await page.getByRole("menuitem", { name: "PDF" }).click();
    await expect(dialog.getByText("增长方案.pdf")).toBeVisible();
    await expect(dialog.locator("canvas").first()).toBeVisible();
    await expect(dialog.getByText("1 / 2")).toBeVisible();
    // It fills the screen, and nothing was shared on its own
    await expect.poll(() => dialog.boundingBox()).toEqual({ x: 0, y: 0, ...page.viewportSize()! });
    expect(await shared()).toEqual([]);
    if (process.env.LAYOUT_SHOTS) await page.screenshot({ path: path.join(process.env.LAYOUT_SHOTS, "export-pdf-iphone.png") });
    const share = page.getByTestId("exported-file-share");
    await expect(share).toBeInViewport({ ratio: 1 });
    await share.click();
    expect(await shared()).toEqual(["增长方案.pdf"]);
    await page.keyboard.press("Escape");
    await expect(dialog).toBeHidden();

    await page.getByTestId("slide-deck-export").click();
    await page.getByRole("menuitem", { name: /^PPTX/ }).click();
    await expect(dialog.getByText("增长方案.pptx")).toBeVisible();
    await share.click();
    expect(await shared()).toEqual(["增长方案.pdf", "增长方案.pptx"]);
    if (process.env.LAYOUT_SHOTS) await page.screenshot({ path: path.join(process.env.LAYOUT_SHOTS, "export-pptx-iphone.png") });
    await browser.close();
  });

  // The desktop app on macOS and the iPhone app are WebKit, which has no scroll anchoring
  // to hide a height change above the viewport, so both engines run.
  for (const engine of [chromium, webkit]) {
    const withLongChat = async (
      run: (page: Page, chat: Awaited<ReturnType<typeof setupLongChat>>, open: (title: string) => Promise<void>) => Promise<void>,
    ) => {
      test.skip(!fs.existsSync(engine.executablePath()), `${engine.name()} is not installed`);
      const browser = await engine.launch();
      try {
        const page = await browser.newPage({ viewport: { width: 1280, height: 800 } });
        await setupApiMocks(page);
        const chat = await setupLongChat(page);
        await page.goto(`${baseUrl}/?token=layout-guard`, { waitUntil: "domcontentloaded" });
        await run(page, chat, async (title) => {
          await page.getByText(title).first().click();
          await expect(page.locator(CHAT_SCROLLER).getByText(CHAT_LAST[title]).first()).toBeInViewport();
        });
      } finally {
        await browser.close();
      }
    };

    test(`A chat that moved on far past the copy kept here shows no messages with a piece missing (${engine.name()})`, async () => {
      await withLongChat(async (page, chat, open) => {
        await open("ZAL-363 Acme");
        await expect.poll(() => chat.backfilled.has("term-3")).toBeTruthy();
        // Kept on this device within 1.5 seconds
        await page.waitForTimeout(1800);

        chat.reach = 30;
        chat.backfilled.clear();
        const last = chat.append("term-3", 300);
        await page.reload({ waitUntil: "domcontentloaded" });
        await page.getByText("ZAL-363 Acme").first().click();
        const scroller = page.locator(CHAT_SCROLLER);
        await expect(scroller.getByText(last).first()).toBeVisible();
        await expect.poll(() => chat.backfilled.has("term-3")).toBeTruthy();
        await scrollAndMeasure(page, -600);
        // From the first message the machine sent to the last, and nothing from before the hole
        await expect(scroller.getByText(`term-3 #${LONG_CHAT_TURNS + 300 - 30} `).first()).toBeInViewport();
        await expect(scroller.getByText(`term-3 #${LONG_CHAT_TURNS - 1} `)).toHaveCount(0);
      });
    });

    test(`Older messages load from the computer, to the very first (${engine.name()})`, async () => {
      await withLongChat(async (page, chat, open) => {
        chat.readsBack = true;
        chat.reach = 50;
        await open("ZAL-363 Acme");
        await expect.poll(() => chat.backfilled.has("term-3")).toBeTruthy();
        const scroller = page.locator(CHAT_SCROLLER);
        const button = page.getByTestId("chat-load-earlier-turns");

        // A failed read says so, and isn't repeated until asked
        chat.failEarlier = true;
        await scrollAndMeasure(page, -600);
        await expect(button).toHaveText("Couldn't load. Try again");
        const failed = chat.earlierReads;
        await page.waitForTimeout(300);
        expect(chat.earlierReads).toBe(failed);

        // What was at the top stays where it is when older messages come in above it
        chat.failEarlier = false;
        const first = scroller.getByText(`term-3 #${LONG_CHAT_TURNS - 50} `).first();
        const top = (await first.boundingBox())!.y;
        await button.click();
        await expect(scroller.getByText(`term-3 #${LONG_CHAT_TURNS - 51} `).first()).toBeAttached();
        expect(Math.abs((await first.boundingBox())!.y - top)).toBeLessThan(2);

        // Scrolling up is enough for the rest
        const start = scroller.getByText("term-3 #0 ").first();
        await expect(async () => {
          await scrollAndMeasure(page, -600);
          await expect(start).toBeInViewport({ timeout: 300 });
        }).toPass({ timeout: 10_000 });
        await expect(button).toHaveCount(0);
        for (const i of [0, 19, 20, 69, 70, 119]) {
          await expect(scroller.getByText(`term-3 #${i} `)).toHaveCount(1);
        }

        // New messages don't take the older ones away
        const last = chat.append("term-3", 2);
        await expect(scroller.getByText(last).first()).toBeAttached({ timeout: 10_000 });
        await expect(start).toBeAttached();
      });
    });

    test(`Chat opens at the bottom and scrolls without jumps (OFF-223, ${engine.name()})`, async () => {
      await withLongChat(async (page, chat, open) => {
        await open("ZAL-363 Acme");
        await expect.poll(() => chat.backfilled.has("term-3")).toBeTruthy();
        await page.waitForTimeout(300);
        expect.soft(await distanceFromBottom(page), "at the bottom after older history arrived").toBeLessThan(2);

        // Up through everything, earlier pages included: what you read moves only by what you scrolled
        const up = await scrollAndMeasure(page, -240);
        expect(up.steps).toBeGreaterThan(20);
        expect.soft(up.jumps, "jumps while scrolling up").toEqual([]);
        await expect(page.locator(CHAT_SCROLLER).getByText("term-3 #0 ").first()).toBeInViewport();
        const down = await scrollAndMeasure(page, 240);
        expect.soft(down.jumps, "jumps while scrolling down").toEqual([]);
      });
    });

    test(`Messages arriving don't move the ones being read (OFF-223, ${engine.name()})`, async () => {
      await withLongChat(async (page, chat, open) => {
        await open("CAN-45 提取视频");
        await expect.poll(() => chat.backfilled.has("term-4")).toBeTruthy();
        await page.waitForTimeout(300);
        for (const position of ["middle", "top"] as const) {
          // "top" is the first loaded turn, just short of loading earlier ones
          await page.evaluate(
            ([sel, where]) => {
              const el = document.querySelector<HTMLElement>(sel)!;
              el.scrollTop = where === "top" ? 200 : el.scrollHeight / 2;
            },
            [CHAT_SCROLLER, position] as const,
          );
          await page.waitForTimeout(100);
          const drift = await watchDrift(page, () => chat.append("term-4", 8));
          expect.soft(drift, `moved when messages arrived (${position})`).toBeLessThan(2);
        }
      });
    });

    test(`Switching chats never paints another chat's scroll position (OFF-223, ${engine.name()})`, async () => {
      await withLongChat(async (page, _chat, open) => {
        await open("ZAL-363 Acme");
        await open("CAN-45 提取视频");
        await page.evaluate((sel) => (document.querySelector<HTMLElement>(sel)!.scrollTop = 900), CHAT_SCROLLER);
        const frames = await framesAfterSwitch(page, () => open("ZAL-363 Acme"), "term-3 #");
        expect(frames.length).toBeGreaterThan(0);
        expect(Math.max(...frames), "distance from the bottom in any painted frame").toBeLessThan(2);
      });
    });
  }

  // 新建项目: one form for the name, the folder, the AI employees and the invite
  for (const screen of [
    { name: "desktop", width: 1280, height: 800, touch: false },
    { name: "foldable", width: 820, height: 900, touch: true },
    { name: "phone", width: 390, height: 844, touch: true },
  ]) {
    test(`A new project takes its name, folder and AI employees in one form, on ${screen.name}`, async ({ browser }) => {
      const context = await browser.newContext({
        viewport: { width: screen.width, height: screen.height },
        hasTouch: screen.touch,
        isMobile: screen.touch,
        locale: "zh-CN",
      });
      const page = await context.newPage();
      await setupApiMocks(page);
      await hideFeedbackHint(page);
      let made: Record<string, unknown> | null = null;
      const moved: string[] = [];
      await page.route(/\/api\/spaces$/, async (route) => {
        if (route.request().method() !== "POST") return route.fallback();
        made = route.request().postDataJSON();
        await route.fulfill({ json: { id: "space-new", name: "Acme 独立站", color: "#2563eb", sort_order: 9, created_at: 1, updated_at: 1 } });
      });
      const me = { user_id: "u1", display_name: "Dev", avatar_url: null, role: "owner", joined_at: 1 };
      await page.route(/\/api\/spaces\/space-new\/members$/, (route) =>
        route.fulfill({ json: { space_id: "space-new", is_owner: true, owner: me, members: [] } }),
      );
      await page.route(/\/api\/spaces\/space-new\/invites$/, (route) => route.fulfill({ json: [] }));
      await page.route(/\/api\/terminal-bots\/[^/]+$/, async (route) => {
        if (route.request().method() !== "PATCH") return route.fallback();
        moved.push(`${route.request().url().split("/").pop()}:${route.request().postDataJSON().space_id}`);
        await route.fulfill({ json: {} });
      });
      await page.goto(`${baseUrl}/?token=layout-guard`, { waitUntil: "networkidle" });
      const shot = async (label: string) => {
        await page.waitForTimeout(400);
        if (process.env.LAYOUT_SHOTS) {
          await page.screenshot({ path: path.join(process.env.LAYOUT_SHOTS, `new-project-${screen.name}-${label}.png`) });
        }
      };
      await page.getByTestId("precision-nav-tasks").click();
      await page.getByTestId("projects-new").click();
      const form = page.getByTestId("new-project");
      await expect(form).toBeVisible();
      const submit = page.getByTestId("new-project-submit");
      // Only the name is needed
      await expect(submit).toBeDisabled();
      await shot("empty");
      await page.getByTestId("new-project-name").fill("Acme 独立站");
      await expect(submit).toBeEnabled();
      await page.getByTestId("new-project-cwd").fill("~/workspaces/acme-store");
      // An AI employee that is somewhere else moves in, and the form says so
      await page.getByTestId("new-project-agent-bot-3").click();
      await expect(form).toContainText("会从现在的项目移过来");
      // A new one is made on the spot, and needs a name
      await page.getByTestId("new-project-add-agent").click();
      await expect(submit).toBeDisabled();
      await page.getByTestId("new-project-agent-name").fill("设计");
      await expect(submit).toBeEnabled();
      // People are invited by email when Offdesk Cloud is signed in; without it the form says so
      const email = page.getByTestId("new-project-email");
      if (await email.count()) {
        await email.fill("mia@acme.example");
        await email.press("Enter");
        await expect(page.getByTestId("new-project-emails")).toContainText("mia@acme.example");
      } else {
        await expect(form).toContainText("登录 Offdesk Cloud 后还可以按邮箱邀请");
      }
      // A link works with or without Cloud: Members and invites opens once the project is made
      await page.getByTestId("new-project-link").click();
      expect(await auditLayout(page, `${screen.name}/new-project`)).toEqual([]);
      expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(screen.width);
      await shot("filled");
      // Without the new one: the project is made with its folder, and the one picked moves in
      await page.getByRole("button", { name: "不新建了" }).click();
      if (await email.count()) await page.getByRole("button", { name: "不邀请 mia@acme.example" }).click();
      await submit.click();
      await expect(form).toHaveCount(0);
      expect(made).toMatchObject({ name: "Acme 独立站", default_cwd: "~/workspaces/acme-store" });
      expect(moved).toEqual(["bot-3:space-new"]);
      await expect(page.getByTestId("space-generate-invite-btn")).toBeVisible();
      await shot("link");
      await context.close();
    });
  }

  test("A new project's people are invited by email through Offdesk Cloud", async ({ browser }) => {
    const context = await browser.newContext({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true, locale: "zh-CN" });
    const page = await context.newPage();
    await setupApiMocks(page);
    await setupCloudMocks(page);
    const invited: string[] = [];
    let team: Record<string, unknown> | null = null;
    await page.route(/\/api\/spaces$/, async (route) => {
      if (route.request().method() !== "POST") return route.fallback();
      await route.fulfill({ json: { id: "space-new", name: "Acme 独立站", color: "#2563eb", sort_order: 9, created_at: 1, updated_at: 1 } });
    });
    await page.route(/cloud\.test\/api\/teams$/, async (route) => {
      if (route.request().method() !== "POST") return route.fallback();
      team = route.request().postDataJSON();
      await route.fulfill({ json: { team: { id: "team-new", name: "Acme 独立站", key: "ACM" } } });
    });
    await page.route(/cloud\.test\/api\/teams\/team-new\/invitations$/, async (route) => {
      invited.push(route.request().postDataJSON().email);
      await route.fulfill({ json: { invitation: { id: "inv-1", email: invited.at(-1), role: "member", status: "pending", expiresAt: "" } } });
    });
    await page.goto(`${baseUrl}/?token=layout-guard`, { waitUntil: "networkidle" });
    await page.getByTestId("precision-nav-tasks").click();
    await page.getByTestId("projects-new").click();
    await page.getByTestId("new-project-name").fill("Acme 独立站");
    const email = page.getByTestId("new-project-email");
    await email.scrollIntoViewIfNeeded();
    // Not an address: nothing is added
    await email.fill("mia");
    await email.press("Enter");
    await expect(page.getByTestId("new-project-emails")).toHaveCount(0);
    await email.fill("mia@acme.example");
    await email.press("Enter");
    await email.fill("Leo@acme.example");
    await email.press("Enter");
    await expect(page.getByTestId("new-project-emails")).toContainText("leo@acme.example");
    expect(await auditLayout(page, "phone/new-project-people")).toEqual([]);
    if (process.env.LAYOUT_SHOTS) {
      await page.waitForTimeout(300);
      await page.screenshot({ path: path.join(process.env.LAYOUT_SHOTS, "new-project-phone-people.png") });
    }
    await page.getByTestId("new-project-submit").click();
    await expect(page.getByTestId("new-project")).toHaveCount(0);
    // The project gets its team on Cloud, and each address its invitation
    expect(team).toMatchObject({ name: "Acme 独立站" });
    expect(invited.sort()).toEqual(["leo@acme.example", "mia@acme.example"]);
    await context.close();
  });

  test("The phone app signs in to an account without a computer, in a sheet over the app", async ({ browser }) => {
    const context = await browser.newContext({
      viewport: { width: 390, height: 844 },
      hasTouch: true,
      isMobile: true,
      locale: "zh-CN",
      userAgent:
        "Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148",
    });
    const page = await context.newPage();
    // The iOS app with no computer paired: the sign-in sheet answers as Cloud would
    await page.addInitScript(() => {
      const opened: string[] = [];
      Object.assign(window, {
        __SIGN_IN_SHEETS__: opened,
        __TAURI_INTERNALS__: {
          transformCallback: () => 0,
          invoke: async (cmd: string, args?: { payload?: { url?: string } }) => {
            if (cmd === "plugin:offdesk-ios-tabbar|open_auth_session") {
              const url = args?.payload?.url ?? "";
              opened.push(url);
              const state = new URL(url).searchParams.get("state");
              return { callbackUrl: `dev.offdesk.odk:/oauth/callback?code=c1&state=${state}`, cancelled: false };
            }
            return null;
          },
        },
      });
    });
    let externalTabs = 0;
    context.on("page", () => (externalTabs += 1));
    const bots: Record<string, unknown>[] = [];
    const invitations = [
      { id: "inv-1", role: "member", expiresAt: "2099-01-01", teamId: "team-z", team: "Zalify", org: "Zalify", inviter: "Ryan" },
    ];
    const bearer: string[] = [];
    await page.route(/\/api\/auth\/oauth2\/token$/, (route) =>
      route.fulfill({ json: { access_token: "access-1", refresh_token: "refresh-1", expires_in: 3600 } }),
    );
    await page.route(/\/api\/me$/, (route) =>
      route.fulfill({ json: { user: { id: "u-lin", name: "林晓", email: "lin@example.com" } } }),
    );
    await page.route(/\/api\/me\/invitations$/, (route) => route.fulfill({ json: { invitations } }));
    await page.route(/\/api\/me\/invitations\/inv-1\/accept$/, async (route) => {
      invitations.length = 0;
      bots.push({
        id: "share-1",
        bot: { id: "b1", name: "Copy", handle: "copy", role: null },
        sharedBy: { id: "u-ryan", name: "Ryan" },
        tools: [],
        state: "active",
        online: true,
        usage: { estUsd: 1.2, monthlyUsd: 20, conversations: 1 },
        sharedByCanRead: true,
      });
      await route.fulfill({ json: { team: { id: "team-z", role: "member" } } });
    });
    await page.route(/\/api\/shared-bots$/, (route) => {
      bearer.push(route.request().headers()["authorization"] ?? "");
      return route.fulfill({ json: bots });
    });
    await page.route(/\/api\/shared-bots\/share-1\/conversations$/, (route) => route.fulfill({ json: [] }));
    // What Cloud holds of the project they joined
    const taskTeams: string[] = [];
    const comments: Record<string, unknown>[] = [];
    const records = [
      { id: "t1", ref: "ZAL-1", kind: "task", name: "写首页文案", description: "", status: "in-progress", tags: [],
        team: { id: "team-z" }, assignee: { id: "u-ryan", name: "Ryan" }, createdAt: "2026-12-28T08:00:00Z", updatedAt: "2026-12-29T08:00:00Z" },
      { id: "d1", ref: "ZAL-2", kind: "doc", name: "品牌手册", description: "## 三个卖点\n\n快、省、稳。", status: "not-started", tags: [],
        team: { id: "team-z" }, createdAt: "2026-12-28T08:00:00Z", updatedAt: "2026-12-29T09:00:00Z" },
    ];
    await page.route(/\/api\/teams$/, (route) =>
      route.fulfill({
        json: {
          teams: bots.length
            ? [{ id: "team-z", name: "Zalify", slug: "zalify", key: "ZAL", role: "member", org: { id: "o1", name: "Zalify", slug: "zalify" }, openCount: 1 }]
            : [],
          personalOpenCount: 0,
        },
      }),
    );
    await page.route(/\/api\/teams\/team-z\/members$/, (route) =>
      route.fulfill({
        json: {
          members: [
            { userId: "u-ryan", name: "Ryan", email: "ryan@example.com", role: "owner" },
            { userId: "u-lin", name: "林晓", email: "lin@example.com", role: "member" },
          ],
        },
      }),
    );
    await page.route(/\/api\/tasks\?/, (route) => {
      const request = route.request();
      const team = request.headers()["x-offdesk-team"] ?? "";
      const kind = new URL(request.url()).searchParams.get("kind");
      if (kind === "task") taskTeams.push(team);
      return route.fulfill({ json: team === "team-z" ? records.filter((record) => record.kind === kind) : [] });
    });
    await page.route(/\/api\/tasks\/d1$/, (route) => route.fulfill({ json: records[1] }));
    await page.route(/\/api\/tasks\/d1\/comments$/, async (route) => {
      if (route.request().method() === "POST") {
        const body = route.request().postDataJSON() as { body: string };
        comments.push({ id: `c${comments.length + 1}`, body: body.body, via: "app", createdAt: "2026-12-29T10:00:00Z", author: { name: "林晓" } });
        return route.fulfill({ json: comments.at(-1) });
      }
      return route.fulfill({ json: comments });
    });
    const shot = async (label: string) => {
      await page.waitForTimeout(350);
      if (process.env.LAYOUT_SHOTS) {
        await page.screenshot({ path: path.join(process.env.LAYOUT_SHOTS, `phone-account-${label}.png`) });
      }
    };

    await page.goto(`${baseUrl}/`, { waitUntil: "networkidle" });
    // Two ways in: the account first, the computer's code second
    const signIn = page.getByTestId("login-account-signin");
    await expect(signIn).toHaveText("登录 Offdesk 账号");
    await expect(page.getByTestId("login-scan-code")).toHaveText("扫码连接我的电脑");
    await shot("first");
    expect(await auditLayout(page, "phone/account/first")).toEqual([]);

    await signIn.click();
    // Signed in: the invitation waiting for this address, and nothing shared yet
    await expect(page.getByTestId("account-home")).toBeVisible();
    await expect(page.getByTestId("account-invitation-inv-1")).toContainText("Ryan 邀请你加入 Zalify");
    // Cloud's own page, in the sheet over the app: no tab or window of the system browser
    const sheets = await page.evaluate(() => (window as unknown as { __SIGN_IN_SHEETS__: string[] }).__SIGN_IN_SHEETS__);
    expect(sheets).toHaveLength(1);
    expect(new URL(sheets[0]).pathname).toBe("/api/auth/oauth2/authorize");
    expect(externalTabs).toBe(0);
    await shot("invited");
    expect(await auditLayout(page, "phone/account/invited")).toEqual([]);

    await page.getByTestId("account-invitation-inv-1").getByRole("button", { name: "接受邀请" }).click();
    const row = page.getByTestId("account-shared-bot-share-1");
    await expect(row).toContainText("Copy");
    await expect(row).toContainText("Ryan 分享 · 在线");
    await expect(page.getByTestId("account-invitation-inv-1")).toHaveCount(0);
    expect(bearer.at(-1)).toBe("Bearer access-1");
    // The whole width of the phone, however short its rows are
    expect((await page.getByTestId("account-home").boundingBox())?.width).toBe(390);
    await shot("shared");
    expect(await auditLayout(page, "phone/account/shared")).toEqual([]);

    await row.click();
    await expect(page.getByTestId("cloud-shared-bot-view")).toContainText("Copy");
    await shot("bot");
    expect(await auditLayout(page, "phone/account/bot")).toEqual([]);
    await page.getByTestId("cloud-shared-bot-view").getByRole("button", { name: "返回" }).click();

    // Projects: the ones they were invited to, with their tasks, docs and people, from Cloud
    await page.getByTestId("precision-nav-tasks").click();
    await expect(page.getByTestId("account-project-team-z")).toContainText("Zalify");
    await expect(page.getByTestId("account-project-team-z")).toContainText("1 个待办");
    await shot("projects");
    expect(await auditLayout(page, "phone/account/projects")).toEqual([]);
    await page.getByTestId("account-project-team-z").click();
    await expect(page.getByTestId("account-task-t1")).toContainText("写首页文案");
    await expect(page.getByTestId("account-task-t1")).toContainText("ZAL-1 · 进行中 · Ryan");
    // Asked of the project, not of the person's own list
    expect(taskTeams.at(-1)).toBe("team-z");
    await shot("project");
    expect(await auditLayout(page, "phone/account/project")).toEqual([]);
    await page.getByTestId("account-project-tab-people").click();
    await expect(page.getByTestId("account-project-people")).toContainText("林晓");
    await page.getByTestId("account-project-tab-docs").click();
    await page.getByTestId("account-doc-d1").click();
    await expect(page.getByTestId("account-item-body")).toContainText("三个卖点");
    await page.getByTestId("account-item-comment-input").fill("收到");
    await page.getByTestId("account-item-comment-send").click();
    await expect(page.getByTestId("account-item-comments")).toContainText("收到");
    await shot("doc");
    expect(await auditLayout(page, "phone/account/doc")).toEqual([]);
    await page.getByTestId("account-item-screen").getByRole("button", { name: "返回" }).click();
    await page.getByTestId("account-project-screen").getByRole("button", { name: "返回" }).click();
    // Artifacts: those projects' docs, each with its project
    await page.getByTestId("precision-nav-docs").click();
    await expect(page.getByTestId("account-doc-d1")).toContainText("品牌手册");
    await expect(page.getByTestId("account-doc-d1")).toContainText("Zalify");
    await shot("artifacts");
    expect(await auditLayout(page, "phone/account/artifacts")).toEqual([]);
    await page.getByTestId("precision-nav-files").click();
    await expect(page.getByTestId("account-connect-computer")).toContainText("连接自己的电脑");
    await shot("computer");
    expect(await auditLayout(page, "phone/account/computer")).toEqual([]);
    await page.getByTestId("account-connect-computer").getByRole("button", { name: "扫码连接" }).click();
    await expect(page.getByTestId("login-scan-code")).toBeVisible();
    await expect(page.getByTestId("login-account-signin")).toHaveCount(0);
    await page.getByRole("button", { name: "返回" }).click();

    // The sign-in outlives a restart, and ends with Sign out
    await page.reload({ waitUntil: "networkidle" });
    await expect(page.getByTestId("account-shared-bot-share-1")).toBeVisible();
    await page.getByTestId("account-open").click();
    await expect(page.getByTestId("account-email")).toHaveText("lin@example.com");
    await shot("account");
    await page.getByTestId("account-sign-out").click();
    await expect(page.getByTestId("login-account-signin")).toBeVisible();
    await context.close();
  });

  test("A project's member is given AI employees to use, in a folder of their own", async ({ browser }) => {
    const context = await browser.newContext({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true, locale: "zh-CN" });
    const page = await context.newPage();
    await setupApiMocks(page);
    await setupCloudMocks(page);
    // The ODK Space and the team of the same name on Cloud are one project
    await page.route("https://cloud.test/api/teams", async (route) => {
      if (route.request().method() !== "GET") return route.fallback();
      const org = { id: "org-1", name: "Zalify", slug: "zalify", logo: null };
      await route.fulfill({ json: { teams: [{ id: "team-odk", name: "ODK", slug: "odk", key: "ODK", org }] } });
    });
    await page.route("https://cloud.test/api/teams/team-odk/members", (route) =>
      route.fulfill({
        json: {
          members: [
            { id: "m1", userId: "cu1", name: "Dev", role: "owner" },
            { id: "m2", userId: "cu2", name: "小林", role: "member" },
          ],
        },
      }),
    );
    const shares: Record<string, unknown>[] = [];
    await page.route(/\/api\/bot-shares$/, (route) => route.fulfill({ json: shares }));
    await page.route(/\/api\/terminal-bots\/[^/]+\/shares$/, async (route) => {
      if (route.request().method() !== "POST") return route.fulfill({ json: [] });
      const botId = /terminal-bots\/([^/]+)\/shares/.exec(route.request().url())![1];
      const share = {
        id: `share-${shares.length + 1}`, bot_id: botId, mcp_servers: {}, network_domains: [], instructions: null,
        state: "active", created_at: 1, updated_at: 1, folder: "", usage: null, ...route.request().postDataJSON(),
      };
      shares.push(share);
      await route.fulfill({ json: share });
    });
    await page.goto(`${baseUrl}/?token=layout-guard`, { waitUntil: "networkidle" });
    const shot = async (label: string) => {
      await page.waitForTimeout(350);
      if (process.env.LAYOUT_SHOTS) {
        await page.screenshot({ path: path.join(process.env.LAYOUT_SHOTS, `member-agent-access-${label}.png`) });
      }
    };
    await page.getByTestId("precision-nav-tasks").click();
    await page.getByTestId("project-row-sp-odk").click();
    await page.getByTestId("project-tab-members").click();
    // Everyone but you, off until you say otherwise
    const row = page.getByTestId("project-agent-access-cu2");
    await expect(row).toContainText("小林");
    await expect(row).toContainText("不能用");
    await expect(page.getByTestId("project-agent-access-cu1")).toHaveCount(0);
    await shot("members");
    expect(await auditLayout(page, "phone/member-agent-access/members")).toEqual([]);

    await row.click();
    const save = page.getByTestId("member-agent-access-submit");
    await expect(save).toBeDisabled();
    await page.getByTestId("member-agent-access-on").click();
    // On needs at least one AI employee
    await expect(save).toBeDisabled();
    await page.getByTestId("member-agent-access-agent-bot-1").click();
    await expect(page.getByTestId("member-agent-access-monthly")).toHaveValue("20");
    await shot("form");
    expect(await auditLayout(page, "phone/member-agent-access/form")).toEqual([]);
    await save.click();
    await expect(page.getByTestId("member-agent-access")).toHaveCount(0);
    expect(shares).toHaveLength(1);
    expect(shares[0]).toMatchObject({ bot_id: "bot-1", member_id: "cu2", member_name: "小林", tools: [], monthly_usd: 20 });
    await expect(row).toContainText("可用 1 个");
    await context.close();
  });

  test("What is said in the box on a project's page starts a conversation and opens it", async ({ browser }) => {
    const context = await browser.newContext({ viewport: { width: 1280, height: 800 }, locale: "zh-CN" });
    const page = await context.newPage();
    await setupApiMocks(page);
    await hideFeedbackHint(page);
    const hub = await mockAgentStarts(page);
    await page.goto(`${baseUrl}/?token=layout-guard`, { waitUntil: "networkidle" });
    await page.getByTestId("precision-nav-tasks").click();
    await page.getByTestId("projects-view").getByText("ODK", { exact: true }).first().click();
    const composer = page.getByTestId("project-composer");
    // The project's first AI employee is picked; only the project's own are offered
    const who = composer.getByTestId("project-composer-who");
    await expect(who).toContainText("ODK开发");
    await who.click();
    await expect(page.getByTestId("new-chat-to-bot-1")).toBeVisible();
    await expect(page.getByTestId("new-chat-to-bot-3")).toHaveCount(0);
    // Without one, it starts in a tool
    await page.getByTestId("new-chat-to-direct").click();
    await expect(who).toContainText("直接聊");
    const box = composer.getByTestId("agent-workspace-quick-input");
    await box.fill("看看首页为什么慢");
    await box.press("Enter");
    await expect.poll(() => hub.starts.length).toBe(1);
    expect(hub.starts[0].prompt).toContain("看看首页为什么慢");
    // The conversation that started is the one shown
    await expect(page.locator('[data-testid="precision-live-chat"]')).toBeVisible();
    await expect(composer).toHaveCount(0);
    await context.close();
  });

  // 项目: every Space with its chats, tasks, outputs and members; the tasks page is behind it
  for (const screen of [
    { name: "desktop", width: 1280, height: 800, touch: false },
    { name: "foldable", width: 820, height: 900, touch: true },
    { name: "phone", width: 390, height: 844, touch: true },
  ]) {
    test(`Projects: the list, a project's page and the way to its tasks, on ${screen.name}`, async ({ browser }) => {
      const context = await browser.newContext({
        viewport: { width: screen.width, height: screen.height },
        hasTouch: screen.touch,
        isMobile: screen.touch,
        locale: "zh-CN",
      });
      const page = await context.newPage();
      await setupApiMocks(page);
      await hideFeedbackHint(page);
      await page.goto(`${baseUrl}/?token=layout-guard`, { waitUntil: "networkidle" });
      const shot = async (label: string) => {
        await page.waitForTimeout(350);
        if (process.env.LAYOUT_SHOTS) {
          await page.screenshot({ path: path.join(process.env.LAYOUT_SHOTS, `projects-${screen.name}-${label}.png`) });
        }
      };
      const nav = page.getByTestId("precision-nav-tasks");
      // The folded sidebar on the desktop names it under the pointer
      if (screen.touch) await expect(nav).toContainText("项目");
      await nav.click();
      const view = page.getByTestId("projects-view");
      await expect(view.getByTestId("projects-all-tasks")).toContainText("全部任务");
      const row = view.getByTestId("project-row-sp-odk");
      await expect(row).toBeVisible();
      await shot("list");
      const findings = await auditLayout(page, `projects/${screen.name}/list`);

      // A project's page: its name, then what is in it
      await row.click();
      await expect(page.getByTestId("project-title")).toBeVisible();
      await expect(page.getByTestId("project-tab-chats")).toHaveAttribute("aria-selected", "true");
      // What is said in the box at its top starts a conversation in the project
      await expect(page.getByTestId("project-composer").locator('[data-slot="composer-card"]')).toBeVisible();
      // Who gets it is chosen inside the box; on a narrow screen the project's name is said once, in the bar
      await expect(page.getByTestId("project-composer-who")).toBeVisible();
      await expect(page.getByTestId("project-hero")).toHaveCount(screen.name === "desktop" ? 1 : 0);
      await shot("chats");
      findings.push(...(await auditLayout(page, `projects/${screen.name}/chats`)));
      if (screen.name === "desktop") {
        // With room beside it, the members stand in a column of their own and not under a tab
        await page.setViewportSize({ width: 1720, height: 900 });
        await expect(page.getByTestId("project-about").getByTestId("project-agent-bot-1")).toBeVisible();
        await expect(page.getByTestId("project-tab-members")).toHaveCount(0);
        await shot("wide");
        findings.push(...(await auditLayout(page, "projects/desktop/wide")));
        await page.setViewportSize({ width: screen.width, height: screen.height });
      }
      await page.getByTestId("project-tab-members").click();
      await expect(page.getByTestId("project-agent-bot-1")).toContainText("ODK开发");
      // An AI employee has a page of its own, which leads back to the members
      await page.getByTestId("project-agent-bot-1").click();
      await expect(page.getByTestId("agent-page-title")).toContainText("ODK开发");
      await expect(page.getByTestId("agent-page-properties")).toContainText("所在项目");
      await shot("agent");
      await page.getByTestId("detail-back").click();
      await expect(page.getByTestId("project-agent-bot-1")).toBeVisible();
      // Only this project's AI employees
      await expect(page.getByTestId("project-agent-bot-3")).toHaveCount(0);
      await shot("members");
      findings.push(...(await auditLayout(page, `projects/${screen.name}/members`)));
      await page.getByTestId("project-tab-tasks").click();
      await expect(page.getByTestId("project-tasks-heading")).toBeVisible();
      await shot("tasks");

      // Its tasks open on the tasks page, which leads back to the projects
      await page.getByTestId("project-tasks-all").click();
      await expect(page.getByTestId("cloud-multi-list-view")).toBeVisible();
      await expect(page.getByTestId("projects-view")).toHaveCount(0);
      await shot("tasks-page");
      await page.getByTestId("tasks-list-back").click();
      await expect(page.getByTestId("projects-view")).toBeVisible();
      await expect(page.getByTestId("cloud-multi-list-view")).toHaveCount(0);

      // 全部成员: the AI employees of every project, each with the project it is in
      if (screen.name === "phone") await page.getByTestId("detail-back").click();
      await page.getByTestId("projects-all-members").click();
      await expect(page.getByTestId("roster-title")).toContainText("全部成员");
      // A section a project, each with its AI employees
      await expect(page.getByTestId("agent-group-ODK").getByTestId("agent-row-bot-1")).toBeVisible();
      await expect(page.getByTestId("agent-group-Zalify").getByTestId("agent-row-bot-3")).toBeVisible();
      await shot("roster");
      findings.push(...(await auditLayout(page, `projects/${screen.name}/roster`)));
      await page.getByTestId("agent-row-bot-3").click();
      await expect(page.getByTestId("agent-page-title")).toContainText("销售");
      await page.getByTestId("detail-back").click();
      await expect(page.getByTestId("roster-title")).toBeVisible();
      expect(findings, JSON.stringify(findings, null, 2)).toEqual([]);
      await context.close();
    });
  }

  // An agent's own chat is its picture over the list; its other chats are rows under it, each
  // with the agent's face before its last words and, for a task, its number at the end
  for (const screen of [
    { name: "desktop", width: 1280, height: 800, touch: false },
    { name: "foldable", width: 820, height: 900, touch: true },
    { name: "phone", width: 390, height: 844, touch: true },
    { name: "phone-dark", width: 390, height: 844, touch: true, dark: true },
  ]) {
    test(`An agent is over the list and its other chats are rows, on ${screen.name}`, async ({ browser }) => {
      const context = await browser.newContext({
        viewport: { width: screen.width, height: screen.height },
        hasTouch: screen.touch,
        isMobile: screen.touch,
        locale: "zh-CN",
        colorScheme: screen.dark ? "dark" : "light",
        deviceScaleFactor: 2,
      });
      const page = await context.newPage();
      await setupApiMocks(page);
      await hideFeedbackHint(page);
      const f = buildMockFixture();
      const bot = {
        ...f.bots[0],
        sessions: [
          { terminal_id: "term-1", title: "editor 重构", task_ref: "ODK-34", created_at: 1 },
          { terminal_id: "term-5", title: "升级报 404", created_at: 2 },
        ],
      };
      await page.route(/\/api\/(terminal-bots|bots|agent-sessions)$/, (route) =>
        route.fulfill({ json: [bot, ...f.bots.slice(1)] }),
      );
      await page.goto(`${baseUrl}/?token=layout-guard`, { waitUntil: "networkidle" });
      const strip = page.getByTestId("message-agents");
      const face = page.getByTestId("message-agents-bot-1");
      const shot = async (label: string) => {
        await page.waitForTimeout(350);
        if (process.env.LAYOUT_SHOTS) {
          await page.screenshot({ path: path.join(process.env.LAYOUT_SHOTS, `agents-${screen.name}-${label}.png`) });
        }
      };
      await expect(face).toBeVisible();
      await shot("rest");
      if (process.env.LAYOUT_DIST) return context.close();

      // Its own chat is not also a row
      await expect(page.getByTestId("message-row-term-2")).toHaveCount(0);
      const forTask = page.getByTestId("message-row-term-1");
      await expect(forTask).toContainText("ODK-34");
      const side = page.getByTestId("message-row-term-5");
      for (const row of [forTask, side]) {
        await expect(row.locator("[data-avatar]")).toHaveCount(1);
        // Nothing in front of its name, which begins where every other row's does
        const left = await row.evaluate((el) => {
          const title = el.querySelector(".text-row")!.getBoundingClientRect().left;
          const first = el.querySelector("button, [role='button']")!.getBoundingClientRect().left;
          return Math.round(title - first);
        });
        expect(left).toBe(12);
      }
      // No tray, panel or line around the rows
      const list = page.getByTestId("message-list");
      await expect(list.locator('[data-slot="frame"], [data-slot="frame-panel"]')).toHaveCount(0);
      // The pictures are one row, inside the column, above every row
      const stripBox = (await strip.boundingBox())!;
      const firstRow = (await page.locator('[data-testid^="message-row-"][role="listitem"]').first().boundingBox())!;
      expect(stripBox.y + stripBox.height).toBeLessThanOrEqual(firstRow.y + 1);
      const tiles = await strip.locator('[data-testid^="message-agents-"]').evaluateAll((els) =>
        els.map((el) => { const r = el.getBoundingClientRect(); return { y: Math.round(r.y), w: Math.round(r.width), right: r.right }; }),
      );
      expect(new Set(tiles.map((t) => t.y)).size).toBe(1);
      expect(new Set(tiles.map((t) => t.w)).size).toBe(1);
      for (const t of tiles) expect(t.right).toBeLessThanOrEqual(stripBox.x + stripBox.width + 1);
      expect(await auditLayout(page, `${screen.name}/agents`)).toEqual([]);

      // Held (or right-clicked), it gives the agent's actions: its order, and every chat it has
      if (screen.touch) {
        const box = (await face.boundingBox())!;
        const at = { clientX: box.x + box.width / 2, clientY: box.y + box.height / 2, pointerId: 7, pointerType: "touch", isPrimary: true, bubbles: true };
        await face.dispatchEvent("pointerdown", at);
        await page.waitForTimeout(600);
        await face.dispatchEvent("pointerup", at);
        await face.dispatchEvent("click", at);
      } else {
        await face.click({ button: "right" });
      }
      const sheet = page.getByTestId("message-actions");
      await expect(sheet).toBeVisible();
      await expect(sheet.getByTestId("message-pin")).toHaveCount(0);
      await expect(sheet.getByTestId("message-sort-agents")).toBeVisible();
      await expect(sheet.getByTestId("message-clones")).toContainText("全部对话");
      await shot("actions");
      await sheet.getByTestId("message-clones").click();
      await expect(page.getByTestId("message-clones-term-5")).toBeVisible();
      await page.getByTestId("message-clones-term-5").click();
      await expect(sheet).toHaveCount(0);
      if (screen.width >= 700) {
        // Open, a side chat is marked in the list and the agent is not
        await expect(side).toHaveAttribute("data-active", "");
        await expect(face).not.toHaveAttribute("data-active");
        await face.click();
        await expect(face).toHaveAttribute("data-active", "");
        await shot("own-open");
      }
      await context.close();
    });
  }

  // Beside a chat an agent has for one task: the tasks that chat names, not everything the agent has
  test("A chat's task panel lists what the chat names; the agent's other tasks are put away", async ({ browser }) => {
    const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, locale: "zh-CN", deviceScaleFactor: 2 });
    const page = await context.newPage();
    await setupApiMocks(page);
    await hideFeedbackHint(page);
    const f = buildMockFixture();
    const bot = { ...f.bots[0], sessions: [{ terminal_id: "term-1", title: "editor 重构", task_ref: "ODK-34", created_at: 1 }] };
    await page.route(/\/api\/(terminal-bots|bots|agent-sessions)$/, (route) => route.fulfill({ json: [bot, ...f.bots.slice(1)] }));
    const now = Date.now();
    const make = (n: number, botId: string, status: string, title: string) => ({
      id: `i-${n}`, number: n, ref: `ODK-${n}`, bot_id: botId, status, kind: "general", title,
      body: "", done_means: "", waiting_on: "", close_note: "", canceled_by_owner: false,
      created_at: now - 3_600_000, updated_at: now - n * 1000, stale: false, waited_days: 0, space_id: null,
    });
    const items = [
      make(301, "bot-2", "planned", "把上线效果整理成案例，放到官网"),
      make(302, "bot-1", "working", "设置页卡片统一排版"),
      make(303, "bot-1", "waiting", "成员管理方案"),
      make(304, "bot-1", "done", "撤回已发送的消息"),
    ];
    await page.route(/\/api\/work-items(\/|\?|$)/, (route) => {
      const one = items.find((it) => new URL(route.request().url()).pathname.endsWith(`/${it.id}`));
      return route.fulfill({ json: one ? { ...one, events: [] } : items });
    });
    await page.route(/\/terminals\/[^/]+\/(session-view|transcript|session)/, (route) => {
      if (!route.request().url().includes("/transcript")) return route.fulfill({ status: 404, body: "" });
      const mine = route.request().url().includes("/terminals/term-1/");
      return route.fulfill({
        json: {
          found: true,
          messages: [
            { id: "1:0", role: "user", text: "这个做成一个案例，先记个任务", at_ms: now - 120_000 },
            { id: "1:1", role: "agent", text: mine ? "已记下 **ODK-301「把上线效果整理成案例」**，编码用 UTF-8。" : "好的。", at_ms: now - 60_000 },
          ],
        },
      });
    });
    await page.goto(`${baseUrl}/?token=layout-guard`, { waitUntil: "networkidle" });
    await page.locator('[data-testid="message-row-term-1"] button').first().click();
    await expect(page.locator('[data-testid="precision-live-chat"]').getByText("已记下")).toBeVisible();
    await page.locator('[data-testid="precision-stage-expand"]').first().click();
    const tab = page.locator('[data-testid="precision-stage-tab-task"]');
    // One open task is what this chat is about: the one it names
    await expect(tab).toContainText("1");
    await tab.click();
    const list = page.getByTestId("precision-work-items-list");
    await expect(list).toContainText("关联任务 (1)");
    await expect(list.getByTestId("work-item-row-ODK-301")).toBeVisible();
    await expect(list.getByTestId("work-item-row-ODK-302")).toHaveCount(0);
    await page.waitForTimeout(300);
    if (process.env.LAYOUT_SHOTS) await page.screenshot({ path: path.join(process.env.LAYOUT_SHOTS, "chat-tasks-folded.png") });
    expect(await auditLayout(page, "desktop/chat-tasks")).toEqual([]);
    // What else the agent has is one tap away
    await list.getByTestId("chat-tasks-others").click();
    for (const ref of ["ODK-302", "ODK-303", "ODK-304"]) await expect(list.getByTestId(`work-item-row-${ref}`)).toBeVisible();
    await page.waitForTimeout(300);
    if (process.env.LAYOUT_SHOTS) await page.screenshot({ path: path.join(process.env.LAYOUT_SHOTS, "chat-tasks-open.png") });
    expect(await auditLayout(page, "desktop/chat-tasks-open")).toEqual([]);
    // The agent's own chat has all it has open
    await page.getByTestId("message-agents-bot-1").click();
    await expect(page.getByTestId("precision-work-items-list")).toContainText("关联任务 (2)");
    await expect(page.getByTestId("work-item-row-ODK-302")).toBeVisible();
    await expect(page.getByTestId("chat-tasks-closed")).toBeVisible();
    await context.close();
  });

  // More agents than a row holds: four and a way to the rest, which then stay open
  for (const screen of [
    { name: "desktop", width: 1280, height: 800, touch: false },
    { name: "phone", width: 390, height: 844, touch: true },
  ]) {
    test(`Past four, the agents over the list fold and unfold, on ${screen.name}`, async ({ browser }) => {
      const context = await browser.newContext({
        viewport: { width: screen.width, height: screen.height },
        hasTouch: screen.touch,
        isMobile: screen.touch,
        locale: "zh-CN",
        deviceScaleFactor: 2,
      });
      const page = await context.newPage();
      await setupApiMocks(page);
      await hideFeedbackHint(page);
      const f = buildMockFixture();
      const extra = ["设计", "客服", "数据分析"].map((name, i) => ({
        ...f.bots[f.bots.length - 1],
        id: `bot-more-${i}`,
        name,
        terminal_id: null,
        structured_session_id: null,
        sessions: [],
      }));
      await page.route(/\/api\/(terminal-bots|bots|agent-sessions)$/, (route) =>
        route.fulfill({ json: [...f.bots, ...extra] }),
      );
      await page.goto(`${baseUrl}/?token=layout-guard`, { waitUntil: "networkidle" });
      const strip = page.getByTestId("message-agents");
      const faces = strip.locator('[data-testid^="message-agents-bot-"]');
      const shot = async (label: string) => {
        await page.waitForTimeout(350);
        if (process.env.LAYOUT_SHOTS) {
          await page.screenshot({ path: path.join(process.env.LAYOUT_SHOTS, `agents-many-${screen.name}-${label}.png`) });
        }
      };
      await expect(faces).toHaveCount(4);
      await expect(page.getByTestId("message-agents-action-new")).toHaveCount(0);
      await shot("folded");
      expect(await auditLayout(page, `${screen.name}/agents-folded`)).toEqual([]);
      await page.getByTestId("message-agents-toggle").click();
      await expect(faces).toHaveCount(f.bots.length + extra.length);
      await expect(page.getByTestId("message-agents-action-new")).toBeVisible();
      await shot("open");
      expect(await auditLayout(page, `${screen.name}/agents-open`)).toEqual([]);
      // Every picture is as wide as the next, and none leaves the column
      const box = (await strip.boundingBox())!;
      const tiles = await faces.evaluateAll((els) => els.map((el) => { const r = el.getBoundingClientRect(); return { w: Math.round(r.width), right: r.right }; }));
      expect(new Set(tiles.map((t) => t.w)).size).toBe(1);
      for (const t of tiles) expect(t.right).toBeLessThanOrEqual(box.x + box.width + 1);
      await page.getByTestId("message-agents-toggle").click();
      await expect(faces).toHaveCount(4);
      await context.close();
    });
  }
});
