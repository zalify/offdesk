import { describe, expect, it } from "vitest";
import {
  renderSafeMarkdownHtml,
  simplifyLinksInHtml,
  simplifyUrlLabel,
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
});
