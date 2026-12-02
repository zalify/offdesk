import { test, expect } from "@playwright/test";
import { getAuthHeaders, openApp } from "./helpers";

// Verifies that the built-in browser UI has been completely removed from both
// Desktop and Mobile workspaces and that clicking external links (e.g. inside
// Notes/Drafts) opens in the user's real external browser (window.open on web,
// Tauri plugin:opener|open_url on Tauri) instead of any built-in browser.

const createdDrafts: string[] = [];

test.afterEach(async ({ page }) => {
  const headers = await getAuthHeaders(page).catch(() => null);
  const ids = createdDrafts.splice(0);
  if (!headers) return;
  for (const id of ids) {
    await page.request.delete(`/api/drafts/${id}`, { headers }).catch(() => undefined);
  }
});

test.describe("built-in browser removed & external links open externally", () => {
  test.use({ viewport: { width: 1400, height: 900 } });

  test("desktop has no built-in browser buttons and clicking a Note link calls window.open externally", async ({
    page,
  }) => {
    await page.context().addInitScript(() => {
      (window as unknown as { __openedExternally: Array<{ url: string; target?: string; features?: string }> }).__openedExternally = [];
      window.open = (url?: string | URL, target?: string, features?: string) => {
        (window as unknown as { __openedExternally: Array<{ url: string; target?: string; features?: string }> }).__openedExternally.push({
          url: String(url ?? ""),
          target,
          features,
        });
        return null;
      };
    });

    await openApp(page);
    await expect(page.getByTestId("status-drafts")).toBeVisible({ timeout: 15_000 });

    // No built-in browser buttons or overlays anywhere in desktop chrome.
    await expect(page.getByTestId("tab-bar-browser")).toHaveCount(0);
    await expect(page.getByTestId("sessions-sidebar-browser")).toHaveCount(0);
    await expect(page.getByTestId("agent-browser-overlay")).toHaveCount(0);

    // Create a Note containing an external HTTPS link and click it.
    const headers = await getAuthHeaders(page);
    const linkUrl = "https://example.com/offdesk-external-test";
    const resp = await page.request.post("/api/drafts", {
      headers,
      data: {
        title: `External Link Note ${Date.now()}`,
        content: `Check [External Docs](${linkUrl}) for details.`,
        project_group: "e2e-links",
      },
    });
    expect(resp.ok(), await resp.text()).toBeTruthy();
    const created = (await resp.json()) as { id: string };
    createdDrafts.push(created.id);

    await page.getByTestId("status-drafts").click();
    const link = page.locator(`a[href="${linkUrl}"]`).first();
    await expect(link).toBeVisible({ timeout: 10_000 });
    await link.click();

    await expect
      .poll(
        async () =>
          page.evaluate(
            () =>
              (
                window as unknown as {
                  __openedExternally: Array<{ url: string; target?: string; features?: string }>;
                }
              ).__openedExternally,
          ),
        { timeout: 5_000 },
      )
      .toContainEqual({
        url: linkUrl,
        target: "_blank",
        features: "noopener,noreferrer",
      });

    // Built-in browser overlay must NEVER appear after clicking a link.
    await expect(page.getByTestId("agent-browser-overlay")).toHaveCount(0);
  });

  test("in Tauri mode, clicking an external Note link invokes plugin:opener|open_url instead of navigating WebView", async ({
    page,
  }) => {
    await openApp(page);
    await expect(page.getByTestId("status-drafts")).toBeVisible({ timeout: 15_000 });

    const headers = await getAuthHeaders(page);
    const linkUrl = "https://example.com/tauri-external-test";
    const resp = await page.request.post("/api/drafts", {
      headers,
      data: {
        title: `Tauri Link Note ${Date.now()}`,
        content: `Open [Tauri External](${linkUrl}) externally.`,
        project_group: "e2e-links",
      },
    });
    expect(resp.ok(), await resp.text()).toBeTruthy();
    const created = (await resp.json()) as { id: string };
    createdDrafts.push(created.id);

    await page.getByTestId("status-drafts").click();
    const link = page.locator(`a[href="${linkUrl}"]`).first();
    await expect(link).toBeVisible({ timeout: 10_000 });

    // Inject mock __TAURI_INTERNALS__ after boot so localhost doesn't enter the
    // desktop first-run wizard; isTauri() reads window.__TAURI_INTERNALS__ at click time.
    await page.evaluate(() => {
      const invoked: Array<{ cmd: string; args: unknown }> = [];
      (window as unknown as { __tauriInvoked: Array<{ cmd: string; args: unknown }> }).__tauriInvoked = invoked;
      (window as unknown as { __TAURI_INTERNALS__: unknown }).__TAURI_INTERNALS__ = {
        invoke: async (cmd: string, args?: unknown) => {
          invoked.push({ cmd, args });
          return null;
        },
        transformCallback: () => 0,
      };
    });

    await link.click();

    await expect
      .poll(
        async () =>
          page.evaluate(
            () =>
              (
                window as unknown as {
                  __tauriInvoked: Array<{ cmd: string; args: unknown }>;
                }
              ).__tauriInvoked.some(
                (entry) =>
                  entry.cmd === "plugin:opener|open_url" &&
                  typeof entry.args === "object" &&
                  entry.args !== null &&
                  (entry.args as { url?: string }).url === "https://example.com/tauri-external-test",
              ),
          ),
        { timeout: 5_000 },
      )
      .toBe(true);

    // Must remain on the Offdesk page and never open any built-in browser.
    await expect(page.getByTestId("agent-browser-overlay")).toHaveCount(0);
  });
});

test.describe("mobile has no built-in browser button", () => {
  test.use({ viewport: { width: 390, height: 844 } });

  test("mobile title bar omits built-in browser Globe button", async ({ page }) => {
    await openApp(page);
    await expect(page.getByTestId("mobile-workbench")).toBeVisible({ timeout: 15_000 });
    await expect(page.getByTestId("mobile-title-bar")).toBeVisible();
    await expect(page.getByTestId("mobile-title-bar-browser")).toHaveCount(0);
    await expect(page.getByTestId("mobile-agent-browser-surface")).toHaveCount(0);
  });
});
