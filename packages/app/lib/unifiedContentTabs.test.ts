import { describe, expect, it } from "vitest";
import {
  EMPTY_UNIFIED_VIEWER_STATE,
  classifyRemoteFileKind,
  closeOtherUnifiedViewerTabs,
  closeUnifiedViewerTab,
  makeDatabaseTabKey,
  makeDraftTabKey,
  makeFileTabKey,
  makeOpenArtifactTabKey,
  openUnifiedViewerTab,
  parseDelimitedTable,
  resolveChatFileOpenMode,
  selectUnifiedViewerTab,
  type UnifiedViewerTab,
} from "./unifiedContentTabs";

function fileTab(
  id: string,
  overrides: Partial<UnifiedViewerTab> = {},
): UnifiedViewerTab {
  return {
    key: makeFileTabKey("m1", `/work/${id}`),
    kind: "file",
    title: id,
    filePath: `/work/${id}`,
    machineId: "m1",
    ...overrides,
  };
}

describe("unifiedContentTabs key builders", () => {
  it("builds distinct deterministic keys for each tab kind", () => {
    expect(makeFileTabKey("mac-1", "/tmp/a.png")).toBe("file:mac-1:/tmp/a.png");
    expect(makeDraftTabKey("draft-42")).toBe("draft:draft-42");
    expect(makeOpenArtifactTabKey("art-7")).toBe("open-artifact:art-7");
    expect(makeDatabaseTabKey("db-9")).toBe("database:db-9");
  });
});

describe("unifiedContentTabs state transitions", () => {
  it("opens, focuses, and updates existing tab metadata without duplicating", () => {
    const t1 = fileTab("a.png", { galleryPaths: ["/work/a.png", "/work/b.png"] });
    const t2: UnifiedViewerTab = {
      key: makeDraftTabKey("d1"),
      kind: "draft",
      title: "Spec",
      entityId: "d1",
      initialView: "preview",
    };

    let state = openUnifiedViewerTab(EMPTY_UNIFIED_VIEWER_STATE, t1);
    state = openUnifiedViewerTab(state, t2);
    expect(state.tabs.map((t) => t.key)).toEqual([t1.key, t2.key]);
    expect(state.activeKey).toBe(t2.key);

    // Re-opening t1 updates metadata while keeping existing fields when omitted
    state = openUnifiedViewerTab(state, {
      key: t1.key,
      kind: "file",
      title: "a.png (updated)",
      initialView: "edit",
    });
    expect(state.tabs).toHaveLength(2);
    expect(state.activeKey).toBe(t1.key);
    expect(state.tabs[0]).toMatchObject({
      key: t1.key,
      title: "a.png (updated)",
      initialView: "edit",
      galleryPaths: ["/work/a.png", "/work/b.png"],
    });
  });

  it("evicts the oldest non-active tab when exceeding maxTabs", () => {
    const a = fileTab("a.ts");
    const b = fileTab("b.ts");
    const c = fileTab("c.ts");
    const d = fileTab("d.ts");

    let state = openUnifiedViewerTab(EMPTY_UNIFIED_VIEWER_STATE, a, 3);
    state = openUnifiedViewerTab(state, b, 3);
    state = openUnifiedViewerTab(state, c, 3);
    // Focus `a` (oldest) before opening `d` — `b` should be evicted instead of active `a`
    state = selectUnifiedViewerTab(state, a.key);
    state = openUnifiedViewerTab(state, d, 3);

    expect(state.tabs.map((t) => t.key)).toEqual([a.key, c.key, d.key]);
    expect(state.activeKey).toBe(d.key);

    // When active is the newest tab, oldest tab is evicted
    const e = fileTab("e.ts");
    state = openUnifiedViewerTab(state, e, 3);
    expect(state.tabs.map((t) => t.key)).toEqual([c.key, d.key, e.key]);
    expect(state.activeKey).toBe(e.key);

    // maxTabs = 1 replaces the lone tab cleanly
    const solo = openUnifiedViewerTab(
      openUnifiedViewerTab(EMPTY_UNIFIED_VIEWER_STATE, a, 1),
      b,
      1,
    );
    expect(solo.tabs.map((t) => t.key)).toEqual([b.key]);
    expect(solo.activeKey).toBe(b.key);
  });

  it("selects existing tabs and ignores unknown keys", () => {
    const a = fileTab("a.ts");
    const b = fileTab("b.ts");
    const state = openUnifiedViewerTab(
      openUnifiedViewerTab(EMPTY_UNIFIED_VIEWER_STATE, a),
      b,
    );

    const selected = selectUnifiedViewerTab(state, a.key);
    expect(selected.activeKey).toBe(a.key);
    expect(selectUnifiedViewerTab(selected, a.key)).toBe(selected);
    expect(selectUnifiedViewerTab(selected, "missing")).toBe(selected);
  });

  it("closes tabs focusing right neighbor, then left neighbor, then null", () => {
    const a = fileTab("a.ts");
    const b = fileTab("b.ts");
    const c = fileTab("c.ts");

    let state = openUnifiedViewerTab(EMPTY_UNIFIED_VIEWER_STATE, a);
    state = openUnifiedViewerTab(state, b);
    state = openUnifiedViewerTab(state, c);

    // Closing non-active tab keeps current activeKey
    state = selectUnifiedViewerTab(state, b.key);
    const closedNonActive = closeUnifiedViewerTab(state, a.key);
    expect(closedNonActive.tabs.map((t) => t.key)).toEqual([b.key, c.key]);
    expect(closedNonActive.activeKey).toBe(b.key);

    // Closing active middle tab focuses right neighbor (`c`)
    let s2 = closeUnifiedViewerTab(state, b.key);
    expect(s2.tabs.map((t) => t.key)).toEqual([a.key, c.key]);
    expect(s2.activeKey).toBe(c.key);

    // Closing rightmost active tab focuses left neighbor (`a`)
    s2 = closeUnifiedViewerTab(s2, c.key);
    expect(s2.tabs.map((t) => t.key)).toEqual([a.key]);
    expect(s2.activeKey).toBe(a.key);

    // Closing final tab returns empty state
    s2 = closeUnifiedViewerTab(s2, a.key);
    expect(s2).toEqual(EMPTY_UNIFIED_VIEWER_STATE);

    // Closing unknown tab is a no-op
    expect(closeUnifiedViewerTab(state, "does-not-exist")).toBe(state);
  });

  it("closes all other tabs and focuses the kept tab", () => {
    const a = fileTab("a.ts");
    const b = fileTab("b.ts");
    const c = fileTab("c.ts");

    let state = openUnifiedViewerTab(EMPTY_UNIFIED_VIEWER_STATE, a);
    state = openUnifiedViewerTab(state, b);
    state = openUnifiedViewerTab(state, c);

    const kept = closeOtherUnifiedViewerTabs(state, b.key);
    expect(kept.tabs).toEqual([b]);
    expect(kept.activeKey).toBe(b.key);

    expect(closeOtherUnifiedViewerTabs(state, "unknown")).toBe(state);
  });
});

describe("classifyRemoteFileKind", () => {
  it("classifies media, document, structured text, binary, and code files", () => {
    for (const ext of ["png", "JPG", "jpeg", "gif", "webp", "svg", "ico", "bmp", "avif"]) {
      expect(classifyRemoteFileKind(`/assets/photo.${ext}`)).toBe("image");
    }
    for (const ext of ["mp4", "webm", "mov", "m4v", "ogv"]) {
      expect(classifyRemoteFileKind(`C:\\clips\\demo.${ext}`)).toBe("video");
    }
    for (const ext of ["mp3", "wav", "m4a", "ogg", "flac", "aac", "opus"]) {
      expect(classifyRemoteFileKind(`/audio/track.${ext}`)).toBe("audio");
    }
    expect(classifyRemoteFileKind("/docs/report.PDF")).toBe("pdf");
    expect(classifyRemoteFileKind("/docs/contract.docx")).toBe("docx");
    expect(classifyRemoteFileKind("/data/budget.xlsx")).toBe("xlsx");
    expect(classifyRemoteFileKind("/data/SUMMARY.XLSX")).toBe("xlsx");
    expect(classifyRemoteFileKind("/data/sales.csv")).toBe("csv");
    expect(classifyRemoteFileKind("/data/metrics.TSV")).toBe("csv");
    for (const ext of ["md", "markdown", "mdx"]) {
      expect(classifyRemoteFileKind(`README.${ext}`)).toBe("markdown");
    }
    expect(classifyRemoteFileKind("index.html")).toBe("html");
    expect(classifyRemoteFileKind("page.HTM")).toBe("html");
    for (const ext of [
      "zip",
      "tar",
      "gz",
      "7z",
      "rar",
      "dmg",
      "exe",
      "wasm",
      "bin",
      "xls",
      "pptx",
      "ppt",
      "sqlite",
      "db",
      "pkl",
      "parq",
      "parquet",
    ]) {
      expect(classifyRemoteFileKind(`/dist/file.${ext}`)).toBe("binary");
    }
    for (const name of ["app.tsx", "main.py", "Makefile", ".env", ".gitignore", ""]) {
      expect(classifyRemoteFileKind(name)).toBe("code");
    }
  });
});

describe("resolveChatFileOpenMode", () => {
  it("routes images and videos to lightbox", () => {
    for (const file of ["/a/photo.png", "hero.JPEG", "anim.webp", "clip.mp4", "C:\\v\\demo.MOV"]) {
      expect(resolveChatFileOpenMode(file)).toBe("lightbox");
    }
  });

  it("routes audio files to audio-modal", () => {
    for (const file of ["/audio/voice.mp3", "memo.M4A", "clip.wav", "track.flac", "note.opus"]) {
      expect(resolveChatFileOpenMode(file)).toBe("audio-modal");
    }
  });

  it("routes pdf, docx, and xlsx to document-modal", () => {
    for (const file of ["/docs/spec.pdf", "/docs/plan.DOCX", "/sheets/q4.xlsx", "C:\\data\\KPI.XLSX"]) {
      expect(resolveChatFileOpenMode(file)).toBe("document-modal");
    }
  });

  it("routes binary files (including legacy .xls) to download", () => {
    for (const file of ["/dist/app.dmg", "archive.zip", "legacy.xls", "deck.pptx", "model.parquet"]) {
      expect(resolveChatFileOpenMode(file)).toBe("download");
    }
  });

  it("routes markdown, csv/tsv, html, and code files to split", () => {
    for (const file of [
      "README.md",
      "data.csv",
      "metrics.tsv",
      "index.html",
      "src/app.tsx",
      "Makefile",
      ".env",
    ]) {
      expect(resolveChatFileOpenMode(file)).toBe("split");
    }
  });
});

describe("parseDelimitedTable", () => {
  it("parses RFC-4180 CSV with quotes, escaped quotes, embedded newlines, and CRLF", () => {
    const csv = [
      '\uFEFFName,Notes,"Amount, USD"',
      'Alice,"Line 1\r\nLine ""2""",100',
      'Bob,"Simple, value",',
      "",
    ].join("\r\n");

    const parsed = parseDelimitedTable(csv);
    expect(parsed).toEqual({
      headers: ["Name", "Notes", "Amount, USD"],
      rows: [
        ["Alice", 'Line 1\r\nLine "2"', "100"],
        ["Bob", "Simple, value", ""],
      ],
      truncated: false,
    });
  });

  it("auto-detects TSV and supports explicit tab delimiter", () => {
    const tsv = "id\tname\trole\n1\tAda\tAdmin\n2\tLinus\tMaintainer\n";
    expect(parseDelimitedTable(tsv)).toEqual({
      headers: ["id", "name", "role"],
      rows: [
        ["1", "Ada", "Admin"],
        ["2", "Linus", "Maintainer"],
      ],
      truncated: false,
    });
    expect(parseDelimitedTable("a\tb\n1\t2", "\t")).toEqual({
      headers: ["a", "b"],
      rows: [["1", "2"]],
      truncated: false,
    });
  });

  it("truncates rows cleanly when exceeding maxRows", () => {
    const csv = ["col", "r1", "r2", "r3", "r4"].join("\n");
    expect(parseDelimitedTable(csv, ",", 2)).toEqual({
      headers: ["col"],
      rows: [["r1"], ["r2"]],
      truncated: true,
    });
    expect(parseDelimitedTable(csv, ",", 4)).toEqual({
      headers: ["col"],
      rows: [["r1"], ["r2"], ["r3"], ["r4"]],
      truncated: false,
    });
  });

  it("handles empty input cleanly", () => {
    expect(parseDelimitedTable("")).toEqual({
      headers: [],
      rows: [],
      truncated: false,
    });
    expect(parseDelimitedTable("\uFEFF")).toEqual({
      headers: [],
      rows: [],
      truncated: false,
    });
  });
});
