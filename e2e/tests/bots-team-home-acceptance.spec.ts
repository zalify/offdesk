import { test, expect, devices, type Locator, type Page } from "@playwright/test";
import {
  createTerminalViaApi,
  destroyTerminalViaApi,
  getAuthHeaders,
  mobileOpenHostSheet,
  openNewBotDialog,
  openApp,
  readTerminalBuffer,
  requestMachineControl,
  resetMachineState,
} from "./helpers";

// Team home acceptance (docs/plans/2026-12-05-bots-batches-3-6-plan.md, Batch 6), at desktop width
// and at a 390px phone. Two Bots in one Space (the fake interactive `claude`) work in parallel:
// ann runs `offdesk ask` (-> 等你 with a red badge), bob adds an item and closes it with
// `offdesk item done` (-> not waiting, plus a journal line). Statuses are checked in the desktop
// sidebar Team section, on the phone's 助理 home (what a phone opens to once the device chose it) and in the
// Team list (host sheet 「Bots」 row). Tapping ann opens her terminal in chat view; the 「Bots」 row brings the list back.
//
// The fake claude only echoes stdin, so the real `offdesk` runs in a throwaway shell terminal whose
// startup command sets OFFDESK_TERMINAL_ID to the Bot's terminal (the same actor path as inside the
// Bot's own terminal); the hub's API state is what each step waits for.
// 断线 (machine offline) is not simulated here: the hub-side field has Rust tests (B6-1).

const SHOTS = "e2e/artifacts/bots-team-home-acceptance";
const ACTIVE_SPACE_KEY = "offdesk:active-space";
const BOT_DIR = "/opt/offdesk";
const HUB_URL = "http://hub:4317";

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
  // The user-wide team rules would leak into other specs' dossiers.
  await page.request.put("/api/team-rules", { headers, data: { text: "" } });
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

const squash = (s: string) => s.replace(/\s+/g, "");

/** Writes the CLI config into the node container's home through a throwaway terminal. */
async function configureNodeCli(page: Page): Promise<void> {
  const token = await page.evaluate(() => localStorage.getItem("offdesk:token"));
  expect(token).toBeTruthy();
  const terminalId = await createTerminalViaApi(page, {
    startupCommand:
      "mkdir -p ~/.config/offdesk && " +
      `printf 'url = "${HUB_URL}"\\ntoken = "${token}"\\n' > ~/.config/offdesk/config.toml`,
  });
  // The file exists once the command ran; give the shell a moment, then drop the terminal.
  await page.waitForTimeout(2500);
  await destroyTerminalViaApi(page, terminalId).catch(() => {});
}

/** Open the Team list: the sidebar Team section on desktop, the host sheet's row on the phone. */
async function openBots(page: Page, mobile: boolean): Promise<Locator> {
  if (mobile) {
    await mobileOpenHostSheet(page);
    await page.getByTestId("mobile-menu-bot-chat").click();
    const panel = page.getByTestId("mobile-team-panel");
    await expect(panel).toBeVisible();
    return panel;
  }
  const list = page.getByTestId("team-list");
  await expect(list).toBeVisible();
  return list;
}

async function closeBots(page: Page, mobile: boolean): Promise<void> {
  // The desktop Team section lives in the sidebar and stays put; only the phone sheet closes.
  if (!mobile) return;
  const panel = page.getByTestId(mobile ? "mobile-team-panel" : "team-list");
  // Creating a Bot already puts its terminal up and closes the list on a phone.
  if (await panel.isVisible()) {
    if (mobile) await page.getByTestId("mobile-team-back").click();
    else await page.keyboard.press("Escape");
  }
  await expect(panel).toBeHidden();
}

interface ApiBot {
  id: string;
  name: string;
  is_manager?: boolean;
  agent_present?: boolean;
  terminal_id: string;
  open_reviews?: number;
}

interface ApiItem {
  id: string;
  number: number;
  title: string;
  status: string;
  bot_id: string;
  requested_by_bot_id?: string | null;
  close_note: string;
}

async function listBots(page: Page): Promise<ApiBot[]> {
  const res = await page.request.get("/api/terminal-bots", { headers: await getAuthHeaders(page) });
  return (await res.json()) as ApiBot[];
}

async function listItems(page: Page): Promise<ApiItem[]> {
  const res = await page.request.get("/api/work-items?include_closed=true", {
    headers: await getAuthHeaders(page),
  });
  return (await res.json()) as ApiItem[];
}

/** Runs `offdesk <args>` as the Bot living in `botTerminal`, in a throwaway shell terminal. */
async function runAsBot(page: Page, botTerminal: string, args: string, before = ""): Promise<void> {
  const terminalId = await createTerminalViaApi(page, {
    cwd: "/tmp",
    startupCommand: `${before}OFFDESK_TERMINAL_ID=${botTerminal} offdesk ${args}; sleep 600`,
  });
  // The command is fast; the caller polls the hub for its effect. Drop the terminal afterwards.
  setTimeout(() => void destroyTerminalViaApi(page, terminalId).catch(() => {}), 20_000);
}

/** Creates a Bot through the Team list and waits until its agent is up. */
async function createBot(
  page: Page,
  mobile: boolean,
  opts: { manager: boolean; name: string; role: string },
): Promise<ApiBot> {
  const list = await openBots(page, mobile);
  const create = await openNewBotDialog(list, page);
  await create.getByTestId("bot-create-name").fill(opts.name);
  await create.getByTestId("bot-create-role").fill(opts.role);
  await create.getByTestId("bot-create-cwd").fill(BOT_DIR);
  await create.getByTestId("bot-create-engine").selectOption("claude");
  await create.getByTestId("bot-create-submit").click();
  await expect(create).toBeHidden({ timeout: 30_000 });
  let bot: ApiBot | undefined;
  await expect
    .poll(
      async () => {
        bot = (await listBots(page)).find((b) => b.name === opts.name);
        return bot?.agent_present ?? false;
      },
      { timeout: 30_000 },
    )
    .toBe(true);
  await closeBots(page, mobile);
  return bot!;
}


function memberRow(list: Locator, page: Page, name: string): Locator {
  return list.locator('[data-testid="team-member"]', { has: page.getByTestId(`team-row-${name}`) });
}

for (const profile of PROFILES) {
  test.describe(`bots team home acceptance: ${profile.name}`, () => {
    test.use(profile.use);

    test.afterEach(async ({ page }) => {
      await cleanup(page).catch(() => {});
      await resetMachineState(page).catch(() => {});
    });

    test("parallel Bots: one asks, one closes an item; statuses on the Team home", async ({ page }) => {
      test.setTimeout(300_000);
      const mobile = profile.mobile;
      const shot = (name: string) => page.screenshot({ path: `${SHOTS}/${profile.name}-${name}.png` });

      await openApp(page);
      await cleanup(page);
      await resetMachineState(page);
      await requestMachineControl(page);
      const headers = await getAuthHeaders(page);
      await configureNodeCli(page);

      const made = await page.request.post("/api/spaces", { headers, data: { name: "团队首页验收" } });
      expect(made.ok(), await made.text()).toBeTruthy();
      const space = (await made.json()) as { id: string };
      await page.evaluate(([key, id]) => localStorage.setItem(key, id), [ACTIVE_SPACE_KEY, space.id]);
      // The e2e helpers hide the desktop sidebar by default; the Team section lives there.
      await page.evaluate(() => localStorage.setItem("offdesk:sessions-sidebar", "shown"));
      await page.reload();
      await page
        .locator(mobile ? '[data-testid="mobile-workbench"]' : '[data-testid="team-list"]')
        .waitFor({ state: "visible", timeout: 20_000 });

      // a. Two worker Bots.
      const ann = await createBot(page, mobile, { manager: false, name: "ann", role: "builder" });
      const bob = await createBot(page, mobile, { manager: false, name: "bob", role: "tester" });

      // b. In parallel: ann asks the owner; bob adds an item and later closes it.
      await runAsBot(
        page,
        ann.terminal_id,
        'ask "merge now?" --option yes --option wait --recommended yes',
      );
      await runAsBot(page, bob.terminal_id, 'item add "ship it" --done-means "merged" --status working');
      let bobItem!: ApiItem;
      await expect
        .poll(
          async () => {
            bobItem = (await listItems(page)).find((i) => i.title === "ship it")!;
            return bobItem?.status;
          },
          { timeout: 30_000 },
        )
        .toBe("working");
      await runAsBot(page, bob.terminal_id, `item done ${bobItem.number} --note "delivered ok"`);
      await expect
        .poll(async () => (await listItems(page)).find((i) => i.title === "ship it")?.status, {
          timeout: 30_000,
        })
        .toBe("done");

      // c. bob's journal has the closed item (what `offdesk journal` prints).
      const asBob = { ...headers, "X-Offdesk-Terminal-Id": bob.terminal_id };
      await expect
        .poll(
          async () => {
            const res = await page.request.get("/api/terminal-bots/me/journal?limit=10", { headers: asBob });
            return res.ok() ? JSON.stringify(await res.json()) : "";
          },
          { timeout: 20_000 },
        )
        .toContain("ship it");

      // d. Statuses. ann: 等你 with badge 1. bob: not waiting (空闲 / 运行中 / 在做), no badge.
      const NOT_WAITING = /^(空闲|运行中|在做)$/;
      const checkTeam = async (team: Locator) => {
        const annRow = memberRow(team, page, "ann");
        await expect(annRow.getByTestId("team-status")).toHaveText("等你", { timeout: 30_000 });
        await expect(annRow.getByTestId("team-ask-badge")).toHaveText("1");
        const bobRow = memberRow(team, page, "bob");
        await expect(bobRow.getByTestId("team-status")).toHaveText(NOT_WAITING, { timeout: 30_000 });
        await expect(bobRow.getByTestId("team-ask-badge")).toHaveCount(0);
      };

      if (!mobile) {
        const team = page.getByTestId("team-list");
        await expect(team).toHaveAttribute("data-collapsed", "false");
        await checkTeam(team);
        await shot("sidebar-team");
        return;
      }

      // e. Phone: the home is 助理 now (a device that chose it, a Space with Bots); the statuses show on
      //    its rows: ann 等你, bob not waiting. 终端 leaves for the workbench.
      await page.evaluate(() => localStorage.setItem("offdesk:page", "assistant"));
      await page.reload();
      const assistant = page.getByTestId("assistant-page");
      await expect(assistant).toBeVisible({ timeout: 20_000 });
      await expect(assistant).toHaveAttribute("data-view", "list");
      // The phone opens the list on 全部 Space; ann sits under her own Space header.
      await expect(page.getByTestId("assistant-space-switcher")).toContainText("全部 Space");
      await expect(page.getByTestId("assistant-section-head").filter({ hasText: "团队首页验收" })).toBeVisible();
      const annAssistantRow = page.getByTestId("assistant-row-ann");
      await expect(annAssistantRow).toHaveAttribute("data-mark", "waiting", { timeout: 30_000 });
      await expect(annAssistantRow.getByTestId("assistant-waiting-mark")).toHaveText("等你");
      await expect(page.getByTestId("assistant-row-bob")).not.toHaveAttribute("data-mark", "waiting");
      await shot("assistant-home");
      await page.screenshot({ path: `${SHOTS}/assistant-home-390.png` });
      await page.getByTestId("assistant-to-workbench").click();
      await expect(assistant).toHaveCount(0);
      await expect(page.getByTestId("mobile-title-bar")).toBeVisible();

      // f. The Team list (host sheet 「Bots」 row) has the same statuses; tapping ann opens her terminal
      //    in chat view and the list is gone.
      const home = await openBots(page, true);
      await expect(home.getByTestId("team-list-title")).toHaveText("团队首页验收 · Bots");
      await checkTeam(home);
      await shot("team-home");
      await page.screenshot({ path: `${SHOTS}/team-home-390.png` });
      await memberRow(home, page, "ann").getByTestId("team-row-ann").click();
      await expect(home).toBeHidden();
      await expect(page.getByTestId("mobile-title-bar-bot")).toContainText("ann");
      await expect(
        page.locator('[data-testid="terminal-view-toggle-chat"]:visible[aria-selected="true"]'),
      ).toHaveCount(1, { timeout: 15_000 });
      await shot("ann-chat");

      // g. Back to the Team list through the host sheet's 「Bots」 row; the statuses are still right.
      await mobileOpenHostSheet(page);
      await page.getByTestId("mobile-menu-bot-chat").click();
      await expect(home).toBeVisible();
      await checkTeam(home);
      // Leaving it again (the back arrow) returns to ann's terminal.
      await page.getByTestId("mobile-team-back").click();
      await expect(home).toBeHidden();
      await expect(page.getByTestId("mobile-title-bar-bot")).toContainText("ann");
    });
  });
}
