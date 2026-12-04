import { expect, test, type Page } from "@playwright/test";

import {
  createTerminalViaApi,
  expandTerminalById,
  openApp,
  requestMachineControl,
  resetMachineState,
} from "./helpers";

// Chat view of a terminal tab must open at the BOTTOM of the transcript (latest
// messages), like any chat app, and re-pin there after every terminal -> chat
// switch. The transcript endpoint is mocked so the spec controls its length and
// so the content (markdown + code blocks) lays out taller after first paint.

const MESSAGE_COUNT = 80;

function buildMessages() {
  const out: Array<{ id: string; role: "user" | "agent" | "tool"; text: string; at_ms: number }> =
    [];
  for (let i = 0; i < MESSAGE_COUNT; i++) {
    const role = i % 2 === 0 ? "user" : "agent";
    out.push({
      id: `0:${i + 1}`,
      role,
      at_ms: 1_700_000_000_000 + i * 1000,
      text:
        role === "user"
          ? `Question number ${i}`
          : `Answer number ${i}\n\n- first point\n- second point\n\n\`\`\`ts\nconst value${i} = ${i};\nconsole.log(value${i});\n\`\`\``,
    });
  }
  out.push({
    id: `0:${MESSAGE_COUNT + 1}`,
    role: "agent",
    at_ms: 1_700_000_000_000 + MESSAGE_COUNT * 1000,
    text: "LAST-MESSAGE-MARKER",
  });
  return out;
}

async function mockTranscript(page: Page): Promise<void> {
  const messages = buildMessages();
  await page.route("**/api/machines/*/terminals/*/transcript*", async (route) => {
    const url = new URL(route.request().url());
    // Incremental polls (`after=<id>`) have nothing new.
    const body = url.searchParams.get("after")
      ? { messages: [], found: true }
      : { messages, found: true };
    await route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify(body),
    });
  });
}

async function distanceFromBottom(page: Page): Promise<number> {
  return page.evaluate(() => {
    const overlay = document.querySelector("[data-testid='terminal-chat-overlay']");
    // The transcript scroller is the overlay's first child.
    const el = overlay?.firstElementChild as HTMLElement | null;
    if (!el) return Number.POSITIVE_INFINITY;
    return el.scrollHeight - el.scrollTop - el.clientHeight;
  });
}

async function expectChatAtBottom(page: Page): Promise<void> {
  await expect(page.getByTestId("terminal-chat-overlay")).toBeVisible();
  await expect(page.getByText("LAST-MESSAGE-MARKER")).toBeVisible();
  // Let layout settle (markdown / code rendering) before asserting.
  await expect.poll(() => distanceFromBottom(page), { timeout: 5_000 }).toBeLessThan(8);
  const scrollable = await page.evaluate(() => {
    const el = document.querySelector("[data-testid='terminal-chat-overlay']")
      ?.firstElementChild as HTMLElement;
    return el.scrollHeight > el.clientHeight + 200;
  });
  expect(scrollable, "transcript must overflow for this test to be meaningful").toBe(true);
  await expect(page.getByText("LAST-MESSAGE-MARKER")).toBeInViewport();
}

for (const vp of [
  { name: "desktop", width: 1200, height: 800 },
  { name: "mobile width", width: 390, height: 844 },
]) test(`terminal chat view opens pinned to the latest message (${vp.name})`, async ({ page }) => {
  test.setTimeout(90_000);
  await page.setViewportSize({ width: vp.width, height: vp.height });
  await mockTranscript(page);

  await openApp(page);
  await resetMachineState(page);
  await requestMachineControl(page);
  const tid = await createTerminalViaApi(page, { cwd: "/tmp" });
  await expandTerminalById(page, tid);

  const toChat = page.getByTestId("terminal-view-toggle-chat").first();
  const toTerminal = page.getByTestId("terminal-view-toggle-terminal").first();

  await toChat.click();
  await expectChatAtBottom(page);

  // terminal -> chat -> terminal -> chat must land at the bottom again.
  await toTerminal.click();
  await expect(page.getByTestId("terminal-chat-overlay")).toHaveCount(0);
  await toChat.click();
  await expectChatAtBottom(page);

  // Scrolling up is respected: new polls must not yank the user back down.
  await page.evaluate(() => {
    const el = document.querySelector("[data-testid='terminal-chat-overlay']")
      ?.firstElementChild as HTMLElement;
    el.scrollTop = 0;
  });
  await page.waitForTimeout(3_500);
  expect(await distanceFromBottom(page)).toBeGreaterThan(200);
});
