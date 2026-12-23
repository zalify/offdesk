import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, it } from "vitest";
import { hydrateHubPrefs } from "@/lib/hubPrefs";
import { I18nProvider } from "@/lib/i18n";
import { mergeSummaryDraftsWithHydrated } from "@/lib/usePrecisionHubState";
import { CREATABLE_OPEN_ARTIFACT_TYPES, OPEN_ARTIFACT_TYPES } from "@/lib/openArtifactsApi";
import { DatabaseList } from "./draftdb/DatabaseList.web";
import { QuickComposer } from "./drafts/QuickComposer.web";
import {
  ARTIFACTS_WORKSPACE_MODE_STORAGE_KEY,
  PrecisionDocsCanvasWorkspace,
  readInitialArtifactsWorkspaceMode,
} from "./PrecisionDocsCanvasWorkspace.web";

describe("readInitialArtifactsWorkspaceMode", () => {
  const originalWindow = (globalThis as { window?: unknown }).window;

  afterEach(() => {
    if (originalWindow === undefined) {
      delete (globalThis as { window?: unknown }).window;
    } else {
      (globalThis as { window?: unknown }).window = originalWindow;
    }
  });

  // The choice is a preference in the Hub's settings (lib/hubPrefs.ts)
  function stubLocalStorage(value: string | null) {
    hydrateHubPrefs(value === null ? {} : { [`pref.${ARTIFACTS_WORKSPACE_MODE_STORAGE_KEY}`]: value });
  }

  it("defaults to docs when window or stored preference is absent", () => {
    delete (globalThis as { window?: unknown }).window;
    expect(readInitialArtifactsWorkspaceMode()).toBe("docs");

    stubLocalStorage(null);
    expect(readInitialArtifactsWorkspaceMode()).toBe("docs");

    stubLocalStorage("invalid");
    expect(readInitialArtifactsWorkspaceMode()).toBe("docs");
  });

  it("restores saved notes, docs, or tables preference", () => {
    stubLocalStorage("notes");
    expect(readInitialArtifactsWorkspaceMode()).toBe("notes");

    stubLocalStorage("tables");
    expect(readInitialArtifactsWorkspaceMode()).toBe("tables");

    stubLocalStorage("docs");
    expect(readInitialArtifactsWorkspaceMode()).toBe("docs");
  });
});

describe("Artifacts UI polish (header chrome & localized Tables list)", () => {
  it("renders unified muted CardFrame header in PrecisionDocsCanvasWorkspace", () => {
    const html = renderToStaticMarkup(
      createElement(I18nProvider, {
        initialPreference: "zh-CN",
        children: createElement(PrecisionDocsCanvasWorkspace, {
          surface: "nav",
          initialDrafts: [],
        }),
      }),
    );

    expect(html).toContain('data-testid="precision-docs-canvas-workspace"');
    expect(html).toContain("bg-background-secondary");
    expect(html).toContain('data-testid="artifacts-workspace-header"');
    expect(html).toContain('data-testid="artifacts-mode-notes"');
    expect(html).toContain("闪念");
    expect(html).toContain('data-testid="artifacts-mode-docs"');
    expect(html).toContain("多维表");
    expect(html).toContain("PPT 与画布");
    expect(html).not.toContain("Open Artifacts");
    expect(CREATABLE_OPEN_ARTIFACT_TYPES.some((t) => t.id === "docs")).toBe(false);
    expect(OPEN_ARTIFACT_TYPES.some((t) => t.id === "docs")).toBe(true);
  });

  it("splits 闪念 and 文档 counts cleanly with zero overlap", () => {
    const now = Date.now();
    const html = renderToStaticMarkup(
      createElement(I18nProvider, {
        initialPreference: "zh-CN",
        children: createElement(PrecisionDocsCanvasWorkspace, {
          surface: "nav",
          initialDrafts: [
            {
              id: "memo-1",
              user_id: "u1",
              title: "",
              content: "一条随手记的闪念 #ideas",
              project_group: "~",
              source_terminal_id: null,
              pinned: false,
              archived: false,
              created_at: now,
              updated_at: now,
            },
            {
              id: "doc-1",
              user_id: "u1",
              title: "产品规划",
              content: "# 产品规划\n\n正式方案内容",
              project_group: "~",
              source_terminal_id: null,
              pinned: false,
              archived: false,
              created_at: now,
              updated_at: now,
            },
            {
              id: "doc-2",
              user_id: "u1",
              title: "云端同步文档",
              content: "已同步到云端",
              project_group: "~",
              source_terminal_id: null,
              pinned: false,
              archived: false,
              cloud_id: "cloud-2",
              created_at: now,
              updated_at: now,
            },
          ],
        }),
      }),
    );

    const notesBtn = html.match(/data-testid="artifacts-mode-notes"[\s\S]*?<\/button>/)?.[0] ?? "";
    const docsBtn = html.match(/data-testid="artifacts-mode-docs"[\s\S]*?<\/button>/)?.[0] ?? "";
    expect(notesBtn).toContain("闪念");
    expect(notesBtn).toContain(">1<");
    expect(docsBtn).toContain("文档");
    expect(docsBtn).toContain(">2<");
  });

  it("renders QuickComposer using native Coss InputGroup styling without legacy inline border", () => {
    const html = renderToStaticMarkup(
      createElement(I18nProvider, {
        initialPreference: "zh-CN",
        children: createElement(QuickComposer, {
          allTagPaths: ["ideas"],
          compact: false,
          onSubmit: async () => {},
        }),
      }),
    );

    expect(html).toContain('data-testid="draft-quick-composer"');
    expect(html).toContain('data-slot="input-group"');
    expect(html).toContain("记一条闪念… 支持 #标签");
    expect(html).not.toContain("border:1px solid");
  });

  it("hides top-right New Doc button on desktop while keeping it on compact mobile", () => {
    const desktopHtml = renderToStaticMarkup(
      createElement(I18nProvider, {
        initialPreference: "zh-CN",
        children: createElement(PrecisionDocsCanvasWorkspace, {
          surface: "nav",
          compact: false,
          initialDrafts: [],
        }),
      }),
    );
    expect(desktopHtml).not.toContain('data-testid="precision-new-doc-btn"');

    const mobileHtml = renderToStaticMarkup(
      createElement(I18nProvider, {
        initialPreference: "zh-CN",
        children: createElement(PrecisionDocsCanvasWorkspace, {
          surface: "nav",
          compact: true,
          initialDrafts: [],
        }),
      }),
    );
    expect(mobileHtml).toContain('data-testid="precision-new-doc-btn"');
  });

  it("renders localized Coss UI Tables list without hardcoded English copy", () => {
    const html = renderToStaticMarkup(
      createElement(I18nProvider, {
        initialPreference: "zh-CN",
        children: createElement(DatabaseList, {
          databases: [
            {
              id: "db-1",
              name: "视频链接解析实测",
              project_group: "resolve",
              row_count: 11,
              columns: [],
              views: [],
              created_at: Date.now() - 7_200_000,
              updated_at: Date.now() - 7_200_000,
            },
          ],
          loading: false,
          error: null,
          defaultProject: "~",
          compact: false,
          onOpen: () => {},
          onCreated: () => {},
        }),
      }),
    );

    expect(html).toContain('data-testid="draftdb-list"');
    expect(html).toContain('data-testid="draftdb-list-item-db-1"');
    expect(html).toContain("视频链接解析实测");
    expect(html).toContain("11 行");
    expect(html).toContain("新建表格");
    expect(html).not.toContain("new database");
    expect(html).not.toContain("11 rows");
  });

  it("classifies summary_only drafts cleanly between 闪念 and 文档 and preserves hydrated cache", () => {
    const now = Date.now();
    const html = renderToStaticMarkup(
      createElement(I18nProvider, {
        initialPreference: "zh-CN",
        children: createElement(PrecisionDocsCanvasWorkspace, {
          surface: "nav",
          initialDrafts: [
            {
              id: "memo-s1",
              user_id: "u1",
              title: "",
              content: "",
              summary_only: true,
              content_bytes: 36,
              content_preview: "随手记一条闪念 #ideas",
              project_group: "~",
              source_terminal_id: null,
              pinned: false,
              archived: false,
              created_at: now,
              updated_at: now,
            },
            {
              id: "doc-s1",
              user_id: "u1",
              title: "性能方案",
              content: "",
              summary_only: true,
              content_bytes: 65_536,
              content_preview: "# 性能方案\n\n第一段摘要...",
              project_group: "webmux",
              source_terminal_id: null,
              pinned: false,
              archived: false,
              created_at: now,
              updated_at: now,
            },
          ],
        }),
      }),
    );

    const notesBtn = html.match(/data-testid="artifacts-mode-notes"[\s\S]*?<\/button>/)?.[0] ?? "";
    const docsBtn = html.match(/data-testid="artifacts-mode-docs"[\s\S]*?<\/button>/)?.[0] ?? "";
    expect(notesBtn).toContain(">1<");
    expect(docsBtn).toContain(">1<");

    // mergeSummaryDraftsWithHydrated preserves full body when updated_at matches, invalidates when bumped.
    const hydrated = {
      id: "doc-s1",
      user_id: "u1",
      title: "性能方案",
      content: "# 性能方案\n\nFull body",
      project_group: "webmux",
      source_terminal_id: null,
      pinned: false,
      archived: false,
      created_at: now,
      updated_at: now,
    };
    const sameTs = mergeSummaryDraftsWithHydrated(
      [hydrated],
      [{ ...hydrated, content: "", summary_only: true, content_bytes: 18 }],
    );
    expect(sameTs[0].content).toBe("# 性能方案\n\nFull body");
    expect(sameTs[0].summary_only).toBe(false);

    const bumpedTs = mergeSummaryDraftsWithHydrated(
      [hydrated],
      [{ ...hydrated, content: "", summary_only: true, content_bytes: 99, updated_at: now + 1000 }],
    );
    expect(bumpedTs[0].content).toBe("");
    expect(bumpedTs[0].summary_only).toBe(true);
  });
});
