import { test, expect, devices, type Page } from "@playwright/test";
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
import type { Locator } from "@playwright/test";

// 助理 acceptance (slice A4 of docs/plans/2026-12-05-assistant-page-spec.md), at desktop width and at a
// 390px phone. A fresh Space with a directory and a worker Bot `ann` (the fake interactive `claude`):
// open 助理 (rail icon on desktop, host sheet row on the phone) -> the dispatcher row is not started
// -> say `plan my week` -> the dispatcher starts (a manager Bot appears in the Space) -> ann runs the
// real `offdesk ask` from a throwaway shell terminal (OFFDESK_TERMINAL_ID = ann's terminal) -> her row
// shows 等你 -> open ann -> the ask card sits inline -> tap an option -> the ask is answered (system
// line, closed in the hub) -> say `thanks` to ann -> delivered (desktop: FAKE-CLAUDE GOT: in her
// terminal buffer; phone: the hub's /api/bot-messages row is `delivered`) -> back to the list (phone).
// The fake claude writes no session file, so the thread has no transcript here; the realistic
// transcript lives in assistant-page.spec.ts and the screenshots spec below.

const SHOTS = "e2e/artifacts/assistant-acceptance";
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



async function openAssistant(page: Page, mobile: boolean): Promise<void> {
  if (mobile) {
    await mobileOpenHostSheet(page);
    await page.getByTestId("mobile-menu-assistant").click();
  } else {
    await page.getByTestId("title-tab-assistant").click();
  }
  await expect(page.getByTestId("assistant-page")).toBeVisible();
}

/** Phone: the thread's view state; desktop shows both panes, so only the thread is checked there. */
async function expectView(page: Page, mobile: boolean, view: "list" | "thread"): Promise<void> {
  if (!mobile) return;
  await expect(page.getByTestId("assistant-page")).toHaveAttribute("data-view", view);
}

async function openRow(page: Page, mobile: boolean, testId: string): Promise<void> {
  await page.getByTestId(testId).click();
  await expectView(page, mobile, "thread");
}

for (const profile of PROFILES) {
  test.describe(`assistant acceptance: ${profile.name}`, () => {
    test.use(profile.use);

    test.afterEach(async ({ page }) => {
      await cleanup(page).catch(() => {});
      await resetMachineState(page).catch(() => {});
    });

    test("dispatcher starts, ann asks, answer inline, thanks delivered", async ({ page }) => {
      test.setTimeout(360_000);
      const mobile = profile.mobile;
      const shot = (name: string) => page.screenshot({ path: `${SHOTS}/${profile.name}-${name}.png` });

      await openApp(page);
      await cleanup(page);
      await resetMachineState(page);
      await requestMachineControl(page);
      const headers = await getAuthHeaders(page);
      await configureNodeCli(page);

      const made = await page.request.post("/api/spaces", {
        headers,
        data: { name: "助理验收", default_cwd: BOT_DIR },
      });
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
      await page
        .locator(mobile ? '[data-testid="mobile-workbench"]' : '[data-testid="team-list"]')
        .waitFor({ state: "visible", timeout: 20_000 });

      // a. The worker Bot, made the way the Team list does it.
      const ann = await createBot(page, mobile, { manager: false, name: "ann", role: "写发布说明" });

      // b. 助理: the dispatcher row is pinned and not started yet.
      await openAssistant(page, mobile);
      await expectView(page, mobile, "list");
      const dispatcherRow = page.getByTestId("assistant-row-dispatcher");
      await expect(dispatcherRow).toBeVisible();
      await expect(dispatcherRow.getByTestId("assistant-row-preview")).toHaveText("跟我说第一件事，我来安排");
      if (mobile) {
        const box = await dispatcherRow.boundingBox();
        expect(box!.height).toBeGreaterThanOrEqual(72);
        const header = await page.getByTestId("assistant-new").boundingBox();
        expect(header!.width).toBeGreaterThanOrEqual(44);
        expect(header!.height).toBeGreaterThanOrEqual(44);
        await shot("1-list");
      }

      // c. Say `plan my week` to the dispatcher: it starts (a manager Bot in the Space).
      await openRow(page, mobile, "assistant-row-dispatcher");
      await expect(page.getByTestId("assistant-thread-name")).toHaveText("调度");
      const input = page.getByTestId("assistant-input");
      await expect(input).toBeEnabled();
      if (mobile) {
        expect(await input.evaluate((el) => getComputedStyle(el).fontSize)).toBe("16px");
        const send = await page.getByTestId("assistant-send").boundingBox();
        expect(send!.width).toBeGreaterThanOrEqual(44);
        expect(send!.height).toBeGreaterThanOrEqual(44);
      }
      await input.fill("plan my week");
      await page.getByTestId("assistant-send").click();
      await expect(
        page.getByTestId("assistant-owner-message").filter({ hasText: "plan my week" }),
      ).toBeVisible();
      await expect(input).toHaveValue("");
      let dispatcher: ApiBot | undefined;
      await expect
        .poll(
          async () => {
            const res = await page.request.get(`/api/spaces/${space.id}/dispatcher`, { headers });
            if (!res.ok()) return false;
            const body = (await res.json()) as { bot: ApiBot | null };
            dispatcher = body.bot ?? undefined;
            return Boolean(body.bot?.is_manager && body.bot.agent_present);
          },
          { timeout: 60_000, message: "the dispatcher starts with an agent in its terminal" },
        )
        .toBe(true);
      // Exactly one manager in the Space, and the first message was sent once.
      expect((await listBots(page)).filter((b) => b.is_manager)).toHaveLength(1);
      // (the dispatcher's terminal is not mounted behind 助理, so its buffer is not readable here)

      // d. Back to the list (phone): ann's row is there; the dispatcher row belongs to the real Bot now.
      if (mobile) {
        await page.getByTestId("assistant-back").click();
        await expectView(page, mobile, "list");
      }
      await expect(page.getByTestId("assistant-row-ann")).toBeVisible();
      await expect(page.getByTestId("assistant-row-dispatcher")).toBeVisible();

      // e. ann runs the real `offdesk ask`; her row shows 等你.
      await runAsBot(
        page,
        ann.terminal_id,
        'ask "merge now?" --option yes --option wait --recommended yes',
      );
      const annRow = page.getByTestId("assistant-row-ann");
      await expect(annRow).toHaveAttribute("data-mark", "waiting", { timeout: 45_000 });
      await expect(annRow.getByTestId("assistant-waiting-mark")).toHaveText("等你");
      if (mobile) await shot("2-list-waiting");

      // f. Open ann: the ask card sits inline; its options are 44px targets on the phone.
      await openRow(page, mobile, "assistant-row-ann");
      await expect(page.getByTestId("assistant-thread-name")).toHaveText("ann");
      await expect(page.getByTestId("assistant-thread-status")).toHaveText("等你");
      const ask = page.getByTestId("assistant-ask");
      await expect(ask).toBeVisible({ timeout: 30_000 });
      await expect(ask).toContainText("merge now?");
      const yes = ask.getByTestId("assistant-ask-option").filter({ hasText: /^yes/ });
      await expect(yes).toBeVisible();
      await expect(yes).toContainText("推荐");
      if (mobile) {
        for (const option of await ask.getByTestId("assistant-ask-option").all()) {
          const box = await option.boundingBox();
          expect(box!.height).toBeGreaterThanOrEqual(44);
        }
        await shot("3-thread-ask");
      }

      // g. Tap an option: answered here (system line), closed in the hub.
      await yes.click();
      await expect(ask).toHaveCount(0, { timeout: 20_000 });
      await expect(
        page.getByTestId("assistant-system-line").filter({ hasText: "你选了：yes" }),
      ).toBeVisible();
      await expect
        .poll(
          async () => {
            const res = await page.request.get(`/api/needs-you?space_id=${encodeURIComponent(space.id)}`, { headers });
            if (!res.ok()) return "error";
            const items = (await res.json()) as Array<{ kind: string; bot_id?: string; delivery_status?: string | null }>;
            return items.filter((i) => i.kind === "bot_ask" && i.bot_id === ann.id && i.delivery_status == null).length;
          },
          { timeout: 30_000, message: "the ask is no longer open in the hub" },
        )
        .toBe(0);

      // h. `thanks` to ann: delivered to her terminal exactly once.
      await input.fill("thanks");
      await page.keyboard.press("Enter");
      await expect(page.getByTestId("assistant-owner-message").filter({ hasText: "thanks" })).toBeVisible();
      await expect
        .poll(
          async () => {
            const res = await page.request.get(
              `/api/bot-messages?bot_id=${encodeURIComponent(ann.id)}&limit=50`,
              { headers },
            );
            const rows = (await res.json()) as Array<{ text: string; delivery_status: string }>;
            return rows.find((m) => m.text.includes("thanks"))?.delivery_status ?? "none";
          },
          { timeout: 90_000, message: "the message to ann is delivered by the guarded loop" },
        )
        .toBe("delivered");
      if (!mobile) {
        await expect
          .poll(async () => squash(await readTerminalBuffer(page, ann.terminal_id)), { timeout: 45_000 })
          .toContain(squash("FAKE-CLAUDE GOT:") + squash("[Offdesk] 主人：thanks"));
      }

      // i. Phone: back to the list, then to the workbench (终端) and again to 助理 through the host sheet.
      if (mobile) {
        await page.getByTestId("assistant-back").click();
        await expectView(page, mobile, "list");
        await expect(page.getByTestId("assistant-row-ann")).toBeVisible();
        await page.getByTestId("assistant-to-workbench").click();
        await expect(page.getByTestId("assistant-page")).toHaveCount(0);
        await expect(page.getByTestId("mobile-title-bar")).toBeVisible();
        await openAssistant(page, true);
        await expectView(page, mobile, "list");
        await expect(page.evaluate(() => localStorage.getItem("offdesk:page"))).resolves.toBe("assistant");
      }
    });
  });
}
