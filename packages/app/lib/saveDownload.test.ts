import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const invoke = vi.fn();
vi.mock("@tauri-apps/api/core", () => ({ invoke: (...a: unknown[]) => invoke(...a) }));

import { sanitizeFilename, saveDownloadedFile } from "./saveDownload";

interface FakeLink { href: string; download: string; style: Record<string, string>; click: () => void; remove: () => void }
let links: FakeLink[] = [];
const win: Record<string, unknown> = {};

const input = { filename: "a.txt", mime: "text/plain", dataBase64: btoa("hello") };

describe("sanitizeFilename", () => {
  it("replaces separators and control characters", () => {
    expect(sanitizeFilename("../x/y\\z.txt")).toBe(".._x_y_z.txt");
    expect(sanitizeFilename("a\nb")).toBe("a_b");
  });
  it("never returns an empty or dots-only name", () => {
    expect(sanitizeFilename("")).toBe("download");
    expect(sanitizeFilename("..")).toBe("download");
    expect(sanitizeFilename("  ")).toBe("download");
  });
  it("caps the length", () => {
    expect(sanitizeFilename("x".repeat(500)).length).toBe(200);
  });
});

describe("saveDownloadedFile", () => {
  beforeEach(() => {
    invoke.mockReset();
    vi.useFakeTimers();
    links = [];
    for (const k of Object.keys(win)) delete win[k];
    vi.stubGlobal("window", win);
    vi.stubGlobal("navigator", { userAgent: "Mozilla/5.0 (X11; Linux)" });
    vi.stubGlobal("document", {
      body: { appendChild: vi.fn() },
      createElement: () => {
        const link: FakeLink = { href: "", download: "", style: {}, click: vi.fn(), remove: vi.fn() };
        links.push(link);
        return link;
      },
    });
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it("downloads through an anchor in the browser", async () => {
    const created: Blob[] = [];
    const createObjectURL = vi.fn((b: Blob) => (created.push(b), "blob:x"));
    const revokeObjectURL = vi.fn();
    vi.stubGlobal("URL", { createObjectURL, revokeObjectURL });
    const saved = await saveDownloadedFile({ ...input, filename: "../a.txt" });
    expect(saved.location).toBe("your browser's downloads");
    expect(saved.open).toBeUndefined();
    expect(links[0].download).toBe(".._a.txt");
    expect(links[0].href).toBe("blob:x");
    expect(links[0].click).toHaveBeenCalledOnce();
    expect(created[0].size).toBe(5);
    expect(created[0].type).toBe("text/plain");
    expect(invoke).not.toHaveBeenCalled();
    expect(revokeObjectURL).not.toHaveBeenCalled();
    vi.advanceTimersByTime(60_000);
    expect(revokeObjectURL).toHaveBeenCalledWith("blob:x");
  });

  it("asks for an app update when the native command is missing", async () => {
    win.__TAURI_INTERNALS__ = {};
    invoke.mockRejectedValueOnce("Command save_download not found");
    await expect(
      saveDownloadedFile(input),
    ).rejects.toThrow("Update the Offdesk app to save files");
  });

  it("invokes the native command inside Tauri and can reveal the file", async () => {
    win.__TAURI_INTERNALS__ = {};
    invoke.mockResolvedValueOnce({ path: "/home/u/Downloads/a.txt", uri: null });
    const saved = await saveDownloadedFile(input);
    expect(invoke).toHaveBeenCalledWith("save_download", {
      filename: "a.txt",
      mime: "text/plain",
      dataBase64: input.dataBase64,
    });
    expect(saved.location).toBe("/home/u/Downloads/a.txt");
    invoke.mockResolvedValueOnce(undefined);
    await saved.open!();
    expect(invoke).toHaveBeenLastCalledWith("open_download", {
      path: "/home/u/Downloads/a.txt",
      uri: null,
      mime: "text/plain",
    });
  });

  it("uses iOS share / cache handoff on iOS instead of native save_download", async () => {
    win.__TAURI_INTERNALS__ = {};
    vi.stubGlobal("navigator", { userAgent: "iPhone" });
    vi.stubGlobal("URL", { createObjectURL: () => "blob:i", revokeObjectURL: vi.fn() });
    const saved = await saveDownloadedFile(input);
    expect(saved.location).toBe("已下载到本机缓存（点「用其他 App 打开」可预览或存到「文件」）");
    expect(saved.blobUrl).toBe("blob:i");
    expect(typeof saved.open).toBe("function");
    expect(invoke).not.toHaveBeenCalled();
  });

  it("hands an exported file on iOS to the app, and shares it only when asked", async () => {
    const share = vi.fn(async () => {});
    vi.stubGlobal("navigator", { userAgent: "iPhone", share });
    vi.stubGlobal("URL", { createObjectURL: () => "blob:i", revokeObjectURL: vi.fn() });
    const saved = await saveDownloadedFile({ ...input, exported: true });
    expect(saved.toShow).toEqual({ filename: "a.txt" });
    expect(share).not.toHaveBeenCalled();
    await saved.open!();
    expect(share).toHaveBeenCalledTimes(1);
  });
});
