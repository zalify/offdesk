import { describe, expect, it } from "vitest";
import {
  linkifyAgentMentionsInHtml,
  parseAgentHref,
  renderSafeMarkdownHtml,
} from "./precisionChatMarkdown";

const AGENTS = [
  { id: "bot-jiashun", name: "嘉顺运营", handle: "jiashun" },
  { id: "bot-jinxuan", name: "金选运营", handle: "jinxuan" },
  { id: "bot-jiashun-ops", name: "嘉顺总控", handle: "jiashun-ops" },
];

describe("clickable @agent mentions in chat markdown", () => {
  it("parses odk://agent/<id> hrefs", () => {
    expect(parseAgentHref("odk://agent/bot-jiashun")).toBe("bot-jiashun");
    expect(parseAgentHref("odk://agent/abc_123")).toBe("abc_123");
    expect(parseAgentHref("odk://draft/abc123")).toBeNull();
    expect(parseAgentHref("https://example.com")).toBeNull();
  });

  it("linkifies inline code `@handle` and plain-text @handle mentions", () => {
    const md =
      "嘉顺运营（`@jiashun`）已完成 `ODK-300`；另一边 `@jinxuan` 正在发布，也可以直接找 @jiashun-ops 或 @嘉顺运营。";
    const html = renderSafeMarkdownHtml(md, {
      linkifyFilePaths: true,
      knownAgents: AGENTS,
    });

    expect(html).toContain(
      '<a href="odk://agent/bot-jiashun" class="odk-agent-mention" data-agent-id="bot-jiashun" title="嘉顺运营"><code>@jiashun</code></a>',
    );
    expect(html).toContain(
      '<a href="odk://agent/bot-jinxuan" class="odk-agent-mention" data-agent-id="bot-jinxuan" title="金选运营"><code>@jinxuan</code></a>',
    );
    expect(html).toContain(
      '<a href="odk://agent/bot-jiashun-ops" class="odk-agent-mention" data-agent-id="bot-jiashun-ops" title="嘉顺总控">@jiashun-ops</a>',
    );
    expect(html).toContain(
      '<a href="odk://agent/bot-jiashun" class="odk-agent-mention" data-agent-id="bot-jiashun" title="嘉顺运营">@嘉顺运营</a>',
    );
  });

  it("never linkifies email addresses, fenced code blocks, or unknown @mentions", () => {
    const md = [
      "Contact ops@jiashun.com or @unknown_bot.",
      "```",
      "@jiashun should stay plain in code blocks",
      "```",
    ].join("\n\n");

    const html = renderSafeMarkdownHtml(md, { knownAgents: AGENTS });
    expect(html).not.toContain("odk-agent-mention");
    expect(html).not.toContain("odk://agent/");
  });

  it("leaves already-linked anchors untouched", () => {
    const raw = '<p><a href="https://example.com">@jiashun</a></p>';
    expect(linkifyAgentMentionsInHtml(raw, AGENTS)).toBe(raw);
  });
});
