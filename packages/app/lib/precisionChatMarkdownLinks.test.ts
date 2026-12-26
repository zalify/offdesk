import { describe, expect, it } from "vitest";
import {
  extractClickableExternalUrl,
  renderSafeMarkdownHtml,
  simplifyLinksInHtml,
  simplifyUrlLabel,
  splitSafeMarkdownBlocks,
  stripOaiMemCitations,
} from "./precisionChatMarkdown";

describe("simplifyUrlLabel", () => {
  it("compacts GitHub PR / issue / commit / actions / release / blob URLs", () => {
    expect(simplifyUrlLabel("https://github.com/zalify/Offdesk/pull/1068")).toEqual({
      label: "Offdesk#1068",
      provider: "github",
    });
    expect(simplifyUrlLabel("https://github.com/zalify/Offdesk/issues/42")?.label).toBe(
      "Offdesk#42",
    );
    expect(
      simplifyUrlLabel("https://github.com/zalify/Offdesk/commit/76dbad5b2b2a77bc4bed")?.label,
    ).toBe("Offdesk@76dbad5");
    expect(
      simplifyUrlLabel("https://github.com/zalify/Offdesk/actions/runs/50064951280")?.label,
    ).toBe("Offdesk · Actions #50064951280");
    expect(
      simplifyUrlLabel("https://github.com/zalify/ODK/releases/tag/v0.51.0")?.label,
    ).toBe("ODK v0.51.0");
    expect(
      simplifyUrlLabel(
        "https://github.com/zalify/Offdesk/blob/main/packages/app/lib/taskAiEnrich.ts#L98-L143",
      )?.label,
    ).toBe("Offdesk/taskAiEnrich.ts#L98-L143");
    expect(simplifyUrlLabel("https://github.com/zalify/Offdesk")?.label).toBe(
      "zalify/Offdesk",
    );
  });

  it("strips protocol / www / trailing slash for other sites and truncates long paths", () => {
    expect(simplifyUrlLabel("https://www.offdesk.dev/zh/")).toEqual({
      label: "offdesk.dev/zh",
      provider: "web",
    });
    const long = simplifyUrlLabel(
      "https://docs.example.com/a/very/long/path/that/keeps/going/and/going/forever.html",
    );
    expect(long?.label.length).toBeLessThanOrEqual(42);
    expect(long?.label).toContain("…");
  });

  it("returns null for non-http URLs", () => {
    expect(simplifyUrlLabel("file:///Users/a.ts")).toBeNull();
    expect(simplifyUrlLabel("not a url")).toBeNull();
  });
});

describe("simplifyLinksInHtml / renderSafeMarkdownHtml({ simplifyLinks })", () => {
  it("replaces bare autolinked GitHub URLs with a compact chip and keeps full URL in title", () => {
    const html = renderSafeMarkdownHtml(
      "PR：https://github.com/zalify/Offdesk/pull/1068 已合并",
      { simplifyLinks: true },
    );
    expect(html).toContain('class="odk-smart-link"');
    expect(html).toContain('data-provider="github"');
    expect(html).toContain("<span>Offdesk#1068</span>");
    expect(html).toContain('title="https://github.com/zalify/Offdesk/pull/1068"');
    expect(html).toContain('href="https://github.com/zalify/Offdesk/pull/1068"');
  });

  it("keeps custom link text intact (only adds title)", () => {
    const out = simplifyLinksInHtml(
      '<a href="https://github.com/zalify/Offdesk/pull/1">see this PR</a>',
    );
    expect(out).toContain(">see this PR</a>");
    expect(out).not.toContain("odk-smart-link");
    expect(out).toContain('title="https://github.com/zalify/Offdesk/pull/1"');
  });

  it("renders headings, lists, and task checkboxes as real Markdown HTML", () => {
    const html = renderSafeMarkdownHtml(
      "## 背景\n- 现象一\n\n### 验收标准\n- [ ] 支持纯文字创建\n- [x] 路由到 PM 机器",
      { simplifyLinks: true },
    );
    expect(html).toContain("<h2>");
    expect(html).toContain("<h3>");
    expect(html).toContain("<ul>");
    expect(html).toContain('type="checkbox"');
  });

  it("does not touch rendering when simplifyLinks is off", () => {
    const html = renderSafeMarkdownHtml("https://github.com/zalify/Offdesk/pull/1068");
    expect(html).not.toContain("odk-smart-link");
  });

  it("linkifies inline-code URLs and bare web domains while keeping filenames untouched", () => {
    expect(
      extractClickableExternalUrl("https://sfw-yingchun-pr-120.chareice.workers.dev/contact/?certificate=gots-tc"),
    ).toBe("https://sfw-yingchun-pr-120.chareice.workers.dev/contact/?certificate=gots-tc");
    expect(extractClickableExternalUrl("wa.me/8618825760920")).toBe(
      "https://wa.me/8618825760920",
    );
    expect(extractClickableExternalUrl("yingchunorganic.com")).toBe(
      "https://yingchunorganic.com",
    );
    expect(extractClickableExternalUrl("demo.kitik.ai")).toBe("https://demo.kitik.ai");
    // Must not falsely linkify code files or generic tokens
    expect(extractClickableExternalUrl("package.json")).toBeNull();
    expect(extractClickableExternalUrl("logo.ai")).toBeNull();
    expect(extractClickableExternalUrl("index.ts")).toBeNull();
    expect(extractClickableExternalUrl("sites/yingchun/")).toBeNull();

    const md =
      "PR: `https://github.com/yunzhua/site-yingchun/pull/120` 预览 `https://sfw-yingchun-pr-120.chareice.workers.dev/` 正式站 `yingchunorganic.com` WhatsApp `wa.me/8618825760920` 代码 `sites/yingchun/`";
    const html = renderSafeMarkdownHtml(md, {
      linkifyFilePaths: true,
      simplifyLinks: true,
    });
    expect(html).toContain('href="https://github.com/yunzhua/site-yingchun/pull/120"');
    expect(html).toContain('href="https://sfw-yingchun-pr-120.chareice.workers.dev/"');
    expect(html).toContain('href="https://yingchunorganic.com"');
    expect(html).toContain('href="https://wa.me/8618825760920"');
    // Non-URL code span stays plain code
    expect(html).toContain("<code>sites/yingchun/</code>");
  });

  it("splits long streaming Markdown into safe blocks without breaking fenced code, lists, or reference links", () => {
    const longDoc = [
      "## 第一部分：背景与数据",
      "这是一段足够长的中文说明，用于触发流式块级缓存切分逻辑，包含链接 https://github.com/zalify/Offdesk/pull/1360 以及 **加粗内容**。",
      "",
      "```ts",
      "function demo() {",
      "  // blank line inside fenced code must NEVER split the block",
      "",
      "  return 42;",
      "}",
      "```",
      "",
      "### 清单与表格",
      "- 项目一",
      "",
      "- 项目二（列表跨空行不拆分）",
      "",
      "## 第二部分：结论",
      "这里是最后一段正在流式输出的文本，确保前面的块全部复用缓存，只重解析末尾段落。".repeat(8),
    ].join("\n");

    const blocks = splitSafeMarkdownBlocks(longDoc);
    expect(blocks.length).toBeGreaterThanOrEqual(3);
    // Fenced code block containing an empty line stays intact inside a single block
    const codeBlock = blocks.find((b) => b.includes("function demo()"));
    expect(codeBlock).toContain("return 42;");
    expect(codeBlock).toContain("```");

    // Reference-style links fall back to single block cleanly
    const refDoc = "See [Offdesk][1] for details.\n\n[1]: https://offdesk.dev\n" + "x".repeat(500);
    expect(splitSafeMarkdownBlocks(refDoc)).toHaveLength(1);

    // Simulate incremental streaming and verify rendered HTML contains all elements intact
    let streamedHtml = "";
    for (let len = 120; len <= longDoc.length; len += 80) {
      streamedHtml = renderSafeMarkdownHtml(longDoc.slice(0, len), { simplifyLinks: true });
    }
    const finalHtml = renderSafeMarkdownHtml(longDoc, { simplifyLinks: true });
    expect(finalHtml).toContain("<h2>第一部分：背景与数据</h2>");
    expect(finalHtml).toContain("Offdesk#1360");
    expect(finalHtml).toContain("function demo()");
    expect(finalHtml).toContain("return 42;");
    expect(finalHtml).toContain("<h2>第二部分：结论</h2>");
    expect(streamedHtml.length).toBeGreaterThan(0);
  });
});

describe("renderSafeMarkdownHtml({ enableKitikLinks }) (ODK-467)", () => {
  it("renders valid kitik://message/<id> links as inline pill buttons without raw kitik:// anchors", () => {
    const md =
      "客户曾确认报价：[2026-12-02 20:43 Mia 发送](kitik://message/01J9Z123456789?channel=whatsapp&thread=01M7HMW1SD7R) 与 [纯ID消息](kitik://message/msg_1234-5678)。";
    const html = renderSafeMarkdownHtml(md, {
      simplifyLinks: true,
      enableKitikLinks: true,
    });

    expect(html).toContain('data-testid="embed-kitik-jump-link"');
    expect(html).toContain('data-message-id="01J9Z123456789"');
    expect(html).toContain('data-channel="whatsapp"');
    expect(html).toContain('data-thread-id="01M7HMW1SD7R"');
    expect(html).toContain("2026-12-02 20:43 Mia 发送");

    expect(html).toContain('data-message-id="msg_1234-5678"');
    expect(html).toContain("纯ID消息");

    // Must never emit a raw <a href="kitik://..."> that triggers browser navigation
    expect(html).not.toContain('href="kitik://');
    expect(html).not.toMatch(/<a\b[^>]*kitik:/i);
  });

  it("renders valid kitik://customer/<id> links as inline customer chips without raw kitik:// anchors", () => {
    const md =
      "优先跟进 [Acme Apparel](kitik://customer/01J9Z123456789?channel=whatsapp&thread=thr_01)。";
    const html = renderSafeMarkdownHtml(md, {
      simplifyLinks: true,
      enableKitikLinks: true,
    });

    expect(html).toContain('data-testid="embed-kitik-customer-link"');
    expect(html).toContain('data-customer-id="01J9Z123456789"');
    expect(html).toContain('data-channel="whatsapp"');
    expect(html).toContain('data-thread-id="thr_01"');
    expect(html).toContain("Acme Apparel");
    expect(html).not.toContain('href="kitik://');
  });

  it("degrades invalid kitik:// links and javascript: XSS links to plain text", () => {
    const md = [
      "[太短ID](kitik://message/abc123)",
      "[不支持目标](kitik://thread/01J9Z123456789)",
      "[XSS](javascript:alert(1))",
      "[正常网页](https://example.com/docs)",
    ].join(" | ");

    const html = renderSafeMarkdownHtml(md, {
      simplifyLinks: true,
      enableKitikLinks: true,
    });

    expect(html).not.toContain('data-testid="embed-kitik-jump-link"');
    expect(html).not.toContain('data-testid="embed-kitik-customer-link"');
    expect(html).not.toContain('href="kitik://');
    expect(html).not.toContain('href="javascript:');
    expect(html).toContain("太短ID");
    expect(html).toContain("不支持目标");
    expect(html).toContain("XSS");
    expect(html).toContain('href="https://example.com/docs"');
  });

  it("keeps kitik:// links inside fenced code blocks untouched", () => {
    const md = "```md\n[示例](kitik://message/01J9Z123456789)\n```";
    const html = renderSafeMarkdownHtml(md, {
      simplifyLinks: true,
      enableKitikLinks: true,
    });
    expect(html).not.toContain('data-testid="embed-kitik-jump-link"');
    expect(html).toContain("kitik://message/01J9Z123456789");
  });
});

describe("renderSafeMarkdownHtml safe <br> rendering", () => {
  it("renders <br>, <br/>, <br />, and <BR> in paragraphs as <br />", () => {
    const html = renderSafeMarkdownHtml(
      "第一行 <br>第二行 <br/>第三行 <br />第四行 <BR>第五行",
    );
    expect(html).toBe(
      "<p>第一行 <br />第二行 <br />第三行 <br />第四行 <br />第五行</p>\n",
    );
  });

  it("keeps <br> escaped inside inline code spans and fenced code blocks", () => {
    const md = [
      "行内代码 `<br>` 与 `<br />` 应原样展示。",
      "",
      "```html",
      "<div><br><br /></div>",
      "```",
    ].join("\n");

    const html = renderSafeMarkdownHtml(md);
    expect(html).toContain("<code>&lt;br&gt;</code>");
    expect(html).toContain("<code>&lt;br /&gt;</code>");
    expect(html).toContain(
      '<pre><code class="language-html">&lt;div&gt;&lt;br&gt;&lt;br /&gt;&lt;/div&gt;\n</code></pre>',
    );
    expect(html).not.toContain("<br />");
  });

  it("keeps dangerous raw HTML and <br> with attributes strictly escaped", () => {
    const md = [
      '<br onclick="alert(1)">',
      "<br style='color:red'>",
      "<script>alert(1)</script>",
      '<img src="x" onerror="alert(1)">',
      "<div>a<br>b</div>",
    ].join("\n\n");

    const html = renderSafeMarkdownHtml(md);
    expect(html).not.toContain("<script");
    expect(html).not.toContain("<img");
    expect(html).not.toContain("<div");
    expect(html).not.toContain("<br");
    expect(html).toContain("&lt;br onclick=&quot;alert(1)&quot;&gt;");
    expect(html).toContain("&lt;script&gt;alert(1)&lt;/script&gt;");
    expect(html).toContain("&lt;img src=&quot;x&quot; onerror=&quot;alert(1)&quot;&gt;");
    expect(html).toContain("&lt;div&gt;a&lt;br&gt;b&lt;/div&gt;");
  });
});

describe("stripOaiMemCitations & renderSafeMarkdownHtml Codex citation stripping", () => {
  it("strips multiline <oai-mem-citation> blocks from prose and rendered HTML", () => {
    const raw = [
      "这里是最终结论。",
      "",
      "<oai-mem-citation>",
      "  <citation_entries>",
      "    MEMORY.md:10-24|note=[wave3 rollout]",
      "  </citation_entries>",
      "  <rollout_ids>",
      "    019d74b0-1234-7000-8000-abcdef123456",
      "  </rollout_ids>",
      "</oai-mem-citation>",
    ].join("\n");

    expect(stripOaiMemCitations(raw)).toBe("这里是最终结论。");
    const html = renderSafeMarkdownHtml(raw);
    expect(html).toContain("这里是最终结论。");
    expect(html).not.toContain("oai-mem-citation");
    expect(html).not.toContain("citation_entries");
    expect(html).not.toContain("rollout_ids");
  });

  it("strips <oai-mem-citation> blocks with blank lines even in long (>400 chars) streaming replies", () => {
    const body = "详细分析结果：".repeat(80);
    const raw = `${body}\n\n<oai-mem-citation>\n\n<citation_entries>\nfoo\n</citation_entries>\n\n<rollout_ids>\nid-1\n</rollout_ids>\n</oai-mem-citation>`;
    const html = renderSafeMarkdownHtml(raw);
    expect(html).toContain("详细分析结果：");
    expect(html).not.toContain("oai-mem-citation");
    expect(html).not.toContain("citation_entries");
  });

  it("preserves <oai-mem-citation> inside fenced code blocks and inline code spans", () => {
    const md = [
      "行内示例：`<oai-mem-citation><rollout_ids>r1</rollout_ids></oai-mem-citation>`",
      "",
      "```xml",
      "<oai-mem-citation>",
      "  <citation_entries>MEMORY.md</citation_entries>",
      "</oai-mem-citation>",
      "```",
      "",
      "~~~xml",
      "<oai-mem-citation><rollout_ids>tilde</rollout_ids></oai-mem-citation>",
      "~~~",
      "",
      "真实尾部清理：",
      "<oai-mem-citation><rollout_ids>should-be-removed</rollout_ids></oai-mem-citation>",
    ].join("\n");

    const cleaned = stripOaiMemCitations(md);
    expect(cleaned).toContain("`<oai-mem-citation><rollout_ids>r1</rollout_ids></oai-mem-citation>`");
    expect(cleaned).toContain("<citation_entries>MEMORY.md</citation_entries>");
    expect(cleaned).toContain("<rollout_ids>tilde</rollout_ids>");
    expect(cleaned).not.toContain("should-be-removed");

    const html = renderSafeMarkdownHtml(md);
    expect(html).toContain("&lt;oai-mem-citation&gt;");
    expect(html).not.toContain("should-be-removed");
  });
});
