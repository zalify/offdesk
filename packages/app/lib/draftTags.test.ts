import { describe, expect, test } from "vitest";

import {
  addExplicitTag,
  buildHeatmapGrid,
  buildPromotedDocPatch,
  buildTagTree,
  detectArtifactBadges,
  draftDisplayTitle,
  excerptFromMarkdown,
  explicitTags,
  extractInlineTags,
  filterDrafts,
  findActiveHashTrigger,
  flattenTagPaths,
  hasHeavyArtifacts,
  hubSupportsTags,
  isHexColorToken,
  isMemoDraft,
  isShortMemo,
  linkifyInlineTagsInHtml,
  localDateKey,
  matchesTag,
  normalizeTag,
  projectCounts,
  stripDuplicateLeadingH1,
  suggestTags,
  tagTestId,
} from "./draftTags";

describe("buildTagTree", () => {
  test("counts own and descendant drafts, once per draft", () => {
    const tree = buildTagTree([
      { tags: ["research/competitors", "research"] },
      { tags: ["research/pricing"] },
      { tags: ["todo"] },
    ]);
    expect(tree.map((n) => n.path)).toEqual(["research", "todo"]);
    const research = tree[0];
    expect(research.own).toBe(1);
    expect(research.total).toBe(2);
    expect(research.children.map((c) => [c.path, c.own, c.total])).toEqual([
      ["research/competitors", 1, 1],
      ["research/pricing", 1, 1],
    ]);
  });

  test("merges case-insensitively and keeps the first spelling", () => {
    const tree = buildTagTree([{ tags: ["Research/Notes"] }, { tags: ["research/notes"] }, { tags: ["RESEARCH"] }]);
    expect(tree).toHaveLength(1);
    expect(tree[0].name).toBe("Research");
    expect(tree[0].total).toBe(3);
    expect(tree[0].children[0].path).toBe("Research/Notes");
    expect(tree[0].children[0].total).toBe(2);
  });

  test("sorts by name and is stable across input order", () => {
    const a = buildTagTree([{ tags: ["b", "A", "c"] }]);
    const b = buildTagTree([{ tags: ["c"] }, { tags: ["A", "b"] }]);
    expect(a.map((n) => n.name)).toEqual(["A", "b", "c"]);
    expect(b.map((n) => n.name)).toEqual(["A", "b", "c"]);
  });

  test("ignores drafts without tags", () => {
    expect(buildTagTree([{}, { tags: [] }])).toEqual([]);
  });

  test("flattenTagPaths lists parents before children", () => {
    const tree = buildTagTree([{ tags: ["a/b/c", "z"] }]);
    expect(flattenTagPaths(tree)).toEqual(["a", "a/b", "a/b/c", "z"]);
  });
});

describe("matchesTag", () => {
  test("matches itself and descendants, not siblings or prefixes", () => {
    const d = { tags: ["research/competitors"] };
    expect(matchesTag(d, "research")).toBe(true);
    expect(matchesTag(d, "Research/Competitors")).toBe(true);
    expect(matchesTag(d, "res")).toBe(false);
    expect(matchesTag(d, "research/competitors/x")).toBe(false);
    expect(matchesTag({}, "research")).toBe(false);
  });
});

describe("filterDrafts", () => {
  const base = { content: "", tags: [] as string[] };
  const drafts = [
    { ...base, title: "One", project_group: "p1", tags: ["a/b"] },
    { ...base, title: "Two", project_group: "p2", tags: ["a"] },
    { ...base, title: "Three", project_group: "p1", content: "needle here" },
  ];
  test("ANDs project, tag and query", () => {
    expect(filterDrafts(drafts, { project: null, tag: "a" }).map((d) => d.title)).toEqual(["One", "Two"]);
    expect(filterDrafts(drafts, { project: "p1", tag: "a" }).map((d) => d.title)).toEqual(["One"]);
    expect(filterDrafts(drafts, { project: "p1", tag: null, query: "NEEDLE" }).map((d) => d.title)).toEqual(["Three"]);
    expect(filterDrafts(drafts, { project: null, tag: null })).toHaveLength(3);
  });
  test("projectCounts", () => {
    expect(projectCounts(drafts)).toEqual([
      { name: "p1", count: 2 },
      { name: "p2", count: 1 },
    ]);
  });
  test("hubSupportsTags", () => {
    expect(hubSupportsTags([{}])).toBe(false);
    expect(hubSupportsTags([{}, { tags: [] }])).toBe(true);
  });
});

describe("excerptFromMarkdown", () => {
  test("strips markup and collapses whitespace", () => {
    const out = excerptFromMarkdown("# Title\n\n- **bold** item\n- [link](http://x.y)\n\n> quote\n\n| a | b |\n|---|---|\n| 1 | 2 |");
    expect(out).toBe("Title bold item link quote a b 1 2");
  });
  test("drops diagram fences, keeps plain code", () => {
    expect(excerptFromMarkdown("intro\n```mermaid\ngraph TD; A-->B\n```\nafter")).toBe("intro after");
    expect(excerptFromMarkdown("```ts\nconst x = 1;\n```")).toBe("const x = 1;");
    expect(excerptFromMarkdown("```svg\n<svg><rect/></svg>")).toBe("");
  });
  test("cuts to the limit with an ellipsis", () => {
    const out = excerptFromMarkdown("word ".repeat(200), 50);
    expect(out.length).toBeLessThanOrEqual(51);
    expect(out.endsWith("…")).toBe(true);
  });
  test("does not split surrogate pairs", () => {
    const out = excerptFromMarkdown("a" + "😀".repeat(50), 4);
    expect(out).toBe("a😀…");
  });
  test("handles huge input quickly", () => {
    const out = excerptFromMarkdown("x".repeat(2_000_000));
    expect(out.length).toBeLessThanOrEqual(221);
  });
});

describe("normalizeTag", () => {
  test("trims, strips one leading # and joins trimmed segments", () => {
    expect(normalizeTag("  #research / competitors ")).toEqual({ ok: true, tag: "research/competitors" });
    expect(normalizeTag("项目/想法")).toEqual({ ok: true, tag: "项目/想法" });
  });
  test.each([
    ["", "empty"],
    ["#", "empty"],
    ["a//b", "empty segment"],
    ["a/", "empty segment"],
    ["a b", "spaces"],
    ["a,b", "comma"],
    ["a#b", "hash"],
    ["a'b", "quote"],
    ["a/b/c/d/e", "levels"],
    ["x".repeat(33), "characters"],
  ])("rejects %j", (input) => {
    expect(normalizeTag(input).ok).toBe(false);
  });
  test("accepts exactly 4 levels and 32 chars", () => {
    expect(normalizeTag("a/b/c/d").ok).toBe(true);
    expect(normalizeTag("x".repeat(32)).ok).toBe(true);
  });
});

describe("addExplicitTag", () => {
  test("appends a valid tag", () => {
    expect(addExplicitTag(["a"], ["a", "body"], "#b/c")).toEqual({ ok: true, explicit: ["a", "b/c"], tag: "b/c" });
  });
  test("rejects duplicates against explicit and inline, case-insensitively", () => {
    expect(addExplicitTag(["a"], ["a", "body"], "A").ok).toBe(false);
    expect(addExplicitTag(["a"], ["a", "body"], "Body").ok).toBe(false);
  });
  test("rejects more than 20 explicit tags", () => {
    const many = Array.from({ length: 20 }, (_, i) => `t${i}`);
    expect(addExplicitTag(many, many, "extra").ok).toBe(false);
  });
  test("explicitTags removes inline-only tags", () => {
    expect(explicitTags(["a", "Body"], ["body"])).toEqual(["a"]);
  });
});

describe("suggestTags / tagTestId", () => {
  test("filters by substring and skips used tags", () => {
    const paths = ["research", "research/competitors", "todo"];
    expect(suggestTags(paths, "comp", [])).toEqual(["research/competitors"]);
    expect(suggestTags(paths, "#res", ["research"])).toEqual(["research/competitors"]);
    expect(suggestTags(paths, "", [], 2)).toEqual(["research", "research/competitors"]);
  });
  test("tagTestId replaces slashes", () => {
    expect(tagTestId("a/b/c")).toBe("a__b__c");
  });
});

describe("hex color masking & extractInlineTags", () => {
  test("requires at least one digit to treat a token as a hex color", () => {
    // Words made only of a-f letters are valid tags, not hex colors.
    for (const word of ["cafe", "feed", "dead", "face", "fade", "bad", "add", "bed", "ace", "DEADBEEF"]) {
      expect(isHexColorToken(word)).toBe(false);
    }
    // Actual hex colors containing digits remain masked.
    for (const hex of ["000", "1a2b3c", "fff0", "ff00aa88", "a1b", "#09f"]) {
      expect(isHexColorToken(hex)).toBe(true);
    }
    // Non-hex lengths / characters are never hex colors.
    expect(isHexColorToken("12345")).toBe(false);
    expect(isHexColorToken("v2")).toBe(false);
  });

  test("extractInlineTags keeps hex-like words and skips real hex colors, code, and URLs", () => {
    const md = [
      "Morning notes #cafe #ideas/product #1a2b3c #000 #feed",
      "Check https://example.com/#anchor and `#ignored`",
      "```ts",
      "const color = '#deadbeef'; // #in-code",
      "```",
    ].join("\n");
    expect(extractInlineTags(md)).toEqual(["cafe", "ideas/product", "feed"]);
  });

  test("linkifyInlineTagsInHtml turns inline tags into clickable pills while skipping code/links/hex/svg", () => {
    const html = `<p>Read #cafe and #work/plan but not #1a2b3c or <code>#code/tag</code> or <a href="https://x.y/#frag">#link</a>.</p><svg viewBox="0 0 10 10"><text>#cafe #fff</text></svg>`;
    const out = linkifyInlineTagsInHtml(html);
    expect(out).toContain('data-tag="cafe">#cafe</span>');
    expect(out).toContain('data-tag="work/plan">#work/plan</span>');
    expect(out).not.toContain('data-tag="1a2b3c"');
    expect(out).not.toContain('data-tag="code/tag"');
    expect(out).not.toContain('data-tag="link"');
    expect(out).toContain("<svg viewBox=\"0 0 10 10\"><text>#cafe #fff</text></svg>");
  });
});

describe("flomo memo vs document helpers", () => {
  test("isShortMemo treats titleless or short plain memos as short memos, and heavy/long docs as documents", () => {
    expect(isShortMemo({ title: "", content: "Quick thought #ideas" })).toBe(true);
    expect(isShortMemo({ title: "Note", content: "Short **bold** note" })).toBe(true);
    expect(isShortMemo({ title: "Long Report", content: "a".repeat(450) })).toBe(false);
    expect(isShortMemo({ title: "", content: "```mermaid\ngraph TD; A-->B\n```" })).toBe(false);
    expect(isShortMemo({ title: "", content: "| a | b |\n|---|---|\n| 1 | 2 |" })).toBe(false);
  });

  test("isMemoDraft cleanly separates 闪念 (memos) from 文档 (formal/cloud/heading docs) with zero overlap", () => {
    // Memos (闪念)
    expect(isMemoDraft({ title: "", content: "随手记一条灵感 #ideas/product" })).toBe(true);
    expect(isMemoDraft({ title: "小想法", content: "下周把支付网关拆分一下" })).toBe(true);
    expect(isMemoDraft({ title: "", content: "#tag_without_space 开头仍然是闪念" })).toBe(true);

    // Formal docs (文档)
    expect(isMemoDraft({ title: "", content: "已同步云端的记录", cloud_id: "cloud-1" })).toBe(false);
    expect(isMemoDraft({ title: "未命名文档", content: "# 新文档\n\n在这里记录需求" })).toBe(false);
    expect(isMemoDraft({ title: "", content: "## 结论\n\n推荐方案 A" })).toBe(false);
    expect(isMemoDraft({ title: "Long Spec", content: "a".repeat(450) })).toBe(false);
    expect(isMemoDraft({ title: "Wireframe", content: "<!doctype html><html><body>hi</body></html>" })).toBe(false);
  });

  test("buildPromotedDocPatch upgrades a memo so isMemoDraft immediately becomes false", () => {
    const promoted = buildPromotedDocPatch({ title: "", content: "下周要整理支付网关改造方案 #arch" });
    expect(promoted.title).toContain("支付网关");
    expect(promoted.content).toMatch(/^# /);
    expect(isMemoDraft(promoted)).toBe(false);

    const titled = buildPromotedDocPatch({ title: "网关改造", content: "分阶段切换" });
    expect(titled).toEqual({ title: "网关改造", content: "# 网关改造\n\n分阶段切换" });
    expect(isMemoDraft(titled)).toBe(false);
  });

  test("hasHeavyArtifacts and detectArtifactBadges identify rich blocks", () => {
    const md = "Intro\n```mermaid\ngraph TD\n```\n| a | b |\n|---|---|\n| 1 | 2 |\n![shot](file://host/a.png)";
    expect(hasHeavyArtifacts(md)).toBe(true);
    expect(detectArtifactBadges(md)).toEqual(["Mermaid", "Table", "Images"]);
  });

  test("draftDisplayTitle falls back to body snippet for titleless memos", () => {
    expect(draftDisplayTitle({ title: "  My Title  ", content: "body" })).toBe("My Title");
    expect(draftDisplayTitle({ title: "", content: "**Bold** first line #tag" })).toBe("Bold first line #tag");
    expect(draftDisplayTitle({ title: "", content: "   " })).toBe("(empty memo)");
  });
});

describe("multi-token search, smart filters & heatmap", () => {
  const day1 = new Date(2026, 4, 10, 10, 0, 0).getTime();
  const day2 = new Date(2026, 4, 12, 15, 30, 0).getTime();
  const memos = [
    { title: "", content: "Coffee meeting notes #work/sync", project_group: "p1", tags: ["work/sync"], created_at: day1 },
    { title: "Spec", content: "Design doc for api", project_group: "p1", tags: [], created_at: day2 },
    { title: "", content: "Personal cafe list #cafe", project_group: "p2", tags: ["cafe"], created_at: day2 },
  ];

  test("filterDrafts supports multi-token AND + #tag tokens + untagged/date", () => {
    expect(filterDrafts(memos, { project: null, tag: null, query: "#work coffee" })).toHaveLength(1);
    expect(filterDrafts(memos, { project: null, tag: null, query: "#work design" })).toHaveLength(0);
    expect(filterDrafts(memos, { project: null, tag: null, untaggedOnly: true }).map((d) => d.title)).toEqual(["Spec"]);
    expect(filterDrafts(memos, { project: null, tag: null, date: localDateKey(day2) })).toHaveLength(2);
  });

  test("buildHeatmapGrid computes 12 weeks of local daily counts and activeDays", () => {
    const grid = buildHeatmapGrid([{ created_at: day1 }, { created_at: day2 }, { created_at: day2 }], 12, day2);
    expect(grid.columns).toHaveLength(12);
    expect(grid.columns.every((c) => c.length === 7)).toBe(true);
    expect(grid.activeDays).toBe(2);
    expect(grid.maxCount).toBe(2);
    const flat = grid.columns.flat();
    expect(flat.find((c) => c.date === localDateKey(day1))?.count).toBe(1);
    expect(flat.find((c) => c.date === localDateKey(day2))?.count).toBe(2);
  });

  test("findActiveHashTrigger detects inline # autocomplete token at cursor", () => {
    expect(findActiveHashTrigger("hello #res", 10)).toEqual({ start: 6, query: "res" });
    expect(findActiveHashTrigger("#", 1)).toEqual({ start: 0, query: "" });
    expect(findActiveHashTrigger("foo#bar", 7)).toBeNull();
    expect(findActiveHashTrigger("hello #res world", 16)).toBeNull();
  });
});

describe("stripDuplicateLeadingH1", () => {
  test("strips exact matching leading H1 and following blank lines", () => {
    const md = "\n# Weekly Architecture Review\n\nBody paragraph here.";
    expect(stripDuplicateLeadingH1("Weekly Architecture Review", md)).toBe("Body paragraph here.");
  });

  test("strips near-matching Chinese/English H1 with minor phrase or punctuation differences (screenshot case)", () => {
    const title = "Danny Lopez (Domaure XLII) 深度复盘、工艺锁死与防 AI 扯皮作战手册";
    const md = [
      "# Danny Lopez （Domaure XLII） 深度复盘、与防 AI 扯皮作战手册",
      "",
      "> 客户档案: Danny Lopez",
    ].join("\n");
    expect(stripDuplicateLeadingH1(title, md)).toBe("> 客户档案: Danny Lopez");
  });

  test("preserves non-matching leading H1 and H2 headings", () => {
    const mdH1 = "# Background Context\n\nDetails.";
    expect(stripDuplicateLeadingH1("Q3 Launch Plan", mdH1)).toBe(mdH1);

    const mdH2 = "## Q3 Launch Plan\n\nDetails.";
    expect(stripDuplicateLeadingH1("Q3 Launch Plan", mdH2)).toBe(mdH2);
  });

  test("does not strip inline #tag lines without space", () => {
    const md = "#playbook\n\nBody text.";
    expect(stripDuplicateLeadingH1("playbook", md)).toBe(md);
  });
});
