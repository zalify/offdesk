import { describe, expect, it } from "vitest";
import {
  excerptFromMarkdown,
  extractInlineTags,
  isRawMarkupDocument,
} from "./draftTags";
import { formatCardTime, resolveFooterTags } from "../components/drafts/DraftCard.web";

const HTML_DOC = `<!doctype html><html><head><title>复刻视频 wireframe</title><style>*{box-sizing:border-box;margin:0}body{font:16px/1.6 "Labil Grotesk";color:#fff;background:#eee;border:1px solid #dcdcde}.x{background:#fafafa}</style></head><body><h1>复刻视频</h1><p>真实正文内容</p></body></html>`;

describe("raw HTML artifact handling for note cards", () => {
  it("detects raw HTML / SVG documents", () => {
    expect(isRawMarkupDocument(HTML_DOC)).toBe(true);
    expect(isRawMarkupDocument("<svg viewBox='0 0 10 10'></svg>")).toBe(true);
    expect(isRawMarkupDocument("# Title\n\nsome <b>inline</b> html")).toBe(false);
  });

  it("never extracts CSS colours as inline tags from HTML documents or <style> blocks", () => {
    expect(extractInlineTags(HTML_DOC)).toEqual([]);
    expect(
      extractInlineTags("note #keep\n<style>\n.a{color:#fafafa;border:#dcdcde}\n</style>"),
    ).toEqual(["keep"]);
  });

  it("excerpt skips <head>/<style> CSS and keeps readable body text", () => {
    const excerpt = excerptFromMarkdown(HTML_DOC);
    expect(excerpt).not.toContain("box-sizing");
    expect(excerpt).not.toContain("#fff");
    expect(excerpt).toContain("真实正文内容");
  });

  it("footer drops stale inline tags (e.g. #fff from old hub data) on HTML documents", () => {
    const tags = resolveFooterTags(
      {
        content: HTML_DOC,
        tags: ["artifact", "fff", "dcdcde", "eee", "fafafa"],
        inline_tags: ["fff", "dcdcde", "eee", "fafafa"],
      },
      false,
    );
    expect(tags).toEqual(["artifact"]);
  });

  it("footer keeps inline tags for normal Markdown documents", () => {
    const tags = resolveFooterTags(
      { content: "# Report\n\nlong body #ops", tags: ["ops", "weekly"], inline_tags: ["ops"] },
      false,
    );
    expect(tags).toEqual(["ops", "weekly"]);
  });
});

describe("formatCardTime", () => {
  const now = new Date(2026, 11, 17, 22, 0).getTime();
  it("shows HH:mm for today, MM-DD HH:mm this year, and YYYY-MM-DD otherwise", () => {
    expect(formatCardTime(new Date(2026, 11, 17, 9, 5).getTime(), now)).toBe("09:05");
    expect(formatCardTime(new Date(2026, 11, 16, 20, 12).getTime(), now)).toBe("12-16 20:12");
    expect(formatCardTime(new Date(2025, 0, 3, 8, 0).getTime(), now)).toBe("2025-01-03");
  });
});
