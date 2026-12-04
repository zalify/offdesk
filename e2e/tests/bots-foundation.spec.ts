import { test, expect, type Page } from "@playwright/test";
import {
  createTerminalViaApi,
  expandTerminalById,
  getAuthHeaders,
  openApp,
  requestMachineControl,
  resetMachineState,
} from "./helpers";

// Bots unify (docs/plans/2026-12-04-bots-unify-panel-plan.md), desktop: there is one kind of Bot, a
// long-lived terminal with a name. The status-line 「Bots」 button opens the Team list for the
// workbench's Space; an empty Space offers 「新建经理」; the create dialog starts a real agent
// terminal (the fake interactive `claude`, e2e/fake-claude-tui.py) and adopts it; clicking a row
// focuses that terminal's tab in chat view; an `offdesk ask` from that terminal shows as a red badge.

const SHOTS = "e2e/artifacts/bots-foundation";
const ACTIVE_SPACE_KEY = "offdesk:active-space";
const SPACE_NAME = "E2E 项目";
const BOT_DIR = "/opt/offdesk";

async function cleanup(page: Page): Promise<void> {
  const headers = await getAuthHeaders(page);
  const items = await page.request.get("/api/work-items?include_closed=false", { headers });
  if (items.ok()) {
    for (const item of (await items.json()) as Array<{ id: string; status: string }>) {
      if (item.status === "done" || item.status === "canceled") continue;
      await page.request.patch(`/api/work-items/${encodeURIComponent(item.id)}`, {
        headers,
        data: { status: "canceled", note: "e2e cleanup" },
      });
    }
  }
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

test.describe("bots unify: team list and create dialog", () => {
  test.use({ viewport: { width: 1280, height: 800 } });

  test.afterEach(async ({ page }) => {
    await cleanup(page).catch(() => {});
    await resetMachineState(page).catch(() => {});
  });

  test("empty Space -> new manager -> pinned row -> chat view -> ask badge", async ({ page }) => {
    await openApp(page);
    await cleanup(page);
    await resetMachineState(page);
    await requestMachineControl(page);
    const headers = await getAuthHeaders(page);

    // A Space with no directory yet, made the workbench's active Space.
    const made = await page.request.post("/api/spaces", { headers, data: { name: SPACE_NAME } });
    expect(made.ok(), await made.text()).toBeTruthy();
    const space = (await made.json()) as { id: string };
    await page.evaluate(([key, id]) => localStorage.setItem(key, id), [ACTIVE_SPACE_KEY, space.id]);
    await page.reload();
    await page.getByTestId("status-bot-chat").waitFor({ state: "visible", timeout: 20_000 });
    await expect(page.getByTestId("status-bot-chat")).toHaveText("Bots");

    // The legacy headless panel is gone: the button opens the Team list, scoped to this Space.
    await page.getByTestId("status-bot-chat").click();
    const list = page.getByTestId("team-list");
    await expect(list).toBeVisible();
    await expect(page.getByTestId("bot-chat-workspace")).toHaveCount(0);
    await expect(list.getByTestId("team-list-title")).toHaveText(`${SPACE_NAME} · Bots`);
    await expect(list.getByTestId("team-empty")).toBeVisible();
    await expect(list.getByTestId("team-new-bot")).toBeVisible();

    // New manager: the name defaults to 「经理」, the engine is a real installed agent.
    await list.getByTestId("team-new-manager").click();
    const dialog = page.getByTestId("bot-create-dialog");
    await expect(dialog).toBeVisible();
    await expect(dialog.getByTestId("bot-create-name")).toHaveValue("经理");
    await expect(dialog.getByTestId("bot-create-submit")).toBeDisabled(); // directory is required
    await dialog.getByTestId("bot-create-role").fill("统筹这个项目");
    await dialog.getByTestId("bot-create-cwd").fill(BOT_DIR);
    await dialog.getByTestId("bot-create-engine").selectOption("claude");
    await page.screenshot({ path: `${SHOTS}/create-dialog.png` });
    await dialog.getByTestId("bot-create-submit").click();
    await expect(dialog).toBeHidden({ timeout: 30_000 });
    // The new terminal really runs the agent: the node sees `claude` in its foreground and
    // the run leaves 「启动中」 (its status is never guessed from the launch alone).
    await expect
      .poll(
        async () => {
          const res = await page.request.get("/api/terminal-bots", { headers });
          const bots = (await res.json()) as Array<{ is_manager?: boolean; agent_present?: boolean }>;
          return bots.find((b) => b.is_manager)?.agent_present ?? false;
        },
        { timeout: 30_000 },
      )
      .toBe(true);

    // The Space remembered the directory it was created with.
    const spaces = await page.request.get("/api/spaces", { headers });
    const saved = ((await spaces.json()) as Array<{ id: string; default_cwd?: string | null }>).find(
      (s) => s.id === space.id,
    );
    expect(saved?.default_cwd).toBe(BOT_DIR);

    // A second Bot through the same dialog (the directory is now prefilled).
    await page.getByTestId("status-bot-chat").click();
    await page.getByTestId("team-new-bot").click();
    await page.getByTestId("bot-create-name").fill("Worker");
    await page.getByTestId("bot-create-role").fill("写代码");
    await expect(page.getByTestId("bot-create-cwd")).toHaveValue(BOT_DIR);
    await page.getByTestId("bot-create-submit").click();
    await expect(page.getByTestId("bot-create-dialog")).toBeHidden({ timeout: 30_000 });

    // The manager is pinned under 「经理」, the member under 「团队」, each with a status chip.
    await page.getByTestId("status-bot-chat").click();
    await expect(list).toBeVisible();
    const manager = list.getByTestId("team-manager");
    await expect(manager).toContainText("经理");
    await expect(manager).toContainText("统筹这个项目");
    await expect(manager.getByTestId("team-status")).toBeVisible({ timeout: 20_000 });
    const member = list.getByTestId("team-member");
    await expect(member).toHaveCount(1);
    await expect(member).toContainText("Worker");
    await expect(member.getByTestId("team-status")).toBeVisible({ timeout: 20_000 });
    await expect(list.getByTestId("team-ask-badge")).toHaveCount(0);
    await page.screenshot({ path: `${SHOTS}/team-list.png` });
    await page.keyboard.press("Escape");
    await expect(list).toBeHidden();

    // Focus another terminal, then click the manager: its real tab comes forward in chat view.
    const botList = (await (await page.request.get("/api/terminal-bots", { headers })).json()) as Array<{
      id: string;
      name: string;
      terminal_id: string;
      is_manager?: boolean;
    }>;
    const managerBot = botList.find((b) => b.name === "经理");
    expect(managerBot?.is_manager).toBe(true);
    const otherId = await createTerminalViaApi(page, { cwd: "/tmp" });
    await expandTerminalById(page, otherId);
    await expect(page.locator('[data-testid="terminal-view-toggle-chat"]:visible[aria-selected="true"]')).toHaveCount(0);

    await page.getByTestId("status-bot-chat").click();
    await page.getByTestId("team-manager").getByRole("button", { name: /经理/ }).first().click();
    await expect(list).toBeHidden();
    await expect(
      page.locator('[data-testid="terminal-view-toggle-chat"]:visible[aria-selected="true"]'),
    ).toHaveCount(1, { timeout: 15_000 });
    await page.screenshot({ path: `${SHOTS}/chat-view.png` });

    // `offdesk ask` from the manager's terminal: a red badge with 1 on its row.
    const asBot = { ...headers, "X-Offdesk-Terminal-Id": managerBot!.terminal_id };
    const item = await page.request.post("/api/work-items", {
      headers: asBot,
      data: { title: "合并前确认", done_means: "测试全绿", status: "working" },
    });
    expect(item.ok(), await item.text()).toBeTruthy();
    const number = ((await item.json()) as { number: number }).number;
    const asked = await page.request.post("/api/bot-asks", {
      headers: asBot,
      data: { question: "要不要现在合并", options: ["合并", "再等等"], item: String(number) },
    });
    expect(asked.ok(), await asked.text()).toBeTruthy();

    await page.getByTestId("status-bot-chat").click();
    await expect(page.getByTestId("team-manager").getByTestId("team-ask-badge")).toHaveText("1", {
      timeout: 20_000,
    });
    await expect(page.getByTestId("team-manager").getByTestId("team-status")).toHaveText("等你");
    await page.screenshot({ path: `${SHOTS}/team-list-ask.png` });
  });
});
