import { test, expect, devices, type Locator, type Page } from "@playwright/test";
import {
  getAuthHeaders,
  mobileOpenHostSheet,
  openApp,
  openNewBotDialog,
  readTerminalBuffer,
  requestMachineControl,
  resetMachineState,
} from "./helpers";

// 助理 composer: the 「排队中」 regression (an agent message between two owner sends) and pasted /
// attached images, at desktop width and at a 390px phone. One worker Bot `ann` (the fake interactive
// `claude`). The fake claude writes no session file, so the transcript is mocked (and grows as the test
// "delivers" lines); the upload, the hub queue and the terminal are real.

const SHOTS = "e2e/artifacts/assistant-attach";
const ACTIVE_SPACE_KEY = "offdesk:active-space";
const BOT_DIR = "/opt/offdesk";

const { defaultBrowserType: _ignored, ...iphone } = devices["iPhone 14"];

const PROFILES = [
  { name: "desktop", mobile: false, theme: "paper", use: { viewport: { width: 1280, height: 800 } } },
  { name: "mobile", mobile: true, theme: "graphite", use: { ...iphone, viewport: { width: 390, height: 844 } } },
] as const;

interface ApiBot {
  id: string;
  name: string;
  agent_present?: boolean;
  terminal_id: string;
  machine_id: string;
}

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
  await page.evaluate((key) => localStorage.removeItem(key), ACTIVE_SPACE_KEY);
}

async function listBots(page: Page): Promise<ApiBot[]> {
  const res = await page.request.get("/api/terminal-bots", { headers: await getAuthHeaders(page) });
  return (await res.json()) as ApiBot[];
}

const squash = (s: string) => s.replace(/\s+/g, "");

async function openBots(page: Page, mobile: boolean): Promise<Locator> {
  if (mobile) {
    await mobileOpenHostSheet(page);
    await page.getByTestId("mobile-menu-bot-chat").click();
    const panel = page.getByTestId("mobile-team-panel");
    await expect(panel).toBeVisible();
    return panel;
  }
  const list = page.getByTestId("team-list");
  await expect(list).toBeVisible();
  return list;
}

async function createAnn(page: Page, mobile: boolean): Promise<ApiBot> {
  const list = await openBots(page, mobile);
  const create = await openNewBotDialog(list, page);
  await create.getByTestId("bot-create-name").fill("ann");
  await create.getByTestId("bot-create-role").fill("写发布说明");
  await create.getByTestId("bot-create-cwd").fill(BOT_DIR);
  await create.getByTestId("bot-create-engine").selectOption("claude");
  await create.getByTestId("bot-create-submit").click();
  await expect(create).toBeHidden({ timeout: 30_000 });
  let bot: ApiBot | undefined;
  await expect
    .poll(
      async () => {
        bot = (await listBots(page)).find((b) => b.name === "ann");
        return bot?.agent_present ?? false;
      },
      { timeout: 30_000 },
    )
    .toBe(true);
  if (mobile) {
    const panel = page.getByTestId("mobile-team-panel");
    if (await panel.isVisible()) await page.getByTestId("mobile-team-back").click();
    await expect(panel).toBeHidden();
  }
  return bot!;
}

/** A mocked transcript that grows: `deliver` appends lines the way the Bot's session file would. */
async function mockGrowingTranscript(page: Page) {
  const messages: Array<{ id: string; role: string; text: string; at_ms: number }> = [];
  let seq = 100;
  await page.route("**/api/machines/*/terminals/*/transcript*", async (route) => {
    const after = new URL(route.request().url()).searchParams.get("after");
    const from = after ? messages.findIndex((m) => m.id === after) + 1 : 0;
    await route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({ messages: messages.slice(from), found: true }),
    });
  });
  return {
    deliver(role: "user" | "agent", text: string, at = Date.now()) {
      seq += 100;
      messages.push({ id: `${seq}:0`, role, text, at_ms: at });
    },
  };
}

/** Pastes `count` generated PNGs into the composer the way a browser does (ClipboardEvent + DataTransfer). */
async function pasteImages(page: Page, colors: string[]): Promise<void> {
  await page.getByTestId("assistant-input").focus();
  await page.evaluate(async (list) => {
    const target = document.querySelector('[data-testid="assistant-input"]') as HTMLElement;
    const dt = new DataTransfer();
    for (const [i, color] of list.entries()) {
      const canvas = document.createElement("canvas");
      canvas.width = 160;
      canvas.height = 100;
      const ctx = canvas.getContext("2d")!;
      ctx.fillStyle = color;
      ctx.fillRect(0, 0, 160, 100);
      ctx.fillStyle = "#ffffff";
      ctx.fillRect(16, 16 + i * 8, 80, 12);
      const blob: Blob = await new Promise((res) => canvas.toBlob((b) => res(b!), "image/png"));
      dt.items.add(new File([blob], "image.png", { type: "image/png" }));
    }
    target.dispatchEvent(new ClipboardEvent("paste", { clipboardData: dt, bubbles: true, cancelable: true }));
  }, colors);
}

for (const profile of PROFILES) {
  test.describe(`assistant attach: ${profile.name}`, () => {
    test.use(profile.use);

    test.afterEach(async ({ page }) => {
      await cleanup(page).catch(() => {});
      await resetMachineState(page).catch(() => {});
    });

    test("no stuck 排队中 behind an agent message; pasted images upload, send and render", async ({ page }) => {
      test.setTimeout(360_000);
      const mobile = profile.mobile;
      await openApp(page);
      await cleanup(page);
      await resetMachineState(page);
      await requestMachineControl(page);
      const headers = await getAuthHeaders(page);

      const made = await page.request.post("/api/spaces", { headers, data: { name: "助理附件", default_cwd: BOT_DIR } });
      expect(made.ok(), await made.text()).toBeTruthy();
      const space = (await made.json()) as { id: string };
      await page.evaluate(
        ([key, id, theme]) => {
          localStorage.setItem(key, id);
          localStorage.setItem("offdesk:sessions-sidebar", "shown");
          localStorage.setItem("offdesk:page", "workbench");
          localStorage.setItem("offdesk:theme", theme);
        },
        [ACTIVE_SPACE_KEY, space.id, profile.theme],
      );
      await page.reload();
      await page
        .locator(mobile ? '[data-testid="mobile-workbench"]' : '[data-testid="team-list"]')
        .waitFor({ state: "visible", timeout: 20_000 });
      const ann = await createAnn(page, mobile);
      const transcript = await mockGrowingTranscript(page);

      if (mobile) {
        await mobileOpenHostSheet(page);
        await page.getByTestId("mobile-menu-assistant").click();
      } else {
        await page.getByTestId("title-tab-assistant").click();
      }
      await expect(page.getByTestId("assistant-page")).toBeVisible();

      // a. Dispatcher not started: an image can already be attached; it uploads to the machine the send will use.
      await page.getByTestId("assistant-row-dispatcher").click();
      await expect(page.getByTestId("assistant-thread-name")).toHaveText("调度");
      await expect(page.getByTestId("assistant-attach")).toBeEnabled();
      await pasteImages(page, ["#3b6ea8"]);
      await expect(page.getByTestId("assistant-attachment")).toHaveAttribute("data-state", "done", { timeout: 30_000 });
      await page.getByTestId("assistant-attachment-remove").click();
      await expect(page.getByTestId("assistant-attachment")).toHaveCount(0);
      if (mobile) await page.getByTestId("assistant-back").click();

      // b. Regression: an agent line sits between two owner sends; each owner line retires its own bubble.
      await page.getByTestId("assistant-row-ann").click();
      await expect(page.getByTestId("assistant-thread-name")).toHaveText("ann");
      const input = page.getByTestId("assistant-input");
      const ownerLine = (text: string) => page.getByTestId("assistant-owner-message").filter({ hasText: text });
      await input.fill("你好");
      await page.getByTestId("assistant-send").click();
      await expect(ownerLine("你好").getByTestId("assistant-queued")).toBeVisible();
      transcript.deliver("user", "[Offdesk] 主人：你好");
      await expect(page.getByTestId("assistant-queued")).toHaveCount(0, { timeout: 20_000 });
      transcript.deliver("agent", "你好，我在。");
      await expect(page.getByTestId("assistant-message").filter({ hasText: "你好，我在" })).toBeVisible({ timeout: 20_000 });

      await input.fill("看一下当前项目是什么情况了");
      await page.keyboard.press("Enter");
      await expect(ownerLine("看一下当前项目").getByTestId("assistant-queued")).toBeVisible();
      transcript.deliver("user", "[Offdesk] 主人：看一下当前项目是什么情况了");
      await expect(page.getByTestId("assistant-queued")).toHaveCount(0, { timeout: 20_000 });
      await expect(ownerLine("看一下当前项目")).toHaveCount(1);

      // c. Paste two images: chips appear, upload, the thumbnails are 48px; send waits for the uploads.
      await pasteImages(page, ["#3b6ea8", "#b4381f"]);
      const chips = page.getByTestId("assistant-attachment");
      await expect(chips).toHaveCount(2);
      for (const chip of await chips.all()) {
        const box = await chip.boundingBox();
        expect(Math.round(box!.width)).toBe(48);
        expect(Math.round(box!.height)).toBe(48);
      }
      await expect(chips.first()).toHaveAttribute("data-state", "done", { timeout: 30_000 });
      await expect(chips.nth(1)).toHaveAttribute("data-state", "done", { timeout: 30_000 });
      await expect(page.getByTestId("assistant-send")).toBeEnabled();
      if (mobile) {
        const attach = await page.getByTestId("assistant-attach").boundingBox();
        expect(attach!.width).toBeGreaterThanOrEqual(44);
        expect(attach!.height).toBeGreaterThanOrEqual(44);
      }
      await input.fill("看看这两张图");
      await page.screenshot({ path: `${SHOTS}/${profile.name}-${profile.theme}-composer-chips.png` });

      // d. Send: one message, the optimistic bubble shows the thumbnails, the hub gets one line with both paths.
      await page.getByTestId("assistant-send").click();
      const sent = ownerLine("看看这两张图");
      await expect(sent.getByTestId("assistant-message-image")).toHaveCount(2);
      await expect(sent.getByTestId("assistant-queued")).toBeVisible();
      await expect(page.getByTestId("assistant-attachment")).toHaveCount(0);
      let hubText = "";
      await expect
        .poll(
          async () => {
            const res = await page.request.get(`/api/bot-messages?bot_id=${encodeURIComponent(ann.id)}&limit=50`, { headers });
            const rows = (await res.json()) as Array<{ text: string; delivery_status: string }>;
            const row = rows.find((m) => m.text.includes("看看这两张图"));
            hubText = row?.text ?? "";
            return row?.delivery_status ?? "none";
          },
          { timeout: 90_000, message: "the message with the images is delivered" },
        )
        .toBe("delivered");
      const paths = [...hubText.matchAll(/\[Attached image: ([^\]]+)\]/g)].map((m) => m[1]);
      expect(paths).toHaveLength(2);
      expect(hubText).not.toMatch(/[\r\n]/);
      if (!mobile) {
        await expect
          .poll(async () => squash(await readTerminalBuffer(page, ann.terminal_id)), { timeout: 45_000 })
          .toContain(squash("FAKE-CLAUDE GOT:") + squash("[Offdesk] 主人：看看这两张图") + squash(`[Attached image: ${paths[0]}]`));
      }
      // The files are on the machine, and are PNGs.
      for (const path of paths) {
        const res = await page.request.get(
          `/api/machines/${ann.machine_id}/fs/read_range?path=${encodeURIComponent(path)}&offset=0&length=64`,
          { headers },
        );
        expect(res.ok(), await res.text()).toBeTruthy();
        const body = (await res.json()) as { size: number; data_base64: string };
        expect(body.size).toBeGreaterThan(100);
        expect(body.data_base64.startsWith("iVBORw0KGgo")).toBe(true);
      }

      // e. The transcript carries the line: the bubble retires and the thread draws the thumbnails from the machine.
      transcript.deliver("user", `[Offdesk] 主人：${hubText.replace(/^\[Offdesk\] 主人[:：]\s*/, "")}`);
      await expect(page.getByTestId("assistant-queued")).toHaveCount(0, { timeout: 20_000 });
      const delivered = ownerLine("看看这两张图");
      await expect(delivered).toHaveCount(1);
      await expect(delivered).not.toContainText("Attached image");
      const thumbs = delivered.getByTestId("assistant-message-image");
      await expect(thumbs).toHaveCount(2);
      await expect(thumbs.first()).toHaveAttribute("data-loaded", "true", { timeout: 20_000 });
      await expect(thumbs.nth(1)).toHaveAttribute("data-loaded", "true", { timeout: 20_000 });
      await page.mouse.move(2, 2);
      await page.screenshot({ path: `${SHOTS}/${profile.name}-${profile.theme}-thread-images.png` });

      // f. A file that cannot be read shows its name instead of a broken image.
      transcript.deliver("user", "[Offdesk] 主人：丢了的图 [Attached image: /tmp/definitely-missing.png]");
      await expect(page.getByTestId("assistant-message-file").filter({ hasText: "definitely-missing.png" })).toBeVisible({ timeout: 20_000 });

      // g. A non-image is refused in Chinese.
      await page.getByTestId("assistant-input").focus();
      await page.evaluate(() => {
        const input = document.querySelector('[data-testid="assistant-attach-input"]') as HTMLInputElement;
        const dt = new DataTransfer();
        dt.items.add(new File(["x"], "notes.pdf", { type: "application/pdf" }));
        input.files = dt.files;
        input.dispatchEvent(new Event("change", { bubbles: true }));
      });
      await expect(page.getByTestId("assistant-composer-error")).toContainText("只支持");
      await expect(page.getByTestId("assistant-attachment")).toHaveCount(0);
    });
  });
}
