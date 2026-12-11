import { describe, expect, it } from "vitest";
import {
  cleanToolDisplayText,
  composeMessageWithAttachments,
  extractAllAttachments,
  extractLatestPlanSteps,
  formatAttachmentSize,
  groupTranscriptBlocks,
  isCompactionSummaryMessage,
  linkifyTaskRefsInMarkdown,
  parseFileHrefPath,
  parseWorkItemHref,
  renderSafeMarkdownHtml,
} from "./PrecisionChatPane.web";
import type { TerminalTranscriptMessage } from "@/lib/terminalTranscriptApi";

describe("PrecisionChatPane helpers", () => {
  it("groups consecutive plain tool calls, omits plan-only updates from stream, and extracts latest steps", () => {
    const msgs: TerminalTranscriptMessage[] = [
      { id: "1", role: "user", text: "Fix the bug" },
      { id: "2", role: "tool", tool_name: "Bash", text: "Bash: git status" },
      {
        id: "2b",
        role: "tool",
        tool_name: "update_steps",
        text: "update_steps",
        plan: [{ title: "Step 1", status: "in_progress" }],
      },
      { id: "3", role: "tool", tool_name: "Read", text: "Read: src/app.ts" },
      { id: "4", role: "agent", text: "Found it." },
      {
        id: "5",
        role: "tool",
        tool_name: "update_steps",
        text: "update_steps",
        plan: [
          { title: "Step 1", status: "completed" },
          { title: "Patch file", status: "in_progress" },
        ],
      },
      { id: "6", role: "tool", tool_name: "Bash", text: "Bash: pnpm test" },
    ];

    const blocks = groupTranscriptBlocks(msgs);
    expect(blocks).toHaveLength(4);
    expect(blocks[0]).toMatchObject({ kind: "message" });
    expect(blocks[1]).toMatchObject({ kind: "tool-group" });
    if (blocks[1].kind === "tool-group") {
      expect(blocks[1].tools.map((t) => t.id)).toEqual(["2", "3"]);
    }
    expect(blocks[2]).toMatchObject({ kind: "message" });
    expect(blocks[3]).toMatchObject({ kind: "message" });

    expect(extractLatestPlanSteps(msgs)).toEqual([
      { title: "Step 1", status: "completed" },
      { title: "Patch file", status: "in_progress" },
    ]);
  });

  it("composes and extracts image and generic file attachments cleanly", () => {
    const combined = composeMessageWithAttachments(
      "Look at these",
      [
        { isImage: true, remotePath: "/tmp/odk-shot.png" },
        { isImage: false, remotePath: "/tmp/odk-spec.pdf" },
      ],
      false,
    );
    expect(combined).toContain("[Attached image: /tmp/odk-shot.png]");
    expect(combined).toContain("[Attached file: /tmp/odk-spec.pdf]");

    const extracted = extractAllAttachments(combined);
    expect(extracted.text).toBe("Look at these");
    expect(extracted.paths).toEqual([
      "/tmp/odk-shot.png",
      "/tmp/odk-spec.pdf",
    ]);
  });

  it("dedupes repeated tool_name prefix and formats file sizes", () => {
    expect(cleanToolDisplayText("Bash", "Bash: ls -la")).toBe("ls -la");
    expect(cleanToolDisplayText("Write", "/tmp/a.ts")).toBe("/tmp/a.ts");
    expect(formatAttachmentSize(512)).toBe("512 B");
    expect(formatAttachmentSize(2048)).toBe("2.0 KB");
    expect(formatAttachmentSize(3 * 1024 * 1024)).toBe("3.0 MB");
  });

  it("renders Markdown safely without executing raw HTML", () => {
    const html = renderSafeMarkdownHtml(
      "**Bold** and `code` <script>alert(1)</script>",
    );
    expect(html).toContain("<strong>Bold</strong>");
    expect(html).toContain("<code>code</code>");
    expect(html).not.toContain("<script>");
  });

  it("parses file:// hrefs with spaces and line fragments", () => {
    expect(
      parseFileHrefPath("file:///Users/test/Offdesk%20Dev.app#L10-L20"),
    ).toBe("/Users/test/Offdesk Dev.app");
    expect(parseFileHrefPath("https://coss.com/ui")).toBeNull();
  });

  it("detects compacted context continuation summaries for collapsed rendering", () => {
    expect(
      isCompactionSummaryMessage(
        "This session is being continued from a previous conversation that ran out of context.\nSummary: ...",
      ),
    ).toBe(true);
    expect(isCompactionSummaryMessage("<CONTEXT_SUMMARY>\nfoo")).toBe(true);
    expect(isCompactionSummaryMessage("Please update the button height")).toBe(
      false,
    );
  });

  it("only linkifies explicit odk://item/<n> protocol URIs and never falsely matches [Image #10] or bare #N", () => {
    expect(linkifyTaskRefsInMarkdown("[Image #10] [Image #11] 看看 #9")).toBe(
      "[Image #10] [Image #11] 看看 #9",
    );
    expect(linkifyTaskRefsInMarkdown("请查看 odk://item/9 和 odk-item://12")).toBe(
      "请查看 [#9](odk://item/9) 和 [#12](odk://item/12)",
    );
    expect(
      linkifyTaskRefsInMarkdown("Keep `odk://item/9` in code and [方案](odk://item/9)"),
    ).toBe("Keep `odk://item/9` in code and [方案](odk://item/9)");
    expect(parseWorkItemHref("odk://item/9")).toBe(9);
    expect(parseWorkItemHref("odk-item://9")).toBe(9);
    expect(parseWorkItemHref("https://example.com")).toBeNull();
  });

  it("renders CJK bold around full-width punctuation without corrupting code spans", () => {
    const html = renderSafeMarkdownHtml(
      "**再讲还能做得更多的地方。**广告只在大促期间投。\n\n**最后讲测试和账怎么算（第 2-3 页）。**USD 20,000，保留 `**not bold**`",
    );
    expect(html).toContain("<strong>再讲还能做得更多的地方。</strong>广告");
    expect(html).toContain("<strong>最后讲测试和账怎么算（第 2-3 页）。</strong>USD");
    expect(html).toContain("<code>**not bold**</code>");
  });

  it("stops bare URLs before CJK punctuation and preserves adjacent inline code spans", () => {
    const html = renderSafeMarkdownHtml(
      "流水线（https://github.com/zalify/offdesk/actions/runs/48746487836）：`Prepare the draft release` 已绿",
    );
    expect(html).toContain(
      '<a href="https://github.com/zalify/offdesk/actions/runs/48746487836">https://github.com/zalify/offdesk/actions/runs/48746487836</a>）：<code>Prepare the draft release</code>',
    );
  });
});
