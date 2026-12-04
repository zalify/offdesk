import { test, expect, type Page } from "@playwright/test";
import { getAuthHeaders, openApp, requestMachineControl, resetMachineState } from "./helpers";

// Bots batch 6, desktop Team home (docs/plans/2026-12-05-bots-batches-3-6-plan.md): the sidebar
// carries a Team section above the 「终端」 tree; the status-line 「Bots」 reveals it; the ledger
// can dock as a right-hand column and the terminal area shrinks to make room.

const SHOTS = "e2e/artifacts/bots-team-home";
const ACTIVE_SPACE_KEY = "offdesk:active-space";
const BOT_DIR = "/opt/offdesk";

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
    for (const key of Object.keys(localStorage)) {
      if (key.startsWith("offdesk:team-collapsed:") || key === "offdesk:ledger-docked") {
        localStorage.removeItem(key);
      }
    }
    localStorage.removeItem("offdesk:active-space");
    localStorage.removeItem("offdesk:sessions-sidebar");
  });
}

test.describe("bots team home: desktop", () => {
  test.use({ viewport: { width: 1280, height: 800 } });

  test.afterEach(async ({ page }) => {
    await cleanup(page).catch(() => {});
    await resetMachineState(page).catch(() => {});
  });

  test("sidebar Team section, status-line reveal, docked ledger", async ({ page }) => {
    await openApp(page);
    await cleanup(page);
    await resetMachineState(page);
    await requestMachineControl(page);
    const headers = await getAuthHeaders(page);

    const made = await page.request.post("/api/spaces", { headers, data: { name: "团队首页" } });
    expect(made.ok(), await made.text()).toBeTruthy();
    const space = (await made.json()) as { id: string };
    await page.evaluate(([key, id]) => localStorage.setItem(key, id), [ACTIVE_SPACE_KEY, space.id]);
    // The e2e helpers hide the sidebar by default; this spec is about it.
    await page.evaluate(() => localStorage.setItem("offdesk:sessions-sidebar", "shown"));
    await page.reload();
    await page.getByTestId("status-bot-chat").waitFor({ state: "visible", timeout: 20_000 });

    // An empty Space starts collapsed; the header still offers 新建 Bot. 「Bots」 expands it.
    const team = page.getByTestId("team-list");
    await expect(team).toHaveAttribute("data-collapsed", "true");
    await expect(team.getByTestId("team-new-bot")).toBeVisible();
    await expect(page.getByTestId("sessions-terminals-toggle")).toBeVisible();
    await page.getByTestId("status-bot-chat").click();
    await expect(team).toHaveAttribute("data-collapsed", "false");
    await expect(team.getByTestId("team-empty")).toContainText("这个 Space 还没有 Bot");
    await expect(team.getByTestId("team-space-select").locator("option:checked")).toHaveText("团队首页");

    // New manager through the section.
    await team.getByTestId("team-new-manager").click();
    const create = page.getByTestId("bot-create-dialog");
    await expect(create).toBeVisible();
    await create.getByTestId("bot-create-role").fill("统筹");
    await create.getByTestId("bot-create-cwd").fill(BOT_DIR);
    await create.getByTestId("bot-create-engine").selectOption("claude");
    await create.getByTestId("bot-create-submit").click();
    await expect(create).toBeHidden({ timeout: 30_000 });
    const manager = team.getByTestId("team-manager");
    await expect(manager).toContainText("经理");
    await expect(manager.getByTestId("team-status")).toBeVisible({ timeout: 20_000 });
    await page.screenshot({ path: `${SHOTS}/sidebar-team.png` });

    // Collapse persists across a reload (per Space); the terminals tree stays.
    await team.getByTestId("team-section-toggle").click();
    await expect(team).toHaveAttribute("data-collapsed", "true");
    await page.reload();
    await expect(page.getByTestId("team-list")).toHaveAttribute("data-collapsed", "true");
    // 「Bots」 expands it again.
    await page.getByTestId("status-bot-chat").click();
    await expect(page.getByTestId("team-list")).toHaveAttribute("data-collapsed", "false");

    // Hidden sidebar: 「Bots」 brings it back with the Team section open.
    await page.getByTestId("sessions-sidebar-hide").click();
    await expect(page.getByTestId("team-list")).toHaveCount(0);
    await page.getByTestId("status-bot-chat").click();
    await expect(page.getByTestId("team-list")).toBeVisible();
    await expect(page.getByTestId("team-list")).toHaveAttribute("data-collapsed", "false");
    await expect(page.getByTestId("team-manager")).toBeVisible();

    // Docked ledger: a right-hand column of ~360px; the terminal area shrinks and gives it back.
    const main = page.locator("main").first();
    const widthBefore = (await main.boundingBox())!.width;
    await page.getByTestId("ledger-open").click();
    await expect(page.getByTestId("ledger-backdrop")).toBeVisible();
    await page.getByTestId("ledger-dock-toggle").click();
    await expect(page.getByTestId("ledger-backdrop")).toHaveCount(0);
    const docked = page.getByTestId("ledger-docked");
    await expect(docked).toBeVisible();
    expect((await docked.boundingBox())!.width).toBeCloseTo(360, 0);
    await expect
      .poll(async () => (await main.boundingBox())!.width)
      .toBeLessThan(widthBefore - 300);
    await page.screenshot({ path: `${SHOTS}/ledger-docked.png` });

    // Persisted: after a reload and reopening, it docks again; unpin returns to the overlay.
    await page.reload();
    await page.getByTestId("ledger-open").click();
    await expect(page.getByTestId("ledger-docked")).toBeVisible();
    await page.getByTestId("ledger-dock-toggle").click();
    await expect(page.getByTestId("ledger-docked")).toHaveCount(0);
    await expect(page.getByTestId("ledger-backdrop")).toBeVisible();
    await page.getByTestId("ledger-close").click();
    await expect.poll(async () => (await main.boundingBox())!.width).toBeGreaterThan(widthBefore - 5);
  });
});
