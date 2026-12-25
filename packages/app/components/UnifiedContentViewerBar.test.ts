import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import {
  makeDatabaseTabKey,
  makeDraftTabKey,
  makeFileTabKey,
  makeOpenArtifactTabKey,
  type UnifiedViewerTab,
} from "@/lib/unifiedContentTabs";
import {
  UnifiedContentViewerBar,
  resolveUnifiedViewerTabIconKind,
} from "./UnifiedContentViewerBar.web";

describe("UnifiedContentViewerBar", () => {
  it("resolves crisp type icon kinds across all file and artifact tab types", () => {
    expect(
      resolveUnifiedViewerTabIconKind({ kind: "file", filePath: "/tmp/shot.png" }),
    ).toBe("image");
    expect(
      resolveUnifiedViewerTabIconKind({ kind: "file", filePath: "/tmp/demo.mp4" }),
    ).toBe("video");
    expect(
      resolveUnifiedViewerTabIconKind({ kind: "file", filePath: "/tmp/note.mp3" }),
    ).toBe("audio");
    expect(
      resolveUnifiedViewerTabIconKind({ kind: "file", filePath: "/tmp/data.csv" }),
    ).toBe("spreadsheet");
    expect(
      resolveUnifiedViewerTabIconKind({ kind: "file", filePath: "/tmp/budget.xlsx" }),
    ).toBe("spreadsheet");
    expect(
      resolveUnifiedViewerTabIconKind({ kind: "file", filePath: "/tmp/spec.pdf" }),
    ).toBe("document");
    expect(
      resolveUnifiedViewerTabIconKind({ kind: "file", filePath: "/tmp/readme.md" }),
    ).toBe("document");
    expect(
      resolveUnifiedViewerTabIconKind({ kind: "file", filePath: "/tmp/app.tsx" }),
    ).toBe("code");
    expect(resolveUnifiedViewerTabIconKind({ kind: "draft" })).toBe("document");
    expect(resolveUnifiedViewerTabIconKind({ kind: "database" })).toBe("table");
    expect(resolveUnifiedViewerTabIconKind({ kind: "open-artifact" })).toBe(
      "sparkles",
    );
  });

  it("renders horizontal tab strip with active tab, close buttons, expand toggle, and close-all", () => {
    const fileTab: UnifiedViewerTab = {
      key: makeFileTabKey("m-1", "/tmp/hero.png"),
      kind: "file",
      title: "hero.png",
      filePath: "/tmp/hero.png",
      machineId: "m-1",
    };
    const draftTab: UnifiedViewerTab = {
      key: makeDraftTabKey("draft-1"),
      kind: "draft",
      title: "Launch Plan",
      entityId: "draft-1",
    };
    const oaTab: UnifiedViewerTab = {
      key: makeOpenArtifactTabKey("oa_12345678"),
      kind: "open-artifact",
      title: "Interactive Prototype",
      entityId: "oa_12345678",
    };
    const dbTab: UnifiedViewerTab = {
      key: makeDatabaseTabKey("db-1"),
      kind: "database",
      title: "Q4 Pipeline",
      entityId: "db-1",
    };

    const html = renderToStaticMarkup(
      createElement(UnifiedContentViewerBar, {
        tabs: [fileTab, draftTab, oaTab, dbTab],
        activeKey: fileTab.key,
        expanded: false,
        isZh: false,
        onSelectTab: () => {},
        onCloseTab: () => {},
        onToggleExpanded: () => {},
        onCloseAll: () => {},
      }),
    );

    expect(html).toContain('data-testid="unified-content-viewer-bar"');
    expect(html).toContain('role="tablist"');
    expect(html).toContain(`data-testid="unified-viewer-tab-${fileTab.key}"`);
    expect(html).toContain(
      `data-testid="unified-viewer-tab-close-${fileTab.key}"`,
    );
    expect(html).toContain(
      `data-testid="unified-viewer-tab-close-${draftTab.key}"`,
    );
    expect(html).toContain(
      `data-testid="unified-viewer-tab-close-${oaTab.key}"`,
    );
    expect(html).toContain(
      `data-testid="unified-viewer-tab-close-${dbTab.key}"`,
    );
    expect(html).toContain('aria-selected="true"');
    expect(html).toContain('data-tab-icon="image"');
    expect(html).toContain('data-tab-icon="document"');
    expect(html).toContain('data-tab-icon="sparkles"');
    expect(html).toContain('data-tab-icon="table"');
    expect(html).toContain('data-testid="unified-viewer-expand-toggle"');
    expect(html).toContain('data-testid="unified-viewer-close-all"');
    expect(html).toContain("max-w-[160px]");
    expect(html).toContain("Widen preview");
    expect(html).toContain("Close all previews");
  });

  it("renders Chinese expanded labels when expanded and isZh are true", () => {
    const tab: UnifiedViewerTab = {
      key: makeFileTabKey("m-1", "/tmp/report.csv"),
      kind: "file",
      title: "report.csv",
      filePath: "/tmp/report.csv",
      machineId: "m-1",
    };

    const html = renderToStaticMarkup(
      createElement(UnifiedContentViewerBar, {
        tabs: [tab],
        activeKey: tab.key,
        expanded: true,
        isZh: true,
        onSelectTab: () => {},
        onCloseTab: () => {},
        onToggleExpanded: () => {},
        onCloseAll: () => {},
      }),
    );

    expect(html).toContain('data-tab-icon="spreadsheet"');
    expect(html).toContain("还原宽度");
    expect(html).toContain("关闭全部预览");
  });

  it("wires mutual-exclusion callbacks (onUnifiedViewerOpenChange and closeUnifiedViewerNonce) from PrecisionDesktopShell into renderChat", async () => {
    const { I18nProvider } = await import("@/lib/i18n");
    const { PrecisionDesktopShell } = await import(
      "./PrecisionDesktopShell.web"
    );
    let capturedOnOpenChange: ((open: boolean) => void) | undefined;
    let capturedCloseNonce: number | undefined;

    renderToStaticMarkup(
      createElement(I18nProvider, {
        initialPreference: "en-US",
        children: createElement(PrecisionDesktopShell, {
          defaultDesktopShellMode: "feishu",
          activeNav: "chat",
          threads: [
            {
              id: "term-1",
              ref: "ODK-1",
              title: "Unified Viewer Test",
              cwd: "/tmp",
              machineId: "mac-1",
              agentKind: "claude",
              status: "in-progress",
              createdAt: 1000,
              updatedAt: 2000,
            },
          ],
          renderChat: ({
            onUnifiedViewerOpenChange,
            closeUnifiedViewerNonce,
          }) => {
            capturedOnOpenChange = onUnifiedViewerOpenChange;
            capturedCloseNonce = closeUnifiedViewerNonce;
            return createElement("div", null, "chat");
          },
        }),
      }),
    );

    expect(typeof capturedOnOpenChange).toBe("function");
    expect(capturedCloseNonce).toBe(0);
  });
});
