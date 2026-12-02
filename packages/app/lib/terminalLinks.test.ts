import { describe, expect, it, vi } from "vitest";

import {
  createExternalUrlOpener,
  findUrlsAcrossRows,
  isSafeExternalUrl,
  trimUrlTrailingPunctuation,
  type TerminalLinkRow,
} from "./terminalLinks";
import type { ExternalUrlOpenOutcome } from "./terminalLinks";

describe("isSafeExternalUrl", () => {
  it("allows https URLs", () => {
    expect(isSafeExternalUrl("https://example.com/path?q=1")).toBe(true);
  });

  it("allows http URLs", () => {
    expect(isSafeExternalUrl("http://example.com")).toBe(true);
  });

  it("rejects javascript URLs", () => {
    expect(isSafeExternalUrl("javascript:alert(1)")).toBe(false);
  });

  it("rejects file URLs", () => {
    expect(isSafeExternalUrl("file:///etc/passwd")).toBe(false);
  });

  it("rejects data URLs", () => {
    expect(isSafeExternalUrl("data:text/html,<script>alert(1)</script>")).toBe(
      false,
    );
  });

  it("rejects garbage that is not a URL", () => {
    expect(isSafeExternalUrl("not a url")).toBe(false);
  });
});

describe("createExternalUrlOpener", () => {
  it("opens safe URLs with windowOpen when not running in Tauri", () => {
    const tauriOpenUrl = vi.fn();
    const tauriShellOpen = vi.fn();
    const windowOpen = vi.fn();
    const open = createExternalUrlOpener({
      isTauri: () => false,
      tauriOpenUrl,
      tauriShellOpen,
      windowOpen,
    });

    open("http://example.com");

    expect(windowOpen).toHaveBeenCalledWith("http://example.com");
    expect(tauriOpenUrl).not.toHaveBeenCalled();
    expect(tauriShellOpen).not.toHaveBeenCalled();
  });

  it("opens safe URLs with tauriOpenUrl when running in Tauri", () => {
    const tauriOpenUrl = vi.fn().mockResolvedValue(undefined);
    const tauriShellOpen = vi.fn();
    const windowOpen = vi.fn();
    const open = createExternalUrlOpener({
      isTauri: () => true,
      tauriOpenUrl,
      tauriShellOpen,
      windowOpen,
    });

    open("https://example.com");

    expect(tauriOpenUrl).toHaveBeenCalledWith("https://example.com");
    expect(tauriShellOpen).not.toHaveBeenCalled();
    expect(windowOpen).not.toHaveBeenCalled();
  });

  it("falls back to tauriShellOpen when tauriOpenUrl rejects", async () => {
    const tauriOpenUrl = vi.fn().mockRejectedValue(new Error("opener failed"));
    const tauriShellOpen = vi.fn().mockResolvedValue(undefined);
    const windowOpen = vi.fn();
    const open = createExternalUrlOpener({
      isTauri: () => true,
      tauriOpenUrl,
      tauriShellOpen,
      windowOpen,
    });

    open("https://example.com");

    await vi.waitFor(() => {
      expect(tauriShellOpen).toHaveBeenCalledWith("https://example.com");
    });
    expect(windowOpen).not.toHaveBeenCalled();
  });

  it("falls back to tauriShellOpen when tauriOpenUrl throws synchronously", async () => {
    const tauriOpenUrl = vi.fn((): Promise<unknown> => {
      throw new Error("plugin missing");
    });
    const tauriShellOpen = vi.fn().mockResolvedValue(undefined);
    const windowOpen = vi.fn();
    const open = createExternalUrlOpener({
      isTauri: () => true,
      tauriOpenUrl,
      tauriShellOpen,
      windowOpen,
    });

    open("https://example.com");

    await vi.waitFor(() => {
      expect(tauriShellOpen).toHaveBeenCalledWith("https://example.com");
    });
    expect(windowOpen).not.toHaveBeenCalled();
  });

  it("falls back to windowOpen when tauriOpenUrl and tauriShellOpen both reject", async () => {
    const tauriOpenUrl = vi.fn().mockRejectedValue(new Error("opener failed"));
    const tauriShellOpen = vi.fn().mockRejectedValue(new Error("shell failed"));
    const windowOpen = vi.fn();
    const open = createExternalUrlOpener({
      isTauri: () => true,
      tauriOpenUrl,
      tauriShellOpen,
      windowOpen,
    });

    open("https://example.com");

    await vi.waitFor(() => {
      expect(windowOpen).toHaveBeenCalledWith("https://example.com");
    });
  });

  it("never reaches any sink for an unsafe URL", () => {
    const tauriOpenUrl = vi.fn();
    const tauriShellOpen = vi.fn();
    const windowOpen = vi.fn();
    const tauriOpener = createExternalUrlOpener({
      isTauri: () => true,
      tauriOpenUrl,
      tauriShellOpen,
      windowOpen,
    });
    const webOpener = createExternalUrlOpener({
      isTauri: () => false,
      tauriOpenUrl,
      tauriShellOpen,
      windowOpen,
    });

    tauriOpener("javascript:alert(1)");
    webOpener("file:///etc/passwd");
    tauriOpener("data:text/html,hi");
    webOpener("not a url");

    expect(tauriOpenUrl).not.toHaveBeenCalled();
    expect(tauriShellOpen).not.toHaveBeenCalled();
    expect(windowOpen).not.toHaveBeenCalled();
  });

  it("never throws or leaves an unhandled rejection when opener and shell fail", async () => {
    const tauriOpenUrl = vi.fn().mockRejectedValue(new Error("opener failed"));
    const tauriShellOpen = vi.fn().mockRejectedValue(new Error("shell failed"));
    const windowOpen = vi.fn();
    const open = createExternalUrlOpener({
      isTauri: () => true,
      tauriOpenUrl,
      tauriShellOpen,
      windowOpen,
    });

    expect(() => {
      open("https://example.com");
    }).not.toThrow();

    await vi.waitFor(() => {
      expect(windowOpen).toHaveBeenCalledWith("https://example.com");
    });
  });

  it("reports the channel that opened the URL", async () => {
    const outcomes: ExternalUrlOpenOutcome[] = [];
    const open = createExternalUrlOpener({
      isTauri: () => true,
      tauriOpenUrl: vi.fn().mockResolvedValue(undefined),
      tauriShellOpen: vi.fn(),
      windowOpen: vi.fn(),
      onOutcome: (outcome) => outcomes.push(outcome),
    });

    open("https://example.com");

    await vi.waitFor(() => {
      expect(outcomes).toEqual([
        { url: "https://example.com", channel: "opener", errors: [] },
      ]);
    });
  });

  it("reports a failure when nothing could open the URL", async () => {
    const outcomes: ExternalUrlOpenOutcome[] = [];
    const open = createExternalUrlOpener({
      isTauri: () => true,
      tauriOpenUrl: vi.fn().mockRejectedValue(new Error("opener missing")),
      tauriShellOpen: vi.fn().mockRejectedValue(new Error("no such process")),
      windowOpen: vi.fn(),
      onOutcome: (outcome) => outcomes.push(outcome),
    });

    open("https://example.com");

    await vi.waitFor(() => {
      expect(outcomes).toHaveLength(1);
    });
    expect(outcomes[0].channel).toBeNull();
    expect(outcomes[0].url).toBe("https://example.com");
    expect(outcomes[0].errors).toEqual([
      "opener: opener missing",
      "shell: no such process",
      "window.open: no native opener available",
    ]);
  });

  it("gives up on a Tauri call that never settles and falls through", async () => {
    const outcomes: ExternalUrlOpenOutcome[] = [];
    const windowOpen = vi.fn();
    const open = createExternalUrlOpener({
      isTauri: () => true,
      // A hung IPC bridge: the promise never settles.
      tauriOpenUrl: vi.fn(() => new Promise<unknown>(() => {})),
      tauriShellOpen: vi.fn(() => new Promise<unknown>(() => {})),
      windowOpen,
      onOutcome: (outcome) => outcomes.push(outcome),
      timeoutMs: 10,
    });

    open("https://example.com");

    await vi.waitFor(() => {
      expect(windowOpen).toHaveBeenCalledWith("https://example.com");
    });
    expect(outcomes[0].errors).toEqual([
      "opener: no response in 10ms",
      "shell: no response in 10ms",
      "window.open: no native opener available",
    ]);
    expect(outcomes[0].channel).toBeNull();
  });

  it("treats a thrown window.open as a failure rather than success", async () => {
    const outcomes: ExternalUrlOpenOutcome[] = [];
    const open = createExternalUrlOpener({
      isTauri: () => false,
      tauriOpenUrl: vi.fn(),
      tauriShellOpen: vi.fn(),
      windowOpen: vi.fn(() => {
        throw new Error("denied");
      }),
      onOutcome: (outcome) => outcomes.push(outcome),
    });

    open("https://example.com");

    expect(outcomes[0].channel).toBeNull();
    expect(outcomes[0].errors).toEqual(["window.open: denied"]);
  });

  it("keeps opening links when the outcome reporter throws", () => {
    const windowOpen = vi.fn();
    const open = createExternalUrlOpener({
      isTauri: () => false,
      tauriOpenUrl: vi.fn(),
      tauriShellOpen: vi.fn(),
      windowOpen,
      onOutcome: () => {
        throw new Error("reporter blew up");
      },
    });

    expect(() => open("https://example.com")).not.toThrow();
    expect(windowOpen).toHaveBeenCalledWith("https://example.com");
  });

  it("reports failure when window.open is known to be inert (Android WebView)", () => {
    const outcomes: ExternalUrlOpenOutcome[] = [];
    const windowOpen = vi.fn();
    const open = createExternalUrlOpener({
      isTauri: () => false,
      tauriOpenUrl: vi.fn(),
      tauriShellOpen: vi.fn(),
      windowOpen,
      canTrustWindowOpen: () => false,
      onOutcome: (outcome) => outcomes.push(outcome),
    });

    open("https://example.com");

    expect(windowOpen).toHaveBeenCalledWith("https://example.com");
    expect(outcomes[0].channel).toBeNull();
    expect(outcomes[0].errors).toEqual([
      "window.open: no native opener available",
    ]);
  });
});

function isTestWideChar(cp: number): boolean {
  return (
    (cp >= 0x1100 && cp <= 0x115f) ||
    (cp >= 0x2e80 && cp <= 0xa4cf) ||
    (cp >= 0xac00 && cp <= 0xd7a3) ||
    (cp >= 0xf900 && cp <= 0xfaff) ||
    (cp >= 0xfe10 && cp <= 0xfe6f) ||
    (cp >= 0xff00 && cp <= 0xff60) ||
    (cp >= 0xffe0 && cp <= 0xffe6)
  );
}

function makeRows(
  lines: Array<string | { text: string; wrapped?: boolean; full?: boolean }>,
  cols = 52,
): TerminalLinkRow[] {
  return lines.map((entry) => {
    const raw = typeof entry === "string" ? entry : entry.text;
    const wrapped = typeof entry === "string" ? false : Boolean(entry.wrapped);
    const columns: number[] = [];
    let col = 0;
    for (const ch of raw) {
      const cp = ch.codePointAt(0) ?? 0;
      const w = isTestWideChar(cp) ? 2 : 1;
      for (let i = 0; i < ch.length; i++) columns.push(col);
      col += w;
    }
    const text = col < cols ? raw + " ".repeat(cols - col) : raw;
    for (let c = col; c < cols; c++) columns.push(c);
    const full =
      typeof entry !== "string" && entry.full !== undefined
        ? entry.full
        : col >= cols;
    return { text, columns, full, wrapped, cols };
  });
}

describe("trimUrlTrailingPunctuation", () => {
  it("trims trailing sentence punctuation while preserving trailing slash and balanced parens", () => {
    expect(trimUrlTrailingPunctuation("https://example.com/path.")).toBe(
      "https://example.com/path",
    );
    expect(trimUrlTrailingPunctuation("https://example.com/path/,")).toBe(
      "https://example.com/path/",
    );
    expect(
      trimUrlTrailingPunctuation(
        "https://en.wikipedia.org/wiki/Rust_(programming_language)",
      ),
    ).toBe("https://en.wikipedia.org/wiki/Rust_(programming_language)");
    expect(
      trimUrlTrailingPunctuation(
        "https://en.wikipedia.org/wiki/Rust_(programming_language)).",
      ),
    ).toBe("https://en.wikipedia.org/wiki/Rust_(programming_language)");
  });
});

describe("findUrlsAcrossRows", () => {
  it("joins the exact user screenshot TUI hanging-indent wrapped URL when tapping either line", () => {
    const rows = makeRows(
      [
        "   • 网址：https://yogasew-catalog.chareice.",
        "   workers.dev/",
      ],
      48,
    );
    const read = (r: number) => rows[r];

    const fromLine0 = findUrlsAcrossRows(read, 0);
    const fromLine1 = findUrlsAcrossRows(read, 1);

    expect(fromLine0).toHaveLength(1);
    expect(fromLine0[0].url).toBe("https://yogasew-catalog.chareice.workers.dev/");
    expect(fromLine0[0].segments).toHaveLength(2);
    expect(fromLine0[0].segments[0].row).toBe(0);
    expect(fromLine0[0].segments[1].row).toBe(1);
    // Line 2 segment starts at column 3 (skipping the 3-space hanging indent).
    expect(fromLine0[0].segments[1].start).toBe(3);

    expect(fromLine1).toHaveLength(1);
    expect(fromLine1[0].url).toBe("https://yogasew-catalog.chareice.workers.dev/");
  });

  it("joins 3-line wrapped GitHub Actions URLs across hanging indents", () => {
    const rows = makeRows(
      [
        "   https://github.com/zalify/offdesk/actions/runs/",
        "   46848659424/job/",
        "   99887766",
      ],
      55,
    );
    const read = (r: number) => rows[r];

    for (const qRow of [0, 1, 2]) {
      const matches = findUrlsAcrossRows(read, qRow);
      expect(matches).toHaveLength(1);
      expect(matches[0].url).toBe(
        "https://github.com/zalify/offdesk/actions/runs/46848659424/job/99887766",
      );
      expect(matches[0].segments.map((s) => s.row)).toEqual([0, 1, 2]);
    }
  });

  it("joins soft-wrapped (wrapped: true) URLs across multiple lines unconditionally", () => {
    const rows = makeRows(
      [
        { text: "https://example.com/very/long/path/", full: true },
        { text: "segment-two/segment-three?a=1", wrapped: true, full: true },
        { text: "&b=2#anchor", wrapped: true, full: false },
      ],
      35,
    );
    const read = (r: number) => rows[r];

    expect(findUrlsAcrossRows(read, 0)[0].url).toBe(
      "https://example.com/very/long/path/segment-two/segment-three?a=1&b=2#anchor",
    );
    expect(findUrlsAcrossRows(read, 2)[0].url).toBe(
      "https://example.com/very/long/path/segment-two/segment-three?a=1&b=2#anchor",
    );
  });

  it("joins URLs wrapped inside box-bordered TUI frames (│ ... │)", () => {
    const rows = makeRows(
      [
        "│ https://yogasew-catalog.chareice.  │",
        "│ workers.dev/                       │",
      ],
      40,
    );
    const read = (r: number) => rows[r];

    expect(findUrlsAcrossRows(read, 0)[0].url).toBe(
      "https://yogasew-catalog.chareice.workers.dev/",
    );
    expect(findUrlsAcrossRows(read, 1)[0].url).toBe(
      "https://yogasew-catalog.chareice.workers.dev/",
    );
  });

  it("stops cleanly before CJK text immediately following a URL", () => {
    const rows = makeRows(["查看 https://foo.dev/，这是说明"], 50);
    const matches = findUrlsAcrossRows((r) => rows[r], 0);
    expect(matches).toHaveLength(1);
    expect(matches[0].url).toBe("https://foo.dev/");
  });

  it("does NOT falsely join a new prose sentence after a trailing period", () => {
    const rows = makeRows(
      [
        "Visit https://example.com.",
        "Next sentence here.",
      ],
      40,
    );
    const read = (r: number) => rows[r];

    const fromLine0 = findUrlsAcrossRows(read, 0);
    expect(fromLine0).toHaveLength(1);
    expect(fromLine0[0].url).toBe("https://example.com");
    expect(fromLine0[0].segments).toHaveLength(1);
    expect(findUrlsAcrossRows(read, 1)).toHaveLength(0);
  });

  it("does NOT merge two separate URLs or list bullet items on consecutive lines", () => {
    const rows = makeRows(
      [
        "  https://first.example.com/",
        "  https://second.example.com/",
        "  • next bullet item",
      ],
      40,
    );
    const read = (r: number) => rows[r];

    expect(findUrlsAcrossRows(read, 0).map((m) => m.url)).toEqual([
      "https://first.example.com/",
    ]);
    expect(findUrlsAcrossRows(read, 1).map((m) => m.url)).toEqual([
      "https://second.example.com/",
    ]);
  });
});
