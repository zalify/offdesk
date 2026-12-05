import { test, expect, devices, type Locator, type Page } from "@playwright/test";
import {
  getAuthHeaders,
  mobileOpenHostSheet,
  openApp,
  readTerminalBuffer,
  requestMachineControl,
  resetMachineState,
} from "./helpers";

// One dispatcher per Space (docs/plans/2026-12-05-bots-batches-3-6-plan.md, Batch 7), at desktop
// width and at a 390px phone. A fresh Space with a directory and no Bots shows the dispatcher
// card with a hint; the first message starts a terminal with the fake interactive `claude`, the
// hub reports a manager named 调度 in that Space, and the first prompt reaches Claude. A second
// message is queued through the guarded loop and typed into the same terminal exactly once; no
// second dispatcher appears. The desktop status line has no 「Bots」 entry any more, and
// 新建 Bot is reachable from the Team header's 「…」 menu.
//
// The fake claude prints `FAKE-CLAUDE PROMPT: <start prompt>` for its start prompt and
// `FAKE-CLAUDE GOT: <line>` for each typed line. At 390px the terminal is ~45 columns, so the
// buffer is compared with whitespace removed, and only ASCII markers are asserted there.

const SHOTS = "e2e/artifacts/bots-dispatcher-acceptance";
const ACTIVE_SPACE_KEY = "offdesk:active-space";
const BOT_DIR = "/opt/offdesk";

const { defaultBrowserType: _ignored, ...iphone } = devices["iPhone 14"];

const PROFILES = [
  { name: "desktop", mobile: false, use: { viewport: { width: 1280, height: 800 } } },
  { name: "mobile", mobile: true, use: { ...iphone, viewport: { width: 390, height: 844 } } },
] as const;

const squash = (s: string) => s.replace(/\s+/g, "");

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
  await page.evaluate(() => {
    localStorage.removeItem("offdesk:active-space");
    localStorage.removeItem("offdesk:sessions-sidebar");
    for (const key of Object.keys(localStorage)) {
      if (key.startsWith("offdesk:team-collapsed:")) localStorage.removeItem(key);
    }
  });
}

interface ApiBot {
  id: string;
  name: string;
  space_id?: string | null;
  is_manager?: boolean;
  agent_present?: boolean;
  terminal_id: string;
}

async function listBots(page: Page): Promise<ApiBot[]> {
  const res = await page.request.get("/api/terminal-bots", { headers: await getAuthHeaders(page) });
  return (await res.json()) as ApiBot[];
}

/** The Team surface: the sidebar section on desktop, the Team home overlay on the phone. */
async function teamSurface(page: Page, mobile: boolean): Promise<Locator> {
  if (mobile) {
    const panel = page.getByTestId("mobile-team-panel");
    if (!(await panel.isVisible().catch(() => false))) {
      await mobileOpenHostSheet(page);
      await page.getByTestId("mobile-menu-bot-chat").click();
    }
    await expect(panel).toBeVisible();
    return panel;
  }
  const section = page.getByTestId("team-list");
  await expect(section).toBeVisible();
  return section;
}

for (const profile of PROFILES) {
  test.describe(`bots dispatcher acceptance: ${profile.name}`, () => {
    test.use(profile.use);

    test.afterEach(async ({ page }) => {
      await cleanup(page).catch(() => {});
      await resetMachineState(page).catch(() => {});
    });

    test("first message starts the dispatcher, the second is queued once", async ({ page }) => {
      test.setTimeout(240_000);
      const mobile = profile.mobile;
      const shot = (name: string) => page.screenshot({ path: `${SHOTS}/${profile.name}-${name}.png` });

      await openApp(page);
      await cleanup(page);
      await resetMachineState(page);
      await requestMachineControl(page);
      const headers = await getAuthHeaders(page);

      const made = await page.request.post("/api/spaces", {
        headers,
        data: { name: "调度验收", default_cwd: BOT_DIR },
      });
      expect(made.ok(), await made.text()).toBeTruthy();
      const space = (await made.json()) as { id: string };
      await page.evaluate(([key, id]) => localStorage.setItem(key, id), [ACTIVE_SPACE_KEY, space.id]);
      // The e2e helpers hide the desktop sidebar by default; the Team section lives there.
      await page.evaluate(() => localStorage.setItem("offdesk:sessions-sidebar", "shown"));
      await page.reload();
      await page
        .locator(mobile ? '[data-testid="mobile-workbench"]' : '[data-testid="team-list"]')
        .waitFor({ state: "visible", timeout: 20_000 });

      // a. No Bots yet: the dispatcher card shows the hint, never a 新建经理 button or banner.
      const team = await teamSurface(page, mobile);
      const card = team.getByTestId("team-dispatcher");
      await expect(card).toBeVisible();
      await expect(card).toHaveAttribute("data-has-dispatcher", "false");
      await expect(card.getByTestId("team-dispatcher-hint")).toContainText("还没有调度");
      await expect(card.getByTestId("team-dispatcher-hint")).toContainText("上启动");
      await expect(team.getByTestId("team-new-manager")).toHaveCount(0);
      await expect(team.getByTestId("team-no-manager")).toHaveCount(0);
      const input = card.getByTestId("dispatcher-input");
      await expect(input).toHaveAttribute("placeholder", "跟调度说…");
      if (mobile) {
        const send = await card.getByTestId("dispatcher-send").boundingBox();
        expect(send!.height).toBeGreaterThanOrEqual(44);
        expect(send!.width).toBeGreaterThanOrEqual(44);
        expect(await input.evaluate((el) => getComputedStyle(el).fontSize)).toBe("16px");
      }
      await shot("1-empty-card");

      // b. Desktop: no 「Bots」 in the status line; 新建 Bot is in the header 「…」 menu.
      if (!mobile) {
        await expect(page.getByTestId("status-bot-chat")).toHaveCount(0);
        await expect(page.getByTestId("workspace-status-line")).not.toContainText("Bots");
      }
      await team.getByTestId("team-header-menu").click();
      await expect(team.getByTestId("team-new-bot")).toBeVisible();
      await team.getByTestId("team-new-bot").click();
      const create = page.getByTestId("bot-create-dialog");
      await expect(create).toBeVisible();
      await expect(create.getByTestId("bot-create-name")).toHaveValue("");
      await page.keyboard.press("Escape");
      await expect(create).toBeHidden();
      await teamSurface(page, mobile);

      // c. The first message starts the dispatcher.
      await input.fill("hello dispatcher");
      await card.getByTestId("dispatcher-send").click();
      let dispatcher: ApiBot | undefined;
      await expect
        .poll(
          async () => {
            dispatcher = (await listBots(page)).find((b) => b.is_manager && b.space_id === space.id);
            return dispatcher?.agent_present ?? false;
          },
          { timeout: 60_000, message: "the dispatcher starts with an agent in its terminal" },
        )
        .toBe(true);
      expect(dispatcher!.name).toBe("调度");
      const dispatcherTerminal = dispatcher!.terminal_id;

      // The card now shows it (avatar/name row, status chip) instead of the hint.
      await expect(card).toHaveAttribute("data-has-dispatcher", "true", { timeout: 20_000 });
      await expect(card.getByTestId("team-row-调度")).toBeVisible();
      await expect(card.getByTestId("team-status")).toBeVisible();
      await expect(card.getByTestId("team-dispatcher-hint")).toHaveCount(0);
      await expect(team.getByTestId("team-members")).toHaveCount(0);

      // Its terminal in chat view; the first prompt reached the fake Claude.
      await card.getByTestId("team-row-调度").click();
      await expect
        .poll(async () => squash(await readTerminalBuffer(page, dispatcherTerminal)), { timeout: 60_000 })
        .toContain(squash("FAKE-CLAUDE PROMPT: hello dispatcher"));
      // (the phone leaves the Team home when a Bot is opened; the card is checked again below)
      await teamSurface(page, mobile);
      await shot("2-started-card");

      // d. A second message is queued and typed into the same terminal once.
      await input.fill("second note");
      await card.getByTestId("dispatcher-send").click();
      await expect(card.getByTestId("dispatcher-note")).toContainText("已送达队列");
      await expect
        .poll(
          async () => {
            const res = await page.request.get(
              `/api/bot-messages?bot_id=${encodeURIComponent(dispatcher!.id)}&limit=50`,
              { headers },
            );
            const rows = (await res.json()) as Array<{ text: string; delivery_status: string }>;
            return rows.find((m) => m.text.includes("second note"))?.delivery_status ?? "none";
          },
          { timeout: 90_000, message: "the queued message is delivered by the guarded loop" },
        )
        .toBe("delivered");
      const squashed = squash(await readTerminalBuffer(page, dispatcherTerminal));
      expect(squashed.split(squash("FAKE-CLAUDE PROMPT: hello dispatcher")).length - 1).toBe(1);
      await expect
        .poll(
          async () =>
            squash(await readTerminalBuffer(page, dispatcherTerminal)).split("secondnote").length - 1,
          { timeout: 30_000 },
        )
        .toBe(1);

      // e. Still one dispatcher, still no member row for it.
      const managers = (await listBots(page)).filter((b) => b.space_id === space.id);
      expect(managers.map((b) => b.name)).toEqual(["调度"]);
      await expect(team.getByTestId("team-row-调度")).toHaveCount(1);
    });
  });
}
