import { test, expect, devices, type Page } from "@playwright/test";
import {
  getAuthHeaders,
  mobileOpenHostSheet,
  openApp,
  readTerminalBuffer,
  requestMachineControl,
  resetMachineState,
} from "./helpers";

// The 助理 page, desktop (slices A2 and A3 of docs/plans/2026-12-05-assistant-page-spec.md). A3 adds the detail rail,
// artifact cards and the 助理 entry that stays reachable when the workbench sidebar is hidden (second test). One worker Bot (the
// fake interactive `claude`) in its own Space. Opened from the rail, the Bot has a row; the thread takes
// the owner's line as an optimistic bubble 「排队中」 and the fake claude's terminal receives it
// (`FAKE-CLAUDE GOT:`). The dispatcher row shows its not-started state and starts on the first message.
// The fake claude writes no session file, so the transcript of the screenshots is mocked with a synthetic
// day (a long Chinese report, tool groups, edits, a hand-off line, an open ask), never real data.

const SHOTS = "e2e/artifacts/assistant-page";
const ACTIVE_SPACE_KEY = "offdesk:active-space";
const BOT_DIR = "/opt/offdesk";

async function cleanup(page: Page): Promise<void> {
  const headers = await getAuthHeaders(page);
  const bots = await page.request.get("/api/terminal-bots", { headers });
  if (bots.ok()) {
    for (const bot of (await bots.json()) as Array<{ id: string }>) {
      await page.request.delete(`/api/terminal-bots/${encodeURIComponent(bot.id)}`, { headers });
    }
  }
  const spaces = await page.request.get("/api/spaces", { headers });
  if (spaces.ok()) {
    for (const space of (await spaces.json()) as Array<{ id: string }>) {
      await page.request.delete(`/api/spaces/${encodeURIComponent(space.id)}`, { headers });
    }
  }
  await page.evaluate((key) => localStorage.removeItem(key), ACTIVE_SPACE_KEY);
}

interface ApiBot {
  id: string;
  name: string;
  is_manager?: boolean;
  agent_present?: boolean;
  terminal_id: string;
}

async function listBots(page: Page): Promise<ApiBot[]> {
  const res = await page.request.get("/api/terminal-bots", { headers: await getAuthHeaders(page) });
  return (await res.json()) as ApiBot[];
}

const squash = (s: string) => s.replace(/\s+/g, "");

/** A synthetic day: owner request, tool groups, edits, a long Chinese report, a hand-off line, a later reply. */
function syntheticTranscript(now: number, extra: Array<Record<string, unknown>> = []) {
  const at = (minutesAgo: number) => now - minutesAgo * 60_000;
  const report = [
    "## 本周发布检查：结论",
    "",
    "**可以发布。** 三项阻塞问题都已经处理完，剩下两项只是文案。",
    "",
    "### 已完成",
    "- 登录页在慢网络下不再闪烁（改了 `useSession` 的初始值）",
    "- 导出报表的编码问题已修复，中文列名不再乱码",
    "- 补了 4 条回归测试，全部通过",
    "",
    "### 还没做",
    "1. 设置页的英文文案需要产品确认",
    "2. 旧版本升级提示的图片尺寸偏大",
    "",
    "### 风险",
    "数据库迁移只加了一列，可以回滚。详细的测试输出我放在了文档里，需要时可以展开看。",
  ].join("\n");
  return [
    { id: "100:0", role: "user", text: "[Offdesk] 主人：帮我检查一下这周的发布准备情况，先给结论", at_ms: at(190) },
    { id: "200:0", role: "agent", text: "好的，我先把改动和测试过一遍。", at_ms: at(189) },
    { id: "300:0", role: "tool", text: "Read: /srv/app/src/session/useSession.ts", at_ms: at(188) },
    { id: "400:0", role: "tool", text: "Grep: useSession", at_ms: at(188) },
    { id: "500:0", role: "tool", text: "Bash: pnpm test --run session", at_ms: at(187) },
    { id: "600:0", role: "tool", text: "Edit: /srv/app/src/session/useSession.ts", at_ms: at(186) },
    { id: "700:0", role: "tool", text: "Edit: /srv/app/src/export/encode.ts", at_ms: at(185) },
    { id: "800:0", role: "agent", text: report, at_ms: at(184) },
    { id: "900:0", role: "user", text: "[Offdesk] @调度 移交给你 #3：升级提示的图片尺寸", at_ms: at(183) },
    { id: "1000:0", role: "tool", text: "Edit: /srv/app/src/export/encode.ts", at_ms: at(182) },
    { id: "1100:0", role: "tool", text: "Edit: /srv/app/src/export/encode.ts", at_ms: at(181) },
    { id: "1200:0", role: "user", text: "[Offdesk] 主人：设置页文案我确认过了，按英文原稿走", at_ms: at(40) },
    { id: "1300:0", role: "agent", text: "收到，我这就改。改完告诉你。", at_ms: at(39) },
    ...extra.map((m, i) => ({ at_ms: at(30 - i), ...m })),
  ];
}

async function mockTranscriptAndAsk(
  page: Page,
  bot: ApiBot,
  spaceId: string,
  extra: Array<Record<string, unknown>> = [],
): Promise<void> {
  const messages = syntheticTranscript(Date.now(), extra);
  await page.route("**/api/machines/*/terminals/*/transcript*", async (route) => {
    const url = new URL(route.request().url());
    const body = url.searchParams.get("after") ? { messages: [], found: true } : { messages, found: true };
    await route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify(body) });
  });
  await page.route("**/api/needs-you*", async (route) => {
    if (route.request().method() !== "GET") return route.fallback();
    await route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify([
        {
          id: "ask-synthetic-1",
          kind: "bot_ask",
          title: "要现在合并吗？",
          prompt: "要现在合并吗？测试都过了，只剩设置页文案没有最后确认。",
          options: [
            { id: "yes", label: "现在合并" },
            { id: "wait", label: "等文案确认" },
          ],
          recommended: "yes",
          allow_free_text: true,
          bot_id: bot.id,
          bot_name: bot.name,
          space_id: spaceId,
          waiting_since_ms: Date.now() - 120_000,
        },
      ]),
    });
  });
}

test.describe("assistant page: desktop", () => {
  test.use({ viewport: { width: 1280, height: 800 } });

  test.afterEach(async ({ page }) => {
    await cleanup(page).catch(() => {});
    await resetMachineState(page).catch(() => {});
  });

  test("rail entry, Bot thread, send, dispatcher start, themes", async ({ page }) => {
    test.setTimeout(300_000);
    await openApp(page);
    await cleanup(page);
    await resetMachineState(page);
    await requestMachineControl(page);
    const headers = await getAuthHeaders(page);

    const made = await page.request.post("/api/spaces", { headers, data: { name: "发布准备" } });
    expect(made.ok(), await made.text()).toBeTruthy();
    const space = (await made.json()) as { id: string };
    await page.evaluate(
      ([key, id]) => {
        localStorage.setItem(key, id);
        localStorage.setItem("offdesk:sessions-sidebar", "shown");
        localStorage.setItem("offdesk:page", "workbench");
        localStorage.setItem("offdesk:theme", "paper");
      },
      [ACTIVE_SPACE_KEY, space.id],
    );
    await page.reload();
    await page.getByTestId("team-header-menu").waitFor({ state: "visible", timeout: 20_000 });

    // a. A worker Bot, created the way the Team list does it.
    await page.getByTestId("team-header-menu").click();
    await page.getByTestId("team-new-bot").click();
    const create = page.getByTestId("bot-create-dialog");
    await expect(create).toBeVisible();
    await create.getByTestId("bot-create-name").fill("ann");
    await create.getByTestId("bot-create-role").fill("写发布说明和检查清单");
    await create.getByTestId("bot-create-cwd").fill(BOT_DIR);
    await create.getByTestId("bot-create-engine").selectOption("claude");
    await create.getByTestId("bot-create-submit").click();
    await expect(create).toBeHidden({ timeout: 30_000 });
    let ann: ApiBot | undefined;
    await expect
      .poll(
        async () => {
          ann = (await listBots(page)).find((b) => b.name === "ann");
          return ann?.agent_present ?? false;
        },
        { timeout: 30_000 },
      )
      .toBe(true);

    // b. 助理 from the title bar's page tabs; the workbench stays mounted underneath.
    await page.getByTestId("title-tab-assistant").click();
    const surface = page.getByTestId("assistant-surface");
    await expect(surface).toBeVisible();
    await expect(page.getByTestId("assistant-page")).toBeVisible();
    await expect(page.evaluate(() => localStorage.getItem("offdesk:page"))).resolves.toBe("assistant");
    const row = page.getByTestId("assistant-row-ann");
    await expect(row).toBeVisible();
    // The dispatcher is pinned first and, not started yet, invites the first task.
    const dispatcherRow = page.getByTestId("assistant-row-dispatcher");
    await expect(dispatcherRow).toBeVisible();
    await expect(dispatcherRow.getByTestId("assistant-row-preview")).toHaveText("跟我说第一件事，我来安排");
    const rowOrder = await page
      .getByTestId("assistant-list")
      .locator('[data-testid^="assistant-row-"]:not([data-testid="assistant-row-preview"])')
      .evaluateAll((els) => els.map((el) => el.getAttribute("data-testid")));
    expect(rowOrder[0]).toBe("assistant-row-dispatcher");

    // c. Open the Bot and say something: an optimistic bubble, then the terminal receives it.
    await row.click();
    await expect(page.getByTestId("assistant-thread-name")).toHaveText("ann");
    const input = page.getByTestId("assistant-input");
    await expect(input).toBeEnabled();
    await input.fill("hello there");
    await page.getByTestId("assistant-send").click();
    const bubble = page.getByTestId("assistant-owner-message").filter({ hasText: "hello there" });
    await expect(bubble).toBeVisible();
    await expect(bubble.getByTestId("assistant-queued")).toHaveText("排队中");
    await expect(input).toHaveValue("");
    await expect
      .poll(async () => squash(await readTerminalBuffer(page, ann!.terminal_id)), { timeout: 45_000 })
      .toContain(squash("FAKE-CLAUDE GOT:") + squash("[Offdesk] 主人：hello there"));

    // d. The dispatcher: its first message starts it (a manager appears in the Space).
    await dispatcherRow.click();
    await expect(page.getByTestId("assistant-thread-name")).toHaveText("调度");
    await expect(page.getByTestId("assistant-thread-status")).toHaveText("还没开始");
    await expect(page.getByTestId("assistant-empty")).toContainText("跟我说第一件事");
    await page.getByTestId("assistant-input").fill("帮我把本周的发布准备安排一下");
    await page.keyboard.press("Enter");
    await expect(
      page.getByTestId("assistant-owner-message").filter({ hasText: "帮我把本周的发布准备安排一下" }),
    ).toBeVisible();
    await expect
      .poll(
        async () => {
          const res = await page.request.get(`/api/spaces/${space.id}/dispatcher`, { headers });
          if (!res.ok()) return null;
          const body = (await res.json()) as { bot: ApiBot | null };
          return body.bot?.is_manager ? body.bot.name : null;
        },
        { timeout: 60_000 },
      )
      .not.toBeNull();
    // The dispatcher row now belongs to the real Bot; the Bot rows stay below it.
    await expect(page.getByTestId("assistant-row-dispatcher")).toBeVisible();

    // e. Title bar: 终端 goes back to the workbench, the Space stays; 助理 returns to the same page.
    await page.getByTestId("title-tab-workbench").click();
    await expect(surface).toHaveCount(0);
    await expect(page.getByTestId("team-header-menu")).toBeVisible();
    await page.getByTestId("title-tab-assistant").click();
    await expect(page.getByTestId("assistant-page")).toBeVisible();

    // f. Screenshots at 1280x800 with a realistic synthetic thread, Paper and Graphite.
    await mockTranscriptAndAsk(page, ann!, space.id);
    for (const theme of ["paper", "graphite"] as const) {
      await page.evaluate((id) => localStorage.setItem("offdesk:theme", id), theme);
      await page.reload();
      await expect(page.getByTestId("assistant-page")).toBeVisible({ timeout: 20_000 });
      await page.getByTestId("assistant-row-ann").click();
      await expect(page.getByTestId("assistant-thread-name")).toHaveText("ann");
      await expect(page.getByTestId("assistant-message").first()).toBeVisible();
      await expect(page.getByTestId("assistant-message").filter({ hasText: "可以发布" })).toBeVisible();
      await expect(page.getByTestId("assistant-time")).toHaveCount(1);
      await expect(page.getByTestId("assistant-ask")).toBeVisible();
      await expect(page.getByTestId("assistant-ask-option").first()).toBeVisible();
      // Folds read 「做了 5 步」 and 「改了 1 个文件」; expanding shows the activity rows.
      await expect(page.getByTestId("assistant-fold-toggle").first()).toHaveText("做了 5 步");
      await expect(page.getByTestId("assistant-fold-toggle").nth(1)).toHaveText("改了 1 个文件");
      // System line for the hand-off; the owner's lines stripped of the prefix.
      await expect(page.getByTestId("assistant-system-line").first()).toContainText("@调度 移交给你 #3");
      await expect(
        page.getByTestId("assistant-owner-message").filter({ hasText: "设置页文案我确认过了" }),
      ).toBeVisible();
      await expect(page.getByTestId("assistant-messages").getByText("[Offdesk] 主人：")).toHaveCount(0);
      await page.mouse.move(640, 700);
      await page.screenshot({ path: `${SHOTS}/thread-${theme}-1280x800.png` });
    }

    // The fold opens onto the existing activity rows.
    await page.getByTestId("assistant-fold-toggle").first().click();
    await expect(page.getByText("useSession.ts").first()).toBeVisible();
    await page.getByTestId("assistant-rail-toggle").click();
    await expect(page.getByTestId("assistant-rail")).toBeVisible();
    // Fold rows read in Chinese here (the workbench chat keeps its English wording).
    await expect(page.getByTestId("assistant-messages").getByText("读了", { exact: true }).first()).toBeVisible();
    await expect(page.getByTestId("assistant-messages").getByText("Read", { exact: true })).toHaveCount(0);
    await page.screenshot({ path: `${SHOTS}/thread-graphite-fold-rail-1280x800.png` });
  });

  test("a Bot's drafted SOUL and proposed rule show as cards in its thread", async ({ page }) => {
    test.setTimeout(240_000);
    await openApp(page);
    await cleanup(page);
    await resetMachineState(page);
    await requestMachineControl(page);
    const headers = await getAuthHeaders(page);
    const made = await page.request.post("/api/spaces", { headers, data: { name: "发布准备" } });
    expect(made.ok(), await made.text()).toBeTruthy();
    const space = (await made.json()) as { id: string };
    await page.evaluate(
      ([key, id]) => {
        localStorage.setItem(key, id);
        localStorage.setItem("offdesk:sessions-sidebar", "shown");
        localStorage.setItem("offdesk:page", "workbench");
        localStorage.setItem("offdesk:theme", "paper");
      },
      [ACTIVE_SPACE_KEY, space.id],
    );
    await page.reload();
    await page.getByTestId("team-header-menu").waitFor({ state: "visible", timeout: 20_000 });
    await page.getByTestId("team-header-menu").click();
    await page.getByTestId("team-new-bot").click();
    const create = page.getByTestId("bot-create-dialog");
    await create.getByTestId("bot-create-name").fill("ann");
    await create.getByTestId("bot-create-role").fill("写发布说明和检查清单");
    await create.getByTestId("bot-create-cwd").fill(BOT_DIR);
    await create.getByTestId("bot-create-engine").selectOption("claude");
    await create.getByTestId("bot-create-submit").click();
    await expect(create).toBeHidden({ timeout: 30_000 });
    let ann: ApiBot | undefined;
    await expect
      .poll(async () => ((ann = (await listBots(page)).find((b) => b.name === "ann")), ann?.agent_present ?? false), {
        timeout: 30_000,
      })
      .toBe(true);
    const asBot = { ...headers, "X-Offdesk-Terminal-Id": ann!.terminal_id };

    await page.getByTestId("title-tab-assistant").click();
    await page.getByTestId("assistant-row-ann").click();
    await expect(page.getByTestId("assistant-thread-name")).toHaveText("ann");

    // A long SOUL: collapsed with a toggle; 确认 accepts it and leaves a dim line.
    const soulText = Array.from({ length: 9 }, (_, i) => `第 ${i + 1} 行：我是 ann，负责写发布说明。`).join("\n");
    const soul = await page.request.post("/api/terminal-bots/me/soul/propose", { headers: asBot, data: { text: soulText } });
    expect(soul.ok(), await soul.text()).toBeTruthy();
    const card = page.getByTestId("assistant-proposal");
    await expect(card).toBeVisible({ timeout: 20_000 });
    await expect(card).toHaveAttribute("data-kind", "bot_soul");
    await expect(card.getByTestId("assistant-proposal-title")).toHaveText("ann 起草了自己的身份（SOUL）");
    await expect(card.getByTestId("assistant-proposal-text")).toContainText("第 1 行");
    await expect(card.getByTestId("assistant-proposal-toggle")).toHaveText("展开全文");
    await card.getByTestId("assistant-proposal-toggle").click();
    await expect(card.getByTestId("assistant-proposal-toggle")).toHaveText("收起");
    await expect(card.getByTestId("assistant-ask-skip")).toHaveCount(0);
    await expect(card.getByTestId("assistant-ask-free-text")).toHaveCount(0);
    await page.screenshot({ path: `${SHOTS}/proposal-soul-1280x800.png` });
    await card.getByTestId("assistant-proposal-option").filter({ hasText: "确认" }).click();
    await expect(page.getByTestId("assistant-proposal")).toHaveCount(0, { timeout: 15_000 });
    await expect(page.getByTestId("assistant-messages")).toContainText("你确认了它的 SOUL");
    await expect
      .poll(
        async () => {
          const res = await page.request.get(`/api/terminal-bots/${ann!.id}/dossier`, { headers });
          return res.ok() ? ((await res.json()) as { text: string }).text : "";
        },
        { timeout: 20_000 },
      )
      .toContain("第 9 行");

    // A rule: 不要 declines it and it never reaches the dossier.
    const ruleText = "每天八点写日报";
    const rule = await page.request.post("/api/terminal-bots/me/rules/propose", { headers: asBot, data: { text: ruleText } });
    expect(rule.ok(), await rule.text()).toBeTruthy();
    const ruleCard = page.getByTestId("assistant-proposal");
    await expect(ruleCard).toBeVisible({ timeout: 20_000 });
    await expect(ruleCard).toHaveAttribute("data-kind", "bot_rule");
    await expect(ruleCard.getByTestId("assistant-proposal-title")).toHaveText("ann 想加一条规矩");
    await expect(ruleCard.getByTestId("assistant-proposal-text")).toHaveText(ruleText);
    await expect(ruleCard.getByTestId("assistant-proposal-toggle")).toHaveCount(0);
    await ruleCard.getByTestId("assistant-proposal-option").filter({ hasText: "不要" }).click();
    await expect(page.getByTestId("assistant-proposal")).toHaveCount(0, { timeout: 15_000 });
    await expect(page.getByTestId("assistant-messages")).toContainText("你没采用这条规矩");
    const dossier = await page.request.get(`/api/terminal-bots/${ann!.id}/dossier`, { headers });
    expect(((await dossier.json()) as { text: string }).text).not.toContain(ruleText);
  });

  test("detail rail, artifact cards, 查看终端, entry with the sidebar hidden", async ({ page }) => {
    test.setTimeout(300_000);
    await openApp(page);
    await cleanup(page);
    await resetMachineState(page);
    await requestMachineControl(page);
    const headers = await getAuthHeaders(page);

    const made = await page.request.post("/api/spaces", { headers, data: { name: "发布准备" } });
    expect(made.ok(), await made.text()).toBeTruthy();
    const space = (await made.json()) as { id: string };
    await page.evaluate(
      ([key, id]) => {
        localStorage.setItem(key, id);
        localStorage.setItem("offdesk:sessions-sidebar", "shown");
        localStorage.setItem("offdesk:page", "workbench");
        localStorage.setItem("offdesk:theme", "paper");
        localStorage.setItem("offdesk:assistant-rail", "open");
      },
      [ACTIVE_SPACE_KEY, space.id],
    );
    await page.reload();
    await page.getByTestId("team-header-menu").waitFor({ state: "visible", timeout: 20_000 });

    // a. A worker Bot, as in the first test.
    await page.getByTestId("team-header-menu").click();
    await page.getByTestId("team-new-bot").click();
    const create = page.getByTestId("bot-create-dialog");
    await expect(create).toBeVisible();
    await create.getByTestId("bot-create-name").fill("ann");
    await create.getByTestId("bot-create-role").fill("写发布说明和检查清单");
    await create.getByTestId("bot-create-cwd").fill(BOT_DIR);
    await create.getByTestId("bot-create-engine").selectOption("claude");
    await create.getByTestId("bot-create-submit").click();
    await expect(create).toBeHidden({ timeout: 30_000 });
    let ann: ApiBot | undefined;
    await expect
      .poll(
        async () => {
          ann = (await listBots(page)).find((b) => b.name === "ann");
          return ann?.agent_present ?? false;
        },
        { timeout: 30_000 },
      )
      .toBe(true);
    const asAnn = { ...headers, "X-Offdesk-Terminal-Id": ann!.terminal_id };

    // b. Seed what the rail shows: an open item, a finished one (a journal line), a routine, a draft.
    const open = await page.request.post("/api/work-items", {
      headers: asAnn,
      data: { title: "写发布说明", done_means: "产品确认", status: "working" },
    });
    expect(open.ok(), await open.text()).toBeTruthy();
    const openItem = (await open.json()) as { id: string; number: number };
    const finished = await page.request.post("/api/work-items", {
      headers: asAnn,
      data: { title: "整理检查清单", done_means: "清单归档", status: "working" },
    });
    expect(finished.ok(), await finished.text()).toBeTruthy();
    const finishedItem = (await finished.json()) as { id: string };
    const closed = await page.request.patch(`/api/work-items/${encodeURIComponent(finishedItem.id)}`, {
      headers: asAnn,
      data: { status: "done", note: "清单已经归档" },
    });
    expect(closed.ok(), await closed.text()).toBeTruthy();
    const routine = await page.request.post(`/api/terminal-bots/${encodeURIComponent(ann!.id)}/routines`, {
      headers,
      data: {
        name: "每日发布检查",
        kind: "remind",
        schedule_kind: "daily",
        at: "09:00",
        weekdays: [0, 1, 2, 3, 4],
        prompt: "看一眼发布检查清单",
        utc_offset_minutes: 480,
      },
    });
    expect(routine.ok(), await routine.text()).toBeTruthy();
    const routineRow = (await routine.json()) as { id: string };
    const draftRes = await page.request.post("/api/drafts", {
      headers,
      data: {
        title: "发布检查报告",
        project_group: "release",
        content: "# 发布检查报告\n\n结论：**可以发布**。\n\n- 三项阻塞问题已处理\n- 两项文案待确认\n",
      },
    });
    expect(draftRes.ok(), await draftRes.text()).toBeTruthy();
    const draft = (await draftRes.json()) as { id: string };
    const shortId = draft.id.slice(0, 8);

    // c. The thread mentions the draft (as `offdesk draft write` prints it) and a fetched file.
    await mockTranscriptAndAsk(page, ann!, space.id, [
      { id: "1400:0", role: "tool", text: 'Bash: offdesk draft write --title "发布检查报告" < report.md' },
      {
        id: "1500:0",
        role: "agent",
        text: `发布检查报告写好了，结论：可以发布。\n\nsaved draft ${shortId} [release] "发布检查报告"`,
      },
      {
        id: "1600:0",
        role: "agent",
        text: "导出的文件在这里：\n\n⬇ report.pdf (2.1 MB)  /opt/offdesk/report.pdf",
      },
    ]);
    await page.evaluate(() => localStorage.setItem("offdesk:page", "assistant"));
    await page.reload();
    await expect(page.getByTestId("assistant-page")).toBeVisible({ timeout: 20_000 });
    await page.getByTestId("assistant-row-ann").click();
    await expect(page.getByTestId("assistant-thread-name")).toHaveText("ann");

    // d. Cards in the thread: the draft (文档) and the file (文件 · 2.1 MB), 64px each.
    const cards = page.getByTestId("assistant-artifact-card");
    await expect(cards).toHaveCount(2);
    const draftCard = cards.filter({ hasText: "发布检查报告" });
    await expect(draftCard).toContainText("文档");
    expect((await draftCard.boundingBox())?.height).toBe(64);
    const fileCard = cards.filter({ hasText: "report.pdf" });
    await expect(fileCard).toContainText("文件 · 2.1 MB");
    // The card replaces the raw CLI line; the words around it stay.
    const messages = page.getByTestId("assistant-messages");
    await expect(messages.getByText("saved draft")).toHaveCount(0);
    await expect(messages.getByText("⬇")).toHaveCount(0);
    await expect(messages.getByText("发布检查报告写好了，结论：可以发布。")).toBeVisible();
    await expect(messages.getByText("导出的文件在这里：")).toBeVisible();

    // e. Rail sections, in order, each filled from the hub.
    const rail = page.getByTestId("assistant-rail");
    await expect(rail).toBeVisible();
    await expect(rail.getByTestId("assistant-rail-head")).toContainText("ann");
    await expect(rail.getByTestId("assistant-rail-head")).toContainText("写发布说明和检查清单");
    const sectionOrder = await rail
      .locator('section[data-testid^="assistant-rail-"]')
      .evaluateAll((els) => els.map((el) => el.getAttribute("data-testid")));
    expect(sectionOrder).toEqual([
      "assistant-rail-head",
      "assistant-rail-items",
      "assistant-rail-library",
      "assistant-rail-routines",
      "assistant-rail-computer",
    ]);
    const items = rail.getByTestId("assistant-rail-items");
    await expect(items.getByTestId("assistant-rail-item")).toHaveCount(1);
    await expect(items.getByTestId("assistant-rail-item")).toContainText(`#${openItem.number}`);
    await expect(items.getByTestId("assistant-rail-item")).toContainText("写发布说明");
    await expect(items.getByTestId("assistant-rail-item")).toContainText("在做");
    await expect(items.getByTestId("assistant-rail-journal")).toContainText("整理检查清单");
    const library = rail.getByTestId("assistant-rail-library");
    await expect(library.getByTestId("assistant-rail-artifact")).toHaveCount(2);
    await expect(library.getByTestId("assistant-rail-artifact").first()).toContainText("report.pdf");
    const routines = rail.getByTestId("assistant-rail-routines");
    await expect(routines.getByTestId("assistant-rail-routine")).toContainText("每日发布检查");
    await expect(routines.getByTestId("assistant-rail-routine")).toContainText("每天 09:00（周一至周五）");
    const computer = rail.getByTestId("assistant-rail-computer");
    await expect(computer.getByTestId("assistant-rail-machine-state")).toHaveText("在线");
    await expect(computer.getByTestId("assistant-rail-machine-meta")).toContainText(BOT_DIR);
    await expect(computer.getByTestId("assistant-rail-machine-meta")).toContainText("claude");
    // Paths and the engine live only in this section.
    await expect(page.getByTestId("assistant-thread-header")).not.toContainText(BOT_DIR);

    // f. The routine toggles off from the rail and the hub agrees.
    const toggle = routines.getByTestId("assistant-rail-routine-toggle");
    await expect(toggle).toHaveAttribute("aria-checked", "true");
    await toggle.click();
    await expect(toggle).toHaveAttribute("aria-checked", "false");
    await expect
      .poll(
        async () => {
          const res = await page.request.get(`/api/terminal-bots/${encodeURIComponent(ann!.id)}/routines`, { headers });
          return ((await res.json()) as Array<{ id: string; enabled: boolean }>).find((r) => r.id === routineRow.id)?.enabled;
        },
        { timeout: 15_000 },
      )
      .toBe(false);
    await toggle.click();
    await expect(toggle).toHaveAttribute("aria-checked", "true");

    // g. Screenshots at 1280x800 with the rail open, Paper and Graphite.
    for (const theme of ["paper", "graphite"] as const) {
      await page.evaluate((id) => localStorage.setItem("offdesk:theme", id), theme);
      await page.reload();
      await expect(page.getByTestId("assistant-page")).toBeVisible({ timeout: 20_000 });
      await page.getByTestId("assistant-row-ann").click();
      await expect(page.getByTestId("assistant-rail-routine")).toContainText("每日发布检查");
      await expect(page.getByTestId("assistant-rail-item")).toBeVisible();
      await expect(page.getByTestId("assistant-artifact-card")).toHaveCount(2);
      await page.mouse.move(640, 760);
      await page.screenshot({ path: `${SHOTS}/rail-${theme}-1280x800.png` });
    }

    // h. A card opens the existing draft preview; so does the rail's 资料库 row.
    await draftCard.click();
    const modal = page.getByTestId("assistant-artifact-modal");
    await expect(modal).toBeVisible();
    await expect(modal.getByTestId("assistant-artifact-draft")).toContainText("可以发布");
    await expect(modal.getByTestId("assistant-artifact-draft")).toContainText("三项阻塞问题已处理");
    await page.keyboard.press("Escape");
    await expect(modal).toHaveCount(0);
    await rail.getByTestId("assistant-rail-artifact").filter({ hasText: "发布检查报告" }).click();
    await expect(modal.getByTestId("assistant-artifact-draft")).toContainText("可以发布");
    await modal.getByTestId("assistant-artifact-close").click();
    await expect(modal).toHaveCount(0);

    // i. 档案 and 手上的事 「全部」 open the dossier and the ledger above the page; the empty routine row
    //    opens the dossier on its 定时任务 tab (checked below with a fresh Bot-less state is not needed:
    //    the Bot has a routine, so use 档案 -> the tab bar shows the SOUL tab first).
    await rail.getByTestId("assistant-rail-dossier").click();
    await expect(page.getByTestId("dossier-tab-routines")).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(page.getByTestId("dossier-tab-routines")).toHaveCount(0);
    await rail.getByTestId("assistant-rail-ledger").click();
    await expect(page.getByTestId("ledger-backdrop")).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(page.getByTestId("ledger-backdrop")).toHaveCount(0);

    // j. 查看终端: the workbench, on this Bot's terminal.
    await rail.getByTestId("assistant-rail-terminal").click();
    await expect(page.getByTestId("assistant-surface")).toHaveCount(0);
    await expect(page.evaluate(() => localStorage.getItem("offdesk:page"))).resolves.toBe("workbench");
    await expect(page.getByTestId(`sessions-row-${ann!.terminal_id}`)).toHaveAttribute("data-current", "true");

    // k. With the sidebar hidden there is no rail: the title bar's 助理 tab still gets there and back.
    await page.evaluate(() => localStorage.setItem("offdesk:sessions-sidebar", "hidden"));
    await page.reload();
    await expect(page.getByTestId("tab-bar")).toBeVisible({ timeout: 20_000 });
    await expect(page.getByTestId("sessions-sidebar")).toHaveCount(0);
    const entry = page.getByTestId("title-tab-assistant");
    await expect(entry).toBeVisible();
    await entry.click();
    await expect(page.getByTestId("assistant-page")).toBeVisible();
    await page.getByTestId("assistant-to-workbench").click();
    await expect(page.getByTestId("assistant-surface")).toHaveCount(0);
    await expect(page.getByTestId("title-tab-assistant")).toBeVisible();
  });
});

const { defaultBrowserType: _ignoredBrowser, ...iphone } = devices["iPhone 14"];

test.describe("assistant page: working Bot", () => {
  test.use({ viewport: { width: 1280, height: 800 } });

  // An agy Bot working on a hand-off: the thread shows the hand-off line, its plan and the current step,
  // not the previous turn's reply as progress. Transcript and run status are mocked (no real agent).
  test("a working Bot's hand-off, plan and current step", async ({ page }) => {
    test.setTimeout(300_000);
    await openApp(page);
    await cleanup(page);
    await resetMachineState(page);
    await requestMachineControl(page);
    const headers = await getAuthHeaders(page);
    const made = await page.request.post("/api/spaces", { headers, data: { name: "建站" } });
    expect(made.ok(), await made.text()).toBeTruthy();
    const space = (await made.json()) as { id: string };
    await page.evaluate(
      ([key, id]) => {
        localStorage.setItem(key, id);
        localStorage.setItem("offdesk:sessions-sidebar", "shown");
        localStorage.setItem("offdesk:page", "workbench");
        localStorage.setItem("offdesk:theme", "graphite");
      },
      [ACTIVE_SPACE_KEY, space.id],
    );
    await page.reload();
    await page.getByTestId("team-header-menu").waitFor({ state: "visible", timeout: 20_000 });
    await page.getByTestId("team-header-menu").click();
    await page.getByTestId("team-new-bot").click();
    const create = page.getByTestId("bot-create-dialog");
    await create.getByTestId("bot-create-name").fill("intake");
    await create.getByTestId("bot-create-role").fill("新站调研");
    await create.getByTestId("bot-create-cwd").fill(BOT_DIR);
    await create.getByTestId("bot-create-engine").selectOption("claude");
    await create.getByTestId("bot-create-submit").click();
    await expect(create).toBeHidden({ timeout: 30_000 });
    await expect
      .poll(async () => (await listBots(page)).find((b) => b.name === "intake")?.agent_present ?? false, { timeout: 30_000 })
      .toBe(true);

    const now = Date.now();
    const plan = (done: number) =>
      ["读行业资料", "观察店铺", "跑 GEO 查询", "拆同行", "站点结构草稿", "写问卷", "生成 docx 并核验", "提交复核"].map((title, i) => ({
        title,
        status: i < done ? "completed" : i === done ? "in_progress" : "pending",
      }));
    const messages = [
      { id: "1:0", role: "user", text: "[Offdesk] 你是 Bot「intake」。运行 offdesk dossier 读取你的档案（v3）", at_ms: now - 600_000 },
      { id: "2:0", role: "tool", text: "run_command: offdesk dossier", tool_name: "run_command", at_ms: now - 599_000 },
      { id: "3:0", role: "agent", text: "已读取最新档案（v3），当前无待办，随时待命接单。", at_ms: now - 598_000 },
      { id: "4:0", role: "user", text: "[Offdesk] @调度 移交给你 #2：新客户立项前调研与问卷", at_ms: now - 300_000 },
      { id: "5:0", role: "tool", text: "update_steps", tool_name: "update_steps", plan: plan(0), at_ms: now - 299_000 },
      { id: "6:0", role: "tool", text: "read_file: packs/industries/streetwear/SKILL.md", tool_name: "read_file", at_ms: now - 298_000 },
      { id: "7:0", role: "tool", text: "run_command: ./bin/site --help", tool_name: "run_command", at_ms: now - 297_000 },
      { id: "8:0", role: "tool", text: "update_steps", tool_name: "update_steps", plan: plan(1), at_ms: now - 200_000 },
      { id: "9:0", role: "tool", text: "run_command: ./bin/site intel --site demo", tool_name: "run_command", at_ms: now - 100_000 },
    ];
    await page.route("**/api/machines/*/terminals/*/transcript*", async (route) => {
      const url = new URL(route.request().url());
      const body = url.searchParams.get("after") ? { messages: [], found: true } : { messages, found: true };
      await route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify(body) });
    });
    await page.route("**/api/terminal-bots", async (route) => {
      if (route.request().method() !== "GET") return route.fallback();
      const res = await route.fetch();
      const bots = (await res.json()) as Array<Record<string, unknown>>;
      for (const b of bots) {
        if (b.name === "intake") Object.assign(b, { run_reporting: true, run_status: "working" });
      }
      await route.fulfill({ response: res, body: JSON.stringify(bots) });
    });

    await page.getByTestId("title-tab-assistant").click();
    await page.getByTestId("assistant-row-intake").click();
    const surface = page.getByTestId("assistant-surface");
    await expect(surface.getByText("移交给你 #2", { exact: false })).toBeVisible({ timeout: 20_000 });
    const card = surface.getByTestId("assistant-plan");
    await expect(card).toBeVisible();
    await expect(card).toContainText("1/8");
    await expect(card).toContainText("观察店铺");
    await expect(surface.getByTestId("assistant-progress")).toContainText("观察店铺");
    // The previous turn's reply is prose, not live progress.
    await expect(surface.getByTestId("assistant-progress")).not.toContainText("待命");
    await page.screenshot({ path: `${SHOTS}/working-plan-1280x800.png` });
  });
});

test.describe("assistant page: phone", () => {
  test.use({ ...iphone, viewport: { width: 390, height: 844 } });

  test.afterEach(async ({ page }) => {
    await cleanup(page).catch(() => {});
    await resetMachineState(page).catch(() => {});
  });

  test("list, thread, detail sheet, back; Paper and Graphite screenshots", async ({ page }) => {
    test.setTimeout(300_000);
    await openApp(page);
    await cleanup(page);
    await resetMachineState(page);
    await requestMachineControl(page);
    const headers = await getAuthHeaders(page);

    const made = await page.request.post("/api/spaces", { headers, data: { name: "发布准备" } });
    expect(made.ok(), await made.text()).toBeTruthy();
    const space = (await made.json()) as { id: string };
    await page.evaluate(
      ([key, id]) => {
        localStorage.setItem(key, id);
        localStorage.setItem("offdesk:page", "workbench");
        localStorage.setItem("offdesk:theme", "paper");
      },
      [ACTIVE_SPACE_KEY, space.id],
    );
    await page.reload();
    await page.getByTestId("mobile-workbench").waitFor({ state: "visible", timeout: 20_000 });

    // a. A worker Bot, created from the 助理 list (opened by the title-bar 助理 button).
    await page.getByTestId("mobile-title-bar-assistant").click();
    await expect(page.getByTestId("assistant-page")).toBeVisible();
    await page.getByTestId("assistant-new-bot").click();
    const create = page.getByTestId("bot-create-dialog");
    await expect(create).toBeVisible();
    await create.getByTestId("bot-create-name").fill("ann");
    await create.getByTestId("bot-create-role").fill("写发布说明和检查清单");
    await create.getByTestId("bot-create-cwd").fill(BOT_DIR);
    await create.getByTestId("bot-create-engine").selectOption("claude");
    await create.getByTestId("bot-create-submit").click();
    await expect(create).toBeHidden({ timeout: 30_000 });
    let ann: ApiBot | undefined;
    await expect
      .poll(
        async () => {
          ann = (await listBots(page)).find((b) => b.name === "ann");
          return ann?.agent_present ?? false;
        },
        { timeout: 30_000 },
      )
      .toBe(true);
    const asAnn = { ...headers, "X-Offdesk-Terminal-Id": ann!.terminal_id };
    const open = await page.request.post("/api/work-items", {
      headers: asAnn,
      data: { title: "写发布说明", done_means: "产品确认", status: "working" },
    });
    expect(open.ok(), await open.text()).toBeTruthy();
    // A real open ask, so the hub marks ann 等你 (the mocked needs-you below only restyles its text).
    const asked = await page.request.post("/api/bot-asks", {
      headers: asAnn,
      data: { question: "要现在合并吗？", options: ["现在合并", "等文案确认"], item: String((await open.json()).number) },
    });
    expect(asked.ok(), await asked.text()).toBeTruthy();
    const routine = await page.request.post(`/api/terminal-bots/${encodeURIComponent(ann!.id)}/routines`, {
      headers,
      data: {
        name: "每日发布检查",
        kind: "remind",
        schedule_kind: "daily",
        at: "09:00",
        weekdays: [0, 1, 2, 3, 4],
        prompt: "看一眼发布检查清单",
        utc_offset_minutes: 480,
      },
    });
    expect(routine.ok(), await routine.text()).toBeTruthy();
    await mockTranscriptAndAsk(page, ann!, space.id, [
      {
        id: "1600:0",
        role: "agent",
        text: "导出的文件在这里：\n\n⬇ report.pdf (2.1 MB)  /opt/offdesk/report.pdf",
      },
    ]);

    // b. The device sits on the workbench with ANOTHER Space active. The title bar still shows 助理,
    // badged for ann's open ask, and it opens the list on 全部 Space with ann under its Space.
    const other = await page.request.post("/api/spaces", { headers, data: { name: "杂项" } });
    expect(other.ok(), await other.text()).toBeTruthy();
    const otherSpace = (await other.json()) as { id: string };
    await page.evaluate(
      ([key, id]) => {
        localStorage.setItem(key, id);
        localStorage.setItem("offdesk:page", "workbench");
      },
      [ACTIVE_SPACE_KEY, otherSpace.id],
    );
    await page.reload();
    await page.getByTestId("mobile-workbench").waitFor({ state: "visible", timeout: 20_000 });
    for (const width of [390, 360]) {
      await page.setViewportSize({ width, height: 844 });
      const button = page.getByTestId("mobile-title-bar-assistant");
      await expect(button).toBeVisible({ timeout: 20_000 });
      await expect(page.getByTestId("mobile-title-bar-assistant-badge")).toHaveText("1", { timeout: 20_000 });
      // The terminal label keeps room beside the buttons, and the bar does not overflow.
      const bar = page.getByTestId("mobile-title-bar");
      expect(await bar.evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true);
      expect((await page.getByTestId("mobile-title-bar-label").boundingBox())!.width).toBeGreaterThanOrEqual(80);
      const first = await bar.locator("button").first().getAttribute("data-testid");
      expect(first).toBe("mobile-title-bar-label");
      expect((await button.boundingBox())!.x).toBeLessThan((await page.getByTestId("mobile-title-bar-todos").boundingBox())!.x);
      await bar.screenshot({ path: `${SHOTS}/phone-titlebar-${width}.png` });
    }
    await page.setViewportSize({ width: 390, height: 844 });
    // The host sheet keeps both rows: 助理 and the Team panel's 「Bots」.
    await mobileOpenHostSheet(page);
    await expect(page.getByTestId("mobile-menu-assistant")).toBeVisible();
    await expect(page.getByTestId("mobile-menu-bot-chat")).toContainText("Bots");
    await page.screenshot({ path: `${SHOTS}/phone-hostsheet-390.png` });
    await page.keyboard.press("Escape");
    await expect(page.getByTestId("mobile-menu-bot-chat")).toBeHidden();
    await page.getByTestId("mobile-title-bar-assistant").click();
    const root = page.getByTestId("assistant-page");
    await expect(root).toBeVisible({ timeout: 20_000 });
    await expect(root).toHaveAttribute("data-view", "list");
    await expect(page.getByTestId("assistant-space-switcher")).toContainText("全部 Space");
    const section = page.getByTestId(`assistant-section-${space.id}`);
    await expect(section.getByTestId("assistant-section-head")).toContainText("发布准备");
    const annRow = section.getByTestId("assistant-row-ann");
    await expect(annRow).toBeVisible();
    expect((await annRow.boundingBox())?.height).toBe(72);
    // The scope is local: the app's active Space did not move.
    expect(await page.evaluate((key) => localStorage.getItem(key), ACTIVE_SPACE_KEY)).toBe(otherSpace.id);
    await annRow.click();
    await expect(root).toHaveAttribute("data-view", "thread");
    await expect(page.getByTestId("assistant-thread-name")).toHaveText("ann");
    await page.getByTestId("assistant-back").click();
    await expect(root).toHaveAttribute("data-view", "list");
    // The Space menu offers 全部 Space on top; one Space shows only its own Bots.
    await page.getByTestId("assistant-space-switcher").click();
    await expect(page.getByTestId("assistant-space-all")).toHaveAttribute("aria-checked", "true");
    await page.getByTestId("assistant-space-menu").getByText("杂项", { exact: true }).click();
    await expect(page.getByTestId("assistant-row-ann")).toHaveCount(0);
    await page.getByTestId("assistant-space-switcher").click();
    await page.getByTestId("assistant-space-all").click();
    await expect(page.getByTestId("assistant-row-ann")).toBeVisible();
    // Reopen the page: 全部 again, as on every open.
    await page.evaluate(() => localStorage.setItem("offdesk:page", "assistant"));
    await page.reload();
    await expect(root).toBeVisible({ timeout: 20_000 });
    await expect(page.getByTestId("assistant-space-switcher")).toContainText("全部 Space");
    await expect(annRow).toHaveAttribute("data-mark", "waiting", { timeout: 20_000 });
    expect(await root.evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true);

    // c. Screenshots, both themes: the list, the thread, the detail sheet.
    for (const theme of ["paper", "graphite"] as const) {
      await page.evaluate((id) => localStorage.setItem("offdesk:theme", id), theme);
      await page.reload();
      await expect(root).toHaveAttribute("data-view", "list", { timeout: 20_000 });
      await expect(page.getByTestId("assistant-row-ann")).toHaveAttribute("data-mark", "waiting", { timeout: 20_000 });
      await page.screenshot({ path: `${SHOTS}/phone-list-${theme}-390x844.png` });

      await page.getByTestId("assistant-row-ann").click();
      await expect(root).toHaveAttribute("data-view", "thread");
      await expect(page.getByTestId("assistant-thread-name")).toHaveText("ann");
      await expect(page.getByTestId("assistant-message").filter({ hasText: "可以发布" })).toBeVisible();
      await expect(page.getByTestId("assistant-ask")).toBeVisible();
      for (const option of await page.getByTestId("assistant-ask-option").all()) {
        expect((await option.boundingBox())!.height).toBeGreaterThanOrEqual(44);
      }
      expect(await page.getByTestId("assistant-input").evaluate((el) => getComputedStyle(el).fontSize)).toBe("16px");
      expect((await page.getByTestId("assistant-send").boundingBox())!.height).toBeGreaterThanOrEqual(44);
      expect(await root.evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true);
      await page.screenshot({ path: `${SHOTS}/phone-thread-${theme}-390x844.png` });

      await page.getByTestId("assistant-rail-toggle").click();
      const rail = page.getByTestId("assistant-rail");
      await expect(rail).toBeVisible();
      await expect(rail.getByTestId("assistant-rail-routine")).toContainText("每日发布检查");
      await page.screenshot({ path: `${SHOTS}/phone-sheet-${theme}-390x844.png` });
      // The scrim closes the sheet; back returns to the list.
      await page.getByTestId("assistant-rail-scrim").click({ position: { x: 195, y: 40 } });
      await expect(rail).toHaveCount(0);
      await page.getByTestId("assistant-back").click();
      await expect(root).toHaveAttribute("data-view", "list");
    }
  });
});
