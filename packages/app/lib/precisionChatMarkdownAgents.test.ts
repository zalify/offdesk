import { describe, expect, it } from "vitest";
import {
  linkifyAgentMentionsInHtml,
  parseAgentHref,
  renderSafeMarkdownHtml,
} from "./precisionChatMarkdown";

const AGENTS = [
  { id: "bot-sales", name: "销售运营", handle: "sales" },
  { id: "bot-release", name: "发布助手", handle: "release" },
  { id: "bot-sales-ops", name: "销售总控", handle: "sales-ops" },
];

describe("clickable @agent mentions in chat markdown", () => {
  it("parses odk://agent/<id> hrefs", () => {
    expect(parseAgentHref("odk://agent/bot-sales")).toBe("bot-sales");
    expect(parseAgentHref("odk://agent/abc_123")).toBe("abc_123");
    expect(parseAgentHref("odk://draft/abc123")).toBeNull();
    expect(parseAgentHref("https://example.com")).toBeNull();
  });

  it("linkifies inline code `@handle` and plain-text @handle mentions", () => {
    const md =
      "销售运营（`@sales`）已完成 `ODK-300`；另一边 `@release` 正在发布，也可以直接找 @sales-ops 或 @销售运营。";
    const html = renderSafeMarkdownHtml(md, {
      linkifyFilePaths: true,
      knownAgents: AGENTS,
    });

    expect(html).toContain(
      '<a href="odk://agent/bot-sales" class="odk-agent-mention" data-agent-id="bot-sales" title="销售运营"><code>@sales</code></a>',
    );
    expect(html).toContain(
      '<a href="odk://agent/bot-release" class="odk-agent-mention" data-agent-id="bot-release" title="发布助手"><code>@release</code></a>',
    );
    expect(html).toContain(
      '<a href="odk://agent/bot-sales-ops" class="odk-agent-mention" data-agent-id="bot-sales-ops" title="销售总控">@sales-ops</a>',
    );
    expect(html).toContain(
      '<a href="odk://agent/bot-sales" class="odk-agent-mention" data-agent-id="bot-sales" title="销售运营">@销售运营</a>',
    );
  });

  it("never linkifies email addresses, fenced code blocks, or unknown @mentions", () => {
    const md = [
      "Contact ops@example.com or @unknown_bot.",
      "```",
      "@sales should stay plain in code blocks",
      "```",
    ].join("\n\n");

    const html = renderSafeMarkdownHtml(md, { knownAgents: AGENTS });
    expect(html).not.toContain("odk-agent-mention");
    expect(html).not.toContain("odk://agent/");
  });

  it("leaves already-linked anchors untouched", () => {
    const raw = '<p><a href="https://example.com">@sales</a></p>';
    expect(linkifyAgentMentionsInHtml(raw, AGENTS)).toBe(raw);
  });
});
