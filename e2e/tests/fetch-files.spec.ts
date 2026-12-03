import { test, expect, type Page } from "@playwright/test";
import {
  createTerminalViaApi,
  mobileTakeControl,
  expandTerminalById,
  openApp,
  readTerminalBuffer,
  requestMachineControl,
  resetMachineState,
} from "./helpers";
import { locate, readDownload } from "./fetch-files.helpers";

async function clickPath(page: Page, needle: string) {
  const { x, y } = await locate(page, needle);
  await page.mouse.move(x - 4, y);
  await page.mouse.move(x, y);
  await page.mouse.click(x, y);
}

test("clicking a bare absolute path previews the file in-app and can download it", async ({ page }) => {
  await openApp(page);
  await resetMachineState(page);
  await requestMachineControl(page);
  const id = await createTerminalViaApi(page, {
    cwd: "/tmp",
    startupCommand:
      `printf 'bare contents\\n' > /tmp/e2e-fetch-bare.txt; ` +
      `printf 'wrote /tmp/e2e-fetch-bare.txt:12:3 ok\\n'; sleep 600`,
  });
  await expandTerminalById(page, id);
  await expect.poll(() => readTerminalBuffer(page, id)).toContain("wrote /tmp/e2e-fetch-bare.txt");

  await clickPath(page, "/tmp/e2e-fetch-bare.txt");
  await expect(page.getByTestId("file-browser-preview-name")).toHaveText("e2e-fetch-bare.txt", { timeout: 15_000 });
  await expect(page.getByTestId("file-browser-preview-text")).toContainText("bare contents");
  const downloadPromise = page.waitForEvent("download", { timeout: 15_000 });
  await page.getByTestId("file-browser-preview-download").click();
  const download = await downloadPromise;
  expect(download.suggestedFilename()).toBe("e2e-fetch-bare.txt");
  expect(await readDownload(download)).toBe("bare contents\n");
});

test("clicking a ./relative path resolves against the terminal cwd", async ({ page }) => {
  await openApp(page);
  await resetMachineState(page);
  await requestMachineControl(page);
  const id = await createTerminalViaApi(page, {
    cwd: "/tmp",
    startupCommand:
      `printf 'rel contents\\n' > /tmp/e2e-fetch-rel.txt; ` +
      `printf 'see ./e2e-fetch-rel.txt now\\n'; sleep 600`,
  });
  await expandTerminalById(page, id);
  await expect.poll(() => readTerminalBuffer(page, id)).toContain("see ./e2e-fetch-rel.txt");

  await clickPath(page, "./e2e-fetch-rel.txt");
  await expect(page.getByTestId("file-browser-preview-name")).toHaveText("e2e-fetch-rel.txt", { timeout: 15_000 });
  await expect(page.getByTestId("file-browser-preview-text")).toContainText("rel contents");
});

test("a missing file shows an error notice instead of downloading", async ({ page }) => {
  await openApp(page);
  await resetMachineState(page);
  await requestMachineControl(page);
  const id = await createTerminalViaApi(page, {
    cwd: "/tmp",
    startupCommand: `printf 'gone /tmp/e2e-no/such-file.txt\\n'; sleep 600`,
  });
  await expandTerminalById(page, id);
  await expect.poll(() => readTerminalBuffer(page, id)).toContain("gone /tmp/e2e-no");
  await clickPath(page, "/tmp/e2e-no/such-file.txt");
  await expect(page.getByTestId("offdesk-notice")).toContainText("such-file.txt not found");
});

test("clicking an OSC 8 file link previews the file in-app", async ({ page }) => {
  await openApp(page);
  await resetMachineState(page);
  await requestMachineControl(page);
  const id = await createTerminalViaApi(page, {
    cwd: "/tmp",
    startupCommand:
      `printf '中文内容\\n' > '/tmp/e2e osc 文件.txt'; ` +
      `printf '\\033]8;;file://h/tmp/e2e%%20osc%%20文件.txt\\033\\\\OSC_LINK\\033]8;;\\033\\\\\\n'; sleep 600`,
  });
  await expandTerminalById(page, id);
  await expect.poll(() => readTerminalBuffer(page, id)).toContain("OSC_LINK");

  await clickPath(page, "OSC_LINK");
  await expect(page.getByTestId("file-browser-preview-name")).toHaveText("e2e osc 文件.txt", { timeout: 15_000 });
  await expect(page.getByTestId("file-browser-preview-text")).toContainText("中文内容");
});
