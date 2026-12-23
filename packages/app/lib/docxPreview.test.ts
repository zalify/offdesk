import { describe, expect, it } from "vitest";
import { markdownToDocxBytes } from "./artifactExport";
import { parseDocxBytes } from "./docxPreview";

describe("parseDocxBytes", () => {
  it("round-trips headings, formatted text, lists, quotes, and tables from a real .docx", () => {
    const md = [
      "# 欧卓斯医疗调研问卷",
      "",
      "这是一段包含 **加粗文字**、*斜体* 和 `code` 的说明。",
      "",
      "> 提示：请结合实际业务场景作答。",
      "",
      "- 第一项需求",
      "- 第二项需求",
      "",
      "| 编号 | 问题 | 优先级 |",
      "| --- | --- | --- |",
      "| Q1 | 核心痛点是什么？ | 高 |",
      "| Q2 | 预算范围？ | 中 |",
    ].join("\n");

    const bytes = markdownToDocxBytes("问卷-客户版-欧卓斯医疗", md);
    const parsed = parseDocxBytes(bytes);

    expect(parsed.blocks.length).toBeGreaterThan(4);

    // Title / heading extracted cleanly
    const paragraphs = parsed.blocks.filter((b) => b.kind === "paragraph");
    expect(
      paragraphs.some(
        (p) =>
          p.runs.map((r) => r.text).join("").includes("欧卓斯医疗调研问卷") &&
          p.headingLevel !== undefined,
      ),
    ).toBe(true);

    // Bold & inline code runs preserved
    const formatted = paragraphs.find((p) =>
      p.runs.some((r) => r.text.includes("加粗文字")),
    );
    expect(formatted).toBeDefined();
    expect(formatted!.runs.some((r) => r.bold && r.text.includes("加粗文字"))).toBe(
      true,
    );
    expect(formatted!.runs.some((r) => r.code && r.text === "code")).toBe(true);

    // Table extracted with header & body rows
    const table = parsed.blocks.find((b) => b.kind === "table");
    expect(table).toBeDefined();
    if (table && table.kind === "table") {
      expect(table.rows.length).toBe(3);
      expect(table.rows[0].cells.map((c) => c.blocks[0]?.kind === "paragraph" ? c.blocks[0].runs.map((r) => r.text).join("") : "")).toEqual([
        "编号",
        "问题",
        "优先级",
      ]);
      expect(table.rows[1].cells[1].blocks[0]?.kind === "paragraph" ? table.rows[1].cells[1].blocks[0].runs.map((r) => r.text).join("") : "").toContain("核心痛点");
    }
  });
});
