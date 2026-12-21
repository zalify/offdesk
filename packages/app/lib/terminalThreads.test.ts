import { describe, expect, it } from "vitest";
import { parseTerminalThreadIds, TERMINAL_THREAD_SETTING_PREFIX } from "./terminalThreads";

describe("terminalThreads (OFF-194)", () => {
  it("reads only the New Terminal marks from the Hub settings", () => {
    const ids = parseTerminalThreadIds({
      [`${TERMINAL_THREAD_SETTING_PREFIX}t1`]: "1",
      [`${TERMINAL_THREAD_SETTING_PREFIX}t2`]: "",
      [TERMINAL_THREAD_SETTING_PREFIX]: "1",
      "pinned.threads": "[\"t3\"]",
    });
    expect([...ids]).toEqual(["t1"]);
    expect(parseTerminalThreadIds(null).size).toBe(0);
  });
});
