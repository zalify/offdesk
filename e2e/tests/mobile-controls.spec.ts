import { test, expect, devices } from "@playwright/test";
import type { Page } from "@playwright/test";

import {
  createWorkspaceGroupViaApi,
  createTerminalViaApi,
  destroyAllTerminals,
  expandTerminalById,
  getImmersiveTerminal,
  listTerminals,
  listWorkspaceGroupsViaApi,
  longPressTitleBar,
  mobileOpenHostSheet,
  mobileTakeControl,
  openApp,
  readTerminalBuffer,
  requestMachineControl,
  resetMachineState,
  swipeTitleBar,
  mobileNewTerminalButton,
  mobileCloseSheet,
} from "./helpers";

test.use({
  ...devices["iPhone 14"],
  browserName: "chromium",
});

test("mobile terminal flow works inside the responsive web shell", async ({ page }) => {
  await openApp(page);
  await resetMachineState(page);

  // The mobile shell is title bar (top) + terminal (middle) + key bar
  // (bottom). With no terminals it shows the bar and a centered
  // "Start terminal" empty state; the start button needs control.
  await expect(page.getByTestId("mobile-workbench")).toBeVisible();
  await expect(page.getByTestId("mobile-title-bar")).toBeVisible();
  await expect(page.getByTestId("mobile-title-bar-dot")).toBeVisible();
  // [f] [b] [m] are 40px text squares (wireframe P04).
  await expect(page.getByTestId("mobile-title-bar-machines")).toHaveCSS(
    "width",
    "40px",
  );
  await expect(page.getByTestId("mobile-title-bar-machines")).toHaveCSS(
    "height",
    "40px",
  );
  await expect(page.getByText(/No terminals yet/)).toBeVisible();
  await expect(page.getByTestId("empty-new-terminal")).toHaveCount(0);

  // Take control from the host sheet through the monitor icon.
  await mobileTakeControl(page);
  await expect(page.getByTestId("empty-new-terminal")).toBeVisible();

  // Create a terminal — the shell opens straight into it.
  await page.getByTestId("empty-new-terminal").click();
  await expect(getImmersiveTerminal(page)).toBeVisible();

  // The title bar now identifies the session; the key bar surfaces the
  // keyboard toggle while controlling.
  const [terminal] = await listTerminals(page);
  expect(terminal).toBeDefined();
  await expect(page.getByTestId("mobile-title-bar-label")).toContainText(
    "shell",
  );
  await expect(page.getByTitle("Show keyboard")).toBeVisible();

  // Engage view-only via the host sheet: this releases control, so the
  // keyboard toggle stays in place disabled, as does the create button.
  await mobileOpenHostSheet(page);
  await expect(page.getByTestId("mobile-control-toggle")).toHaveText(
    "View only",
  );
  await page.getByTestId("mobile-control-toggle").click();
  await expect(await mobileNewTerminalButton(page)).toBeDisabled();
  await mobileCloseSheet(page);
  // The keys do nothing in view only: the key bar says so instead, and the
  // title bar's subtitle names the state.
  await expect(page.getByTestId("extended-keybar-view-only")).toBeVisible();
  await expect(page.getByTitle("Show keyboard")).toHaveCount(0);
  await expect(page.getByTestId("mobile-title-bar-control")).toHaveText("· view only");

  // Unlock from the key bar without claiming; Take control stays explicit.
  await mobileOpenHostSheet(page);
  await expect(page.getByTestId("mobile-control-toggle")).toHaveText(
    "Unlock view only",
  );
  await mobileCloseSheet(page);
  await page.getByTestId("extended-keybar-view-only-off").click();
  await expect(page.getByTitle("Show keyboard")).toBeEnabled();
  await expect(page.getByTestId("mobile-title-bar-control")).toHaveText("· watching");

  // Take control back.
  await mobileTakeControl(page);
  await expect(await mobileNewTerminalButton(page)).toBeEnabled();
  await mobileCloseSheet(page);
  // In control is the usual state: the title bar shows nothing for it.
  await expect(page.getByTestId("mobile-title-bar-control")).toHaveCount(0);

  // Destroy via API → the shell returns to the empty state.
  const deviceId = await page.evaluate(() => sessionStorage.getItem("tc-device-id"));
  const token = await page.evaluate(() => localStorage.getItem("offdesk:token"));
  const resp = await page.request.delete(
    `/api/machines/${terminal.machine_id}/terminals/${terminal.id}?device_id=${encodeURIComponent(deviceId ?? "")}`,
    { headers: { Authorization: `Bearer ${token}` } },
  );
  expect(resp.ok()).toBeTruthy();
  await expect(page.getByText(/No terminals yet/)).toBeVisible();
  await expect(page.getByTestId("mobile-title-bar-label")).toContainText(
    "No terminal",
  );
});

test("mobile new terminal starts fitted without an immediate resize", async ({ page }) => {
  const terminalFramesSent: string[] = [];
  page.on("websocket", (socket) => {
    if (!socket.url().includes("/ws/terminal/")) return;
    socket.on("framesent", (frame) => {
      if (typeof frame.payload === "string") {
        terminalFramesSent.push(frame.payload);
      }
    });
  });

  await openApp(page);
  await resetMachineState(page);
  await mobileTakeControl(page);

  await page.getByTestId("empty-new-terminal").click();
  await expect(getImmersiveTerminal(page)).toBeVisible();

  await page.waitForTimeout(1_200);
  const resizeFrames = terminalFramesSent.filter((payload) =>
    payload.includes('"type":"resize"'),
  );
  // Mobile auto-fits on entry now. The server creates the terminal at our
  // estimated mobile dims; the live fit may agree (no resize) or produce
  // slightly different dims (one resize). Either is fine — what matters is
  // that the terminal isn't stuck at the desktop default 80 cols and
  // there's no resize storm.
  expect(resizeFrames.length).toBeLessThanOrEqual(1);

  const [terminal] = await listTerminals(page);
  expect(terminal.cols).toBeLessThan(80);
});

test("mobile controller refits the terminal when the visual viewport height changes", async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await openApp(page);
  await resetMachineState(page);
  await requestMachineControl(page);
  const terminalId = await createTerminalViaApi(page);

  await expect(getImmersiveTerminal(page)).toBeVisible();
  await expect.poll(() => hasXtermInstance(page, terminalId)).toBe(true);
  const initial = await getXtermViewportState(page, terminalId);
  expect(initial.rows).toBeGreaterThan(0);

  await page.setViewportSize({ width: 390, height: 500 });
  await expect
    .poll(async () => (await getXtermViewportState(page, terminalId)).rows)
    .toBeLessThan(initial.rows);
  await expect
    .poll(async () => (await getXtermViewportState(page, terminalId)).cursorVisible)
    .toBe(true);

  const compactRows = (await getXtermViewportState(page, terminalId)).rows;
  await page.setViewportSize({ width: 390, height: 844 });
  await expect
    .poll(async () => (await getXtermViewportState(page, terminalId)).rows)
    .toBeGreaterThan(compactRows);
});

test("mobile terminal only focuses after an explicit input gesture", async ({
  page,
}) => {
  await openApp(page);
  await resetMachineState(page);
  await requestMachineControl(page);
  await createTerminalViaApi(page);

  // No card list anymore — the shell shows the terminal directly.
  await expect(getImmersiveTerminal(page)).toBeVisible();

  await expect
    .poll(() => terminalHasKeyboardFocus(page), { timeout: 20_000 })
    .toBe(false);

  await page.getByTitle("Show keyboard").click();
  await expect
    .poll(() => terminalHasKeyboardFocus(page), { timeout: 20_000 })
    .toBe(true);

  await page.getByTitle("Hide keyboard").click();
  await expect
    .poll(() => terminalHasKeyboardFocus(page), { timeout: 20_000 })
    .toBe(false);

  await getImmersiveTerminal(page).click({ position: { x: 40, y: 40 } });
  await expect
    .poll(() => terminalHasKeyboardFocus(page), { timeout: 20_000 })
    .toBe(true);
});

test("mobile terminal switch does not focus the new terminal automatically", async ({
  page,
}) => {
  await openApp(page);
  await resetMachineState(page);
  await requestMachineControl(page);
  const firstTerminalId = await createTerminalViaApi(page);
  const secondTerminalId = await createTerminalViaApi(page);
  await expect(page.getByTestId("mobile-title-bar")).toBeVisible();
  await expect(getImmersiveTerminal(page)).toBeVisible();

  await page.evaluate(() => {
    if (document.activeElement instanceof HTMLElement) {
      document.activeElement.blur();
    }
  });
  await page.getByTestId("mobile-title-bar-label").click();
  await page.getByTestId(`mobile-session-row-${secondTerminalId}`).click();
  await expect(
    page.getByTestId(`workspace-pane-${secondTerminalId}`),
  ).toBeVisible();

  await expect
    .poll(() => terminalHasKeyboardFocus(page), { timeout: 20_000 })
    .toBe(false);
});

test("mobile terminal switch never shows a blank terminal", async ({ page }) => {
  // Reduced motion: the held screen goes without a fade.
  await page.emulateMedia({ reducedMotion: "reduce" });
  await openApp(page);
  await resetMachineState(page);
  await requestMachineControl(page);
  const firstTerminalId = await createTerminalViaApi(page, { cwd: "/root" });
  const secondTerminalId = await createTerminalViaApi(page, { cwd: "/tmp" });
  await showDrawnTerminal(page, firstTerminalId);

  await startSwitchFrameSampler(page, secondTerminalId);
  await page.getByTestId("mobile-title-bar-label").click();
  await page.getByTestId(`mobile-session-row-${secondTerminalId}`).click();

  await expectSwitchSettledWithoutBlankFrames(page);
  expect((await readSwitchFrames(page)).filter((frame) => frame.fading)).toHaveLength(0);
  await expect(page.getByTestId("compact-held-pane")).toHaveCount(0);
  await expect(page.getByTestId(`workspace-pane-${firstTerminalId}`)).toHaveCount(0);
});

test("mobile terminal switch over a slow link keeps the previous screen until the new one is up", async ({
  page,
}) => {
  // A remote hub: everything the incoming terminal's socket receives arrives
  // late, longer than any fixed hold timeout would wait.
  const SLOW_LINK_MS = 1500;
  let slowTerminalId: string | null = null;
  await page.routeWebSocket(/\/ws\/terminals-mux|\/ws\/terminal\//, (socket) => {
    const server = socket.connectToServer();
    const isMux = socket.url().includes("/ws/terminals-mux");
    if (!isMux && (!slowTerminalId || !socket.url().includes(slowTerminalId))) return;
    server.onMessage((message) => {
      if (slowTerminalId && (isMux || socket.url().includes(slowTerminalId))) {
        setTimeout(() => socket.send(message), SLOW_LINK_MS);
      } else {
        socket.send(message);
      }
    });
  });

  await openApp(page);
  await resetMachineState(page);
  await requestMachineControl(page);
  const firstTerminalId = await createTerminalViaApi(page, { cwd: "/root" });
  const secondTerminalId = await createTerminalViaApi(page, { cwd: "/tmp" });
  await showDrawnTerminal(page, firstTerminalId);
  slowTerminalId = secondTerminalId;

  await startSwitchFrameSampler(page, secondTerminalId);
  await page.getByTestId("mobile-title-bar-label").click();
  await page.getByTestId(`mobile-session-row-${secondTerminalId}`).click();

  // The old screen stays up, marked as switching, until the new one has
  // drawn.
  await expect(page.getByTestId("compact-switch-progress")).toBeVisible();
  await expect(
    page.getByTestId("compact-held-pane").getByTestId(`workspace-pane-${firstTerminalId}`),
  ).toHaveCount(1);

  await expectSwitchSettledWithoutBlankFrames(page);
  const frames = await readSwitchFrames(page);
  // The hold lasted through the slow link rather than giving up early,
  // then the held screen faded out over the new one: held, fading, gone.
  expect(frames.filter((frame) => frame.held).length).toBeGreaterThan(30);
  const lastHeld = frames.map((frame) => frame.held).lastIndexOf(true);
  const firstFading = frames.findIndex((frame) => frame.fading);
  expect(firstFading).toBeGreaterThan(lastHeld);
  expect(frames.slice(lastHeld + 1).every((frame) => !frame.blank)).toBe(true);
  await expect(page.getByTestId("compact-switch-progress")).toHaveCount(0);
  await expect(page.getByTestId(`workspace-pane-${firstTerminalId}`)).toHaveCount(0);
});

test("mobile app load keeps one loading screen from launch to the first drawn terminal", async ({
  page,
}) => {
  await openApp(page);
  await resetMachineState(page);
  await requestMachineControl(page);
  const terminalId = await createTerminalViaApi(page);

  // A slow Hub, as right after pairing over a remote link: the first
  // bootstrap answers late, long enough for a tip. Until a terminal has
  // drawn there is nothing to show but the loading screen; an empty machine
  // list meanwhile means "not loaded yet", not "no machines".
  await page.route("**/api/bootstrap", async (route) => {
    await new Promise((resolve) => setTimeout(resolve, 2500));
    await route.continue();
  });
  await page.addInitScript((target) => {
    type Term = {
      buffer: {
        active: {
          length: number;
          getLine: (i: number) => { translateToString: (trim: boolean) => string } | undefined;
        };
      };
    };
    const w = window as unknown as {
      __offdeskTerminals?: Map<string, Term>;
      __bootFrames?: { boot: string | null; tip: boolean; empty: boolean; drawn: boolean }[];
    };
    const frames: { boot: string | null; tip: boolean; empty: boolean; drawn: boolean }[] = [];
    w.__bootFrames = frames;
    const sample = () => {
      const boot = document.querySelector("[data-testid='boot-screen']");
      const tips = document.querySelector("[data-testid='boot-tips']");
      const term = w.__offdeskTerminals?.get(target);
      let drawn = false;
      if (term) {
        const buf = term.buffer.active;
        for (let i = 0; i < buf.length && !drawn; i++) {
          drawn = (buf.getLine(i)?.translateToString(true) ?? "").trim() !== "";
        }
      }
      frames.push({
        boot: boot?.getAttribute("data-step") ?? null,
        tip: tips ? Number(getComputedStyle(tips).opacity) > 0.5 : false,
        empty: document.querySelector("[data-testid='empty-machines']") !== null,
        drawn,
      });
      if (!(drawn && !boot) && frames.length < 3000) requestAnimationFrame(sample);
    };
    requestAnimationFrame(sample);
  }, terminalId);
  await page.reload();

  await expect(page.getByTestId("mobile-workbench")).toBeVisible({ timeout: 20_000 });
  await expect(page.getByTestId("boot-screen")).toHaveCount(0, { timeout: 20_000 });
  const frames = await page.evaluate(
    () =>
      (window as unknown as {
        __bootFrames: { boot: string | null; tip: boolean; empty: boolean; drawn: boolean }[];
      }).__bootFrames,
  );
  // From its first frame (before it, the page is still loading its script)
  // until the terminal drew, the loading screen was up; it went forward
  // through its steps (never back), a tip showed during the wait, and it
  // lifted only once the terminal was drawn under it.
  expect(frames.some((frame) => frame.empty)).toBe(false);
  const firstBoot = frames.findIndex((frame) => frame.boot !== null);
  const firstDrawn = frames.findIndex((frame) => frame.drawn);
  expect(firstBoot).toBeGreaterThanOrEqual(0);
  expect(firstDrawn).toBeGreaterThan(firstBoot);
  expect(frames.slice(firstBoot, firstDrawn).every((frame) => frame.boot !== null)).toBe(true);
  const order = ["signin", "hub", "terminal"];
  const steps = frames.slice(firstBoot).map((frame) => order.indexOf(frame.boot ?? "terminal"));
  expect(steps.every((step, i) => i === 0 || step >= steps[i - 1])).toBe(true);
  expect(frames.some((frame) => frame.boot === "terminal")).toBe(true);
  expect(frames.some((frame) => frame.tip)).toBe(true);
});

test("mobile back button returns to the previous terminal without reloading the screen", async ({
  page,
}) => {
  await openApp(page);
  await resetMachineState(page);
  await requestMachineControl(page);
  const firstTerminalId = await createTerminalViaApi(page, { cwd: "/root" });
  const secondTerminalId = await createTerminalViaApi(page, { cwd: "/tmp" });
  await showDrawnTerminal(page, secondTerminalId);
  // The app as it usually is: loaded (an update, a Hub switch, a reload) with
  // a terminal already in the URL, which Expo Router keeps in its own record
  // of the entry.
  await page.reload();
  await expect
    .poll(async () => (await readTerminalBuffer(page, secondTerminalId)).trim(), {
      timeout: 20_000,
    })
    .not.toBe("");
  await showDrawnTerminal(page, firstTerminalId);
  await showDrawnTerminal(page, secondTerminalId);

  // Android's back button is a history back in the WebView.
  await page.evaluate(() => {
    (window as unknown as { __screenBeforeBack?: Element | null }).__screenBeforeBack =
      document.querySelector("[data-testid='mobile-title-bar']");
    const w = window as unknown as { __emptyHubSeen?: boolean };
    w.__emptyHubSeen = false;
    const watch = () => {
      if (document.querySelector("[data-testid='empty-machines']")) w.__emptyHubSeen = true;
      requestAnimationFrame(watch);
    };
    requestAnimationFrame(watch);
  });
  await startSwitchFrameSampler(page, firstTerminalId);
  await page.goBack();

  await expectSwitchSettledWithoutBlankFrames(page);
  await expect(page).toHaveURL(new RegExp(`#/t/${firstTerminalId}$`));
  await expect(page.getByTestId(`workspace-pane-${firstTerminalId}`)).toBeVisible();
  // The same screen took the step back: no remount, so no empty-Hub screen
  // or reattach on the way.
  expect(
    await page.evaluate(() => {
      const w = window as unknown as {
        __screenBeforeBack?: Element | null;
        __emptyHubSeen?: boolean;
      };
      return {
        sameScreen:
          w.__screenBeforeBack != null &&
          w.__screenBeforeBack === document.querySelector("[data-testid='mobile-title-bar']"),
        emptyHubSeen: w.__emptyHubSeen,
      };
    }),
  ).toEqual({ sameScreen: true, emptyHubSeen: false });
});

test("mobile touch drag sends terminal scroll input", async ({ page }) => {
  const inputFrames: string[] = [];
  page.on("websocket", (socket) => {
    if (!socket.url().includes("/ws/terminal/")) return;
    socket.on("framesent", (frame) => {
      if (typeof frame.payload !== "string") return;
      const payload = JSON.parse(frame.payload) as
        | { type: "input"; data: string }
        | { type: string };
      if (payload.type === "input") {
        inputFrames.push(payload.data);
      }
    });
  });

  await openApp(page);
  await resetMachineState(page);
  await requestMachineControl(page);
  const terminalId = await createTerminalViaApi(page, {
    cwd: "/root",
    startupCommand: "sleep 600",
  });

  await expect(getImmersiveTerminal(page)).toBeVisible();
  await expect.poll(() => hasXtermInstance(page, terminalId)).toBe(true);
  // The drag below only emits a wheel report once its pixel travel crosses a
  // line boundary, and it reports at whichever touchmove crossed first. On a
  // fitted terminal the first move (0.65h -> 0.5h) clears a line easily and
  // reports from the middle, which is what this test asserts. Before the fit
  // lands, [data-testid='native-terminal-view'] is a few pixels tall, the first move produces
  // nothing, and the report comes from the second move at 0.35h instead —
  // roughly a sixth of the screen off, so the assertion misses by more than
  // its tolerance. hasXtermInstance is true well before the fit, so wait for
  // a real height rather than assuming.
  await expect.poll(() => terminalScreenHeight(page)).toBeGreaterThan(200);

  const terminalSize = await waitForStableXtermSize(page, terminalId);
  inputFrames.length = 0;
  await dispatchTerminalTouchDrag(page);
  const expectedCol = Math.round(terminalSize.cols / 2);
  const expectedRow = Math.round(terminalSize.rows / 2);

  await expect
    .poll(() => {
      const frame = inputFrames.map(parseWheelMouseFrame).find(Boolean);
      if (!frame) return false;
      return (
        Math.abs(frame.col - expectedCol) <= 2 &&
        Math.abs(frame.row - expectedRow) <= 2
      );
    })
    .toBe(true);
});

test("mobile title bar swipes between sessions and long-presses the current session", async ({
  page,
}) => {
  await openApp(page);
  await resetMachineState(page);
  await requestMachineControl(page);

  const firstGroup = await createWorkspaceGroupViaApi(
    page,
    `Mobile Alpha ${Date.now()}`,
  );
  const secondGroup = await createWorkspaceGroupViaApi(
    page,
    `Mobile Beta ${Date.now()}`,
  );
  const firstTerminalId = await createTerminalViaApi(page, {
    cwd: "/root",
    workspaceGroupId: firstGroup.id,
  });
  const secondTerminalId = await createTerminalViaApi(page, {
    cwd: "/tmp",
    workspaceGroupId: secondGroup.id,
  });

  await page.getByTestId("mobile-title-bar-label").click();
  await page.getByTestId(`mobile-session-row-${firstTerminalId}`).click();
  await expect(
    page.getByTestId(`workspace-pane-${firstTerminalId}`),
  ).toBeVisible();
  await expect(page.getByTestId("mobile-title-bar-label")).toHaveAttribute("aria-description", "Session 1 of 2");

  await swipeTitleBar(page, "left");
  await expect(
    page.getByTestId(`workspace-pane-${secondTerminalId}`),
  ).toBeVisible();
  await expect(page.getByTestId("mobile-title-bar-label")).toHaveAttribute("aria-description", "Session 2 of 2");

  // Long-press the bar → sheet → Close terminal (no foreground process, so
  // no confirm dialog). The shell falls back to the remaining terminal.
  await longPressTitleBar(page);
  await page.getByTestId("mobile-chip-close-terminal").click();
  await expect.poll(async () => (await listTerminals(page)).length).toBe(1);
  await expect(page.getByTestId("mobile-title-bar-label")).toHaveAttribute("aria-description", "Session 1 of 1");
  await expect(
    page.getByTestId(`workspace-pane-${firstTerminalId}`),
  ).toBeVisible();
});

test("session switcher opens with the active terminal row scrolled into view", async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await openApp(page);
  await resetMachineState(page);
  await requestMachineControl(page);

  // Enough rows that the last one starts beyond the sheet's scroll fold.
  const suffix = Date.now();
  let lastTerminalId = "";
  for (let index = 0; index < 3; index++) {
    const group = await createWorkspaceGroupViaApi(
      page,
      `Scroll ${suffix} ${index}`,
    );
    for (let pane = 0; pane < 4; pane++) {
      lastTerminalId = await createTerminalViaApi(page, {
        cwd: "/root",
        workspaceGroupId: group.id,
      });
    }
  }

  await expandTerminalById(page, lastTerminalId);
  await page.getByTestId("mobile-title-bar-label").click();
  await expect(page.getByTestId("mobile-session-switcher")).toBeVisible();
  const activeRow = page.getByTestId(`mobile-session-row-${lastTerminalId}`);
  await expect(activeRow).toHaveAttribute("aria-current", "true");
  await expect(activeRow).toBeInViewport();
});

test("session switcher row closes its terminal", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await openApp(page);
  await resetMachineState(page);
  await requestMachineControl(page);

  const suffix = Date.now();
  const group = await createWorkspaceGroupViaApi(page, `Close ${suffix}`);
  const keptTerminalId = await createTerminalViaApi(page, {
    cwd: "/root",
    workspaceGroupId: group.id,
  });
  const closedTerminalId = await createTerminalViaApi(page, {
    cwd: "/tmp",
    workspaceGroupId: group.id,
  });

  await expandTerminalById(page, keptTerminalId);
  await page.getByTestId("mobile-title-bar-label").click();
  await expect(page.getByTestId("mobile-session-switcher")).toBeVisible();

  // Holding a non-active row opens its actions; closing it there leaves the
  // switcher open. (contextmenu is Android's long-press.)
  await page.getByTestId(`mobile-session-row-${closedTerminalId}`).dispatchEvent("contextmenu");
  await page.getByTestId("mobile-chip-close-terminal").click();
  await expect(
    page.getByTestId(`mobile-session-row-${closedTerminalId}`),
  ).toHaveCount(0);
  await expect.poll(async () => (await listTerminals(page)).length).toBe(1);
  await expect(
    page.getByTestId(`mobile-session-row-${keptTerminalId}`),
  ).toBeVisible();
});

test("a terminal closed elsewhere hands the title bar to the next terminal", async ({
  page,
}) => {
  await openApp(page);
  await resetMachineState(page);
  await requestMachineControl(page);

  const closedTerminalId = await createTerminalViaApi(page, { cwd: "/tmp" });
  await expandTerminalById(page, closedTerminalId);

  // Another device closes the terminal this phone is showing, then a new one
  // starts. The phone must follow the terminal that exists, not the closed one.
  await destroyAllTerminals(page);
  const nextTerminalId = await createTerminalViaApi(page, { cwd: "/root" });

  await expect(page.getByTestId("mobile-title-bar-label")).not.toHaveText(/No terminal/);
  await page.getByTestId("mobile-title-bar-label").click();
  const switcher = page.getByTestId("mobile-session-switcher");
  await expect(switcher.getByTestId(`mobile-session-row-${nextTerminalId}`)).toBeVisible();
  await expect(switcher.getByTestId("mobile-session-position")).toHaveText("1/1");
});

test("mobile title bar and grouped switcher expose titles, host stats, and create-current-group", async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await openApp(page);
  await resetMachineState(page);
  await requestMachineControl(page);

  const suffix = Date.now();
  const firstGroup = await createWorkspaceGroupViaApi(
    page,
    `Switcher Alpha ${suffix}`,
  );
  const secondGroup = await createWorkspaceGroupViaApi(
    page,
    `Switcher Beta ${suffix}`,
  );
  const firstTerminalId = await createTerminalViaApi(page, {
    cwd: "/root",
    workspaceGroupId: firstGroup.id,
  });
  const secondTerminalId = await createTerminalViaApi(page, {
    cwd: "/tmp",
    workspaceGroupId: secondGroup.id,
  });

  await page.getByTestId("mobile-title-bar-label").click();
  const sheet = page.getByTestId("mobile-session-switcher");
  await expect(sheet).toBeVisible();
  await page.getByTestId(`mobile-session-row-${firstTerminalId}`).click();
  await expect(page.getByTestId("mobile-title-bar-label")).toContainText(
    firstGroup.name,
  );
  await expect(page.getByTestId("mobile-title-bar-label")).toContainText(
    "shell",
  );
  await expect(page.getByTestId("mobile-title-bar-label")).toHaveAttribute("aria-description", "Session 1 of 2");

  await page.getByTestId("mobile-title-bar-label").click();
  await expect(sheet).toBeVisible();
  // Each tab is a header: its name and how many terminals it has.
  for (const group of [firstGroup, secondGroup]) {
    const groupHeader = page.getByTestId(`mobile-session-group-${group.id}`);
    await expect(groupHeader).toContainText(group.name);
    await expect(groupHeader.locator(".odk-sessions-group-count")).toHaveText("1");
  }
  await expect(
    page.getByTestId("mobile-session-switcher-new-terminal"),
  ).toBeVisible();
  await expect(
    page.getByTestId(`mobile-session-row-${firstTerminalId}`),
  ).toHaveAttribute("aria-current", "true");
  // One header row: the machine and its round trip; its load is in Machines.
  const header = page.getByTestId("mobile-session-header");
  await expect(header).toBeVisible();
  await expect(page.getByTestId("mobile-host-button")).toContainText("e2e-machine");
  await expect(page.getByTestId("mobile-session-header-rtt")).toHaveText(
    /^(—|\d+ms)$/,
  );

  for (const terminalId of [firstTerminalId, secondTerminalId]) {
    const row = page.getByTestId(`mobile-session-row-${terminalId}`);
    await expect(row).toContainText("shell");
  }

  await page.getByTestId(`mobile-session-row-${firstTerminalId}`).click();
  const beforeIds = (await listTerminals(page)).map((terminal) => terminal.id);
  await (await mobileNewTerminalButton(page)).click();
  await expect.poll(async () => (await listTerminals(page)).length).toBe(3);
  const created = (await listTerminals(page)).find(
    (terminal) => !beforeIds.includes(terminal.id),
  );
  expect(created).toBeDefined();
  expect(created?.cwd).toBe("/root");
  expect(created?.workspace_group_id).toBe(firstGroup.id);
  await expect(page.getByTestId(`workspace-pane-${created!.id}`)).toBeVisible();
  // Mobile LRU keep-alive keeps the newly created active terminal and the
  // previously visited terminal warm (while unvisited terminals stay cold).
  await expect
    .poll(async () => (await getMountedXtermIds(page)).sort())
    .toEqual([created!.id, firstTerminalId].sort());
});

test("the mobile session sheet lists the latest output first and Machines shows each machine's load", async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await openApp(page);
  await resetMachineState(page);
  await requestMachineControl(page);

  const suffix = Date.now();
  const firstGroup = await createWorkspaceGroupViaApi(page, `Recent Alpha ${suffix}`);
  const secondGroup = await createWorkspaceGroupViaApi(page, `Recent Beta ${suffix}`);
  const firstTerminalId = await createTerminalViaApi(page, {
    cwd: "/root",
    workspaceGroupId: firstGroup.id,
  });
  const secondTerminalId = await createTerminalViaApi(page, {
    cwd: "/tmp",
    workspaceGroupId: secondGroup.id,
  });

  await page.getByTestId("mobile-title-bar-label").click();
  const sheet = page.getByTestId("mobile-session-switcher");
  await expect(sheet).toBeVisible();

  // Off by default: rows sit under their tab.
  const order = sheet.getByTestId("mobile-session-order");
  await expect(order).toHaveAttribute("aria-pressed", "false");
  await expect(sheet.getByTestId(`mobile-session-group-${firstGroup.id}`)).toBeVisible();

  // On: one flat list, no tab headers, each row naming its tab.
  await order.click();
  await expect(order).toHaveAttribute("aria-pressed", "true");
  const recent = sheet.getByTestId("mobile-session-recent");
  await expect(recent).toBeVisible();
  await expect(sheet.getByTestId(`mobile-session-group-${firstGroup.id}`)).toHaveCount(0);
  await expect(recent.getByTestId(`mobile-session-row-${firstTerminalId}`)).toContainText(firstGroup.name);
  await expect(recent.getByTestId(`mobile-session-row-${secondTerminalId}`)).toContainText(secondGroup.name);

  // The choice is kept on this device, as the desktop sidebar's is.
  await page.reload();
  await page.getByTestId("mobile-title-bar-label").click();
  await expect(sheet.getByTestId("mobile-session-order")).toHaveAttribute("aria-pressed", "true");

  // The machine's cpu, mem and disk: bars beside its name, numbers in Machines.
  await expect(sheet.getByTestId("tab-bar-meters")).toBeVisible({ timeout: 15_000 });
  await page.getByTestId("mobile-host-button").click();
  const load = page.locator('[data-testid^="mobile-host-load-"]').first();
  await expect(load).toHaveText(/cpu \d+%( · mem \d+%)?( · disk \d+%)?/);

  // Back to tabs for the tests after this one.
  await page.evaluate(() => localStorage.removeItem("offdesk:sessions-order"));
});

test("the mobile session sheet renames, moves, reorders, adds and closes tabs", async ({ page }) => {
  await openApp(page);
  await resetMachineState(page);
  await mobileTakeControl(page);

  const first = await createWorkspaceGroupViaApi(
    page,
    `Mobile tabs A ${Date.now()}`,
  );
  const second = await createWorkspaceGroupViaApi(
    page,
    `Mobile tabs B ${Date.now()}`,
  );
  const terminalId = await createTerminalViaApi(page, {
    cwd: "/root",
    workspaceGroupId: first.id,
  });
  const keptId = await createTerminalViaApi(page, {
    cwd: "/tmp",
    workspaceGroupId: second.id,
  });
  await expandTerminalById(page, terminalId);

  const switcher = page.getByTestId("mobile-session-switcher");
  const tabSheet = page.getByTestId("mobile-group-sheet");
  const openTab = async (groupId: string) => {
    if (!(await switcher.isVisible().catch(() => false))) {
      await page.getByTestId("mobile-title-bar-label").click();
      await expect(switcher).toBeVisible();
    }
    await switcher.getByTestId(`mobile-session-group-${groupId}`).click();
    await expect(tabSheet).toBeVisible();
  };

  // No separate tab tree: a tab's header opens its actions.
  await page.getByTestId("mobile-title-bar-label").click();
  await expect(switcher).toBeVisible();
  await expect(page.getByTestId("mobile-workspace-manager-button")).toHaveCount(0);
  await openTab(second.id);
  await expect(tabSheet).toContainText(second.name);
  await tabSheet.getByTestId("mobile-group-rename").click();
  const renamed = `Mobile renamed ${Date.now()}`;
  const renameDialog = page.getByRole("dialog", { name: "Rename tab" });
  await renameDialog
    .getByRole("textbox", { name: "Tab name" })
    .fill(renamed);
  await renameDialog.getByRole("button", { name: "Rename", exact: true }).click();
  await page.getByTestId("mobile-title-bar-label").click();
  await expect(
    switcher.getByTestId(`mobile-session-group-${second.id}`),
  ).toContainText(renamed);

  // Holding a row offers the other tabs to move it to.
  await switcher.getByTestId(`mobile-session-row-${terminalId}`).dispatchEvent("contextmenu");
  await page.getByTestId(`mobile-chip-move-${second.id}`).click();
  await expect
    .poll(async () =>
      (await listTerminals(page)).find((terminal) => terminal.id === terminalId)
        ?.workspace_group_id,
    )
    .toBe(second.id);

  await openTab(second.id);
  await tabSheet.getByTestId("mobile-group-up").click();
  await expect
    .poll(async () => (await listWorkspaceGroupsViaApi(page))[0]?.id)
    .toBe(second.id);

  await openTab(second.id);
  await tabSheet.getByTestId("mobile-group-new-tab").click();
  await expect
    .poll(async () => (await listWorkspaceGroupsViaApi(page)).length)
    .toBe(3);

  // Closing a tab with terminals asks first; ungroup keeps them.
  await openTab(second.id);
  await tabSheet.getByTestId("mobile-group-close").click();
  await page
    .getByRole("dialog", { name: `Close tab "${renamed}"?` })
    .getByRole("button", { name: "Ungroup" })
    .click();
  await expect
    .poll(async () =>
      (await listWorkspaceGroupsViaApi(page)).some((group) => group.id === second.id),
    )
    .toBe(false);
  expect((await listTerminals(page)).map((terminal) => terminal.id)).toEqual(
    expect.arrayContaining([terminalId, keptId]),
  );
});

test("mobile + overflows a full tab into a new tab instead of a fifth pane", async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await openApp(page);
  await resetMachineState(page);
  await requestMachineControl(page);

  // Mobile shows one terminal at a time, but the same tab is a four-pane
  // split grid on desktop — so a full tab must not take a fifth terminal.
  const group = await createWorkspaceGroupViaApi(page, `Cap ${Date.now()}`);
  const seeded: string[] = [];
  for (let i = 0; i < 4; i += 1) {
    seeded.push(
      await createTerminalViaApi(page, {
        cwd: "/root",
        workspaceGroupId: group.id,
      }),
    );
  }
  await expect.poll(async () => (await listTerminals(page)).length).toBe(4);

  // Make the full tab the active session, so "＋" aims at it.
  await page.getByTestId("mobile-title-bar-label").click();
  await expect(page.getByTestId("mobile-session-switcher")).toBeVisible();
  await page.getByTestId(`mobile-session-row-${seeded[0]}`).click();
  await expect(page.getByTestId("mobile-title-bar-label")).toContainText(
    group.name,
  );

  const beforeIds = (await listTerminals(page)).map((terminal) => terminal.id);
  await (await mobileNewTerminalButton(page)).click();

  // Creating still succeeds — the terminal just lands in a fresh tab.
  await expect.poll(async () => (await listTerminals(page)).length).toBe(5);
  const terminals = await listTerminals(page);
  const created = terminals.find((terminal) => !beforeIds.includes(terminal.id));
  expect(created).toBeDefined();
  expect(created?.workspace_group_id).not.toBe(group.id);
  expect(
    terminals.filter(
      (terminal) => terminal.workspace_group_id === group.id,
    ),
  ).toHaveLength(4);
  const groups = await listWorkspaceGroupsViaApi(page);
  expect(groups).toHaveLength(2);
});

test("mobile title bar receives a real OSC title through the terminal pipeline", async ({
  page,
}) => {
  await openApp(page);
  await resetMachineState(page);
  await requestMachineControl(page);
  const terminalId = await createTerminalViaApi(page);
  await expandTerminalById(page, terminalId);
  await expect(getImmersiveTerminal(page)).toBeVisible();

  await page.getByTitle("Show keyboard").click();
  await page.keyboard.type("printf '\\033]2;my-task\\007'");
  await page.keyboard.press("Enter");

  await expect
    .poll(
      async () => page.getByTestId("mobile-title-bar-label").textContent(),
      { timeout: 20_000 },
    )
    .toContain("my-task");
});

test("mobile Ctrl latch and pinned key-bar keys send bytes directly", async ({
  page,
}) => {
  const inputFrames: string[] = [];
  const commandFrames: string[] = [];
  page.on("websocket", (socket) => {
    if (!socket.url().includes("/ws/terminal/")) return;
    socket.on("framesent", (frame) => {
      if (typeof frame.payload !== "string") return;
      const payload = JSON.parse(frame.payload) as {
        type: string;
        data?: string;
      };
      if (payload.type === "input" && payload.data) {
        inputFrames.push(payload.data);
      }
      if (payload.type === "command_input" && payload.data) {
        commandFrames.push(payload.data);
      }
    });
  });

  await openApp(page);
  await resetMachineState(page);
  await requestMachineControl(page);
  await createTerminalViaApi(page, { startupCommand: "sleep 600" });
  await expect(getImmersiveTerminal(page)).toBeVisible();

  // Pinned Tab / Ctrl+C send their bytes immediately, unbuffered.
  await page.getByTestId("extended-keybar-tab").click();
  await page.getByTestId("extended-keybar-ctrl-c").click();
  await expect.poll(() => commandFrames).toContain("\t");
  await expect.poll(() => commandFrames).toContain("\x03");

  // Latch Ctrl: the next soft-keyboard letter goes out as its control byte,
  // then the latch disarms and the following letter sends as-is.
  await page.getByTitle("Show keyboard").click();
  await expect
    .poll(() => terminalHasKeyboardFocus(page), { timeout: 20_000 })
    .toBe(true);
  await page.getByTestId("extended-keybar-ctrl-latch").click();
  await page.keyboard.press("c");
  await expect.poll(() => inputFrames.includes("\x03")).toBe(true);
  await page.keyboard.press("c");
  await expect.poll(() => inputFrames.includes("c")).toBe(true);
});

test("mobile live streams reconnect after returning from background", async ({
  page,
}) => {
  const webSocketUrls: string[] = [];
  page.on("websocket", (socket) => {
    webSocketUrls.push(socket.url());
  });

  await openApp(page);
  await resetMachineState(page);
  await requestMachineControl(page);
  await createTerminalViaApi(page);
  await expect(getImmersiveTerminal(page)).toBeVisible();

  await expect
    .poll(
      () => webSocketUrls.filter((url) => url.includes("/ws/events")).length,
      { timeout: 20_000 },
    )
    .toBeGreaterThan(0);
  await expect
    .poll(
      () =>
        webSocketUrls.filter((url) =>
          url.includes("/ws/terminal/e2e-node/"),
        ).length,
      { timeout: 20_000 },
    )
    .toBeGreaterThan(0);

  const eventsBefore = webSocketUrls.filter((url) =>
    url.includes("/ws/events"),
  ).length;
  const terminalsBefore = webSocketUrls.filter((url) =>
    url.includes("/ws/terminal/e2e-node/"),
  ).length;

  await setPageVisibility(page, "hidden");
  await setPageVisibility(page, "visible");

  await expect
    .poll(
      () => webSocketUrls.filter((url) => url.includes("/ws/events")).length,
      { timeout: 20_000 },
    )
    .toBeGreaterThan(eventsBefore);
  await expect
    .poll(
      () =>
        webSocketUrls.filter((url) =>
          url.includes("/ws/terminal/e2e-node/"),
        ).length,
      { timeout: 20_000 },
    )
    .toBeGreaterThan(terminalsBefore);
});

async function setPageVisibility(
  page: Parameters<typeof openApp>[0],
  visibilityState: "hidden" | "visible",
): Promise<void> {
  await page.evaluate((nextVisibilityState) => {
    Object.defineProperty(document, "visibilityState", {
      configurable: true,
      get: () => nextVisibilityState,
    });
    document.dispatchEvent(new Event("visibilitychange"));
  }, visibilityState);
}

async function hasXtermInstance(
  page: Page,
  terminalId: string,
): Promise<boolean> {
  return page.evaluate((tid) => {
    const map = (
      window as unknown as {
        __offdeskTerminals?: Map<string, unknown>;
      }
    ).__offdeskTerminals;
    return map?.has(tid) ?? false;
  }, terminalId);
}

async function getMountedXtermIds(page: Page): Promise<string[]> {
  return page.evaluate(() => {
    const map = (
      window as unknown as {
        __offdeskTerminals?: Map<string, unknown>;
      }
    ).__offdeskTerminals;
    return [...(map?.keys() ?? [])];
  });
}

async function getXtermSize(
  page: Page,
  terminalId: string,
): Promise<{ cols: number; rows: number }> {
  return page.evaluate((tid) => {
    const map = (
      window as unknown as {
        __offdeskTerminals?: Map<string, { cols: number; rows: number }>;
      }
    ).__offdeskTerminals;
    const term = map?.get(tid);
    return { cols: term?.cols ?? 0, rows: term?.rows ?? 0 };
  }, terminalId);
}

async function waitForStableXtermSize(
  page: Page,
  terminalId: string,
): Promise<{ cols: number; rows: number }> {
  let previous = "";
  let repeated = 0;
  await expect
    .poll(
      async () => {
        const size = await getXtermSize(page, terminalId);
        const current = `${size.cols}x${size.rows}`;
        repeated = current === previous && size.cols > 0 && size.rows > 0
          ? repeated + 1
          : 0;
        previous = current;
        return repeated >= 2;
      },
      { timeout: 10_000, intervals: [100, 100, 200, 300] },
    )
    .toBe(true);
  return getXtermSize(page, terminalId);
}

async function getXtermViewportState(
  page: Page,
  terminalId: string,
): Promise<{ rows: number; cursorVisible: boolean }> {
  return page.evaluate((tid) => {
    const map = (
      window as unknown as {
        __offdeskTerminals?: Map<
          string,
          {
            rows: number;
            buffer: {
              active: {
                baseY: number;
                cursorY: number;
                viewportY: number;
              };
            };
          }
        >;
      }
    ).__offdeskTerminals;
    const term = map?.get(tid);
    if (!term) return { rows: 0, cursorVisible: false };
    const buffer = term.buffer.active;
    const cursorRow = buffer.baseY + buffer.cursorY;
    return {
      rows: term.rows,
      cursorVisible:
        cursorRow >= buffer.viewportY &&
        cursorRow < buffer.viewportY + term.rows,
    };
  }, terminalId);
}

async function dispatchTerminalTouchDrag(page: Page): Promise<void> {
  await getImmersiveTerminal(page)
    .locator("[data-testid='native-terminal-view']")
    .evaluate((screen) => {
      const rect = screen.getBoundingClientRect();
      const x = rect.left + rect.width / 2;
      const startY = rect.top + rect.height * 0.65;
      const endY = rect.top + rect.height * 0.35;

      function dispatch(
        type: "touchstart" | "touchmove" | "touchend",
        y: number,
      ) {
        const touch = new Touch({
          identifier: 1,
          target: screen,
          clientX: x,
          clientY: y,
          pageX: x,
          pageY: y,
          screenX: x,
          screenY: y,
        });
        screen.dispatchEvent(
          new TouchEvent(type, {
            bubbles: true,
            cancelable: true,
            touches: type === "touchend" ? [] : [touch],
            targetTouches: type === "touchend" ? [] : [touch],
            changedTouches: [touch],
          }),
        );
      }

      dispatch("touchstart", startY);
      dispatch("touchmove", (startY + endY) / 2);
      dispatch("touchmove", endY);
      dispatch("touchend", endY);
    });
}

/** Rendered height of the terminal screen, in CSS pixels. */
async function terminalScreenHeight(page: Page): Promise<number> {
  return getImmersiveTerminal(page)
    .locator("[data-testid='native-terminal-view']")
    .evaluate((screen) => screen.getBoundingClientRect().height);
}

function parseWheelMouseFrame(
  data: string,
): { col: number; row: number } | null {
  const match = /\x1b\[<(?:64|65);(\d+);(\d+)M/.exec(data);
  if (!match) return null;
  return {
    col: Number(match[1]),
    row: Number(match[2]),
  };
}

async function terminalHasKeyboardFocus(
  page: Parameters<typeof openApp>[0],
): Promise<boolean> {
  return page.evaluate(() => {
    const active = document.activeElement;
    return active instanceof HTMLElement && active.closest("[data-testid='native-terminal-view']") !== null;
  });
}


test("long session lists keep the machine button and new terminal in view at narrow and short sizes", async ({ page }, testInfo) => {
  const terminals = Array.from({ length: 12 }, (_, i) => ({ id: `layout-${i}`, title: `Long terminal title ${i}`, machine_id: "e2e-node", cwd: "/tmp/a/long/workspace/path", cols: 80, rows: 24, reachable: true }));
  await page.route("**/api/bootstrap", route => route.fulfill({ json: {
    snapshot_seq: 100, last_focused_terminal_id: terminals[0].id,
    machines: [{ id: "e2e-node", name: "MacBook-Pro-3.local", os: "macos", home_dir: "/tmp" }, { id: "mini", name: "Mac-mini.local", os: "macos", home_dir: "/tmp" }],
    terminals, workspace_groups: [], workspace_layouts: [], control_leases: [],
    machine_stats: [{ machine_id: "e2e-node", stats: { cpu_percent: 15, memory_used: 73, memory_total: 100, disks: [{ mount_point: "/", used_bytes: 77, total_bytes: 100 }] } }],
  } }));
  await page.routeWebSocket(/\/ws\/events/, () => {});
  await page.routeWebSocket(/\/ws\/terminal\//, ws => ws.send(Buffer.from("ready\r\n")));
  await openApp(page);
  await page.getByTestId("mobile-title-bar-label").click();
  for (const [width, height] of [[390, 844], [320, 480], [768, 600]]) {
    await page.setViewportSize({ width, height });
    const machine = page.getByTestId("mobile-host-button");
    const create = page.getByTestId("mobile-session-switcher-new-terminal");
    await expect(machine).toContainText("MacBook-Pro-3.local");
    const last = page.getByTestId("mobile-session-row-layout-11");
    await last.scrollIntoViewIfNeeded();
    await expect(last).toBeInViewport();
    // The list scrolls between them; neither leaves the screen.
    await expect(machine).toBeInViewport();
    await expect(create).toBeInViewport();
    await page.screenshot({ path: testInfo.outputPath(`session-sheet-${width}.png`) });
  }
});

// Android touch stays in the mobile shell when a foldable crosses the desktop
// width breakpoint. Resize the existing page so this also exercises unfolding
// and rotation without losing the selected terminal or an open sheet.
for (const colorScheme of ["light", "dark"] as const) {
  test.describe(`foldable navigation (${colorScheme})`, () => {
    test.use({
      userAgent: devices["Pixel 7"].userAgent,
      viewport: devices["Pixel 7"].viewport,
      deviceScaleFactor: devices["Pixel 7"].deviceScaleFactor,
      isMobile: true, hasTouch: true, colorScheme,
    });

    test("mobile navigation uses the title for sessions and the monitor for machines", async ({ page }, testInfo) => {
      await page.addInitScript(() => localStorage.setItem("offdesk:theme", "system"));
      const terminals = Array.from({ length: 7 }, (_, i) => ({
        id: `navigation-${i}`, title: `Task ${i + 1}: 修复首页加载与中文输入 — a long session title`,
        machine_id: "e2e-node", cwd: "/tmp/workspace", cols: 80, rows: 24, reachable: true,
      }));
      await page.route("**/api/bootstrap", route => route.fulfill({ json: {
        snapshot_seq: 100, last_focused_terminal_id: terminals[2].id,
        machines: [{ id: "e2e-node", name: "MacBook-Pro-3.local", os: "macos", home_dir: "/tmp" }],
        terminals, workspace_groups: [], workspace_layouts: [], control_leases: [], machine_stats: [],
      } }));
      await page.routeWebSocket(/\/ws\/events/, () => {});
      await page.routeWebSocket(/\/ws\/terminal\//, ws => ws.send(Buffer.from("ready\r\n")));
      await openApp(page);
      const title = page.getByRole("button", { name: "Open terminal switcher", exact: true });
      const machines = page.getByRole("button", { name: "Open Machines and Hub menu", exact: true });
      const switcher = page.getByTestId("mobile-session-switcher");
      const bar = page.getByTestId("mobile-title-bar");
      let position = 3;
      const sizes = [
        { width: 320, height: 568 }, // small phone
        { width: 344, height: 882 }, // narrow foldable cover
        { width: 390, height: 844 },
        { width: 757, height: 840 }, // unfolded portrait
        { width: 840, height: 757 }, // unfolded landscape, past desktop breakpoint
        { width: 1024, height: 768 }, // wide touch device
        { width: 882, height: 344 }, // cover rotated / short window
        { width: 344, height: 882 }, // fold back without reload
      ];
      for (const [index, size] of sizes.entries()) {
        await page.setViewportSize(size);
        await expect(page.getByTestId("mobile-workbench")).toBeVisible();
        await expect(title).toHaveAttribute("aria-description", `Session ${position} of 7`);
        await expect(machines).toBeVisible();
        await expect(bar).toHaveCSS("height", "44px");
        // All header elements — the title field, 助理 and Todos (every width), Notes (>= 390px)
        // and Files (>= 400px; below that they live in the Machines sheet), Browser,
        // Needs you, Machines — must be contained, non-overlapping and in one row; a
        // clipped title is intentional, clipped controls are not. In control shows no chip.
        const expectedChildren = size.width >= 400 ? 8 : size.width >= 390 ? 7 : 6;
        await expect.poll(() => bar.evaluate((element, expected) => {
          const outer = element.getBoundingClientRect();
          const children = Array.from(element.children).map(child => child.getBoundingClientRect());
          return children.length === expected && children[0].width > 40 &&
            children.every((child, i) => child.y >= outer.y && child.bottom <= outer.bottom &&
              child.left >= outer.left && child.right <= outer.right &&
              (i === 0 || child.left >= children[i - 1].right));
        }, expectedChildren)).toBe(true);
        await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
        await page.screenshot({ path: testInfo.outputPath(`navigation-${index}-${size.width}.png`) });

        await title.tap();
        await expect(switcher).toBeVisible();
        await expect(title).toHaveAttribute("aria-expanded", "true");
        await expect(page.getByTestId("mobile-control-toggle")).toHaveCount(0);
        await expect(page.getByTestId("mobile-session-position")).toHaveText(`${position}/7`);
        // Keep the switcher open while unfolding / rotating / folding.
        const nextSize = sizes[(index + 1) % sizes.length];
        await page.setViewportSize(nextSize);
        await expect(switcher).toBeVisible();
        await expect(page.getByTestId("mobile-session-position")).toHaveText(`${position}/7`);
        const lastRow = page.getByTestId("mobile-session-row-navigation-6");
        await lastRow.scrollIntoViewIfNeeded();
        await expect(lastRow).toBeInViewport();
        await expect(page.getByTestId("mobile-session-position")).toBeInViewport({ ratio: 1 });
        await page.setViewportSize(size);
        await page.getByTestId("mobile-session-row-navigation-0").scrollIntoViewIfNeeded();
        await page.screenshot({ path: testInfo.outputPath(`sessions-${index}-${size.width}.png`) });
        await page.getByTestId("mobile-session-row-navigation-0").tap();
        await expect(switcher).toHaveCount(0);
        await expect(title).toContainText("Task 1:");
        position = 1;
        await expect.poll(() => terminalHasKeyboardFocus(page)).toBe(false);

        await machines.tap();
        await expect(page.getByTestId("mobile-control-toggle")).toBeVisible();
        await expect(machines).toHaveAttribute("aria-expanded", "true");
        await expect(switcher).toHaveCount(0);
        await page.setViewportSize(nextSize);
        await expect(machines).toHaveAttribute("aria-expanded", "true");
        await page.getByRole("button", { name: "Settings", exact: true }).scrollIntoViewIfNeeded();
        await expect(page.getByRole("button", { name: "Settings", exact: true })).toBeInViewport();
        await page.setViewportSize(size);
        const host = page.getByRole("button", { name: /MacBook-Pro-3.local.*macos/ });
        await host.scrollIntoViewIfNeeded();
        await page.screenshot({ path: testInfo.outputPath(`machines-${index}-${size.width}.png`) });
        await host.tap();
        await expect(machines).toHaveAttribute("aria-expanded", "false");
        await expect(title).toContainText("Task 1:");

        await swipeTitleBar(page, "left");
        await expect(title).toContainText("Task 2:");
        await expect(switcher).toHaveCount(0);
        await swipeTitleBar(page, "right");
        await expect(title).toContainText("Task 1:");
        await longPressTitleBar(page);
        await expect(page.getByTestId("mobile-chip-close-terminal")).toBeVisible();
        await expect(switcher).toHaveCount(0);
        await page.keyboard.press("Escape");
        await expect(page.getByTestId("mobile-chip-close-terminal")).toHaveCount(0);
      }
    });
  });
}

type SwitchFrame = { held: boolean; fading: boolean; blank: boolean; settled: boolean };

async function showDrawnTerminal(page: Page, terminalId: string): Promise<void> {
  await page.getByTestId("mobile-title-bar-label").click();
  await page.getByTestId(`mobile-session-row-${terminalId}`).click();
  await expect
    .poll(async () => (await readTerminalBuffer(page, terminalId)).trim())
    .not.toBe("");
  await expect(page.getByTestId("compact-held-pane")).toHaveCount(0);
}

// Sample every frame of a switch to `targetId`: once the incoming pane is
// mounted, it either sits under the outgoing pane (held, then fading out)
// or already shows its attach redraw. A frame with neither is the blank
// flash. Settled: drawn, with nothing over it.
async function startSwitchFrameSampler(page: Page, targetId: string): Promise<void> {
  await page.evaluate((target) => {
    type Term = {
      buffer: {
        active: {
          length: number;
          getLine: (i: number) => { translateToString: (trim: boolean) => string } | undefined;
        };
      };
    };
    const w = window as unknown as {
      __offdeskTerminals?: Map<string, Term>;
      __switchFrames?: { held: boolean; fading: boolean; blank: boolean; settled: boolean }[];
    };
    const frames: { held: boolean; fading: boolean; blank: boolean; settled: boolean }[] = [];
    w.__switchFrames = frames;
    const sample = () => {
      const held = document.querySelector("[data-testid='compact-held-pane']") !== null;
      const fading = document.querySelector("[data-testid='compact-fading-pane']") !== null;
      const term = w.__offdeskTerminals?.get(target);
      let drawn = false;
      if (term) {
        const buf = term.buffer.active;
        for (let i = 0; i < buf.length && !drawn; i++) {
          drawn = (buf.getLine(i)?.translateToString(true) ?? "").trim() !== "";
        }
      }
      const covered = held || fading;
      const settled = Boolean(term) && drawn && !covered;
      frames.push({ held, fading, blank: Boolean(term) && !covered && !drawn, settled });
      if (!settled && frames.length < 3000) requestAnimationFrame(sample);
    };
    requestAnimationFrame(sample);
  }, targetId);
}

async function readSwitchFrames(page: Page): Promise<SwitchFrame[]> {
  return page.evaluate(
    () => (window as unknown as { __switchFrames: SwitchFrame[] }).__switchFrames,
  );
}

async function expectSwitchSettledWithoutBlankFrames(page: Page): Promise<void> {
  await expect
    .poll(async () => (await readSwitchFrames(page)).at(-1)?.settled ?? false, {
      timeout: 20_000,
    })
    .toBe(true);
  expect((await readSwitchFrames(page)).filter((frame) => frame.blank)).toHaveLength(0);
}
