import { describe, expect, it, vi } from "vitest";
import {
  createAppExternalUrlOpener,
  isExternalNavigableUrl,
} from "./openExternalUrl";

describe("isExternalNavigableUrl", () => {
  it("allows http, https, and mailto URLs", () => {
    expect(isExternalNavigableUrl("https://example.com/docs?q=1")).toBe(true);
    expect(isExternalNavigableUrl("http://localhost:3000")).toBe(true);
    expect(isExternalNavigableUrl("mailto:team@example.com")).toBe(true);
  });

  it("rejects unsafe or non-external URLs", () => {
    expect(isExternalNavigableUrl("javascript:alert(1)")).toBe(false);
    expect(isExternalNavigableUrl("file:///etc/passwd")).toBe(false);
    expect(isExternalNavigableUrl("data:text/html,<h1>x</h1>")).toBe(false);
    expect(isExternalNavigableUrl("/relative/path")).toBe(false);
    expect(isExternalNavigableUrl("#section")).toBe(false);
    expect(isExternalNavigableUrl("")).toBe(false);
  });
});

describe("createAppExternalUrlOpener", () => {
  it("uses window.open on web browsers and ignores unsafe schemes", () => {
    const tauriOpenUrl = vi.fn().mockResolvedValue(undefined);
    const tauriShellOpen = vi.fn().mockResolvedValue(undefined);
    const windowOpen = vi.fn();

    const open = createAppExternalUrlOpener({
      isTauriFn: () => false,
      tauriOpenUrl,
      tauriShellOpen,
      windowOpen,
      dedupeMs: 0,
    });

    open("https://example.com");
    open("mailto:hi@example.com");
    open("javascript:alert(1)");

    expect(windowOpen).toHaveBeenCalledTimes(2);
    expect(windowOpen).toHaveBeenNthCalledWith(1, "https://example.com");
    expect(windowOpen).toHaveBeenNthCalledWith(2, "mailto:hi@example.com");
    expect(tauriOpenUrl).not.toHaveBeenCalled();
  });

  it("uses tauri-plugin-opener on Tauri Desktop/Mobile for http(s) and mailto", async () => {
    const tauriOpenUrl = vi.fn().mockResolvedValue(undefined);
    const tauriShellOpen = vi.fn().mockResolvedValue(undefined);
    const windowOpen = vi.fn();
    const outcomes: Array<{ url: string; channel: string | null }> = [];

    const open = createAppExternalUrlOpener({
      isTauriFn: () => true,
      tauriOpenUrl,
      tauriShellOpen,
      windowOpen,
      dedupeMs: 0,
      onOutcome: (o) => outcomes.push({ url: o.url, channel: o.channel }),
    });

    open("https://offdesk.dev");
    open("mailto:support@offdesk.dev");
    await new Promise((r) => setTimeout(r, 10));

    expect(tauriOpenUrl).toHaveBeenCalledWith("https://offdesk.dev");
    expect(tauriOpenUrl).toHaveBeenCalledWith("mailto:support@offdesk.dev");
    expect(windowOpen).not.toHaveBeenCalled();
    expect(outcomes).toHaveLength(2);
    expect(outcomes).toEqual(
      expect.arrayContaining([
        { url: "https://offdesk.dev", channel: "opener" },
        { url: "mailto:support@offdesk.dev", channel: "opener" },
      ]),
    );
  });

  it("falls back to shell open when opener rejects on Tauri", async () => {
    const tauriOpenUrl = vi.fn().mockRejectedValue(new Error("plugin missing"));
    const tauriShellOpen = vi.fn().mockResolvedValue(undefined);
    const windowOpen = vi.fn();

    const open = createAppExternalUrlOpener({
      isTauriFn: () => true,
      tauriOpenUrl,
      tauriShellOpen,
      windowOpen,
      dedupeMs: 0,
    });

    open("https://example.org");
    await new Promise((r) => setTimeout(r, 10));

    expect(tauriOpenUrl).toHaveBeenCalledWith("https://example.org");
    expect(tauriShellOpen).toHaveBeenCalledWith("https://example.org");
    expect(windowOpen).not.toHaveBeenCalled();
  });

  it("deduplicates rapid duplicate taps within dedupeMs", () => {
    const windowOpen = vi.fn();
    let clock = 1000;
    const open = createAppExternalUrlOpener({
      isTauriFn: () => false,
      windowOpen,
      dedupeMs: 600,
      now: () => clock,
    });

    open("https://example.com");
    clock += 100;
    open("https://example.com");
    clock += 600;
    open("https://example.com");

    expect(windowOpen).toHaveBeenCalledTimes(2);
  });
});
