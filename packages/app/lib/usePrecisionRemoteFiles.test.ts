import { describe, expect, it, vi } from "vitest";
import type { DirEntry } from "@offdesk/shared";
import {
  decodeBase64ToBytes,
  decodeRemoteFilePreview,
  encodeTextForRemoteWrite,
  encodeUtf8ToBase64,
  fetchPrecisionRemoteEntries,
  fetchPrecisionRemotePreview,
  joinRemotePath,
  mapDirEntriesToPrecisionNodes,
  mapGitStatusToMarker,
} from "./usePrecisionRemoteFiles";

describe("mapGitStatusToMarker", () => {
  it("maps Hub git status short codes to PrecisionFilesView GitFileMarker", () => {
    expect(mapGitStatusToMarker("M")).toBe("M");
    expect(mapGitStatusToMarker("A")).toBe("A");
    expect(mapGitStatusToMarker("D")).toBe("D");
    expect(mapGitStatusToMarker("?")).toBe("U");
    expect(mapGitStatusToMarker("??")).toBe("U");
    expect(mapGitStatusToMarker("U")).toBe("U");
    expect(mapGitStatusToMarker("R")).toBe("M");
    expect(mapGitStatusToMarker(" m ")).toBe("M");
    expect(mapGitStatusToMarker(undefined)).toBeUndefined();
    expect(mapGitStatusToMarker("")).toBeUndefined();
    expect(mapGitStatusToMarker("X")).toBeUndefined();
  });
});

describe("joinRemotePath", () => {
  it("joins parent paths and child names without duplicate slashes", () => {
    expect(joinRemotePath("/Users/dev/repo", "src")).toBe("/Users/dev/repo/src");
    expect(joinRemotePath("/Users/dev/repo/", "src")).toBe("/Users/dev/repo/src");
    expect(joinRemotePath("/", "etc")).toBe("/etc");
    expect(joinRemotePath("~", "projects")).toBe("~/projects");
    expect(joinRemotePath("", "README.md")).toBe("README.md");
    expect(joinRemotePath("/repo", "/nested")).toBe("/repo/nested");
  });
});

describe("mapDirEntriesToPrecisionNodes", () => {
  const fixedNow = 1_700_000_000_000;

  it("sorts directories before files and alphabetically within each group", () => {
    const entries: DirEntry[] = [
      { name: "zebra.ts", path: "/repo/zebra.ts", is_dir: false, size: 1200 },
      { name: "src", path: "/repo/src", is_dir: true },
      { name: "alpha.md", path: "/repo/alpha.md", is_dir: false, size: 512 },
      { name: "docs", path: "/repo/docs", is_dir: true },
    ];

    const nodes = mapDirEntriesToPrecisionNodes(entries, "/repo", fixedNow);
    expect(nodes.map((n) => `${n.kind}:${n.name}`)).toEqual([
      "dir:docs",
      "dir:src",
      "file:alpha.md",
      "file:zebra.ts",
    ]);
  });

  it("maps git_status, sizeLabel, updatedLabel, language, and fallback path joining", () => {
    const entries: DirEntry[] = [
      {
        name: "components",
        path: "",
        is_dir: true,
        git_status: "M",
        modified_ms: fixedNow - 120_000,
      },
      {
        name: "new-file.tsx",
        path: "/repo/new-file.tsx",
        is_dir: false,
        size: 14_541,
        modified_ms: fixedNow - 3_600_000 * 2,
        git_status: "?",
      },
      {
        name: "added.rs",
        path: "added.rs",
        is_dir: false,
        size: 2_621_440,
        git_status: "A",
      },
      {
        name: "removed.md",
        path: "/repo/removed.md",
        is_dir: false,
        size: 0,
        git_status: "D",
      },
      {
        name: "renamed.ts",
        path: "/repo/renamed.ts",
        is_dir: false,
        size: 400,
        git_status: "R",
      },
    ];

    const nodes = mapDirEntriesToPrecisionNodes(entries, "/repo/", fixedNow);
    const byName = Object.fromEntries(nodes.map((n) => [n.name, n]));

    expect(byName["components"]).toEqual({
      id: "dir:/repo/components",
      name: "components",
      path: "/repo/components",
      kind: "dir",
      gitStatus: "M",
      updatedLabel: "2m ago",
    });

    expect(byName["new-file.tsx"]).toEqual({
      id: "file:/repo/new-file.tsx",
      name: "new-file.tsx",
      path: "/repo/new-file.tsx",
      kind: "file",
      gitStatus: "U",
      sizeLabel: "14.2 KB",
      updatedLabel: "2h ago",
      language: "tsx",
    });

    expect(byName["added.rs"]).toEqual({
      id: "file:/repo/added.rs",
      name: "added.rs",
      path: "/repo/added.rs",
      kind: "file",
      gitStatus: "A",
      sizeLabel: "2.5 MB",
      language: "rust",
    });

    expect(byName["removed.md"]).toMatchObject({
      gitStatus: "D",
      sizeLabel: "0 B",
      language: "markdown",
    });

    expect(byName["renamed.ts"]).toMatchObject({
      gitStatus: "M",
      sizeLabel: "400 B",
      language: "ts",
    });
  });
});

describe("fetchPrecisionRemoteEntries", () => {
  it("gracefully degrades to isLive: false when machineId is null or disabled", async () => {
    const listDir = vi.fn();

    const noMachine = await fetchPrecisionRemoteEntries({
      machineId: null,
      path: "~",
      listDir,
    });
    expect(noMachine).toEqual({ entries: [], isLive: false, error: null });

    const disabled = await fetchPrecisionRemoteEntries({
      machineId: "mac-1",
      path: "~",
      enabled: false,
      listDir,
    });
    expect(disabled).toEqual({ entries: [], isLive: false, error: null });
    expect(listDir).not.toHaveBeenCalled();
  });

  it("returns mapped live nodes when Hub directory listing succeeds", async () => {
    const listDir = vi.fn().mockResolvedValue([
      {
        name: "README.md",
        path: "/work/README.md",
        is_dir: false,
        size: 2048,
        git_status: "M",
      },
      {
        name: "packages",
        path: "/work/packages",
        is_dir: true,
        git_status: "A",
      },
    ] satisfies DirEntry[]);

    const result = await fetchPrecisionRemoteEntries({
      machineId: "mac-1",
      path: "/work",
      showHidden: true,
      listDir,
    });

    expect(listDir).toHaveBeenCalledWith("mac-1", "/work", { showHidden: true });
    expect(result.isLive).toBe(true);
    expect(result.error).toBeNull();
    expect(result.entries.map((e) => e.name)).toEqual(["packages", "README.md"]);
    expect(result.entries[0]?.gitStatus).toBe("A");
    expect(result.entries[1]?.gitStatus).toBe("M");
  });

  it("falls back to isLive: false with error message when Hub request rejects", async () => {
    const listDir = vi.fn().mockRejectedValue(new Error("Machine disconnected"));

    const result = await fetchPrecisionRemoteEntries({
      machineId: "mac-1",
      path: "/work",
      listDir,
    });

    expect(result).toEqual({
      entries: [],
      isLive: false,
      error: "Machine disconnected",
    });
  });
});

function bytesToBase64(bytes: Uint8Array): string {
  let binary = "";
  for (let i = 0; i < bytes.length; i += 1) {
    binary += String.fromCharCode(bytes[i]!);
  }
  return btoa(binary);
}

describe("fetchPrecisionRemotePreview & decodeRemoteFilePreview", () => {
  it("decodes UTF-8 text previews from base64 RemoteFile payloads", async () => {
    const text = "export const hello = '你好';\n";
    const utf8Bytes = new TextEncoder().encode(text);
    const base64 = bytesToBase64(utf8Bytes);
    const readRemoteFile = vi.fn().mockResolvedValue({
      name: "hello.ts",
      path: "/work/hello.ts",
      mime: "text/typescript",
      size: utf8Bytes.byteLength,
      data_base64: base64,
      sha256: "abc123",
    });

    const { preview, error } = await fetchPrecisionRemotePreview({
      machineId: "mac-1",
      filePath: "/work/hello.ts",
      cwd: "/work",
      readRemoteFile,
    });

    expect(error).toBeNull();
    expect(readRemoteFile).toHaveBeenCalledWith("mac-1", "/work/hello.ts", "/work");
    expect(preview).toEqual({
      path: "/work/hello.ts",
      name: "hello.ts",
      mime: "text/typescript",
      size: utf8Bytes.byteLength,
      content: text,
      isBinary: false,
      sha256: "abc123",
    });
  });

  it("decodes .tsx and .ts source files as text even when Hub returns octet-stream or video/mp2t MIME", () => {
    const tsxText = "export function App() { return <div>ODK</div>; }\n";
    const tsxBytes = new TextEncoder().encode(tsxText);
    const tsxPreview = decodeRemoteFilePreview(
      {
        name: "PrecisionRemoteFilePreview.web.tsx",
        path: "/work/PrecisionRemoteFilePreview.web.tsx",
        mime: "application/octet-stream",
        size: tsxBytes.byteLength,
        data_base64: bytesToBase64(tsxBytes),
      },
      "/work/PrecisionRemoteFilePreview.web.tsx",
    );
    expect(tsxPreview.isBinary).toBe(false);
    expect(tsxPreview.content).toBe(tsxText);

    const tsText = "export const version = 1;\n";
    const tsBytes = new TextEncoder().encode(tsText);
    const tsPreview = decodeRemoteFilePreview(
      {
        name: "index.ts",
        path: "/work/index.ts",
        mime: "video/mp2t",
        size: tsBytes.byteLength,
        data_base64: bytesToBase64(tsBytes),
      },
      "/work/index.ts",
    );
    expect(tsPreview.isBinary).toBe(false);
    expect(tsPreview.content).toBe(tsText);
  });

  it("flags binary payloads without corrupting content", () => {
    const bytes = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x00, 0x01]);
    const preview = decodeRemoteFilePreview(
      {
        name: "logo.png",
        path: "/work/logo.png",
        mime: "image/png",
        size: bytes.length,
        data_base64: bytesToBase64(bytes),
      },
      "/work/logo.png",
    );

    expect(preview.isBinary).toBe(true);
    expect(preview.content).toBe("");
  });

  it("round-trips UTF-8 text (empty, ASCII, CJK, emoji) and preserves CRLF + BOM on write", () => {
    for (const sample of [
      "",
      "apify_api_secret_token_12345\n",
      "你好世界 · ODK 文件编辑 🚀\n",
    ]) {
      const b64 = encodeUtf8ToBase64(sample);
      const decoded = new TextDecoder("utf-8").decode(decodeBase64ToBytes(b64));
      expect(decoded).toBe(sample);
    }

    // Simulate a Windows CRLF file with UTF-8 BOM
    const rawWithBomAndCrlf = new Uint8Array([
      0xef,
      0xbb,
      0xbf,
      ...new TextEncoder().encode("line1\r\nline2\r\n"),
    ]);
    const loaded = decodeRemoteFilePreview(
      {
        name: "win.txt",
        path: "/tmp/win.txt",
        mime: "text/plain",
        size: rawWithBomAndCrlf.length,
        data_base64: bytesToBase64(rawWithBomAndCrlf),
        sha256: "deadbeef",
      },
      "/tmp/win.txt",
    );
    expect(loaded.hasBom).toBe(true);
    expect(loaded.lineEnding).toBe("crlf");
    expect(loaded.content).toBe("line1\nline2\n");
    expect(loaded.isLossyUtf8).toBeUndefined();

    const savedB64 = encodeTextForRemoteWrite("line1\nline2-edited\n", {
      hasBom: loaded.hasBom,
      lineEnding: loaded.lineEnding,
    });
    const savedBytes = decodeBase64ToBytes(savedB64);
    expect(Array.from(savedBytes.slice(0, 3))).toEqual([0xef, 0xbb, 0xbf]);
    expect(new TextDecoder("utf-8").decode(savedBytes.slice(3))).toBe(
      "line1\r\nline2-edited\r\n",
    );
  });

  it("returns null preview gracefully when disconnected or read fails", async () => {
    const noMachine = await fetchPrecisionRemotePreview({
      machineId: null,
      filePath: "/work/a.ts",
    });
    expect(noMachine).toEqual({ preview: null, error: null });

    const failingRead = vi.fn().mockRejectedValue(new Error("not_found"));
    const failed = await fetchPrecisionRemotePreview({
      machineId: "mac-1",
      filePath: "/work/missing.ts",
      readRemoteFile: failingRead,
    });
    expect(failed).toEqual({ preview: null, error: "not_found" });
  });
});
