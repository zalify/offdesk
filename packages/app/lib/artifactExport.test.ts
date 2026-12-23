import { describe, expect, it } from "vitest";
import { strFromU8, unzipSync } from "fflate";
import {
  buildTableMatrix,
  escapeXml,
  formatDbCellValue,
  markdownToDocxBytes,
  markdownToPrintHtml,
  tableToCsvString,
  tableToDocxBytes,
  tableToPrintHtml,
} from "./artifactExport";
import type { DraftDatabase, DraftDbRow } from "./api";

describe("artifactExport", () => {
  it("generates a valid OOXML .docx archive from rich GFM Markdown with CJK, tables, lists, code, and links", () => {
    const md = [
      "# 发热服赛道调研报告",
      "",
      "这是一段包含 **加粗**、*斜体*、~~删除线~~、`内联代码` 和 [官网链接](https://offdesk.so?a=1&b=2) 的正文。",
      "",
      "## 核心发现",
      "- 要点一",
      "  - 子要点 A",
      "- [x] 已验证结论",
      "",
      "1. 第一步",
      "2. 第二步",
      "",
      "> 引用：独立站占比 85.9%",
      "",
      "| 品牌 | 客单价 | 评分 |",
      "| :--- | :---: | ---: |",
      "| Ororo | $159 | 4.8 |",
      "| Venustas | $169 | 4.7 |",
      "",
      "```ts",
      "const score = 1 < 2 && 3 > 1;",
      "```",
      "",
      "---",
    ].join("\n");

    const bytes = markdownToDocxBytes("发热服赛道调研报告", md);
    // ZIP magic bytes: PK\x03\x04
    expect(bytes[0]).toBe(0x50);
    expect(bytes[1]).toBe(0x4b);

    const files = unzipSync(bytes);
    expect(Object.keys(files).sort()).toEqual([
      "[Content_Types].xml",
      "_rels/.rels",
      "word/_rels/document.xml.rels",
      "word/document.xml",
      "word/numbering.xml",
      "word/styles.xml",
    ]);

    const docXml = strFromU8(files["word/document.xml"]);
    const relsXml = strFromU8(files["word/_rels/document.xml.rels"]);
    const stylesXml = strFromU8(files["word/styles.xml"]);

    // Title deduplication when first H1 matches title
    expect(docXml).not.toContain('w:val="Title"');
    expect(docXml).toContain('w:val="Heading1"');
    expect(docXml).toContain("发热服赛道调研报告");
    expect(docXml).toContain("<w:b/>");
    expect(docXml).toContain("<w:i/>");
    expect(docXml).toContain("<w:strike/>");
    expect(docXml).toContain("内联代码");
    expect(docXml).toContain("<w:hyperlink");
    expect(docXml).toContain("☑ ");
    expect(docXml).toContain("<w:tbl>");
    expect(docXml).toContain("<w:tblHeader/>");
    expect(docXml).toContain("Ororo");
    expect(docXml).toContain("const score = 1 &lt; 2 &amp;&amp; 3 &gt; 1;");
    expect(relsXml).toContain("https://offdesk.so?a=1&amp;b=2");
    expect(stylesXml).toContain('w:eastAsia="PingFang SC"');
  });

  it("prepends a Title block when document body does not start with the same H1", () => {
    const bytes = markdownToDocxBytes("客户立项评估", "## 背景\n内容正文");
    const docXml = strFromU8(unzipSync(bytes)["word/document.xml"]);
    expect(docXml).toContain('w:val="Title"');
    expect(docXml).toContain("客户立项评估");
    expect(docXml).toContain('w:val="Heading2"');
  });

  it("strips illegal XML 1.0 control characters so Word never flags corruption", () => {
    expect(escapeXml("ok\u0000\u0007\u000B<a&b>")).toBe("ok&lt;a&amp;b&gt;");
  });

  it("exports structured tables to landscape .docx when >= 5 columns and UTF-8 BOM CSV", () => {
    const db: Pick<DraftDatabase, "columns"> = {
      columns: [
        { id: "c1", name: "客户", type: "text" },
        { id: "c2", name: "金额", type: "number" },
        { id: "c3", name: "已收款", type: "checkbox" },
        { id: "c4", name: "标签", type: "multi_select" },
      ],
    };
    const rows: DraftDbRow[] = [
      {
        id: "r1",
        database_id: "db1",
        title: '订单 "A", 首批',
        properties: { c1: "奔踏服饰", c2: 28000, c3: true, c4: ["加急", "VIP"] },
        has_content: false,
        created_at: 1,
        updated_at: 2,
      },
    ];
    const { headers, data } = buildTableMatrix(db, rows, "名称");
    expect(headers).toEqual(["名称", "客户", "金额", "已收款", "标签"]);
    expect(data).toEqual([['订单 "A", 首批', "奔踏服饰", "28000", "✓", "加急, VIP"]]);
    expect(formatDbCellValue(false)).toBe("");
    expect(formatDbCellValue(null)).toBe("");

    const docx = tableToDocxBytes("自建站公司客户收款与进度总台账", headers, data);
    const docXml = strFromU8(unzipSync(docx)["word/document.xml"]);
    expect(docXml).toContain('w:orient="landscape"');
    expect(docXml).toContain("自建站公司客户收款与进度总台账");
    expect(docXml).toContain("奔踏服饰");

    const csv = tableToCsvString(headers, data);
    expect(csv.startsWith("\uFEFF")).toBe(true);
    expect(csv).toContain('"订单 ""A"", 首批",奔踏服饰,28000,✓,"加急, VIP"');
  });

  it("renders clean print HTML for PDF export and strips script tags", () => {
    const html = markdownToPrintHtml(
      "调研报告",
      "## 概要\n正文<script>alert(1)</script>\n\n| A | B |\n|---|---|\n| 1 | 2 |",
    );
    expect(html).toContain('<h1 class="odk-export-title">调研报告</h1>');
    expect(html).toContain("<table>");
    expect(html).not.toContain("<script>");

    const tblHtml = tableToPrintHtml("台账 <2026>", ["名称", "金额"], [["客户A", "100"]]);
    expect(tblHtml).toContain("台账 &lt;2026&gt;");
    expect(tblHtml).toContain("<th>名称</th>");
    expect(tblHtml).toContain("<td>客户A</td>");
  });
});
