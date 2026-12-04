import { test, expect, devices, type Page } from "@playwright/test";
import {
  getAuthHeaders,
  mobileOpenHostSheet,
  openApp,
  readTerminalBuffer,
  requestMachineControl,
  resetMachineState,
} from "./helpers";

// Team list acceptance (docs/plans/2026-12-04-bots-unify-panel-plan.md), at desktop width and at a
// 390px phone. In a fresh Space: Bots -> empty state -> 新建经理 (the fake interactive `claude`,
// e2e/fake-claude-tui.py) -> the manager row is pinned and leaves 「无 agent」 once the node sees the
// agent -> tapping the row focuses that terminal in chat view -> the raw terminal takes typed
// input and the agent echoes it -> an `offdesk ask` from the manager shows as badge 1 / 「等你」.

const SHOTS = "e2e/artifacts/bots-team-acceptance";
const ACTIVE_SPACE_KEY = "offdesk:active-space";
const BOT_DIR = "/opt/offdesk";

const { defaultBrowserType: _ignored, ...iphone } = devices["iPhone 14"];

const PROFILES = [
  { name: "desktop", mobile: false, use: { viewport: { width: 1280, height: 800 } } },
  { name: "mobile", mobile: true, use: { ...iphone, viewport: { width: 390, height: 844 } } },
] as const;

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

/** Terminal text with whitespace removed: soft-wrapped lines (a 390px terminal is ~45 columns) rejoin. */
async function terminalText(page: Page, terminalId: string): Promise<string> {
  return (await readTerminalBuffer(page, terminalId)).replace(/\s+/g, "");
}

/** Open the Team list: the status-line button on desktop, the host sheet's row on the phone. */
async function openBots(page: Page, mobile: boolean) {
  if (mobile) {
    await mobileOpenHostSheet(page);
    await page.getByTestId("mobile-menu-bot-chat").click();
    const panel = page.getByTestId("mobile-team-panel");
    await expect(panel).toBeVisible();
    return panel;
  }
  await page.getByTestId("status-bot-chat").click();
  const list = page.getByTestId("team-list");
  await expect(list).toBeVisible();
  return list;
}

async function closeBots(page: Page, mobile: boolean): Promise<void> {
  // The desktop Team section lives in the sidebar and stays put; only the phone sheet closes.
  if (!mobile) return;
  await page.getByTestId("mobile-team-back").click();
  await expect(page.getByTestId("mobile-team-panel")).toBeHidden();
}

for (const profile of PROFILES) {
  test.describe(`bots team acceptance: ${profile.name}`, () => {
    test.use(profile.use);

    test.afterEach(async ({ page }) => {
      await cleanup(page).catch(() => {});
      await resetMachineState(page).catch(() => {});
    });

    test("new manager -> pinned row -> chat view -> typed input -> ask badge", async ({ page }) => {
      test.setTimeout(180_000);
      const mobile = profile.mobile;
      const shot = (name: string) => page.screenshot({ path: `${SHOTS}/${profile.name}-${name}.png` });

      await openApp(page);
      await cleanup(page);
      await resetMachineState(page);
      await requestMachineControl(page);
      const headers = await getAuthHeaders(page);

      // Its own Space, made the workbench's active one.
      const made = await page.request.post("/api/spaces", { headers, data: { name: "团队验收" } });
      expect(made.ok(), await made.text()).toBeTruthy();
      const space = (await made.json()) as { id: string };
      await page.evaluate(([key, id]) => localStorage.setItem(key, id), [ACTIVE_SPACE_KEY, space.id]);
      await page.reload();
      await page
        .locator(mobile ? '[data-testid="mobile-workbench"]' : '[data-testid="status-bot-chat"]')
        .waitFor({ state: "visible", timeout: 20_000 });

      // a. Bots -> empty state -> new manager.
      const list = await openBots(page, mobile);
      if (mobile) await expect(list.getByTestId("team-list-title")).toHaveText("团队验收 · Bots");
      else await expect(list.getByTestId("team-space-select").locator("option:checked")).toHaveText("团队验收");
      await expect(list.getByTestId("team-empty")).toBeVisible();
      await list.getByTestId("team-new-manager").click();
      const dialog = page.getByTestId("bot-create-dialog");
      await expect(dialog).toBeVisible();
      await expect(dialog.getByTestId("bot-create-name")).toHaveValue("经理");
      await dialog.getByTestId("bot-create-role").fill("统筹这个项目");
      await dialog.getByTestId("bot-create-cwd").fill(BOT_DIR);
      await dialog.getByTestId("bot-create-engine").selectOption("claude");
      if (mobile) {
        // Usable at 390px: inside the viewport, inputs at 16px (no iOS zoom), reachable submit.
        const box = await dialog.locator("> div").boundingBox();
        expect(box!.x).toBeGreaterThanOrEqual(0);
        expect(box!.x + box!.width).toBeLessThanOrEqual(390);
        const size = await dialog
          .getByTestId("bot-create-name")
          .evaluate((el) => parseFloat(getComputedStyle(el).fontSize));
        expect(size).toBeGreaterThanOrEqual(16);
        await dialog.getByTestId("bot-create-submit").scrollIntoViewIfNeeded();
      }
      await shot("create-dialog");
      await dialog.getByTestId("bot-create-submit").click();
      await expect(dialog).toBeHidden({ timeout: 30_000 });

      // b. The node sees the agent in the terminal's foreground; the chip is no longer 「无 agent」.
      let managerTerminal = "";
      await expect
        .poll(
          async () => {
            const res = await page.request.get("/api/terminal-bots", { headers });
            const bots = (await res.json()) as Array<{
              is_manager?: boolean;
              agent_present?: boolean;
              terminal_id: string;
            }>;
            const manager = bots.find((b) => b.is_manager);
            managerTerminal = manager?.terminal_id ?? "";
            return manager?.agent_present ?? false;
          },
          { timeout: 30_000 },
        )
        .toBe(true);

      const teamPanel = await openBots(page, mobile);
      const manager = teamPanel.getByTestId("team-manager");
      await expect(manager).toContainText("经理");
      await expect(manager).toContainText("统筹这个项目");
      await expect(manager.getByTestId("team-status")).not.toHaveText("无 agent", { timeout: 20_000 });
      await expect(manager.getByTestId("team-ask-badge")).toHaveCount(0);
      if (mobile) {
        // Touch targets.
        const row = await manager.getByTestId("team-row-经理").boundingBox();
        expect(row!.height).toBeGreaterThanOrEqual(44);
        const menu = await manager.getByTestId("team-row-menu").boundingBox();
        expect(menu!.height).toBeGreaterThanOrEqual(44);
        expect(menu!.width).toBeGreaterThanOrEqual(44);
      }
      await closeBots(page, mobile);

      // c. Creating the manager left its terminal up in chat view; put it on the raw terminal, so
      // the tap below is what has to bring chat back.
      await expect(
        page.locator('[data-testid="terminal-view-toggle-chat"]:visible[aria-selected="true"]'),
      ).toHaveCount(1, { timeout: 15_000 });
      await page.locator('[data-testid="terminal-view-toggle-terminal"]:visible').first().click();
      await expect(
        page.locator('[data-testid="terminal-view-toggle-chat"]:visible[aria-selected="true"]'),
      ).toHaveCount(0);

      const again = await openBots(page, mobile);
      await again.getByTestId("team-manager").getByTestId("team-row-经理").click();
      if (mobile) await expect(page.getByTestId("mobile-team-panel")).toBeHidden();
      await expect(
        page.locator('[data-testid="terminal-view-toggle-chat"]:visible[aria-selected="true"]'),
      ).toHaveCount(1, { timeout: 15_000 });
      if (mobile) await expect(page.getByTestId("mobile-title-bar-bot")).toContainText("经理");

      // The raw terminal takes typed input; the agent echoes the line.
      await page.locator('[data-testid="terminal-view-toggle-terminal"]:visible').first().click();
      const line = `team-${profile.name}-hello`;
      const textarea = page.locator("textarea[aria-label='Terminal input']").first();
      await textarea.focus();
      await page.keyboard.type(line);
      await page.keyboard.press("Enter");
      await expect
        .poll(() => terminalText(page, managerTerminal), { timeout: 20_000 })
        .toContain(`FAKE-CLAUDEGOT:${line}`);

      // d. The manager asks (what `offdesk ask` sends): badge 1 and 「等你」.
      const asBot = { ...headers, "X-Offdesk-Terminal-Id": managerTerminal };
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

      const final = await openBots(page, mobile);
      const finalManager = final.getByTestId("team-manager");
      await expect(finalManager.getByTestId("team-ask-badge")).toHaveText("1", { timeout: 20_000 });
      await expect(finalManager.getByTestId("team-status")).toHaveText("等你");
      await shot("team-list-ask");
    });
  });
}
