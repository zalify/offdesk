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

// Bot dossier acceptance (docs/plans/2026-12-05-bots-batches-3-6-plan.md, Batch 3), at desktop width
// and at a 390px phone. In a fresh Space: a manager started from the Team list (the fake
// interactive `claude`, e2e/fake-claude-tui.py) gets the SessionStart dossier injected through its
// `--settings` hooks -> the owner adds a rule in the dossier dialog -> the next prompt re-injects it
// (UserPromptSubmit) -> a rule and a SOUL the Bot proposes show up as Needs-you cards and take effect
// on 确认 -> memory (redacted, forget / restore) and the journal line of a closed item with its link.
//
// CLI auth inside the node container: the hooks run `offdesk dossier --hook` in the Bot's terminal,
// and terminals inherit only OFFDESK_TERMINAL_ID, not a hub URL or token. So before creating the
// Bot the spec opens a throwaway terminal whose startup command writes ~/.config/offdesk/config.toml
// (the hub's service URL plus the e2e session token, the same bearer the spec's API calls use) into
// the node container's home, where the CLI reads it. Nothing in compose or CI changes.
//
// The fake claude only echoes stdin, it never runs shell commands, so what a Bot would send with
// `offdesk rule propose` / `soul propose` / `memory add` / `item` is posted to the hub API with the
// manager's X-Offdesk-Terminal-Id header instead (the same actor path the CLI uses).

const SHOTS = "e2e/artifacts/bots-dossier-acceptance";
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

async function closeDossier(page: Page, mobile: boolean): Promise<void> {
  await page.getByTestId(mobile ? "dossier-back" : "dossier-close").click();
  await expect(page.getByTestId("bot-dossier-dialog")).toBeHidden();
  await closeBots(page, mobile);
}

/** Open Needs-you: the status-line popover on desktop, the full-screen panel on the phone. */
async function openNeedsYou(page: Page, mobile: boolean): Promise<Locator> {
  if (mobile) {
    await page.getByTestId("mobile-needs-you-open").click();
    const panel = page.getByTestId("mobile-needs-you-panel");
    await expect(panel).toBeVisible();
    return panel;
  }
  await page.getByTestId("status-needs-you").click();
  const popover = page.getByTestId("needs-you-popover");
  await expect(popover).toBeVisible();
  return popover;
}

async function closeNeedsYou(page: Page, mobile: boolean): Promise<void> {
  if (mobile) await page.getByTestId("mobile-needs-you-back").click();
  else await page.keyboard.press("Escape");
}

for (const profile of PROFILES) {
  test.describe(`bots dossier acceptance: ${profile.name}`, () => {
    test.use(profile.use);

    test.afterEach(async ({ page }) => {
      await cleanup(page).catch(() => {});
      await resetMachineState(page).catch(() => {});
    });

    test("injected dossier, rule, SOUL, memory and journal", async ({ page }) => {
      test.setTimeout(240_000);
      const mobile = profile.mobile;
      const shot = (name: string) => page.screenshot({ path: `${SHOTS}/${profile.name}-${name}.png` });

      await openApp(page);
      await cleanup(page);
      await resetMachineState(page);
      await requestMachineControl(page);
      const headers = await getAuthHeaders(page);
      await configureNodeCli(page);

      const made = await page.request.post("/api/spaces", { headers, data: { name: "档案验收" } });
      expect(made.ok(), await made.text()).toBeTruthy();
      const space = (await made.json()) as { id: string };
      await page.evaluate(([key, id]) => localStorage.setItem(key, id), [ACTIVE_SPACE_KEY, space.id]);
      await page.reload();
      await page
        .locator(mobile ? '[data-testid="mobile-workbench"]' : '[data-testid="status-bot-chat"]')
        .waitFor({ state: "visible", timeout: 20_000 });

      // a. New manager through the Team list; its terminal starts the fake claude with --settings.
      const list = await openBots(page, mobile);
      await list.getByTestId("team-new-manager").click();
      const create = page.getByTestId("bot-create-dialog");
      await expect(create).toBeVisible();
      await create.getByTestId("bot-create-role").fill("统筹这个项目");
      await create.getByTestId("bot-create-cwd").fill(BOT_DIR);
      await create.getByTestId("bot-create-engine").selectOption("claude");
      await create.getByTestId("bot-create-submit").click();
      await expect(create).toBeHidden({ timeout: 30_000 });

      let managerTerminal = "";
      let managerId = "";
      await expect
        .poll(
          async () => {
            const res = await page.request.get("/api/terminal-bots", { headers });
            const bots = (await res.json()) as Array<{
              id: string;
              is_manager?: boolean;
              agent_present?: boolean;
              terminal_id: string;
            }>;
            const manager = bots.find((b) => b.is_manager);
            managerTerminal = manager?.terminal_id ?? "";
            managerId = manager?.id ?? "";
            return manager?.agent_present ?? false;
          },
          { timeout: 30_000 },
        )
        .toBe(true);
      await closeBots(page, mobile);

      // The terminal is up in chat view; the assertions read the raw terminal.
      await page.locator('[data-testid="terminal-view-toggle-terminal"]:visible').first().click();
      await expect
        .poll(() => terminalText(page, managerTerminal), { timeout: 30_000 })
        .toContain("FAKE-CLAUDESETTINGS:");
      const started = await terminalText(page, managerTerminal);
      expect(started).toContain("dossier--hook");
      expect(started).toContain("claudeMdExcludes");
      expect(started).toContain("/.claude/CLAUDE.md");
      expect(started).toContain("/AGENTS.md");
      // SessionStart injection (the hook retries a 404 while the adopt lands).
      await expect
        .poll(() => terminalText(page, managerTerminal), { timeout: 30_000 })
        .toContain(squash("FAKE-CLAUDE CONTEXT: # ") + "你是Bot「经理」");

      // b. The owner adds a rule in the dossier dialog; it is active at once.
      // Short enough not to wrap at phone width: a wide character that lands on the last
      // column is currently dropped by the terminal renderer (tracked separately).
      const ruleText = "回客户前先预览";
      const dialog = await openDossier(page, mobile);
      await expect(dialog.getByTestId("dossier-hint")).toContainText("档案由钩子自动注入");
      await expect(dialog.getByTestId("dossier-version")).toBeVisible();
      if (mobile) {
        const back = await dialog.getByTestId("dossier-back").boundingBox();
        expect(back!.width).toBeGreaterThanOrEqual(44);
        expect(back!.height).toBeGreaterThanOrEqual(44);
      }
      await dialog.getByTestId("dossier-tab-rules").click();
      const addBox = dialog.getByTestId("dossier-rule-add");
      if (mobile) {
        const size = await addBox.evaluate((el) => parseFloat(getComputedStyle(el).fontSize));
        expect(size).toBeGreaterThanOrEqual(16);
      }
      await addBox.fill(ruleText);
      await dialog.getByTestId("dossier-rule-submit").click();
      await expect(dialog.getByTestId("dossier-rule").filter({ hasText: ruleText })).toBeVisible();
      await shot("dossier-rules");
      await closeDossier(page, mobile);

      // c. The next prompt re-injects the dossier (UserPromptSubmit) before the agent sees the line.
      const line = `dossier-${profile.name}-ping`;
      await page.locator('[data-testid="terminal-view-toggle-terminal"]:visible').first().click();
      const textarea = page.locator("textarea[aria-label='Terminal input']").first();
      await textarea.focus();
      await page.keyboard.type(line);
      await page.keyboard.press("Enter");
      await expect
        .poll(() => terminalText(page, managerTerminal), { timeout: 30_000 })
        .toContain(`FAKE-CLAUDEGOT:${line}`);
      const afterPrompt = await terminalText(page, managerTerminal);
      const notice = afterPrompt.lastIndexOf("档案有更新");
      expect(notice).toBeGreaterThan(-1);
      expect(afterPrompt.indexOf(squash(ruleText), notice)).toBeGreaterThan(notice);
      expect(afterPrompt.indexOf(`FAKE-CLAUDEGOT:${line}`)).toBeGreaterThan(notice);
      await shot("terminal-injected-context");

      // d. The Bot proposes a rule (what `offdesk rule propose` sends) -> a Needs-you card -> 确认.
      const asBot = { ...headers, "X-Offdesk-Terminal-Id": managerTerminal };
      const proposedRule = "每天八点写日报";
      const proposed = await page.request.post("/api/terminal-bots/me/rules/propose", {
        headers: asBot,
        data: { text: proposedRule },
      });
      expect(proposed.ok(), await proposed.text()).toBeTruthy();

      let surface = await openNeedsYou(page, mobile);
      const ruleCard = surface.getByTestId("needs-you-bot-rule");
      await expect(ruleCard).toBeVisible({ timeout: 20_000 });
      await expect(ruleCard.getByTestId("needs-you-proposal-title")).toHaveText("经理 想加一条规矩");
      await expect(ruleCard.getByTestId("needs-you-proposal-text")).toHaveText(proposedRule);
      await expect(ruleCard.getByTestId("needs-you-option-confirm")).toHaveText("确认");
      await expect(ruleCard.getByTestId("needs-you-option-reject")).toHaveText("不要");
      if (mobile) {
        const box = await ruleCard.getByTestId("needs-you-option-confirm").boundingBox();
        expect(box!.height).toBeGreaterThanOrEqual(44);
      }
      await shot("needs-you-rule-card");
      await ruleCard.getByTestId("needs-you-option-confirm").click();
      await expect(surface.getByTestId("needs-you-bot-rule")).toHaveCount(0, { timeout: 15_000 });

      const dossierText = async () => {
        const res = await page.request.get(`/api/terminal-bots/${managerId}/dossier`, { headers });
        expect(res.ok(), await res.text()).toBeTruthy();
        return ((await res.json()) as { text: string }).text;
      };
      const afterConfirm = await dossierText();
      expect(afterConfirm).toContain(proposedRule);
      expect(afterConfirm).toContain(ruleText);

      // e. The Bot drafts its SOUL -> a card -> 采纳 -> the SOUL tab shows it.
      const soulText = "我是经理，负责统筹这个项目，先问清楚再动手。";
      const soulProposal = await page.request.post("/api/terminal-bots/me/soul/propose", {
        headers: asBot,
        data: { text: soulText },
      });
      expect(soulProposal.ok(), await soulProposal.text()).toBeTruthy();
      surface = page.getByTestId(mobile ? "mobile-needs-you-panel" : "needs-you-popover");
      const soulCard = surface.getByTestId("needs-you-bot-soul");
      await expect(soulCard).toBeVisible({ timeout: 20_000 });
      await expect(soulCard.getByTestId("needs-you-proposal-title")).toHaveText("经理 起草了自己的身份（SOUL）");
      await expect(soulCard.getByTestId("needs-you-proposal-text")).toHaveText(soulText);
      await soulCard.getByTestId("needs-you-option-accept").click();
      await expect(surface.getByTestId("needs-you-bot-soul")).toHaveCount(0, { timeout: 15_000 });
      await closeNeedsYou(page, mobile);

      // f. Memory: the secret is redacted; 忘掉 hides it, 显示已忘掉 -> 恢复 brings it back.
      const memory = await page.request.post("/api/terminal-bots/me/memories", {
        headers: asBot,
        data: { topic: "客户偏好", text: "对账接口密钥 sk-test1234567890abcdef 只在本机用" },
      });
      expect(memory.ok(), await memory.text()).toBeTruthy();
      const noteJournal = await page.request.post("/api/work-items", {
        headers: asBot,
        data: { title: "发布 v2 报价单", done_means: "客户确认收到", status: "working" },
      });
      expect(noteJournal.ok(), await noteJournal.text()).toBeTruthy();
      const closing = (await noteJournal.json()) as { id: string; number: number };

      const dossier = await openDossier(page, mobile);
      await expect(dossier.getByTestId("dossier-soul-text")).toHaveValue(soulText);
      await dossier.getByTestId("dossier-tab-rules").click();
      await expect(dossier.getByTestId("dossier-rule").filter({ hasText: proposedRule })).toBeVisible();
      await dossier.getByTestId("dossier-tab-memory").click();
      const mem = dossier.getByTestId("dossier-memory");
      await expect(mem).toHaveCount(1);
      await expect(dossier.getByTestId("dossier-memory-topic")).toContainText("客户偏好");
      await expect(mem.getByTestId("dossier-memory-text")).toContainText("[redacted]");
      await expect(mem.getByTestId("dossier-memory-text")).not.toContainText("sk-test1234567890abcdef");
      await mem.getByTestId("dossier-memory-forget").click();
      await expect(dossier.getByTestId("dossier-memory")).toHaveCount(0);
      await dossier.getByTestId("dossier-memory-show-forgotten").click();
      const forgotten = dossier.getByTestId("dossier-memory-forgotten");
      await expect(forgotten).toHaveCount(1);
      await forgotten.getByTestId("dossier-memory-restore").click();
      await expect(dossier.getByTestId("dossier-memory")).toHaveCount(1);
      await expect(dossier.getByTestId("dossier-memory-forgotten")).toHaveCount(0);

      // g. Closing an item writes a journal line with its link.
      const closed = await page.request.patch(`/api/work-items/${encodeURIComponent(closing.id)}`, {
        headers: asBot,
        data: { status: "done", note: "已发给客户 https://example.com/pr/1" },
      });
      expect(closed.ok(), await closed.text()).toBeTruthy();
      // The tab refetches on open: leave and come back.
      await dossier.getByTestId("dossier-tab-team").click();
      await dossier.getByTestId("dossier-tab-journal").click();
      const journalLine = dossier.getByTestId("dossier-journal-line").first();
      await expect(journalLine).toContainText("发布 v2 报价单");
      await expect(journalLine).toContainText("已发给客户");
      const link = journalLine.getByTestId("dossier-journal-link");
      await expect(link).toHaveText("https://example.com/pr/1");
      await expect(link).toHaveAttribute("href", "https://example.com/pr/1");

      // Team rules: one text for every Bot.
      await dossier.getByTestId("dossier-tab-team").click();
      await expect(dossier.getByTestId("dossier-team-note")).toContainText("所有 Bot");
      await dossier.getByTestId("dossier-team-text").fill("所有改动先开 PR，不直接推 main。");
      await dossier.getByTestId("dossier-team-save").click();
      await expect(dossier.getByTestId("dossier-team-save")).toBeDisabled();
      expect(await dossierText()).toContain("所有改动先开 PR");
      await closeDossier(page, mobile);
    });
  });
}
