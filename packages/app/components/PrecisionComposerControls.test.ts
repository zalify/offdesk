import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, it, vi } from "vitest";
import { getComposerEngineSpec } from "@/lib/composerEngineControls";
import { PrecisionComposerControls } from "./PrecisionComposerControls.web";

const claudeSpec = getComposerEngineSpec("claude")!;

function setViewport(mobile: boolean) {
  vi.stubGlobal("window", {
    matchMedia: () => ({
      matches: mobile,
      addEventListener: () => {},
      removeEventListener: () => {},
      addListener: () => {},
      removeListener: () => {},
    }),
  });
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("PrecisionComposerControls direct attachment button", () => {
  it("renders a direct attachment button on mobile even in compact one-row mode", () => {
    setViewport(true);
    const html = renderToStaticMarkup(
      createElement(PrecisionComposerControls, {
        part: "tools",
        spec: claudeSpec,
        isZh: true,
        compact: true,
        onAttachClick: () => {},
        onSelectModel: () => {},
        onSelectEffort: () => {},
        onRunSlashCommand: () => {},
      }),
    );

    expect(html).toContain('data-testid="coss-composer-attach-btn"');
    expect(html).toContain('aria-label="添加图片或文件"');
    // Compact one-row mode keeps the commands hidden so only attach sits on the left.
    expect(html).toContain('data-testid="coss-composer-commands-btn"');
    expect(html).toMatch(/hidden=""[^>]*data-testid="coss-composer-commands-btn"|data-testid="coss-composer-commands-btn"[^>]*hidden=""/);
    // The model is not among the tools: it is the card's foot
    expect(html).not.toContain('data-testid="composer-model-trigger"');
  });

  it("draws the model and how hard it thinks as its own part, for the card's foot", () => {
    for (const mobile of [true, false]) {
      setViewport(mobile);
      const html = renderToStaticMarkup(
        createElement(PrecisionComposerControls, {
          part: "model",
          spec: claudeSpec,
          isZh: true,
          onSelectModel: () => {},
          onSelectEffort: () => {},
          onRunSlashCommand: () => {},
        }),
      );
      expect(html).toContain('data-testid="composer-model-trigger"');
      expect(html).not.toContain('data-testid="coss-composer-attach-btn"');
      expect(html).not.toContain('data-testid="coss-composer-commands-btn"');
    }
  });

  it("exposes both direct attachment and quick commands buttons when expanded on mobile", () => {
    setViewport(true);
    const html = renderToStaticMarkup(
      createElement(PrecisionComposerControls, {
        part: "tools",
        spec: claudeSpec,
        isZh: true,
        compact: false,
        onAttachClick: () => {},
        onSelectModel: () => {},
        onSelectEffort: () => {},
        onRunSlashCommand: () => {},
      }),
    );

    expect(html).toContain('data-testid="coss-composer-attach-btn"');
    expect(html).toContain('data-testid="coss-composer-commands-btn"');
    expect(html).not.toMatch(/data-testid="coss-composer-commands-btn"[^>]*hidden=""/);
  });

  it("renders a direct attachment button alongside the commands menu on desktop/foldable", () => {
    setViewport(false);
    const html = renderToStaticMarkup(
      createElement(PrecisionComposerControls, {
        part: "tools",
        spec: claudeSpec,
        isZh: false,
        onAttachClick: () => {},
        onSelectModel: () => {},
        onSelectEffort: () => {},
        onRunSlashCommand: () => {},
      }),
    );

    expect(html).toContain('data-testid="coss-composer-attach-btn"');
    expect(html).toContain('aria-label="Attach images or files"');
    expect(html).toContain('data-testid="coss-composer-commands-btn"');
    expect(html).toContain('aria-label="Quick commands"');
  });

  it("omits the attachment button when onAttachClick is not provided", () => {
    setViewport(true);
    const html = renderToStaticMarkup(
      createElement(PrecisionComposerControls, {
        part: "tools",
        spec: claudeSpec,
        isZh: true,
        onSelectModel: () => {},
        onSelectEffort: () => {},
        onRunSlashCommand: () => {},
      }),
    );

    expect(html).not.toContain('data-testid="coss-composer-attach-btn"');
    expect(html).toContain('data-testid="coss-composer-commands-btn"');
  });
});
