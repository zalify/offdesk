import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, it } from "vitest";
import { I18nProvider } from "@/lib/i18n";
import { DatabaseList } from "./draftdb/DatabaseList.web";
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

  function stubLocalStorage(value: string | null) {
    (globalThis as { window?: unknown }).window = {
      localStorage: {
        getItem: (key: string) =>
          key === ARTIFACTS_WORKSPACE_MODE_STORAGE_KEY ? value : null,
      },
    };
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
    expect(html).toContain('data-testid="artifacts-mode-docs"');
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
});
