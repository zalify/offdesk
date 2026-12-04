import { test, expect, devices, type Locator, type Page } from "@playwright/test";
import {
  createTerminalViaApi,
  destroyTerminalViaApi,
  getAuthHeaders,
  mobileOpenHostSheet,
  openApp,
  readTerminalBuffer,
  requestMachineControl,
  resetMachineState,
} from "./helpers";

// Bot routines acceptance (docs/plans/2026-12-05-bots-batches-3-6-plan.md, Batch 5), at desktop width
// and at a 390px phone. A Bot (the fake claude, e2e/fake-claude-tui.py) -> 档案 -> 定时任务 -> a 提醒
// scheduled for the next minute is delivered into the Bot's terminal exactly once (the run list shows
// one finished run, a later tick does not deliver it again) -> a 巡查 started with 「立即运行」 ends
// done with the fake `claude -p` output -> disable and delete in the UI.
//
// Missed counting is not driven from here: a routine only considers slots after it was created, so
// an older-than-grace slot cannot be made through the API. It is covered by the Rust tests in
// crates/hub/src/db/bot_routines.rs (catch_up_within_grace_runs_once_and_older_slots_are_missed_not_backfilled).
// The typing guard on delivery is covered by the batch 2 guarded-loop tests.
//
// On the phone the terminal text can garble CJK around soft wraps, so the phone asserts delivery
// through /api/bot-messages and the ASCII marker; the desktop also reads the terminal buffer.

const SHOTS = "e2e/artifacts/bots-routines-acceptance";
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

/** Open the Team list: the status-line button on desktop, the host sheet's row on the phone. */
async function openBots(page: Page, mobile: boolean): Promise<Locator> {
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
  const panel = page.getByTestId(mobile ? "mobile-team-panel" : "team-list");
  // Creating a Bot already puts its terminal up and closes the list on a phone.
  if (await panel.isVisible()) {
    if (mobile) await page.getByTestId("mobile-team-back").click();
    else await page.keyboard.press("Escape");
  }
  await expect(panel).toBeHidden();
}

/** Team row menu -> 档案. Leaves the Team list open underneath, like the other row actions. */
async function openDossier(page: Page, mobile: boolean): Promise<Locator> {
  const list = await openBots(page, mobile);
  await list.getByTestId("team-manager").getByTestId("team-row-menu").click();
  await list.getByTestId("team-row-dossier").click();
  const dialog = page.getByTestId("bot-dossier-dialog");
  await expect(dialog).toBeVisible();
  return dialog;
}

interface ApiBot {
  id: string;
  name: string;
  agent_present?: boolean;
  terminal_id: string;
}

interface ApiRun {
  id: string;
  status: string;
  result: string | null;
}

interface ApiRoutine {
  id: string;
  name: string;
  enabled: boolean;
}

async function listBots(page: Page): Promise<ApiBot[]> {
  const res = await page.request.get("/api/terminal-bots", { headers: await getAuthHeaders(page) });
  return (await res.json()) as ApiBot[];
}

async function listRoutinesApi(page: Page, botId: string): Promise<ApiRoutine[]> {
  const res = await page.request.get(`/api/terminal-bots/${encodeURIComponent(botId)}/routines`, {
    headers: await getAuthHeaders(page),
  });
  return (await res.json()) as ApiRoutine[];
}

async function listRunsApi(page: Page, routineId: string): Promise<ApiRun[]> {
  const res = await page.request.get(`/api/bot-routines/${encodeURIComponent(routineId)}/runs`, {
    headers: await getAuthHeaders(page),
  });
  return (await res.json()) as ApiRun[];
}

/** Reminder deliveries to the Bot whose text holds `marker`, with their delivery state. */
async function remindersTo(page: Page, botId: string, marker: string): Promise<string[]> {
  const res = await page.request.get(`/api/bot-messages?bot_id=${encodeURIComponent(botId)}&limit=100`, {
    headers: await getAuthHeaders(page),
  });
  const rows = (await res.json()) as Array<{ text: string; delivery_status: string }>;
  return rows.filter((m) => m.text.includes(marker)).map((m) => m.delivery_status);
}

/** Creates a Bot through the Team list and waits until its agent is up. */
async function createBot(page: Page, mobile: boolean, name: string): Promise<ApiBot> {
  const list = await openBots(page, mobile);
  await list.getByTestId("team-new-manager").click();
  const create = page.getByTestId("bot-create-dialog");
  await expect(create).toBeVisible();
  await create.getByTestId("bot-create-name").fill(name);
  await create.getByTestId("bot-create-role").fill("lead");
  await create.getByTestId("bot-create-cwd").fill(BOT_DIR);
  await create.getByTestId("bot-create-engine").selectOption("claude");
  await create.getByTestId("bot-create-submit").click();
  await expect(create).toBeHidden({ timeout: 30_000 });
  let bot: ApiBot | undefined;
  await expect
    .poll(
      async () => {
        bot = (await listBots(page)).find((b) => b.name === name);
        return bot?.agent_present ?? false;
      },
      { timeout: 30_000 },
    )
    .toBe(true);
  await closeBots(page, mobile);
  return bot!;
}

/** Local HH:MM for the next minute, or the one after when under ~20 s of this minute remain. */
async function nextSlotLocal(page: Page): Promise<string> {
  return page.evaluate(() => {
    const now = new Date();
    const ahead = now.getSeconds() >= 40 ? 2 : 1;
    const t = new Date(now.getTime() + ahead * 60_000);
    return `${String(t.getHours()).padStart(2, "0")}:${String(t.getMinutes()).padStart(2, "0")}`;
  });
}

/** Opens the dossier dialog on the 定时任务 tab. */
async function openRoutines(page: Page, mobile: boolean): Promise<Locator> {
  const dialog = await openDossier(page, mobile);
  await dialog.getByTestId("dossier-tab-routines").click();
  return dialog;
}

for (const profile of PROFILES) {
  test.describe(`bots routines acceptance: ${profile.name}`, () => {
    test.use(profile.use);

    test.afterEach(async ({ page }) => {
      await cleanup(page).catch(() => {});
      await resetMachineState(page).catch(() => {});
    });

    test("remind delivers once, patrol runs now, disable and delete", async ({ page }) => {
      test.setTimeout(420_000);
      const mobile = profile.mobile;
      const shot = (name: string) => page.screenshot({ path: `${SHOTS}/${profile.name}-${name}.png` });

      await openApp(page);
      await cleanup(page);
      await resetMachineState(page);
      await requestMachineControl(page);
      const headers = await getAuthHeaders(page);
      await configureNodeCli(page);

      const made = await page.request.post("/api/spaces", { headers, data: { name: "定时验收" } });
      expect(made.ok(), await made.text()).toBeTruthy();
      const space = (await made.json()) as { id: string };
      await page.evaluate(([key, id]) => localStorage.setItem(key, id), [ACTIVE_SPACE_KEY, space.id]);
      await page.reload();
      await page
        .locator(mobile ? '[data-testid="mobile-workbench"]' : '[data-testid="status-bot-chat"]')
        .waitFor({ state: "visible", timeout: 20_000 });

      const bot = await createBot(page, mobile, "watcher");

      // a. Empty tab, then a 提醒 for the next minute through the form.
      let dialog = await openRoutines(page, mobile);
      await expect(dialog.getByTestId("routines-empty")).toBeVisible();
      await dialog.getByTestId("routine-add").click();
      const form = dialog.getByTestId("routine-form");
      await expect(form).toBeVisible();

      // Validation is shown in Chinese and nothing is created.
      await form.getByTestId("routine-form-save").click();
      await expect(form.getByTestId("dossier-error")).toContainText("名称");

      const at = await nextSlotLocal(page);
      await form.getByTestId("routine-form-name").fill("Inbox");
      await form.getByTestId("routine-form-at").fill(at);
      await form.getByTestId("routine-form-prompt").fill("check inbox");
      if (mobile) {
        const size = await form.getByTestId("routine-form-prompt").evaluate((el) => parseFloat(getComputedStyle(el).fontSize));
        expect(size).toBeGreaterThanOrEqual(16);
        const save = await form.getByTestId("routine-form-save").boundingBox();
        expect(save!.height).toBeGreaterThanOrEqual(44);
      }
      await shot("form");
      await form.getByTestId("routine-form-save").click();
      await expect(dialog.getByTestId("routine-form")).toBeHidden({ timeout: 15_000 });
      const card = dialog.getByTestId("routine").filter({ hasText: "Inbox" });
      await expect(card.getByTestId("routine-kind")).toHaveText("提醒");
      await expect(card.getByTestId("routine-schedule")).toHaveText(`每天 ${at}`);
      await expect(card.getByTestId("routine-last-none")).toBeVisible();
      const routines = await listRoutinesApi(page, bot.id);
      expect(routines.map((r) => r.name)).toEqual(["Inbox"]);
      const remind = routines[0];
      await shot("remind-created");

      // b. Close the dialog and wait for the scheduler (30 s tick) to deliver it, once.
      await page.getByTestId(mobile ? "dossier-back" : "dossier-close").click();
      await expect(page.getByTestId("bot-dossier-dialog")).toBeHidden();
      await closeBots(page, mobile);
      await expect
        .poll(() => remindersTo(page, bot.id, "check inbox"), { timeout: 150_000, intervals: [2_000] })
        .toEqual(["delivered"]);
      await expect
        .poll(async () => (await listRunsApi(page, remind.id)).map((r) => r.status), { timeout: 20_000 })
        .toEqual(["done"]);
      if (!mobile) {
        await expect
          .poll(() => terminalText(page, bot.terminal_id), { timeout: 30_000 })
          .toContain(squash("FAKE-CLAUDE GOT: [Offdesk] 定时提醒「Inbox」：check inbox"));
      }

      // c. The run list shows the one done run; another tick delivers nothing more.
      dialog = await openRoutines(page, mobile);
      const sameCard = dialog.getByTestId("routine").filter({ hasText: "Inbox" });
      await expect(sameCard.getByTestId("routine-last")).toBeVisible();
      await sameCard.getByTestId("routine-runs-toggle").click();
      await expect(sameCard.getByTestId("routine-run")).toHaveCount(1);
      await expect(sameCard.getByTestId("routine-run-status")).toHaveText("完成");
      await shot("remind-run");
      await page.waitForTimeout(40_000);
      expect(await remindersTo(page, bot.id, "check inbox")).toEqual(["delivered"]);
      expect((await listRunsApi(page, remind.id)).length).toBe(1);

      // d. A 巡查 scheduled every 24 hours, started with 「立即运行」: it ends done with the patrol output.
      await dialog.getByTestId("routine-add").click();
      const pform = dialog.getByTestId("routine-form");
      await pform.getByTestId("routine-form-name").fill("Scan");
      await pform.getByTestId("routine-form-kind-patrol").click();
      await pform.getByTestId("routine-form-schedule-every_hours").click();
      await pform.getByTestId("routine-form-every").fill("24");
      await pform.getByTestId("routine-form-prompt").fill("scan the repo");
      await pform.getByTestId("routine-form-advanced").click();
      await expect(pform.getByTestId("routine-form-grace")).toHaveValue("120");
      await pform.getByTestId("routine-form-save").click();
      await expect(dialog.getByTestId("routine-form")).toBeHidden({ timeout: 15_000 });
      const patrol = dialog.getByTestId("routine").filter({ hasText: "Scan" });
      await expect(patrol.getByTestId("routine-kind")).toHaveText("巡查");
      await expect(patrol.getByTestId("routine-schedule")).toHaveText("每 24 小时");
      if (mobile) {
        const box = await patrol.getByTestId("routine-run-now").boundingBox();
        expect(box!.height).toBeGreaterThanOrEqual(44);
      }
      await patrol.getByTestId("routine-run-now").click();
      const scan = (await listRoutinesApi(page, bot.id)).find((r) => r.name === "Scan")!;
      await expect
        .poll(async () => (await listRunsApi(page, scan.id)).map((r) => r.status), { timeout: 90_000 })
        .toEqual(["done"]);
      const runs = await listRunsApi(page, scan.id);
      expect(runs[0].result ?? "").toContain("FAKE-CLAUDE PATROL");
      await expect(patrol.getByTestId("routine-run")).toHaveCount(1, { timeout: 20_000 });
      await expect(patrol.getByTestId("routine-run-status")).toHaveText("完成");
      await expect(patrol.getByTestId("routine-run-result")).toContainText("FAKE-CLAUDE PATROL");
      await expect(patrol.getByTestId("routine-running")).toBeHidden({ timeout: 20_000 });
      await expect(patrol.getByTestId("routine-last")).toContainText("上次");
      await shot("patrol-run");

      // e. Disable through the toggle; delete asks first.
      await patrol.getByTestId("routine-toggle").click();
      await expect(patrol.getByTestId("routine-toggle")).toHaveText("已停用", { timeout: 15_000 });
      expect((await listRoutinesApi(page, bot.id)).find((r) => r.name === "Scan")?.enabled).toBe(false);
      await patrol.getByTestId("routine-delete").click();
      await expect(patrol.getByTestId("routine-delete-confirm")).toBeVisible();
      await patrol.getByTestId("routine-delete-confirm").click();
      await expect(dialog.getByTestId("routine")).toHaveCount(1, { timeout: 15_000 });
      expect((await listRoutinesApi(page, bot.id)).map((r) => r.name)).toEqual(["Inbox"]);

      await page.getByTestId(mobile ? "dossier-back" : "dossier-close").click();
      await expect(page.getByTestId("bot-dossier-dialog")).toBeHidden();
      await closeBots(page, mobile);
    });
  });
}
