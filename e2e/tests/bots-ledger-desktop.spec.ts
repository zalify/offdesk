import { test, expect, type Page } from "@playwright/test";
import {
  createTerminalViaApi,
  getAuthHeaders,
  openApp,
  requestMachineControl,
  resetMachineState,
} from "./helpers";

// Bots batch 2, desktop UI: adopt a terminal as a Bot from the tab menu, see its badge, answer
// the Bot's question from Needs-you (recommended option marked), see the answer land in the
// ledger as an owner event, and scope Needs-you by Space. The Bot acts through the hub API
// with the terminal id header, exactly like the `offdesk` CLI does from inside the terminal.
// (Typing the answer into a live agent is S5's acceptance e2e.)

const SHOTS = "e2e/artifacts/bots-ledger-desktop";
const ACTIVE_SPACE_KEY = "offdesk:active-space";

interface BotRow {
  id: string;
  name: string;
  terminal_id: string;
}

async function listBots(page: Page): Promise<BotRow[]> {
  const resp = await page.request.get("/api/terminal-bots", { headers: await getAuthHeaders(page) });
  expect(resp.ok(), await resp.text()).toBeTruthy();
  return (await resp.json()) as BotRow[];
}

async function cleanup(page: Page): Promise<void> {
  const headers = await getAuthHeaders(page);
  for (const bot of await listBots(page)) {
    await page.request.delete(`/api/terminal-bots/${encodeURIComponent(bot.id)}`, { headers });
  }
  const spaces = await page.request.get("/api/spaces", { headers });
  if (spaces.ok()) {
    for (const space of (await spaces.json()) as Array<{ id: string }>) {
      await page.request.delete(`/api/spaces/${encodeURIComponent(space.id)}`, { headers });
    }
  }
  await page.evaluate((key) => localStorage.removeItem(key), ACTIVE_SPACE_KEY);
}

async function reloadApp(page: Page): Promise<void> {
  await page.reload();
  await page.getByTestId("tab-bar").waitFor({ state: "visible", timeout: 20_000 });
}

test.describe("bots ledger desktop", () => {
  test.afterEach(async ({ page }) => {
    await cleanup(page).catch(() => {});
  });

  test("adopt a terminal, answer its question in Needs-you, follow it in the ledger", async ({ page }) => {
    await openApp(page);
    await cleanup(page);
    await resetMachineState(page);
    await requestMachineControl(page);
    const terminalId = await createTerminalViaApi(page, { cwd: "/tmp", startupCommand: "sleep 600" });
    const headers = await getAuthHeaders(page);
    const asBot = { ...headers, "X-Offdesk-Terminal-Id": terminalId };

    // --- adopt from the tab's context menu ---------------------------------------------
    const tab = page.locator('[data-testid^="workspace-tab-"]').first();
    await expect(tab).toBeVisible();
    await tab.click({ button: "right" });
    await page.getByRole("menuitem", { name: "设为 Bot…" }).click();
    const dialog = page.getByTestId("bot-adopt-dialog");
    await expect(dialog).toBeVisible();
    await expect(page.getByTestId("bot-adopt-submit")).toBeEnabled();
    await page.getByTestId("bot-adopt-name").fill("");
    await expect(page.getByTestId("bot-adopt-submit")).toBeDisabled();
    await page.getByTestId("bot-adopt-name").fill("Ada");
    await page.getByTestId("bot-adopt-role").fill("负责认证重构");
    await page.getByTestId("bot-adopt-submit").click();
    await expect(dialog).toHaveCount(0);

    const badge = page.getByTestId("tab-bot-badge");
    await expect(badge).toBeVisible();
    await expect(page.getByTestId("tab-bot-name")).toHaveText("Ada");
    const bots = await listBots(page);
    expect(bots).toHaveLength(1);
    expect(bots[0].terminal_id).toBe(terminalId);

    // The tab menu now offers edit / cancel instead of adopt.
    await tab.click({ button: "right" });
    await expect(page.getByRole("menuitem", { name: "编辑 Bot…" })).toBeVisible();
    await expect(page.getByRole("menuitem", { name: "取消 Bot" })).toBeVisible();
    await expect(page.getByRole("menuitem", { name: "设为 Bot…" })).toHaveCount(0);
    await page.keyboard.press("Escape");

    // --- the Bot records an item and asks a question (as the CLI would) ------------------
    const made = await page.request.post("/api/work-items", {
      headers: asBot,
      data: { title: "重构认证模块", done_means: "测试全绿", status: "working" },
    });
    expect(made.ok(), await made.text()).toBeTruthy();
    const item = (await made.json()) as { id: string; number: number };
    const asked = await page.request.post("/api/bot-asks", {
      headers: asBot,
      data: {
        question: "要不要现在合并？",
        options: ["合并", "再等等"],
        recommended: "合并",
        item: String(item.number),
      },
    });
    expect(asked.ok(), await asked.text()).toBeTruthy();

    // --- Needs-you shows the card, recommended option marked ----------------------------
    await page.getByTestId("status-needs-you").click();
    const card = page.getByTestId("needs-you-bot-ask");
    await expect(card).toBeVisible();
    await expect(card).toContainText("Ada");
    await expect(card).toContainText(`#${item.number}`);
    await expect(card).toContainText("要不要现在合并？");
    const recommended = card.getByTestId("needs-you-option-1");
    await expect(recommended).toHaveAttribute("data-recommended", "true");
    await expect(recommended).toContainText("推荐");
    await expect(card.getByTestId("needs-you-option-2")).not.toHaveAttribute("data-recommended", "true");
    await expect(card.getByTestId("needs-you-free-text")).toBeVisible();
    await expect(card.getByTestId("needs-you-skip")).toBeVisible();
    await page.getByTestId("needs-you-popover").screenshot({ path: `${SHOTS}/needs-you-card.png` });

    // --- Space filter: another Space hides the card, 「全部 Space」 brings it back ----------
    const spaceResp = await page.request.post("/api/spaces", { headers, data: { name: "Other" } });
    expect(spaceResp.ok(), await spaceResp.text()).toBeTruthy();
    const other = (await spaceResp.json()) as { id: string };
    await page.evaluate(([key, id]) => localStorage.setItem(key, id), [ACTIVE_SPACE_KEY, other.id]);
    await reloadApp(page);
    await page.getByTestId("status-needs-you").click();
    await expect(page.getByTestId("needs-you-space-toggle")).toBeVisible();
    await expect(page.getByTestId("needs-you-bot-ask")).toHaveCount(0);
    await page.getByTestId("needs-you-space-toggle").click();
    await expect(page.getByTestId("needs-you-bot-ask")).toBeVisible();
    await page.getByTestId("needs-you-space-toggle").click();
    await expect(page.getByTestId("needs-you-bot-ask")).toHaveCount(0);

    // Back to the Default Space, where the Bot lives.
    await page.evaluate((key) => localStorage.removeItem(key), ACTIVE_SPACE_KEY);
    await reloadApp(page);
    await page.getByTestId("status-needs-you").click();
    await expect(page.getByTestId("needs-you-bot-ask")).toBeVisible();

    // --- answer it -----------------------------------------------------------------------
    await page.getByTestId("needs-you-bot-ask").getByTestId("needs-you-option-1").click();
    // The terminal runs no agent, so the answer is held (never typed into a bare shell) and
    // Needs-you keeps the row with a status instead of dropping it.
    const status = page.getByTestId("needs-you-delivery-status");
    await expect(status).toContainText("终端里没有 agent，暂未送达", { timeout: 30_000 });
    await expect(page.getByTestId("needs-you-bot-ask").getByTestId("needs-you-option-1")).toHaveCount(0);

    // --- the ledger shows the item back in 在做 with an owner event ------------------------
    await page.keyboard.press("Escape");
    await page.getByTestId("ledger-open").click();
    const panel = page.getByTestId("ledger-panel");
    await expect(panel).toBeVisible();
    const row = panel.getByTestId(`ledger-section-working`).getByTestId(`ledger-item-${item.number}`);
    await expect(row).toBeVisible();
    await expect(row).toContainText("重构认证模块");
    await expect(row).toContainText("Ada");
    await expect(panel.getByTestId("ledger-section-needs_you")).toHaveCount(0);
    await panel.screenshot({ path: `${SHOTS}/ledger-list.png` });

    await row.click();
    const detail = panel.getByTestId("ledger-detail");
    await expect(detail).toBeVisible();
    await expect(detail).toContainText("测试全绿");
    await expect(detail.getByTestId("ledger-event-made")).toBeVisible();
    await expect(detail.getByTestId("ledger-event-asked")).toBeVisible();
    const answered = detail.getByTestId("ledger-event-answered");
    await expect(answered).toHaveAttribute("data-actor", "owner");
    await expect(answered).toContainText("主人");
    await expect(answered).toContainText("合并");

    // Owner actions: a required input gates the status change; a comment lands as an event.
    await detail.getByTestId("ledger-status-select").selectOption("waiting");
    await expect(detail.getByTestId("ledger-status-submit")).toBeDisabled();
    await detail.getByTestId("ledger-status-input").fill("CI 跑完");
    await detail.getByTestId("ledger-status-submit").click();
    await expect(detail.getByTestId("ledger-detail-status")).toContainText("等外部");
    await detail.getByTestId("ledger-comment-input").fill("注意别动数据库");
    await detail.getByTestId("ledger-comment-submit").click();
    await expect(detail.getByTestId("ledger-event-commented")).toContainText("注意别动数据库");
    await panel.screenshot({ path: `${SHOTS}/ledger-detail.png` });

    // Back in the list the item moved to 等外部 with what it waits on.
    await detail.getByTestId("ledger-detail-back").click();
    const waitingRow = panel.getByTestId("ledger-section-waiting").getByTestId(`ledger-item-${item.number}`);
    await expect(waitingRow).toContainText("等：CI 跑完");
    await page.getByTestId("ledger-close").click();
    await expect(page.getByTestId("ledger-panel")).toHaveCount(0);

    // Clicking the tab's avatar opens the ledger filtered to that Bot.
    await badge.click();
    await expect(page.getByTestId("ledger-panel")).toContainText("只看 Ada");
    await expect(page.getByTestId(`ledger-item-${item.number}`)).toBeVisible();
    await page.keyboard.press("Escape");

    // --- cancel the Bot: confirm text, badge goes away, terminal stays ----------------------
    await tab.click({ button: "right" });
    await page.getByRole("menuitem", { name: "取消 Bot" }).click();
    await expect(page.getByTestId("confirm-dialog")).toContainText("终端本身不受影响");
    await page.getByTestId("confirm-dialog").getByRole("button", { name: "取消 Bot" }).click();
    await expect(page.getByTestId("tab-bot-badge")).toHaveCount(0);
    await expect(tab).toBeVisible();
    expect(await listBots(page)).toHaveLength(0);
  });
});
