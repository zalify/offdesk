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

  it("renders safe <br> variants inside table cells as <br /> while keeping code spans escaped", () => {
    const md = [
      "| 节奏 | 核心动作 |",
      "| --- | --- |",
      "| 本周主攻 | 总览 <br>• `A1` 第一项 <br/>• `A2` 第二项 <br />• `A3` 第三项 <BR>• 字面量 `<br>` |",
    ].join("\n");

    const html = renderSafeMarkdownHtml(md);
    expect(html).toContain(
      "<td>总览 <br />• <code>A1</code> 第一项 <br />• <code>A2</code> 第二项 <br />• <code>A3</code> 第三项 <br />• 字面量 <code>&lt;br&gt;</code></td>",
    );
    expect(html).not.toContain("&lt;br&gt;•");
  });

  it("keeps dangerous raw HTML and <br> with attributes escaped inside table cells (XSS safe)", () => {
    const md = [
      "| Case | Payload |",
      "| --- | --- |",
      '| attr | <br onclick="alert(1)"> |',
      "| slash-attr | <br/onclick=alert(1)> |",
      "| script | <script>alert(1)</script> |",
      "| img | <img src=x onerror=alert(1)> |",
      "| mixed | line1 <br><script>alert(1)</script> |",
    ].join("\n");

    const html = renderSafeMarkdownHtml(md);
    expect(html).not.toContain("<script");
    expect(html).not.toContain("<img");
    expect(html).not.toMatch(/<br\b[^>]*onclick/i);
    expect(html).toContain("&lt;br onclick=&quot;alert(1)&quot;&gt;");
    expect(html).toContain("&lt;br/onclick=alert(1)&gt;");
    expect(html).toContain("&lt;script&gt;alert(1)&lt;/script&gt;");
    expect(html).toContain("&lt;img src=x onerror=alert(1)&gt;");
    expect(html).toContain("line1 <br />&lt;script&gt;alert(1)&lt;/script&gt;");
  });
});
