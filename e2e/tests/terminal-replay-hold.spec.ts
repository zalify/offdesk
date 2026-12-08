import { expect, test, type Page } from "@playwright/test";

import {
  createTerminalViaApi,
  expandTerminalById,
  openApp,
  resetMachineState,
  takeControlFromHeader,
} from "./helpers";

// TUIs such as agy redraw by clearing screen + history (ESC[3J) and reprinting
// the whole conversation. The pane must keep the old screen until the replay is
// in, not scroll through it.

// tmux (the e2e backend) consumes ESC[3J, so the script writes straight to the
// attached client's tty; the browser then gets the bytes a raw PTY would send.
const SCRIPT = String.raw`
import os, subprocess, sys, time

for n in range(60):
    print("BEFORE %03d" % n)
input()
time.sleep(0.2)
out = 1
if os.environ.get("TMUX"):
    # Asked only now, when the browser is surely attached.
    tty = subprocess.check_output(["tmux", "display-message", "-p", "#{client_tty}"], text=True).strip()
    out = os.open(tty, os.O_WRONLY | os.O_NOCTTY)

def raw(text):
    data = text.encode()
    while data:
        data = data[os.write(out, data):]

if sys.argv[1] == "replay":
    raw("\x1b[2J\x1b[3J\x1b[H")
    piece = ""
    for n in range(1, 3001):
        piece += "ROW %05d %s\r\n" % (n, "." * 60)
        if len(piece) >= 4000:
            raw(piece)
            piece = ""
            time.sleep(0.01)
    raw(piece + "REPLAY-DONE\x1b[?25h")
else:
    raw("\x1b[H\x1b[2J\x1b[3JPROMPT-AFTER-CLEAR$ ")
time.sleep(600)
`;

async function visibleText(page: Page, terminalId: string): Promise<string> {
  return page.evaluate((id) => {
    const term = (window as any).__offdeskTerminals?.get(id);
    if (!term) return "";
    const { viewportY, getLine } = term.buffer.active;
    return Array.from(
      { length: term.rows },
      (_, row) => getLine(viewportY + row)?.translateToString(true) ?? "",
    ).join("\n");
  }, terminalId);
}

async function startScript(page: Page, mode: "replay" | "clear"): Promise<string> {
  await openApp(page);
  await resetMachineState(page);
  await takeControlFromHeader(page);
  const encoded = Buffer.from(SCRIPT).toString("base64");
  const id = await createTerminalViaApi(page, {
    cwd: "/tmp",
    startupCommand: `echo ${encoded} | base64 -d > /tmp/replay-hold.py && python3 /tmp/replay-hold.py ${mode}`,
  });
  await expandTerminalById(page, id);
  await expect.poll(() => visibleText(page, id), { timeout: 20_000 }).toContain("BEFORE 059");
  return id;
}

// Records what the pane shows on every animation frame, starting now.
async function recordFrames(page: Page, terminalId: string): Promise<void> {
  await page.evaluate((id) => {
    const term = (window as any).__offdeskTerminals.get(id);
    const seen: Array<{ at: number; state: string }> = [];
    (window as any).__replayFrames = seen;
    const sample = () => {
      const { viewportY, getLine } = term.buffer.active;
      let text = "";
      for (let row = 0; row < term.rows; row++) {
        text += (getLine(viewportY + row)?.translateToString(true) ?? "") + "\n";
      }
      const rows = [...text.matchAll(/ROW (\d{5})/g)].map((m) => Number(m[1]));
      let state = "blank";
      if (text.includes("REPLAY-DONE") && Math.max(...rows) === 3000) state = "final";
      else if (rows.length > 0) state = `rows ${Math.min(...rows)}-${Math.max(...rows)}`;
      else if (text.includes("PROMPT-AFTER-CLEAR")) state = "prompt";
      else if (text.includes("BEFORE")) state = "before";
      if (seen[seen.length - 1]?.state !== state) seen.push({ at: performance.now(), state });
      requestAnimationFrame(sample);
    };
    sample();
  }, terminalId);
}

async function pressEnter(page: Page, terminalId: string): Promise<void> {
  await page.evaluate((id) => (window as any).__offdeskTerminals.get(id).focus(), terminalId);
  await page.keyboard.press("Enter");
}

const frames = (page: Page) =>
  page.evaluate(() => (window as any).__replayFrames as Array<{ at: number; state: string }>);

test("a clear-and-reprint replay is painted once, without scrolling through it", async ({
  page,
}) => {
  test.setTimeout(60_000);
  const id = await startScript(page, "replay");
  await recordFrames(page, id);
  await pressEnter(page, id);

  await expect
    .poll(async () => (await frames(page)).at(-1)?.state, { timeout: 15_000 })
    .toBe("final");
  const states = (await frames(page)).map((f) => f.state);
  expect(states.filter((s) => !["before", "blank", "final"].includes(s))).toEqual([]);
  expect(await visibleText(page, id)).toContain("ROW 03000");
});

test("the prompt after a plain clear shows promptly", async ({ page }) => {
  test.setTimeout(60_000);
  const id = await startScript(page, "clear");
  await recordFrames(page, id);
  const pressedAt = await page.evaluate(() => performance.now());
  await pressEnter(page, id);

  await expect
    .poll(async () => (await frames(page)).at(-1)?.state, { timeout: 15_000 })
    .toBe("prompt");
  // The script waits 200ms; well under the 1500ms replay cap on top of that.
  expect((await frames(page)).at(-1)!.at - pressedAt).toBeLessThan(1000);
});
