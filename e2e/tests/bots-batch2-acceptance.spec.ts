import { test, expect, devices, type Page } from "@playwright/test";
import {
  createTerminalViaApi,
  expandTerminalById,
  getAuthHeaders,
  openApp,
  readTerminalBuffer,
  requestMachineControl,
  resetMachineState,
} from "./helpers";

// Bots batch 2 acceptance (docs/plans/2026-12-04-bots-batch2-plan.md), at desktop width and at a
// 390px phone: a long-lived terminal running an agent is adopted as Bot "Probe"; the Bot records an
// item and asks the owner a question (through the hub API with the terminal-id header, exactly
// what `offdesk item add` / `offdesk ask` send); the card shows in Needs-you with the recommended
// option marked; picking an option types the answer into the terminal ONCE (the fake interactive
// `claude`, e2e/fake-claude-tui.py, echoes every line it reads); typing in the terminal holds the
// delivery until the 15 s guard passes; another Space does not show the card; a stale item shows
// "等了 N 天".

const SHOTS = "e2e/artifacts/bots-batch2-acceptance";
const ACTIVE_SPACE_KEY = "offdesk:active-space";
const QUESTION = "要不要现在合并";
const DELIVERED = (answer: string, question = QUESTION) =>
  `FAKE-CLAUDEGOT:[Offdesk]主人回答了你的问题「${question}」：${answer}`;

const { defaultBrowserType: _ignored, ...iphone } = devices["iPhone 14"];

const PROFILES = [
  { name: "desktop", mobile: false, use: { viewport: { width: 1280, height: 800 } } },
  { name: "mobile 390px", mobile: true, use: { ...iphone, viewport: { width: 390, height: 844 } } },
] as const;

interface BotRow {
  id: string;
}

/** The hub's view of the fake agent: an open, started `claude` run in this terminal. */
async function agentRunning(page: Page, terminalId: string): Promise<boolean> {
  const resp = await page.request.get("/api/agent-runs?active=true", { headers: await getAuthHeaders(page) });
  if (!resp.ok()) return false;
  const runs = (await resp.json()) as Array<{ terminal_id?: string; agent: string; status: string }>;
  return runs.some((r) => r.terminal_id === terminalId && r.agent === "claude" && r.status !== "starting");
}

async function cleanup(page: Page): Promise<void> {
  const headers = await getAuthHeaders(page);
  // Archiving a Bot leaves its open items in the ledger, so close them first: other specs
  // share this hub and assert on the ledger's sections.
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
    for (const bot of (await bots.json()) as BotRow[]) {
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

/** Terminal text with all whitespace removed: soft-wrapped lines (a 390px terminal is ~45 columns) rejoin. */
async function terminalText(page: Page, terminalId: string): Promise<string> {
  return (await readTerminalBuffer(page, terminalId)).replace(/\s+/g, "");
}

function occurrences(haystack: string, needle: string): number {
  return haystack.split(needle).length - 1;
}

async function reloadAndShow(page: Page, terminalId: string, mobile: boolean): Promise<void> {
  await page.reload();
  await page
    .locator(mobile ? '[data-testid="mobile-workbench"]' : '[data-testid="tab-bar"]')
    .waitFor({ state: "visible", timeout: 20_000 });
  if (!mobile) await expandTerminalById(page, terminalId);
  await expect.poll(() => terminalText(page, terminalId), { timeout: 20_000 }).toContain("FAKE-CLAUDE");
}

interface Probe {
  terminalId: string;
  botId: string;
  asBot: Record<string, string>;
  headers: Record<string, string>;
}

/** A terminal running the fake claude, adopted as Bot "Probe" (dialog on desktop, API on the phone). */
async function adoptProbe(page: Page, mobile: boolean): Promise<Probe> {
  await openApp(page);
  await cleanup(page);
  await resetMachineState(page);
  await requestMachineControl(page);
  // Wide pty so the delivered line stays on one row where the viewport allows it.
  const terminalId = await createTerminalViaApi(page, { cwd: "/tmp", startupCommand: "claude", cols: 200, rows: 40 });
  const headers = await getAuthHeaders(page);
  await expect.poll(() => agentRunning(page, terminalId), { timeout: 30_000, intervals: [1000] }).toBe(true);

  if (mobile) {
    const resp = await page.request.post("/api/terminal-bots", {
      headers,
      data: { terminal_id: terminalId, name: "Probe", role: "验收用 Bot" },
    });
    expect(resp.ok(), await resp.text()).toBeTruthy();
    await reloadAndShow(page, terminalId, true);
    await expect(page.getByTestId("mobile-title-bar-bot")).toContainText("Probe", { timeout: 20_000 });
  } else {
    await reloadAndShow(page, terminalId, false);
    const tab = page.locator('[data-testid^="workspace-tab-"]').first();
    await tab.click({ button: "right" });
    await page.getByRole("menuitem", { name: "设为 Bot…" }).click();
    await page.getByTestId("bot-adopt-name").fill("Probe");
    await page.getByTestId("bot-adopt-role").fill("验收用 Bot");
    await page.getByTestId("bot-adopt-submit").click();
    await expect(page.getByTestId("tab-bot-name")).toHaveText("Probe");
  }
  const bots = await page.request.get("/api/terminal-bots", { headers });
  const list = (await bots.json()) as BotRow[];
  expect(list).toHaveLength(1);
  return { terminalId, botId: list[0].id, headers, asBot: { ...headers, "X-Offdesk-Terminal-Id": terminalId } };
}

/** The Bot records an item and asks about it. */
async function botAsks(
  page: Page,
  probe: Probe,
  opts: { title: string; question: string; options: string[]; recommended?: string },
): Promise<{ number: number }> {
  const made = await page.request.post("/api/work-items", {
    headers: probe.asBot,
    data: { title: opts.title, done_means: "测试全绿", status: "working" },
  });
  expect(made.ok(), await made.text()).toBeTruthy();
  const item = (await made.json()) as { number: number };
  const asked = await page.request.post("/api/bot-asks", {
    headers: probe.asBot,
    data: {
      question: opts.question,
      options: opts.options,
      ...(opts.recommended ? { recommended: opts.recommended } : {}),
      item: String(item.number),
    },
  });
  expect(asked.ok(), await asked.text()).toBeTruthy();
  return item;
}

/** Open Needs-you: the status-line popover on desktop, the full-screen panel on the phone. */
async function openNeedsYou(page: Page, mobile: boolean) {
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

async function openLedger(page: Page, mobile: boolean) {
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

for (const profile of PROFILES) {
  test.describe(`bots batch2 acceptance, ${profile.name}`, () => {
    test.use(profile.use);

    test.afterEach(async ({ page }) => {
      await cleanup(page).catch(() => {});
    });

    test(`${profile.name}: an answer is typed into the Bot's terminal once and the ledger follows`, async ({
      page,
    }) => {
      const probe = await adoptProbe(page, profile.mobile);
      const item = await botAsks(page, probe, {
        title: "合并认证重构",
        question: QUESTION,
        options: ["合并", "再等等"],
        recommended: "合并",
      });

      // --- Needs-you: the card, recommended option marked ----------------------------------
      if (profile.mobile) {
        await expect(page.getByTestId("mobile-needs-you-badge")).toHaveText("1", { timeout: 15_000 });
      }
      const surface = await openNeedsYou(page, profile.mobile);
      const card = surface.getByTestId("needs-you-bot-ask");
      await expect(card).toBeVisible({ timeout: 15_000 });
      await expect(card).toContainText("Probe");
      await expect(card).toContainText(`#${item.number}`);
      await expect(card).toContainText(QUESTION);
      const recommended = card.getByTestId("needs-you-option-1");
      await expect(recommended).toHaveAttribute("data-recommended", "true");
      await expect(recommended).toContainText("推荐");
      await expect(card.getByTestId("needs-you-option-2")).not.toHaveAttribute("data-recommended", "true");
      if (profile.mobile) {
        // Touch-friendly: every control on the card is at least 44px tall.
        for (const id of ["needs-you-option-1", "needs-you-option-2", "needs-you-skip"]) {
          const box = await card.getByTestId(id).boundingBox();
          expect(box?.height ?? 0, id).toBeGreaterThanOrEqual(43.5);
        }
        await expect(page.getByTestId("mobile-needs-you-space-toggle")).toHaveText("当前 Space：Default");
        await page.screenshot({ path: `${SHOTS}/mobile-needs-you-card.png` });
      } else {
        await expect(page.getByTestId("needs-you-space-toggle")).toHaveText("当前 Space");
        await surface.screenshot({ path: `${SHOTS}/desktop-needs-you-card.png` });
      }

      // --- Space isolation: another Space does not show the card, 「全部 Space」 does ------------
      const other = await page.request.post("/api/spaces", { headers: probe.headers, data: { name: "Other" } });
      expect(other.ok(), await other.text()).toBeTruthy();
      const otherId = ((await other.json()) as { id: string }).id;
      await page.evaluate(([key, id]) => localStorage.setItem(key, id), [ACTIVE_SPACE_KEY, otherId]);
      await reloadAndShow(page, probe.terminalId, profile.mobile);
      const otherSurface = await openNeedsYou(page, profile.mobile);
      await expect(otherSurface.getByTestId("needs-you-bot-ask")).toHaveCount(0);
      const toggle = page.getByTestId(profile.mobile ? "mobile-needs-you-space-toggle" : "needs-you-space-toggle");
      if (profile.mobile) await expect(toggle).toHaveText("当前 Space：Other");
      await toggle.click();
      await expect(toggle).toHaveText("全部 Space");
      await expect(otherSurface.getByTestId("needs-you-bot-ask")).toBeVisible();
      await closeNeedsYou(page, profile.mobile);
      await page.evaluate((key) => localStorage.removeItem(key), ACTIVE_SPACE_KEY);
      await reloadAndShow(page, probe.terminalId, profile.mobile);

      // --- answer: one click, one line typed into the terminal -----------------------------
      const answerSurface = await openNeedsYou(page, profile.mobile);
      await answerSurface.getByTestId("needs-you-bot-ask").getByTestId("needs-you-option-1").click();
      await expect
        .poll(() => terminalText(page, probe.terminalId), { timeout: 30_000, intervals: [500] })
        .toContain(DELIVERED("合并"));
      // Give the 3 s delivery loop two more ticks: it must not type the answer again.
      await page.waitForTimeout(7_000);
      const text = await terminalText(page, probe.terminalId);
      expect(occurrences(text, DELIVERED("合并"))).toBe(1);
      await expect(page.getByTestId("needs-you-bot-ask")).toHaveCount(0);
      await closeNeedsYou(page, profile.mobile);
      await page.screenshot({ path: `${SHOTS}/${profile.mobile ? "mobile" : "desktop"}-terminal-delivered.png` });

      // --- the ledger: item back in 在做 with an owner event -------------------------------
      const ledger = await openLedger(page, profile.mobile);
      const row = ledger.getByTestId("ledger-section-working").getByTestId(`ledger-item-${item.number}`);
      await expect(row).toBeVisible();
      await expect(row).toContainText("合并认证重构");
      await expect(row).toContainText("Probe");
      await expect(ledger.getByTestId("ledger-section-needs_you").getByTestId(`ledger-item-${item.number}`)).toHaveCount(0);
      if (profile.mobile) {
        const box = await ledger.boundingBox();
        expect(box?.width ?? 0).toBeGreaterThanOrEqual(389);
        await expect(ledger.getByTestId("ledger-space-toggle")).toHaveText("当前 Space：Default");
        await page.screenshot({ path: `${SHOTS}/mobile-ledger.png` });
      } else {
        await expect(ledger.getByTestId("ledger-space-toggle")).toHaveText("当前 Space：Default");
      }
      await row.click();
      const detail = ledger.getByTestId("ledger-detail");
      await expect(detail).toBeVisible();
      await expect(detail.getByTestId("ledger-event-asked")).toBeVisible();
      const answered = detail.getByTestId("ledger-event-answered");
      await expect(answered).toHaveAttribute("data-actor", "owner");
      await expect(answered).toContainText("合并");
      if (profile.mobile) await page.screenshot({ path: `${SHOTS}/mobile-ledger-detail.png` });
      await detail.getByTestId("ledger-detail-back").click();
      await page.getByTestId("ledger-close").click();
      await expect(page.getByTestId("ledger-panel")).toHaveCount(0);
    });

    test(`${profile.name}: typing in the terminal holds delivery until the 15 s guard passes`, async ({ page }) => {
      test.setTimeout(120_000);
      const probe = await adoptProbe(page, profile.mobile);
      const question = "先跑测试还是先发版";
      await botAsks(page, probe, { title: "发版", question, options: ["先跑测试", "先发版"], recommended: "先跑测试" });
      const surface = await openNeedsYou(page, profile.mobile);
      await expect(surface.getByTestId("needs-you-bot-ask")).toBeVisible({ timeout: 15_000 });
      await closeNeedsYou(page, profile.mobile);

      // A person types in the terminal through the app (the human-input path, not a cli-* device):
      // two characters and two backspaces, so the line buffer is empty again.
      const textarea = page.locator("textarea[aria-label='Terminal input']").first();
      await textarea.focus();
      await page.keyboard.type("ab");
      await page.keyboard.press("Backspace");
      await page.keyboard.press("Backspace");

      const answerSurface = await openNeedsYou(page, profile.mobile);
      await answerSurface.getByTestId("needs-you-bot-ask").getByTestId("needs-you-option-1").click();
      const typedAt = Date.now();

      // Held, not delivered: nothing reaches the terminal for ~5 s (two delivery ticks).
      await page.waitForTimeout(Math.max(0, 5_000 - (Date.now() - typedAt)));
      // Only the answer counts: since batch 3 an adopted Bot also gets a typed dossier notice
      // (「[Offdesk] 你是 Bot…」), which may arrive inside this window.
      expect(await terminalText(page, probe.terminalId)).not.toContain("主人回答了你的问题");

      // After the guard (15 s of no typing, plus up to one 3 s tick) it is delivered, once.
      const line = DELIVERED("先跑测试", question);
      await expect
        .poll(() => terminalText(page, probe.terminalId), { timeout: 30_000, intervals: [1000] })
        .toContain(line);
      expect(Date.now() - typedAt).toBeGreaterThan(10_000);
      await page.waitForTimeout(7_000);
      expect(occurrences(await terminalText(page, probe.terminalId), line)).toBe(1);
    });

    test(`${profile.name}: a stale item shows how many days it has waited`, async ({ page }) => {
      const probe = await adoptProbe(page, profile.mobile);
      const item = await botAsks(page, probe, { title: "久未更新的事", question: "还要做吗", options: ["要", "不要"] });
      // The hub derives `stale` from the item's last event (covered by hub route tests: a fresh item
      // cannot be backdated from a browser, and there is no test hook for it). Here the responses are
      // rewritten to a 5-day-old item so the UI side (badge text in Needs-you and in the ledger) is
      // exercised in both layouts.
      await page.route(/\/api\/work-items(\?|$)/, async (route) => {
        const response = await route.fetch();
        const items = (await response.json()) as Array<Record<string, unknown>>;
        await route.fulfill({
          response,
          json: items.map((i) => ({ ...i, stale: true, waited_days: 5 })),
        });
      });
      await page.route(/\/api\/needs-you(\?|$)/, async (route) => {
        const response = await route.fetch();
        const items = (await response.json()) as Array<Record<string, unknown>>;
        const ask = items.find((i) => i.kind === "bot_ask" && i.item_number === item.number);
        await route.fulfill({
          response,
          json: [
            ...items.filter((i) => i !== ask),
            ...(ask
              ? [
                  {
                    ...ask,
                    id: `bot_item:${String(ask.item_id)}`,
                    kind: "bot_item",
                    title: "久未更新的事",
                    prompt: "还要做吗",
                    stale: true,
                    waited_days: 5,
                  },
                ]
              : []),
          ],
        });
      });
      const surface = await openNeedsYou(page, profile.mobile);
      const card = surface.getByTestId("needs-you-bot-item");
      await expect(card).toBeVisible({ timeout: 15_000 });
      await expect(card.getByTestId("needs-you-stale-badge")).toHaveText("等了 5 天");
      await expect(card).toContainText(`#${item.number}`);
      await closeNeedsYou(page, profile.mobile);
      const ledger = await openLedger(page, profile.mobile);
      await expect(ledger.getByTestId("ledger-stale-badge").first()).toHaveText("等了 5 天");
    });
  });
}
