import { test, expect, type Page } from "@playwright/test";
import {
  getAuthHeaders,
  openApp,
  readTerminalBuffer,
  requestMachineControl,
  resetMachineState,
} from "./helpers";

// The 助理 page, desktop (slice A2 of docs/plans/2026-12-05-assistant-page-spec.md). One worker Bot (the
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
function syntheticTranscript(now: number) {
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
  ];
}

async function mockTranscriptAndAsk(page: Page, bot: ApiBot, spaceId: string): Promise<void> {
  const messages = syntheticTranscript(Date.now());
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
    await page.getByTestId("status-bot-chat").waitFor({ state: "visible", timeout: 20_000 });

    // a. A worker Bot, created the way the Team list does it.
    await page.getByTestId("status-bot-chat").click();
    const list = page.getByTestId("team-list");
    await expect(list).toBeVisible();
    await list.getByTestId("team-new-bot").click();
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

    // b. 助理 from the rail; the workbench stays mounted underneath.
    await page.getByTestId("rail-page-assistant").click();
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

    // e. Rail: 终端 goes back to the workbench, the Space stays; 助理 returns to the same page.
    await surface.getByTestId("rail-page-workbench").click();
    await expect(surface).toHaveCount(0);
    await expect(page.getByTestId("status-bot-chat")).toBeVisible();
    await page.getByTestId("rail-page-assistant").click();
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
    await page.screenshot({ path: `${SHOTS}/thread-graphite-fold-rail-1280x800.png` });
  });
});
