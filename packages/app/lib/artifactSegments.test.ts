import { describe, expect, test } from "vitest";

import {
  parseArtifactSegments,
  parseRemoteFileHref,
  preprocessMarkdownMediaUrls,
} from "./artifactSegments";

describe("parseRemoteFileHref", () => {
  test("parses file://<host>/<path>, file:///<path>, and file://localhost/<path>", () => {
    expect(parseRemoteFileHref("file://mac-mini/Users/a/pic.png")).toEqual({
      host: "mac-mini",
      path: "/Users/a/pic.png",
    });
    expect(parseRemoteFileHref("file://MacBook%20Pro/Users/a/Shot%201.png")).toEqual({
      host: "MacBook Pro",
      path: "/Users/a/Shot 1.png",
    });
    expect(parseRemoteFileHref("file:///Users/a/pic.png")).toEqual({
      host: null,
      path: "/Users/a/pic.png",
    });
    expect(parseRemoteFileHref("file://localhost/tmp/chart.svg")).toEqual({
      host: null,
      path: "/tmp/chart.svg",
    });
  });

  test("parses bare /abs/path and ~/path when allowBarePath is enabled, while ignoring hub routes & URLs", () => {
    expect(parseRemoteFileHref("/Users/a/pic.png")).toBeNull();
    expect(parseRemoteFileHref("/Users/a/pic.png", { allowBarePath: true })).toEqual({
      host: null,
      path: "/Users/a/pic.png",
    });
    expect(parseRemoteFileHref("~/Desktop/shot%201.webp", { allowBarePath: true })).toEqual({
      host: null,
      path: "~/Desktop/shot 1.webp",
    });
    expect(parseRemoteFileHref("/api/drafts/123.png", { allowBarePath: true })).toBeNull();
    expect(parseRemoteFileHref("/s/token/asset.png", { allowBarePath: true })).toBeNull();
    expect(parseRemoteFileHref("https://example.com/a.png", { allowBarePath: true })).toBeNull();
  });
});

describe("preprocessMarkdownMediaUrls", () => {
  test("percent-encodes spaces in file://, /, and ~/ image & link destinations outside code", () => {
    const md = [
      "![shot](file://MacBook Pro/Users/a/Shot 1.png)",
      "![local](/Users/a/My Photo.jpg)",
      "[view](~/My Docs/chart 2.svg)",
      "`![ignored](file://MacBook Pro/a b.png)`",
      "```md",
      "![ignored](/Users/a/My Photo.png)",
      "```",
    ].join("\n");
    const out = preprocessMarkdownMediaUrls(md);
    expect(out).toContain("![shot](file://MacBook%20Pro/Users/a/Shot%201.png)");
    expect(out).toContain("![local](/Users/a/My%20Photo.jpg)");
    expect(out).toContain("[view](~/My%20Docs/chart%202.svg)");
    expect(out).toContain("`![ignored](file://MacBook Pro/a b.png)`");
    expect(out).toContain("```md\n![ignored](/Users/a/My Photo.png)\n```");
  });
});

describe("parseArtifactSegments", () => {
  test("supports fence info strings, ~~~ fences, db alias, ![[db:...]], and inline <svg>", () => {
    const src = [
      "Intro paragraph",
      "",
      '```mermaid title="Flow"',
      "graph TD; A-->B",
      "```",
      "",
      "~~~svg icon",
      '<svg viewBox="0 0 24 24"><circle cx="12" cy="12" r="10"/></svg>',
      "~~~",
      "",
      "```db",
      "tasks",
      "view: Board",
      "```",
      "",
      "Before ![[db:metrics|Summary]] after",
      "",
      'Inline icon: <svg viewBox="0 0 100 50"><rect width="100" height="50"/></svg> done.',
    ].join("\n");

    const segs = parseArtifactSegments(src);
    expect(segs).toEqual([
      { kind: "markdown", text: "Intro paragraph" },
      { kind: "mermaid", code: "graph TD; A-->B" },
      { kind: "svg", code: '<svg viewBox="0 0 24 24"><circle cx="12" cy="12" r="10"/></svg>' },
      { kind: "database", database: "tasks", view: "Board" },
      { kind: "markdown", text: "Before" },
      { kind: "database", database: "metrics", view: "Summary" },
      { kind: "markdown", text: "after\n\nInline icon:" },
      { kind: "svg", code: '<svg viewBox="0 0 100 50"><rect width="100" height="50"/></svg>' },
      { kind: "markdown", text: "done." },
    ]);
  });
});
