import { describe, expect, it } from "vitest";
import { wrapMarkdownTables } from "./markdownTables";
import { renderSafeMarkdownHtml } from "./precisionChatMarkdown";

const TABLE_MD = [
  "| 旧筛选 | 适用 | 旧逻辑 | 现在 | 恢复方式 |",
  "| --- | --- | --- | --- | --- |",
  "| 马桶 Rough-in | 马桶 | `custom.rough_in_size` | 已移除 | 重新添加 |",
].join("\n");

describe("wrapMarkdownTables", () => {
  it("wraps each table in the scroll container and closes it after the table", () => {
    expect(wrapMarkdownTables("<p>a</p><table><tr><td>x</td></tr></table><p>b</p>")).toBe(
      '<p>a</p><div class="odk-md-table"><div class="odk-md-table-scroll"><table><tr><td>x</td></tr></table></div></div><p>b</p>',
    );
  });

  it("keeps table attributes and leaves other tags alone", () => {
    expect(wrapMarkdownTables('<table class="x"></table><tablet>')).toBe(
      '<div class="odk-md-table"><div class="odk-md-table-scroll"><table class="x"></table></div></div><tablet>',
    );
  });
});

describe("renderSafeMarkdownHtml tables", () => {
  it("renders GFM tables inside the horizontal scroller", () => {
    const html = renderSafeMarkdownHtml(TABLE_MD);
    expect(html.startsWith('<div class="odk-md-table"><div class="odk-md-table-scroll"><table>')).toBe(true);
    expect(html.trim().endsWith("</table></div></div>")).toBe(true);
    expect(html).toContain("<code>custom.rough_in_size</code>");
  });

  it("does not wrap a table written as raw HTML (it stays escaped)", () => {
    const html = renderSafeMarkdownHtml("<table><tr><td>x</td></tr></table>");
    expect(html).not.toContain("odk-md-table");
    expect(html).toContain("&lt;table&gt;");
  });
});
