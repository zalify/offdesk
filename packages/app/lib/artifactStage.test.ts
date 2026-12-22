import { describe, expect, it } from "vitest";
import {
  buildSvgStageHtml,
  extractStageArtifact,
  formatArtifactFeedback,
  hasStageableArtifact,
  isCanvasDocument,
  injectArtifactBridge,
  parseArtifactBridgeMessage,
} from "./artifactStage";

describe("extractStageArtifact", () => {
  it("detects standalone HTML documents", () => {
    const html = "<!doctype html><html><body><h1>Wireframe</h1></body></html>";
    const result = extractStageArtifact(html);
    expect(result.kind).toBe("html");
    expect(result.source).toBe(html);
    expect(result.ext).toBe("html");
    expect(result.mime).toContain("text/html");
  });

  it("detects standalone SVG documents", () => {
    const svg = '<svg viewBox="0 0 100 100" xmlns="http://www.w3.org/2000/svg"><circle cx="50" cy="50" r="40"/></svg>';
    const result = extractStageArtifact(svg);
    expect(result.kind).toBe("svg");
    expect(result.source).toBe(svg);
    expect(result.ext).toBe("svg");
  });

  it("promotes a single fenced HTML block with title and #artifact tags", () => {
    const md = [
      "# Billing Settings Wireframe",
      "#artifact #wireframe",
      "",
      "```html",
      "<!doctype html><html><body><button>Upgrade</button></body></html>",
      "```",
    ].join("\n");
    const result = extractStageArtifact(md);
    expect(result.kind).toBe("html");
    expect(result.source).toContain("<button>Upgrade</button>");
  });

  it("promotes a single fenced Mermaid block with info string metadata", () => {
    const md = [
      "# Architecture",
      "",
      '```mermaid title="Flow"',
      "graph LR",
      "  CLI --> Hub --> Browser",
      "```",
    ].join("\n");
    const result = extractStageArtifact(md);
    expect(result.kind).toBe("mermaid");
    expect(result.source).toContain("CLI --> Hub --> Browser");
    expect(result.ext).toBe("mmd");
  });

  it("keeps long prose documents with an embedded diagram as markdown", () => {
    const longProse = "Detailed architectural rationale explaining the trade-offs across multiple subsystems. ".repeat(5);
    const md = `${longProse}\n\n\`\`\`mermaid\ngraph TD\n  A --> B\n\`\`\`\n`;
    const result = extractStageArtifact(md);
    expect(result.kind).toBe("markdown");
    expect(result.ext).toBe("md");
  });

  it("keeps multi-artifact documents as markdown", () => {
    const md = [
      "```svg",
      "<svg><rect width='10' height='10'/></svg>",
      "```",
      "",
      "```mermaid",
      "graph TD; A-->B;",
      "```",
    ].join("\n");
    const result = extractStageArtifact(md);
    expect(result.kind).toBe("markdown");
  });

  it("reports stageable artifacts accurately", () => {
    expect(hasStageableArtifact("plain note #memo")).toBe(false);
    expect(hasStageableArtifact("```html\n<div>hi</div>\n```")).toBe(true);
    expect(hasStageableArtifact("<svg viewBox='0 0 10 10'></svg>")).toBe(true);
    expect(hasStageableArtifact("```mermaid\ngraph LR\nA-->B\n```")).toBe(true);
  });
});

describe("injectArtifactBridge", () => {
  it("injects bridge right after <head> in full HTML documents", () => {
    const html = "<!doctype html><html><head><title>Demo</title></head><body><script>window.offdesk.notify('hi')</script></body></html>";
    const injected = injectArtifactBridge(html, "inst-123");
    const headIdx = injected.indexOf("<head>");
    const bridgeIdx = injected.indexOf("window.offdesk=");
    const titleIdx = injected.indexOf("<title>Demo</title>");
    expect(headIdx).toBeGreaterThan(-1);
    expect(bridgeIdx).toBeGreaterThan(headIdx);
    expect(bridgeIdx).toBeLessThan(titleIdx);
    expect(injected).toContain('"inst-123"');
  });

  it("inserts <head> with bridge when <html> has no <head>", () => {
    const html = "<!doctype html><html lang='en'><body><p>Hello</p></body></html>";
    const injected = injectArtifactBridge(html, "inst-456");
    expect(injected).toMatch(/<html lang='en'><head><meta charset="utf-8"><script>/);
    expect(injected).toContain("<body><p>Hello</p></body>");
  });

  it("wraps raw HTML fragments into a themed full document", () => {
    const injected = injectArtifactBridge("<button>Click</button>", "inst-789", {
      bg: "#111111",
      fg: "#eeeeee",
    });
    expect(injected).toMatch(/^<!doctype html><html><head>/);
    expect(injected).toContain("background:#111111;color:#eeeeee");
    expect(injected).toContain("<body><button>Click</button></body></html>");
  });

  it("escapes closing script tags inside instanceId safely", () => {
    const injected = injectArtifactBridge("<div>safe</div>", "bad</script><script>alert(1)");
    expect(injected).not.toContain("bad</script><script>");
    expect(injected).toContain("bad<\\/script>");
  });
});

describe("buildSvgStageHtml & helpers", () => {
  it("includes viewBox-safe SVG sizing rule", () => {
    const doc = buildSvgStageHtml('<svg viewBox="0 0 100 50"></svg>', { bg: "#fff", fg: "#000" });
    expect(doc).toContain("svg:not([width]) { width: 100%; }");
    expect(doc).toContain('<svg viewBox="0 0 100 50"></svg>');
  });

  it("formats terminal feedback with artifact title and short ID", () => {
    expect(
      formatArtifactFeedback(
        { id: "abcdef12-3456-7890", title: "Pricing Page", content: "<div></div>" },
        "  make sidebar narrower  ",
      ),
    ).toBe("[Artifact: Pricing Page (abcdef12)] make sidebar narrower");
  });

  it("validates postMessage bridge payloads strictly by instanceId", () => {
    expect(
      parseArtifactBridgeMessage(
        { __offdeskArtifact: true, instanceId: "abc", type: "prompt", text: "Refine hero" },
        "abc",
      ),
    ).toEqual({ type: "prompt", text: "Refine hero" });

    expect(
      parseArtifactBridgeMessage(
        { __offdeskArtifact: true, instanceId: "wrong", type: "prompt", text: "Refine hero" },
        "abc",
      ),
    ).toBeNull();

    expect(
      parseArtifactBridgeMessage(
        { __offdeskArtifact: true, instanceId: "abc", type: "error", message: "ReferenceError: x" },
        "abc",
      ),
    ).toEqual({ type: "error", message: "ReferenceError: x" });

    expect(parseArtifactBridgeMessage("noise", "abc")).toBeNull();
  });
});

describe("isCanvasDocument", () => {
  it("is true only when the whole document is an HTML page or SVG", () => {
    expect(isCanvasDocument("\n<!DOCTYPE html><html><body>x</body></html>")).toBe(true);
    expect(isCanvasDocument('<html lang="zh"><body>x</body></html>')).toBe(true);
    expect(isCanvasDocument('<svg viewBox="0 0 1 1"></svg>')).toBe(true);
    expect(isCanvasDocument("")).toBe(false);
    expect(isCanvasDocument("# Notes\n\n```html\n<html></html>\n```")).toBe(false);
  });
});
