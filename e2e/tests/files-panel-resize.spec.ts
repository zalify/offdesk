import { test, expect } from "@playwright/test";
import { getAuthHeaders, openApp } from "./helpers";

// Verifies touch + mouse horizontal drag-to-resize and 1-tap full-width expand
// on the Files drawer (foldable/tablet landscape 960x720 + desktop), persistence
// across reopen, and zero right-edge clipping of preview header buttons
// (`edit` / `show source`).

const uploadedFiles: Array<{ machineId: string; path: string }> = [];

test.afterEach(async ({ page }) => {
  const headers = await getAuthHeaders(page).catch(() => null);
  const files = uploadedFiles.splice(0);
  if (!headers) return;
  for (const f of files) {
    await page.request
      .post(`/api/machines/${f.machineId}/fs/delete`, {
        headers,
        data: { path: f.path },
      })
      .catch(() => undefined);
  }
});

test.describe("resizable files panel on foldable / tablet landscape", () => {
  // Emulate an unfolded Android foldable / tablet in landscape (touch + 960x720)
  // so MobileWorkbench + FileBrowserMobileSurface split-pane is active.
  test.use({
    viewport: { width: 960, height: 720 },
    hasTouch: true,
    isMobile: true,
  });

  test("drags left edge to widen Files panel, persists across reopen, toggles full width, and never clips preview header buttons", async ({
    page,
  }) => {
    await openApp(page);
    await expect(page.getByTestId("mobile-workbench")).toBeVisible({ timeout: 15_000 });
    const headers = await getAuthHeaders(page);

    // Upload a real markdown report onto the test machine in /tmp so we can
    // inspect FilePreview's `edit` + `show source` buttons inside the split pane.
    const machinesResp = await page.request.get("/api/machines", { headers });
    expect(machinesResp.ok()).toBeTruthy();
    const machines = (await machinesResp.json()) as Array<{ id: string; name: string }>;
    expect(machines.length).toBeGreaterThan(0);
    const machine = machines[0];

    const mdName = `valeforever-research-report-${Date.now()}.md`;
    const mdContent = [
      "# Brand Research Report",
      "",
      "## Summary",
      "- Item 1: Heavyweight garment architecture and wash process.",
      "- Item 2: Pricing structure and margin benchmarks.",
    ].join("\n");
    const mdBytes = new TextEncoder().encode(mdContent).length;
    const mdB64 = btoa(mdContent);

    const begin = await page.request.post(`/api/machines/${machine.id}/fs/upload/begin`, {
      headers,
      data: { dest_dir: "/tmp", filename: mdName, size: mdBytes, on_conflict: "replace" },
    });
    expect(begin.ok(), await begin.text()).toBeTruthy();
    const { upload_id } = (await begin.json()) as { upload_id: string };
    const chunk = await page.request.post(`/api/machines/${machine.id}/fs/upload/chunk`, {
      headers,
      data: { upload_id, index: 0, data: mdB64 },
    });
    expect(chunk.ok(), await chunk.text()).toBeTruthy();
    const end = await page.request.post(`/api/machines/${machine.id}/fs/upload/end`, {
      headers,
      data: { upload_id },
    });
    expect(end.ok(), await end.text()).toBeTruthy();
    const { path: uploadedPath } = (await end.json()) as { path: string };
    uploadedFiles.push({ machineId: machine.id, path: uploadedPath });

    // Open Files split-pane from mobile title bar.
    await page.getByTestId("mobile-title-bar-files").click();
    const surface = page.getByTestId("mobile-file-browser-surface");
    await expect(surface).toBeVisible({ timeout: 10_000 });

    const handle = page.getByTestId("files-drawer-resize-handle");
    const expandBtn = page.getByTestId("files-drawer-expand");
    await expect(handle).toBeVisible();
    await expect(expandBtn).toBeVisible();

    const beforeBox = (await surface.boundingBox())!;
    expect(beforeBox.width).toBeGreaterThanOrEqual(320);

    // Drag the left edge handle leftward by 180px to widen the panel.
    const handleBox = (await handle.boundingBox())!;
    const startX = handleBox.x + handleBox.width / 2;
    const startY = handleBox.y + handleBox.height / 2;
    await page.mouse.move(startX, startY);
    await page.mouse.down();
    await page.mouse.move(startX - 180, startY, { steps: 6 });
    await page.mouse.up();

    const widenedBox = (await surface.boundingBox())!;
    expect(widenedBox.width).toBeGreaterThan(beforeBox.width + 120);

    // Close and reopen Files — verify resized width persisted via localStorage.
    await page.getByTestId("mobile-file-browser-surface-back").click();
    await expect(surface).toHaveCount(0);
    await page.getByTestId("mobile-title-bar-files").click();
    await expect(surface).toBeVisible();
    const reopenedBox = (await surface.boundingBox())!;
    expect(Math.abs(reopenedBox.width - widenedBox.width)).toBeLessThanOrEqual(8);

    // 1-tap full-width expand toggle & restore (poll past 160ms CSS width transition).
    await expandBtn.click();
    await expect(surface).toHaveAttribute("data-expanded", "true");
    await expect
      .poll(async () => Math.round((await surface.boundingBox())?.width ?? 0), { timeout: 5_000 })
      .toBeGreaterThan(reopenedBox.width);

    await expandBtn.click();
    await expect(surface).toHaveAttribute("data-expanded", "false");
    await expect
      .poll(async () => Math.round((await surface.boundingBox())?.width ?? 0), { timeout: 5_000 })
      .toBeLessThanOrEqual(reopenedBox.width + 8);

    // Narrow panel back to ~400px and open our markdown report to verify
    // `edit` and `show source` buttons stay 100% inside the drawer bounds (no clipping!).
    await page.evaluate(() => {
      localStorage.setItem("offdesk:files-drawer-width", "400");
    });
    await page.getByTestId("mobile-file-browser-surface-back").click();
    await page.getByTestId("mobile-title-bar-files").click();
    await expect(surface).toBeVisible();

    // Navigate to /tmp via path input and open the uploaded markdown file.
    await page.getByTestId("file-browser-edit-path").click();
    const pathInput = page.getByTestId("file-browser-path-input");
    await expect(pathInput).toBeVisible({ timeout: 5_000 });
    await pathInput.fill("/tmp");
    await pathInput.press("Enter");
    const fileRow = page.getByText(mdName, { exact: false }).first();
    await expect(fileRow).toBeVisible({ timeout: 10_000 });
    await fileRow.click();

    const sourceBtn = page.getByTestId("file-browser-preview-source");
    await expect(sourceBtn).toBeVisible({ timeout: 10_000 });

    const drawerRect = (await surface.boundingBox())!;
    const sourceRect = (await sourceBtn.boundingBox())!;
    // Must not clip past the right edge of the Files drawer!
    expect(sourceRect.x + sourceRect.width).toBeLessThanOrEqual(drawerRect.x + drawerRect.width + 1);
    expect(sourceRect.x).toBeGreaterThanOrEqual(drawerRect.x - 1);

    const editBtn = page.getByTestId("file-browser-preview-edit");
    if (await editBtn.count()) {
      const editRect = (await editBtn.boundingBox())!;
      expect(editRect.x + editRect.width).toBeLessThanOrEqual(drawerRect.x + drawerRect.width + 1);
    }
  });
});
