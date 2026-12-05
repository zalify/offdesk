import { test, expect, type Locator, type Page } from "@playwright/test";
import {
  createTerminalViaApi,
  getAuthHeaders,
  openApp,
  requestMachineControl,
  resetMachineState,
} from "./helpers";

// The desktop title bar is the page tab strip: 助理 · 终端 · one closable tab per open Artifact. An
// Artifact opens as its own tab and fills the content area as an overlay; the workbench stays mounted
// under it at exactly its size, so terminal panes never resize. 并排 docks it beside the workbench (the
// old right rail) and 单独打开 returns it to its tab.

const SHOTS = "e2e/artifacts/title-tabs";
const createdDrafts: string[] = [];

const COUNTER = `<!doctype html>
<html>
<head><meta charset="utf-8" /><title>Counter</title>
<style>body{font-family:system-ui,sans-serif;padding:24px;margin:0}button{padding:8px 14px;border-radius:6px;border:1px solid #888;cursor:pointer}</style>
</head>
<body>
  <h1>Counter</h1>
  <p>Count: <span id="count">0</span></p>
  <button id="inc" onclick="document.getElementById('count').textContent = String(Number(document.getElementById('count').textContent) + 1)">Increment</button>
</body>
</html>`;

async function createCounterDraft(page: Page, title: string): Promise<string> {
  const headers = await getAuthHeaders(page);
  const resp = await page.request.post("/api/drafts", {
    headers,
    data: { title, content: COUNTER, project_group: "e2e-title-tabs", tags: ["artifact"], present: true },
  });
  expect(resp.ok(), await resp.text()).toBeTruthy();
  const id = ((await resp.json()) as { id: string }).id;
  createdDrafts.push(id);
  return id;
}

async function box(locator: Locator): Promise<{ x: number; y: number; width: number; height: number }> {
  const b = await locator.boundingBox();
  expect(b).not.toBeNull();
  return b!;
}

test.describe("title bar page tabs (desktop)", () => {
  test.use({ viewport: { width: 1280, height: 800 } });

  test.afterEach(async ({ page }) => {
    const headers = await getAuthHeaders(page).catch(() => null);
    const ids = createdDrafts.splice(0);
    if (headers) {
      for (const id of ids) {
        await page.request.delete(`/api/drafts/${id}`, { headers }).catch(() => undefined);
      }
    }
    await resetMachineState(page).catch(() => {});
  });

  async function setup(page: Page): Promise<{ terminalId: string; pane: Locator }> {
    await openApp(page);
    await resetMachineState(page);
    await requestMachineControl(page);
    const terminalId = await createTerminalViaApi(page, { cwd: "/tmp", startupCommand: "printf 'tabs\\n'; sleep 600" });
    const pane = page.getByTestId(`workspace-pane-${terminalId}`);
    await expect(pane).toBeVisible({ timeout: 20_000 });
    await expect(page.getByTestId("status-drafts")).toBeVisible({ timeout: 15_000 });
    return { terminalId, pane };
  }

  test("tab strip, Artifact tab overlay keeps the workbench size, state survives tab switches", async ({ page }) => {
    test.setTimeout(240_000);
    const { pane } = await setup(page);

    // The strip: 助理 and 终端; 终端 is the page showing.
    const assistantTab = page.getByTestId("title-tab-assistant");
    const workbenchTab = page.getByTestId("title-tab-workbench");
    await expect(page.getByTestId("app-title-bar")).toBeVisible();
    await expect(assistantTab).toHaveText(/助理/);
    await expect(workbenchTab).toHaveText(/终端/);
    await expect(workbenchTab).toHaveAttribute("aria-selected", "true");
    // The rail/tab-bar page entries are gone: this strip is the one switcher.
    await expect(page.getByTestId("tab-bar-assistant")).toHaveCount(0);
    await expect(page.getByTestId("rail-page-assistant")).toHaveCount(0);

    await assistantTab.click();
    await expect(page.getByTestId("assistant-surface")).toBeVisible();
    await expect(assistantTab).toHaveAttribute("aria-selected", "true");
    await workbenchTab.click();
    await expect(page.getByTestId("assistant-surface")).toHaveCount(0);
    await expect(workbenchTab).toHaveAttribute("aria-selected", "true");
    await expect(page.evaluate(() => localStorage.getItem("offdesk:page"))).resolves.toBe("workbench");

    // Opening an Artifact adds and activates its tab.
    const before = await box(pane);
    const draftId = await createCounterDraft(page, "Counter Wireframe");
    const artifactTab = page.getByTestId(`title-tab-artifact-${draftId}`);
    await expect(artifactTab).toBeVisible({ timeout: 10_000 });
    await expect(artifactTab).toContainText("Counter Wireframe");
    await expect(artifactTab).toHaveAttribute("aria-selected", "true");
    await expect(workbenchTab).toHaveAttribute("aria-selected", "false");
    const artifactPage = page.getByTestId(`artifact-page-${draftId}`);
    await expect(artifactPage).toBeVisible();
    await expect(page.getByTestId("artifact-stage")).toHaveAttribute("data-presentation", "page");
    // Page mode: no resize handle, no expand toggle, no close X (the tab's × closes it); 并排 is offered.
    await expect(page.getByTestId("artifact-stage-resize-handle")).toHaveCount(0);
    await expect(page.getByTestId("artifact-expand-btn")).toHaveCount(0);
    await expect(page.getByTestId("artifact-close-btn")).toHaveCount(0);
    await expect(page.getByTestId("artifact-dock-btn")).toBeVisible();
    await expect(page.getByTestId("artifact-feedback-input")).toBeVisible();
    // The stored page stays what it was.
    await expect(page.evaluate(() => localStorage.getItem("offdesk:page"))).resolves.toBe("workbench");

    // The workbench pane keeps its exact box, measured under the overlay.
    await expect.poll(() => box(pane)).toEqual(before);

    // State lives in the iframe: click the counter, switch to 终端 and back, the count stays.
    const frame = artifactPage.frameLocator('[data-testid="artifact-stage-iframe"]');
    await expect(frame.locator("#count")).toHaveText("0", { timeout: 10_000 });
    await frame.locator("#inc").click();
    await frame.locator("#inc").click();
    await expect(frame.locator("#count")).toHaveText("2");
    await workbenchTab.click();
    await expect(artifactPage).toBeHidden();
    await expect(artifactPage).toHaveCount(1);
    await expect(workbenchTab).toHaveAttribute("aria-selected", "true");
    await expect(pane).toBeVisible();
    await artifactTab.click();
    await expect(artifactPage).toBeVisible();
    await expect(frame.locator("#count")).toHaveText("2");

    // The status-line entry (on 终端) re-activates the tab.
    await workbenchTab.click();
    await expect(artifactPage).toBeHidden();
    await page.getByTestId("status-artifact").click();
    await expect(artifactTab).toHaveAttribute("aria-selected", "true");
    await expect(artifactPage).toBeVisible();
    await expect(frame.locator("#count")).toHaveText("2");

    // 并排: docked beside the workbench, on 终端; 单独打开 returns it to its tab.
    await page.getByTestId("artifact-dock-btn").click();
    await expect(workbenchTab).toHaveAttribute("aria-selected", "true");
    const stage = page.getByTestId("artifact-stage");
    await expect(stage).toBeVisible();
    await expect(stage).toHaveAttribute("data-docked", "true");
    await expect(artifactTab).toHaveAttribute("data-docked", "true");
    await expect(page.getByTestId("artifact-undock-btn")).toBeVisible();
    await expect(page.getByTestId("artifact-dock-btn")).toHaveCount(0);
    const docked = await box(stage);
    const paneDocked = await box(pane);
    expect(docked.x).toBeGreaterThanOrEqual(paneDocked.x + paneDocked.width - 1);
    // The docked rail is toggled by the status-line entry.
    await page.getByTestId("status-artifact").click();
    await expect(stage).toHaveCount(0);
    await page.getByTestId("status-artifact").click();
    await expect(stage).toBeVisible();
    await page.getByTestId("artifact-undock-btn").click();
    await expect(artifactTab).toHaveAttribute("aria-selected", "true");
    await expect(artifactTab).not.toHaveAttribute("data-docked", "true");
    await expect(artifactPage).toBeVisible();
    await expect(page.getByTestId("artifact-stage")).toHaveAttribute("data-presentation", "page");

    // × closes and returns to the page it was opened from (终端); the pane box is untouched.
    await page.getByTestId(`title-tab-artifact-close-${draftId}`).click();
    await expect(artifactTab).toHaveCount(0);
    await expect(artifactPage).toHaveCount(0);
    await expect(workbenchTab).toHaveAttribute("aria-selected", "true");
    await expect.poll(() => box(pane)).toEqual(before);
    await expect(page.getByTestId("status-artifact")).toHaveCount(0);
  });

  test("middle-click closes a tab; a 7th Artifact evicts the oldest inactive tab", async ({ page }) => {
    test.setTimeout(240_000);
    await setup(page);
    const ids: string[] = [];
    for (let i = 1; i <= 6; i++) {
      ids.push(await createCounterDraft(page, `Draft ${i}`));
      await expect(page.getByTestId(`title-tab-artifact-${ids[i - 1]}`)).toHaveAttribute("aria-selected", "true");
    }
    await expect(page.locator('[data-testid^="title-tab-artifact-"][role="tab"]')).toHaveCount(6);
    // The 7th evicts the oldest inactive one (Draft 1), not the active tab.
    ids.push(await createCounterDraft(page, "Draft 7"));
    await expect(page.getByTestId(`title-tab-artifact-${ids[6]}`)).toHaveAttribute("aria-selected", "true");
    await expect(page.getByTestId(`title-tab-artifact-${ids[0]}`)).toHaveCount(0);
    await expect(page.locator('[data-testid^="title-tab-artifact-"][role="tab"]')).toHaveCount(6);

    await page.getByTestId(`title-tab-artifact-${ids[6]}`).click({ button: "middle" });
    await expect(page.getByTestId(`title-tab-artifact-${ids[6]}`)).toHaveCount(0);
    await expect(page.getByTestId("title-tab-workbench")).toHaveAttribute("aria-selected", "true");
  });

  test("screenshots: strip, Artifact tab and 并排 in Paper and Graphite", async ({ page }) => {
    test.setTimeout(240_000);
    for (const theme of ["paper", "graphite"] as const) {
      await openApp(page);
      await page.evaluate((id) => localStorage.setItem("offdesk:theme", id), theme);
      await page.reload();
      const { pane } = await setup(page);
      await expect(page.getByTestId("title-tab-workbench")).toHaveAttribute("aria-selected", "true");
      await page.mouse.move(640, 760);
      await page.screenshot({ path: `${SHOTS}/terminal-${theme}-1280x800.png` });

      const draftId = await createCounterDraft(page, "Counter Wireframe");
      await expect(page.getByTestId(`title-tab-artifact-${draftId}`)).toHaveAttribute("aria-selected", "true");
      await expect(
        page.getByTestId(`artifact-page-${draftId}`).frameLocator('[data-testid="artifact-stage-iframe"]').locator("#count"),
      ).toHaveText("0", { timeout: 10_000 });
      await page.mouse.move(640, 760);
      await page.screenshot({ path: `${SHOTS}/artifact-tab-${theme}-1280x800.png` });

      await page.getByTestId("artifact-dock-btn").click();
      await expect(page.getByTestId("artifact-stage")).toHaveAttribute("data-docked", "true");
      await expect(pane).toBeVisible();
      await page.mouse.move(640, 760);
      await page.screenshot({ path: `${SHOTS}/docked-${theme}-1280x800.png` });
    }
  });
});
