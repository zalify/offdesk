import { test, expect } from "@playwright/test";
import { getAuthHeaders, openApp } from "./helpers";

// Verifies Offdesk's live Artifact Stage (Claude-style Artifacts & Wireframes):
// 1. POST /api/drafts with present: true auto-opens the Artifact as its own title-bar tab (page overlay).
// 2. PATCH /api/drafts/{id} with present: true hot-reloads in-place and populates Version Switcher (v1 / Current).
// 3. Viewport presets (Desktop -> Mobile 390px -> Tablet 768px) resize the stage container cleanly;
//    「并排」 docks the stage beside the terminal (old right rail, expandable), 「单独打开」 returns it to its tab.
// 4. Two-way bridge: window.offdesk.sendPrompt(...) delivers prompt + notice; JS errors surface
//    artifact-error-banner with "Send Error to Terminal".
// 5. Preview | Code toggle displays raw source cleanly.
// 6. Mobile viewport renders Artifact Stage as a resizable bottom sheet with drag handle + fullscreen toggle.

const createdDrafts: string[] = [];

test.afterEach(async ({ page }) => {
  const headers = await getAuthHeaders(page).catch(() => null);
  const ids = createdDrafts.splice(0);
  if (!headers) return;
  for (const id of ids) {
    await page.request.delete(`/api/drafts/${id}`, { headers }).catch(() => undefined);
  }
});

const WIREFRAME_V1 = `<!doctype html>
<html>
<head>
  <meta charset="utf-8" />
  <title>Billing Wireframe v1</title>
  <style>
    body { font-family: system-ui, sans-serif; padding: 20px; margin: 0; }
    .btn { padding: 8px 14px; border-radius: 6px; border: 1px solid #888; cursor: pointer; margin-right: 8px; }
  </style>
</head>
<body>
  <h1 id="heading">Billing Settings v1</h1>
  <p>Initial wireframe layout.</p>
  <button id="prompt-btn" class="btn" onclick="window.offdesk.sendPrompt('Refine billing sidebar spacing')">Refine Sidebar</button>
  <button id="error-btn" class="btn" onclick="setTimeout(function(){ throw new Error('WireframeBoom42'); }, 0)">Trigger Error</button>
</body>
</html>`;

const WIREFRAME_V2 = `<!doctype html>
<html>
<head>
  <meta charset="utf-8" />
  <title>Billing Wireframe v2</title>
  <style>
    body { font-family: system-ui, sans-serif; padding: 20px; margin: 0; }
    .btn { padding: 8px 14px; border-radius: 6px; border: 1px solid #888; cursor: pointer; margin-right: 8px; }
  </style>
</head>
<body>
  <h1 id="heading">Billing Settings v2 Live</h1>
  <p>Hot-reloaded wireframe iteration.</p>
  <button id="prompt-btn" class="btn" onclick="window.offdesk.sendPrompt('Add annual toggle to pricing cards')">Send Prompt</button>
  <button id="error-btn" class="btn" onclick="setTimeout(function(){ throw new Error('WireframeBoom42'); }, 0)">Trigger Error</button>
</body>
</html>`;

test.describe("artifact stage desktop", () => {
  test.use({ viewport: { width: 1440, height: 900 } });

  test("auto-opens as a tab page, hot-reloads with version switcher, resizes viewports, bridges prompts & errors, and toggles code view", async ({
    page,
  }) => {
    await openApp(page);
    await expect(page.getByTestId("status-drafts")).toBeVisible({ timeout: 15_000 });
    const headers = await getAuthHeaders(page);

    // 1. POST /api/drafts with present: true auto-opens the Artifact as its own title-bar tab (page overlay).
    const createResp = await page.request.post("/api/drafts", {
      headers,
      data: {
        title: "Billing Wireframe",
        content: WIREFRAME_V1,
        project_group: "e2e-artifacts",
        tags: ["artifact", "wireframe"],
        present: true,
      },
    });
    expect(createResp.ok(), await createResp.text()).toBeTruthy();
    const created = (await createResp.json()) as { id: string };
    createdDrafts.push(created.id);

    const stage = page.getByTestId("artifact-stage");
    await expect(stage).toBeVisible({ timeout: 10_000 });
    await expect(stage).toHaveAttribute("data-presentation", "page");
    await expect(stage).toHaveAttribute("data-docked", "false");
    await expect(page.getByTestId(`title-tab-artifact-${created.id}`)).toHaveAttribute("aria-selected", "true");
    // A tab page never mounts a modal backdrop.
    await expect(page.getByTestId("artifact-stage-backdrop")).toHaveCount(0);

    const iframe = stage.frameLocator('[data-testid="artifact-stage-iframe"]');
    await expect(iframe.locator("#heading")).toHaveText("Billing Settings v1", { timeout: 10_000 });

    // 2. PATCH /api/drafts/{id} with present: true hot-reloads in-place and populates Version Switcher.
    const patchResp = await page.request.patch(`/api/drafts/${created.id}`, {
      headers,
      data: {
        content: WIREFRAME_V2,
        present: true,
      },
    });
    expect(patchResp.ok(), await patchResp.text()).toBeTruthy();

    await expect(iframe.locator("#heading")).toHaveText("Billing Settings v2 Live", {
      timeout: 10_000,
    });

    // Open Version Switcher and inspect v1, then return to Current.
    await page.getByTestId("artifact-version-btn").click();
    await expect(page.getByTestId("artifact-version-menu")).toBeVisible();
    await expect(page.getByTestId("artifact-version-v1")).toBeVisible({ timeout: 5_000 });
    await page.getByTestId("artifact-version-v1").click();

    await expect(page.getByTestId("artifact-version-banner")).toBeVisible();
    await expect(iframe.locator("#heading")).toHaveText("Billing Settings v1", { timeout: 10_000 });

    await page.getByTestId("artifact-version-back").click();
    await expect(page.getByTestId("artifact-version-banner")).toHaveCount(0);
    await expect(iframe.locator("#heading")).toHaveText("Billing Settings v2 Live", {
      timeout: 10_000,
    });

    // 3. Switch Viewport presets (Desktop -> Mobile 390px -> Tablet 768px) and verify container width.
    const viewportFrame = page.getByTestId("artifact-stage-viewport");

    await page.getByTestId("artifact-viewport-mobile").click();
    await expect(stage).toHaveAttribute("data-viewport", "mobile");
    await expect
      .poll(async () => Math.round((await viewportFrame.boundingBox())?.width ?? 0))
      .toBeLessThanOrEqual(394);
    await expect
      .poll(async () => Math.round((await viewportFrame.boundingBox())?.width ?? 0))
      .toBeGreaterThanOrEqual(386);

    // The tab page has the whole content area: Tablet (768px) fits without expanding.
    await page.getByTestId("artifact-viewport-tablet").click();
    await expect(stage).toHaveAttribute("data-viewport", "tablet");
    await expect
      .poll(async () => Math.round((await viewportFrame.boundingBox())?.width ?? 0))
      .toBeLessThanOrEqual(772);
    await expect
      .poll(async () => Math.round((await viewportFrame.boundingBox())?.width ?? 0))
      .toBeGreaterThanOrEqual(764);

    // Return to Desktop viewport, then 并排: the docked rail works; 单独打开 replaces its expand toggle.
    await page.getByTestId("artifact-viewport-desktop").click();
    await page.getByTestId("artifact-dock-btn").click();
    await expect(stage).toHaveAttribute("data-docked", "true");
    await expect(page.getByTestId("artifact-stage-backdrop")).toHaveCount(0);
    await expect(page.getByTestId("artifact-expand-btn")).toHaveCount(0);
    await expect(page.getByTestId("artifact-undock-btn")).toBeVisible();

    // 4. Two-way bridge: sendPrompt() triggers notice; uncaught JS error surfaces error banner.
    await iframe.locator("#prompt-btn").click();
    await expect(page.getByTestId("offdesk-notice")).toContainText(
      /Sent to terminal|No active terminal/,
      { timeout: 5_000 },
    );

    await iframe.locator("#error-btn").click();
    const errorBanner = page.getByTestId("artifact-error-banner");
    await expect(errorBanner).toBeVisible({ timeout: 5_000 });
    await expect(errorBanner).toContainText("WireframeBoom42");
    await expect(page.getByTestId("artifact-send-error-btn")).toBeVisible();
    await page.getByTestId("artifact-send-error-btn").click();
    await expect(page.getByTestId("offdesk-notice")).toContainText(
      /Sent error to terminal|No active terminal/,
      { timeout: 5_000 },
    );

    // 5. Switch Preview | Code mode cleanly.
    await page.getByTestId("artifact-mode-code").click();
    const codeView = page.getByTestId("artifact-stage-code");
    await expect(codeView).toBeVisible();
    await expect(codeView).toContainText("Billing Settings v2 Live");

    await page.getByTestId("artifact-mode-preview").click();
    await expect(iframe.locator("#heading")).toHaveText("Billing Settings v2 Live");
  });
});

test.describe("artifact stage mobile bottom sheet", () => {
  test.use({ viewport: { width: 390, height: 844 } });

  test("auto-opens as a resizable bottom sheet with drag handle and fullscreen toggle", async ({
    page,
  }) => {
    await openApp(page);
    const headers = await getAuthHeaders(page);

    const createResp = await page.request.post("/api/drafts", {
      headers,
      data: {
        title: "Mobile Wireframe",
        content: WIREFRAME_V1,
        project_group: "e2e-artifacts",
        tags: ["artifact"],
        present: true,
      },
    });
    expect(createResp.ok(), await createResp.text()).toBeTruthy();
    const created = (await createResp.json()) as { id: string };
    createdDrafts.push(created.id);

    const stage = page.getByTestId("artifact-stage");
    await expect(stage).toBeVisible({ timeout: 10_000 });
    await expect(stage).toHaveAttribute("data-docked", "false");
    await expect(page.getByTestId("artifact-sheet-handle")).toBeVisible();

    const expandBtn = page.getByTestId("artifact-sheet-expand");
    await expect(expandBtn).toBeVisible();
    await expandBtn.click();
    await expect(stage).toHaveAttribute("data-sheet-snap", "full");
  });
});
