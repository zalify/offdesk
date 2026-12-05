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
  startDispatcherViaCard,
} from "./helpers";

// Manager delegation acceptance (docs/plans/2026-12-05-bots-batches-3-6-plan.md, Batch 4), at desktop
// width and at a 390px phone. In a fresh Space a manager Bot and a worker Bot (the fake interactive
// `claude`, e2e/fake-claude-tui.py) -> the manager runs `offdesk handoff @dev ... --code` -> the worker's
// terminal receives the 移交给你 delivery -> the worker hands the item back with `offdesk item review N
// --diff-file` -> the ledger shows 待验收 with the diff and 「@调度 交办」, the Team list counts it on the
// manager -> the owner 退回 (note required) -> the worker is told and reviews again -> the owner 通过 ->
// the item is done and the worker's journal has the line.
//
// The fake claude only echoes stdin and never runs shell commands, so the CLI runs in a throwaway shell
// terminal whose startup command sets OFFDESK_TERMINAL_ID to the Bot's terminal: the real `offdesk` binary
// acts as that Bot (the same actor path as inside the Bot's own terminal). Its output is not read (the
// throwaway terminal is not mounted); the hub's API state is what each step waits for. The CLI config is
// written into the node container's home first, exactly like the dossier acceptance spec.

const SHOTS = "e2e/artifacts/bots-delegation-acceptance";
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

/**
 * Creates a Bot and waits until its agent is up: a worker through the Team header's 「…」 menu,
 * the Space's dispatcher (manager) through the dispatcher card's first message.
 */
async function createBot(
  page: Page,
  mobile: boolean,
  opts: { manager: boolean; name: string; role: string },
): Promise<ApiBot> {
  const list = await openBots(page, mobile);
  if (opts.manager) {
    const started = await startDispatcherViaCard(page, list);
    await closeBots(page, mobile);
    return started as ApiBot;
  }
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

interface ApiMessage {
  kind: string;
  item_number?: number | null;
  text: string;
  delivery_status: string;
}

/** Delivery state of the first message to `botId` that `match` accepts (null: none yet). */
async function deliveryOf(
  page: Page,
  botId: string,
  match: (m: ApiMessage) => boolean,
): Promise<string | null> {
  const res = await page.request.get(`/api/bot-messages?bot_id=${encodeURIComponent(botId)}&limit=50`, {
    headers: await getAuthHeaders(page),
  });
  const rows = (await res.json()) as ApiMessage[];
  return rows.find(match)?.delivery_status ?? null;
}

async function openLedger(page: Page, mobile: boolean): Promise<Locator> {
  if (mobile) {
    await page.getByTestId("mobile-needs-you-open").click();
    await page.getByTestId("mobile-ledger-open").click();
  } else {
    await page.getByTestId("ledger-open").click();
  }
  const panel = page.getByTestId("ledger-panel");
  await expect(panel).toBeVisible();
  return panel;
}

/** Closes the ledger; on a phone it was opened from the Needs-you panel, which is still underneath. */
async function closeLedger(page: Page, mobile: boolean): Promise<void> {
  await page.getByTestId("ledger-close").click();
  await expect(page.getByTestId("ledger-panel")).toBeHidden();
  if (mobile) {
    await page.getByTestId("mobile-needs-you-back").click();
    await expect(page.getByTestId("mobile-needs-you-panel")).toBeHidden();
  }
}

for (const profile of PROFILES) {
  test.describe(`bots delegation acceptance: ${profile.name}`, () => {
    test.use(profile.use);

    test.afterEach(async ({ page }) => {
      await cleanup(page).catch(() => {});
      await resetMachineState(page).catch(() => {});
    });

    test("handoff, review, reject, accept and journal", async ({ page }) => {
      test.setTimeout(300_000);
      const mobile = profile.mobile;
      const shot = (name: string) => page.screenshot({ path: `${SHOTS}/${profile.name}-${name}.png` });

      await openApp(page);
      await cleanup(page);
      await resetMachineState(page);
      await requestMachineControl(page);
      const headers = await getAuthHeaders(page);
      await configureNodeCli(page);

      const made = await page.request.post("/api/spaces", { headers, data: { name: "委派验收", default_cwd: BOT_DIR } });
      expect(made.ok(), await made.text()).toBeTruthy();
      const space = (await made.json()) as { id: string };
      await page.evaluate(([key, id]) => localStorage.setItem(key, id), [ACTIVE_SPACE_KEY, space.id]);
      // The e2e helpers hide the desktop sidebar by default; the Team section lives there.
      await page.evaluate(() => localStorage.setItem("offdesk:sessions-sidebar", "shown"));
      await page.reload();
      await page
        .locator(mobile ? '[data-testid="mobile-workbench"]' : '[data-testid="team-list"]')
        .waitFor({ state: "visible", timeout: 20_000 });

      // a. A manager and a worker, both the fake claude.
      const manager = await createBot(page, mobile, { manager: true, name: "调度", role: "" });
      const worker = await createBot(page, mobile, { manager: false, name: "dev", role: "builder" });
      expect(manager.is_manager).toBe(true);

      // b. The manager hands code work to the worker with `offdesk handoff`.
      await runAsBot(page, manager.terminal_id, 'handoff @dev "add hello" --done-means "tests pass" --code');
      let item!: ApiItem;
      await expect
        .poll(
          async () => {
            item = (await listItems(page)).find((i) => i.title.includes("add hello"))!;
            return item ? `${item.status}/${item.bot_id === worker.id}/${item.requested_by_bot_id === manager.id}` : "none";
          },
          { timeout: 40_000, message: "the handoff item should exist, owned by dev, requested by 调度" },
        )
        .toBe("planned/true/true");
      const n = item.number;

      // c. The worker's terminal receives the delivery (the fake claude echoes what was typed).
      await page.locator('[data-testid="terminal-view-toggle-terminal"]:visible').first().click();
      await expect
        .poll(() => deliveryOf(page, worker.id, (m) => m.kind === "handoff" && m.item_number === n), { timeout: 40_000 })
        .toBe("delivered");
      // The fake claude echoes what was typed. A 390px terminal wraps the CJK line and the renderer
      // can drop wide characters at the last column, so only the desktop buffer is read for it.
      await expect
        .poll(() => terminalText(page, worker.terminal_id), { timeout: 40_000 })
        .toContain("FAKE-CLAUDEGOT:[Offdesk]");
      if (!mobile) {
        const delivered = await terminalText(page, worker.terminal_id);
        expect(delivered).toContain(squash(`移交给你 #${n}`));
        expect(delivered).toContain("addhello");
      }
      await shot("worker-delivery");

      // d. The worker hands it back with a diff (a code item cannot go to review without one).
      const review = (note: string, file: string) =>
        runAsBot(
          page,
          worker.terminal_id,
          `item review ${n} --diff-file /tmp/${file} --note "${note}"`,
          `printf '%s\\n' '--- a/hello.txt' '+++ b/hello.txt' '+hello ${file}' > /tmp/${file} && `,
        );
      await review("first try", "x.diff");
      await expect
        .poll(async () => (await listItems(page)).find((i) => i.number === n)?.status, { timeout: 40_000 })
        .toBe("review");

      // e. The ledger shows 待验收, the requester and the diff; the Team list counts it on the manager.
      const ledger = await openLedger(page, mobile);
      const section = ledger.getByTestId("ledger-section-review");
      const row = section.getByTestId(`ledger-item-${n}`);
      await expect(row).toBeVisible({ timeout: 20_000 });
      await expect(row.getByTestId("ledger-review-badge")).toHaveText("待验收");
      await expect(row.getByTestId("ledger-requested-by")).toContainText("@调度 交办");
      await row.click();
      const detail = ledger.getByTestId("ledger-detail");
      await expect(detail.getByTestId("ledger-detail-status")).toContainText("待验收");
      await expect(detail.getByTestId("ledger-detail-requested-by")).toHaveText("· @调度 交办");
      await expect(detail.getByTestId("ledger-review-diff")).toContainText("+hello x.diff");
      await expect(detail.getByTestId("ledger-review-note")).toHaveText("first try");
      await expect(detail.getByTestId("ledger-event-review")).toBeVisible();
      if (mobile) {
        for (const id of ["ledger-review-accept", "ledger-review-reject"]) {
          const box = await detail.getByTestId(id).boundingBox();
          expect(box!.height).toBeGreaterThanOrEqual(44);
        }
        const size = await detail
          .getByTestId("ledger-review-note-input")
          .evaluate((el) => parseFloat(getComputedStyle(el).fontSize));
        expect(size).toBeGreaterThanOrEqual(16);
      }
      await shot("ledger-review");

      // f. Rejecting needs a note; the item goes back to 在做 and the worker is told.
      await expect(detail.getByTestId("ledger-review-reject")).toBeDisabled();
      await detail.getByTestId("ledger-review-note-input").fill("add a test");
      await detail.getByTestId("ledger-review-reject").click();
      await expect(detail.getByTestId("ledger-detail-status")).toContainText("在做", { timeout: 15_000 });
      await expect(detail.getByTestId("ledger-review")).toHaveCount(0);
      await detail.getByTestId("ledger-detail-back").click();
      await closeLedger(page, mobile);
      await page.locator('[data-testid="terminal-view-toggle-terminal"]:visible').first().click();
      await expect
        .poll(() => deliveryOf(page, worker.id, (m) => m.text.includes(`#${n} 被退回`)), { timeout: 30_000 })
        .toBe("delivered");
      if (!mobile) {
        await expect
          .poll(() => terminalText(page, worker.terminal_id), { timeout: 30_000 })
          .toContain(squash(`#${n} 被退回`));
        expect(await terminalText(page, worker.terminal_id)).toContain(squash("add a test"));
      }

      // g. The worker fixes it and hands it back again; the Team list shows 1 待验收 on the manager.
      await review("second try", "y.diff");
      await expect
        .poll(async () => (await listItems(page)).find((i) => i.number === n)?.status, { timeout: 40_000 })
        .toBe("review");
      await expect
        .poll(async () => (await listBots(page)).find((b) => b.id === manager.id)?.open_reviews, { timeout: 20_000 })
        .toBe(1);
      const team = await openBots(page, mobile);
      await expect(team.getByTestId("team-review-badge")).toHaveText("1 待验收");
      await shot("team-review-badge");
      await closeBots(page, mobile);

      // h. The owner accepts in the ledger (no note needed): done, with the journal line.
      const ledger2 = await openLedger(page, mobile);
      await ledger2.getByTestId(`ledger-item-${n}`).click();
      const detail2 = ledger2.getByTestId("ledger-detail");
      await expect(detail2.getByTestId("ledger-review-diff")).toContainText("+hello y.diff");
      await expect(detail2.getByTestId("ledger-review-note")).toHaveText("second try");
      await detail2.getByTestId("ledger-review-accept").click();
      await expect(detail2.getByTestId("ledger-detail-status")).toContainText("已完成", { timeout: 15_000 });
      await expect(detail2.getByTestId("ledger-review")).toHaveCount(0);
      await shot("ledger-accepted");
      await detail2.getByTestId("ledger-detail-back").click();
      await closeLedger(page, mobile);
      const done = (await listItems(page)).find((i) => i.number === n)!;
      expect(done.status).toBe("done");
      expect(done.close_note).toBe("验收通过");
      await expect
        .poll(async () => (await listBots(page)).find((b) => b.id === manager.id)?.open_reviews)
        .toBe(0);

      // i. The worker's journal (dossier dialog 日志 tab) has the line.
      const asWorker = { ...headers, "X-Offdesk-Terminal-Id": worker.terminal_id };
      const journal = await page.request.get("/api/terminal-bots/me/journal?limit=10", { headers: asWorker });
      expect(journal.ok(), await journal.text()).toBeTruthy();
      expect(JSON.stringify(await journal.json())).toContain("add hello");

      const list = await openBots(page, mobile);
      await list.getByTestId("team-member").getByTestId("team-row-menu").click();
      await list.getByTestId("team-row-dossier").click();
      const dialog = page.getByTestId("bot-dossier-dialog");
      await expect(dialog).toBeVisible();
      await dialog.getByTestId("dossier-tab-journal").click();
      await expect(dialog.getByTestId("dossier-journal-line").first()).toContainText("add hello");
      await shot("worker-journal");
      await page.getByTestId(mobile ? "dossier-back" : "dossier-close").click();
      await expect(dialog).toBeHidden();
      await closeBots(page, mobile);
    });
  });
}
