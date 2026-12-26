import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { I18nProvider } from "@/lib/i18n";
import { mergeSummaryDraftsWithHydrated } from "@/lib/usePrecisionHubState";
import { CREATABLE_OPEN_ARTIFACT_TYPES, OPEN_ARTIFACT_TYPES } from "@/lib/openArtifactsApi";
import { QuickComposer } from "./drafts/QuickComposer.web";
import { PageFrameProvider } from "@/components/odk-ui";
import { PrecisionDocsCanvasWorkspace } from "./PrecisionDocsCanvasWorkspace.web";

describe("The 产出 page", () => {
  it("is one row (产出, search, +), the kinds, and a list", () => {
    const html = renderToStaticMarkup(
      createElement(I18nProvider, {
        initialPreference: "zh-CN",
        children: createElement(PrecisionDocsCanvasWorkspace, { surface: "nav", initialDrafts: [] }),
      }),
    );

    expect(html).toContain('data-testid="precision-docs-canvas-workspace"');
    expect(html).toContain('data-testid="outputs-search-toggle"');
    expect(html).toContain('data-testid="outputs-new"');
    const filters = [...html.matchAll(/data-testid="outputs-filter-([a-z]+)"[^>]*>([^<]*)</g)];
    expect(filters.map((m) => [m[1], m[2]])).toEqual([
      ["all", "全部"],
      ["doc", "文档"],
      ["table", "表格"],
      ["canvas", "画布"],
      ["slides", "幻灯片"],
      ["memo", "闪念"],
    ]);
    // Nothing is opened on its own: the wide page says to pick one
    expect(html).toContain('data-testid="detail-placeholder"');
    expect(CREATABLE_OPEN_ARTIFACT_TYPES.some((t) => t.id === "docs")).toBe(false);
    expect(OPEN_ARTIFACT_TYPES.some((t) => t.id === "docs")).toBe(true);
  });

  it("lists docs and memos together, each once", () => {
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

    const rows = [...html.matchAll(/data-testid="output-row-([^"]+)"/g)].map((m) => m[1]);
    expect(rows.sort()).toEqual(["draft:doc-1", "draft:doc-2", "draft:memo-1"]);
    expect(html).toContain("一条随手记的闪念 #ideas");
    expect(html).toContain("你 · 刚刚");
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

  it("has no page beside the list on a phone, and the avatar in its row", () => {
    const html = renderToStaticMarkup(
      createElement(I18nProvider, {
        initialPreference: "zh-CN",
        children: createElement(PageFrameProvider, {
          frame: { split: false, density: "touch", account: createElement("i", { id: "avatar" }) },
          children: createElement(PrecisionDocsCanvasWorkspace, { surface: "nav", initialDrafts: [] }),
        }),
      }),
    );
    expect(html).not.toContain('data-testid="page-detail"');
    expect(html).toContain('id="avatar"');
  });

  it("classifies summary_only drafts by their preview and preserves hydrated cache", () => {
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

    expect(html).toContain("随手记一条闪念 #ideas");
    expect(html).toContain("性能方案");
    expect(html.match(/data-testid="output-row-/g)).toHaveLength(2);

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
