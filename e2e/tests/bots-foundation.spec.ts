import { test, expect, type Page } from "@playwright/test";
import { getAuthHeaders, openApp } from "./helpers";

// Bots batch 1 ("foundation"): a brand-new user with no Space gets guided
// inline to create one, enable its manager Bot, and get a first reply, with
// the manager running in the Space's default directory and no raw errors.
//
// The engine is the fake `agy` CLI installed in the node image
// (e2e/fake-agy.py); it echoes the cwd it was spawned in.

const SPACE_DIR = "/opt/offdesk";

async function deleteAllSpaces(page: Page): Promise<void> {
  const headers = await getAuthHeaders(page);
  const resp = await page.request.get("/api/spaces", { headers });
  expect(resp.ok(), await resp.text()).toBeTruthy();
  const spaces = (await resp.json()) as Array<{ id: string }>;
  for (const space of spaces) {
    await page.request.delete(`/api/spaces/${encodeURIComponent(space.id)}`, { headers });
  }
}

async function deleteAllBotSessions(page: Page): Promise<void> {
  const headers = await getAuthHeaders(page);
  const resp = await page.request.get("/api/agent-sessions", { headers });
  if (!resp.ok()) return;
  const sessions = (await resp.json()) as Array<{ id: string; machine_id: string }>;
  for (const s of sessions) {
    await page.request.delete(
      `/api/machines/${encodeURIComponent(s.machine_id)}/agent-sessions/${encodeURIComponent(s.id)}`,
      { headers },
    );
  }
}

test.describe("bots foundation", () => {
  test.afterEach(async ({ page }) => {
    await deleteAllBotSessions(page).catch(() => {});
    await deleteAllSpaces(page).catch(() => {});
  });

  test("fresh user: create Space with directory, enable manager, get a reply in that directory", async ({
    page,
  }) => {
    await openApp(page);
    await deleteAllBotSessions(page);
    await deleteAllSpaces(page);

    await page.getByTestId("status-bot-chat").click();
    const workspace = page.getByTestId("bot-chat-workspace");
    await expect(workspace).toBeVisible();

    // No Space yet: inline guidance, never a dead end.
    const setup = workspace.getByTestId("bots-setup");
    await expect(setup).toBeVisible();
    await expect(setup.getByText("创建你的第一个 Space")).toBeVisible();

    // The composer is disabled with an explanation until a manager exists.
    await expect(workspace.getByTestId("bots-composer")).toBeDisabled();
    await expect(workspace.getByTestId("bots-send")).toBeDisabled();
    await expect(workspace.getByTestId("composer-disabled-note")).toBeVisible();

    // The four legacy surfaces are hidden.
    await expect(workspace.getByText("ROOMS", { exact: true })).toHaveCount(0);
    await expect(workspace.getByText("general", { exact: true })).toHaveCount(0);
    await expect(workspace.getByTitle("New room")).toHaveCount(0);

    // The submit button explains itself while required fields are missing.
    await expect(setup.getByTestId("bots-setup-blocker")).toBeVisible();

    await setup.getByTestId("bots-setup-name").fill("E2E 项目");
    await setup.getByTestId("bots-setup-cwd").fill(SPACE_DIR);
    await setup.getByTestId("bots-setup-engine").selectOption("antigravity");
    await expect(setup.getByTestId("bots-setup-blocker")).toHaveCount(0);
    await setup.getByTestId("bots-setup-submit").click();

    // The manager is selected by default, with a handle and a short role line
    // instead of the raw system prompt.
    await expect(workspace.getByTestId("bots-manager-entry")).toBeVisible();
    await expect(workspace.getByText("@offdesk-bot").first()).toBeVisible();
    await expect(workspace.getByText("Space 经理").first()).toBeVisible();
    await expect(workspace.getByText(/You are Offdesk Bot/)).toHaveCount(0);
    await expect(workspace.getByTestId("bots-error-banner")).toHaveCount(0);

    // The Space now carries the directory the user entered.
    const spacesResp = await page.request.get("/api/spaces", {
      headers: await getAuthHeaders(page),
    });
    const spaces = (await spacesResp.json()) as Array<{ name: string; default_cwd: string | null }>;
    expect(spaces).toHaveLength(1);
    expect(spaces[0].default_cwd).toBe(SPACE_DIR);

    // Send a message; the manager replies from the Space's directory.
    const composer = workspace.getByTestId("bots-composer");
    await expect(composer).toBeEnabled();
    await composer.fill("你好，介绍一下你自己");
    await workspace.getByTestId("bots-send").click();

    await expect(workspace.getByText(`FAKE-MANAGER cwd=${SPACE_DIR}`)).toBeVisible({
      timeout: 30_000,
    });
    await expect(workspace.getByTestId("bots-error-banner")).toHaveCount(0);
  });
});
