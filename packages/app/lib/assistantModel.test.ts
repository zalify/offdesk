import { describe, expect, it } from "vitest";

import {
  AVATAR_FILLS,
  avatarBlobPath,
  avatarFill,
  avatarInitial,
  buildAssistantRows,
  buildAssistantSections,
  buildThreadItems,
  composerBlock,
  composerPlaceholder,
  deliveredOwnerTexts,
  dispatcherMenuState,
  transcriptFetchMode,
  liveRowActivity,
  replaceHandles,
  stripCliHint,
  systemLead,
  matchDeliveredSends,
  foldSummary,
  listPreview,
  listTimeLabel,
  plainPreview,
  rowMark,
  stripOwnerPrefix,
  threadTimeLabel,
  DISPATCHER_EMPTY_PREVIEW,
  artifactSubline,
  extractArtifactRefs,
  itemStateWord,
  mergeArtifactRefs,
  openItemsOf,
  stepVerbZh,
  stripArtifactLines,
  threadArtifacts,
} from "./assistantModel";
import { parseSemanticTool } from "@/components/agentActivityModel";
import { ARTIFACT_MESSAGE, DB_ID, DRAFT_ID, FIXTURE_MESSAGES, LINK_MESSAGE } from "./assistantFixture";
import { THEME_IDS, THEMES, contrastRatio } from "./themes";
import type { TerminalBot, WorkItem } from "./terminalBotsApi";

function bot(patch: Partial<TerminalBot> & { id: string; name: string }): TerminalBot {
  return {
    space_id: null,
    terminal_id: `t-${patch.id}`,
    machine_id: "m1",
    handle: patch.name,
    role: "",
    created_at: 1,
    updated_at: 1,
    ...patch,
  };
}

describe("buildThreadItems", () => {
  it("strips the owner prefix and shows the rest as an owner bubble", () => {
    const items = buildThreadItems([
      { id: "1:0", role: "user", text: "[Offdesk] 主人：hello there", at_ms: 1000 },
    ]);
    expect(items).toEqual([{ kind: "owner", key: "1:0", text: "hello there", atMs: 1000 }]);
    expect(stripOwnerPrefix("[Offdesk] 用户: ascii colon")).toBe("ascii colon");
    expect(stripOwnerPrefix("[Offdesk] 主人: legacy prefix")).toBe("legacy prefix");
    expect(stripOwnerPrefix("hello")).toBeNull();
  });

  it("renders other Offdesk lines as system lines, never as the owner", () => {
    const items = buildThreadItems([
      { id: "1:0", role: "user", text: "[Offdesk] @调度 移交给你 #3：写文档", at_ms: 1 },
      { id: "2:0", role: "user", text: "[Offdesk] 提醒：该跑巡查了", at_ms: 2 },
    ]);
    expect(items.map((i) => i.kind)).toEqual(["system", "system"]);
    expect(items[0]).toMatchObject({ text: "@调度 移交给你 #3：写文档", icon: "handoff" });
    expect(items[1]).toMatchObject({ text: "提醒：该跑巡查了", icon: "info" });
  });

  it("treats a plain user line as the owner typing in the terminal", () => {
    const items = buildThreadItems([{ id: "1:0", role: "user", text: "  go on  " }]);
    expect(items[0]).toMatchObject({ kind: "owner", text: "go on" });
  });

  it("folds a whole turn into one item: interim texts join the steps, the closing text is the answer", () => {
    const items = buildThreadItems([
      { id: "0:0", role: "user", text: "[Offdesk] 主人：验收一下" },
      { id: "1:0", role: "agent", text: "Before accepting, I'll spot-check the key claims." },
      { id: "2:0", role: "tool", text: "Read: /a/b.ts" },
      { id: "3:0", role: "agent", text: "I count 72 spec files, but the draft says 68…" },
      { id: "4:0", role: "tool", text: "Bash: ls" },
      { id: "5:0", role: "tool", text: "Bash: pwd" },
      { id: "6:0", role: "agent", text: "整理好了，已经验收。" },
    ]);
    expect(items.map((i) => i.kind)).toEqual(["owner", "fold", "assistant"]);
    const fold = items[1];
    expect(fold.kind === "fold" && fold.summary).toBe("做了 3 步");
    expect(fold.kind === "fold" && fold.steps.map((st) => st.note ?? st.title)).toEqual([
      "Before accepting, I'll spot-check the key claims.",
      "Read: /a/b.ts",
      "I count 72 spec files, but the draft says 68…",
      "Bash: ls",
      "Bash: pwd",
    ]);
    expect(items[2]).toMatchObject({ kind: "assistant", text: "整理好了，已经验收。" });
  });

  it("each turn folds on its own; consecutive closing texts all stay prose", () => {
    const items = buildThreadItems([
      { id: "1:0", role: "user", text: "[Offdesk] 主人：一" },
      { id: "2:0", role: "tool", text: "Bash: a" },
      { id: "3:0", role: "agent", text: "答一" },
      { id: "4:0", role: "agent", text: "补充" },
      { id: "5:0", role: "user", text: "[Offdesk] 主人：二" },
      { id: "6:0", role: "tool", text: "Bash: b" },
      { id: "7:0", role: "agent", text: "答二" },
    ]);
    expect(items.map((i) => i.kind)).toEqual(["owner", "fold", "assistant", "assistant", "owner", "fold", "assistant"]);
  });

  it("plan updates are not steps; the live plan card and progress follow the current step", () => {
    const plan = (id: string, done: number) => ({
      id,
      role: "tool" as const,
      text: "update_steps",
      tool_name: "update_steps",
      plan: ["a", "b", "c"].map((title, i) => ({
        title,
        status: i < done ? ("completed" as const) : i === done ? ("in_progress" as const) : ("pending" as const),
      })),
    });
    const msgs = [
      { id: "1:0", role: "agent" as const, text: "上一轮的回复" },
      { id: "2:0", role: "user" as const, text: "[Offdesk] @调度 移交给你 #2：写文档" },
      plan("3:0", 0),
      { id: "4:0", role: "tool" as const, text: "run_command: ls" },
      plan("5:0", 1),
    ];
    const items = buildThreadItems(msgs, { working: true });
    expect(items.map((i) => i.kind)).toEqual(["assistant", "system", "fold", "plan", "progress"]);
    const fold = items[2];
    expect(fold.kind === "fold" && fold.summary).toBe("做了 1 步");
    const card = items[3];
    expect(card.kind === "plan" && card.steps.map((s) => s.status)).toEqual(["completed", "in_progress", "pending"]);
    expect(items[4]).toMatchObject({ kind: "progress", text: "b" });
    // Plan only, no other step yet.
    expect(buildThreadItems([msgs[1], plan("3:0", 0)], { working: true }).map((i) => i.kind)).toEqual(["system", "plan", "progress"]);
    // Turn over: nothing extra.
    expect(buildThreadItems(msgs).map((i) => i.kind)).toEqual(["assistant", "system", "fold"]);
  });

  it("while the Bot works, the turn's last text is dim progress, never a paragraph", () => {
    const base = [
      { id: "1:0", role: "user" as const, text: "[Offdesk] 主人：验收" },
      { id: "2:0", role: "agent" as const, text: "先抽查几条结论。" },
      { id: "3:0", role: "tool" as const, text: "Bash: ls" },
    ];
    // Last item is a step: the latest interim text shows under the fold.
    const midStep = buildThreadItems(base, { working: true });
    expect(midStep.map((i) => i.kind)).toEqual(["owner", "fold", "progress"]);
    expect(midStep[2]).toMatchObject({ kind: "progress", text: "先抽查几条结论。" });
    // Last item is a text: it is progress too, the fold keeps the steps.
    const midText = buildThreadItems([...base, { id: "4:0", role: "agent", text: "数字核对完了，\n接受。" }], { working: true });
    expect(midText.map((i) => i.kind)).toEqual(["owner", "fold", "progress"]);
    expect(midText[2]).toMatchObject({ text: "数字核对完了， 接受。" });
    // Not working: the same text is the answer.
    expect(buildThreadItems([...base, { id: "4:0", role: "agent", text: "接受。" }]).map((i) => i.kind)).toEqual([
      "owner",
      "fold",
      "assistant",
    ]);
    // A turn with no steps yet has no fold to fall back on; a working text is still progress.
    expect(buildThreadItems([base[0], base[1]], { working: true }).map((i) => i.kind)).toEqual(["owner", "progress"]);
  });

  it("summarises edit-only folds by file count", () => {
    const edit = (path: string, id: string) => ({ key: id, kind: "tool" as const, title: `Edit: ${path}`, text: "" });
    expect(foldSummary([edit("/x/a.ts", "1"), edit("/x/b.ts", "2"), edit("/x/a.ts", "3")])).toBe("改了 2 个文件");
    expect(foldSummary([edit("/x/a.ts", "1"), { key: "2", kind: "tool", title: "Bash: ls", text: "" }])).toBe("做了 2 步");
  });

  it("adds a time separator only when messages are 10+ minutes apart", () => {
    const min = 60_000;
    const items = buildThreadItems([
      { id: "1:0", role: "agent", text: "a", at_ms: 0 },
      { id: "2:0", role: "agent", text: "b", at_ms: 9 * min },
      { id: "3:0", role: "agent", text: "c", at_ms: 19 * min },
      { id: "4:0", role: "agent", text: "d", at_ms: 20 * min },
    ]);
    expect(items.map((i) => i.kind)).toEqual(["assistant", "assistant", "time", "assistant", "assistant"]);
  });

  it("drops empty agent messages and keeps ask questions", () => {
    const items = buildThreadItems([
      { id: "1:0", role: "agent", text: "   " },
      {
        id: "2:0",
        role: "tool",
        text: "AskUserQuestion",
        questions: [{ question: "继续吗？", options: [{ label: "继续" }] }],
      },
    ]);
    expect(items.map((i) => i.kind)).toEqual(["question"]);
  });

  it("reads a realistic synthetic day", () => {
    const items = buildThreadItems(FIXTURE_MESSAGES);
    expect(items.map((i) => i.kind)).toEqual([
      "owner",
      "fold",
      "assistant",
      "system",
      "fold",
      "time",
      "owner",
      "fold",
      "assistant",
      "assistant",
    ]);
    const fold = items[1];
    expect(fold.kind === "fold" && fold.steps).toHaveLength(6);
    expect(fold.kind === "fold" && fold.summary).toBe("做了 5 步");
    const report = items[2];
    expect(report.kind === "assistant" && report.text).toContain("## 本周发布检查：结论");
    const system = items[3];
    expect(system).toMatchObject({ kind: "system", icon: "handoff" });
    const edits = items[4];
    expect(edits.kind === "fold" && edits.summary).toBe("改了 1 个文件");
    const owner = items[6];
    expect(owner).toMatchObject({ kind: "owner", text: "设置页文案我确认过了，按英文原稿走" });
  });

  it("lists delivered owner texts without the prefix", () => {
    expect(deliveredOwnerTexts(FIXTURE_MESSAGES)).toContain("帮我检查一下这周的发布准备情况，先给结论");
  });
});

describe("list rows", () => {
  it("pins the dispatcher and sorts the rest by latest activity", () => {
    const rows = buildAssistantRows(
      [
        bot({ id: "a", name: "ann", last_at: 100 }),
        bot({ id: "d", name: "调度", is_manager: true, last_at: 1 }),
        bot({ id: "b", name: "bob", last_at: 300 }),
        bot({ id: "c", name: "cat", updated_at: 200 }),
        bot({ id: "x", name: "other space", space_id: "s2", last_at: 999 }),
        bot({ id: "z", name: "gone", archived_at: 5, last_at: 999 }),
      ],
      null,
    );
    expect(rows.dispatcher?.id).toBe("d");
    expect(rows.members.map((b) => b.id)).toEqual(["b", "c", "a"]);
    expect(buildAssistantRows([], null).dispatcher).toBeNull();
    expect(buildAssistantRows([bot({ id: "x", name: "o", space_id: "s2" })], "s2").members).toHaveLength(1);
  });

  it("previews: markdown stripped, owner prefixed, empty states", () => {
    expect(plainPreview("## 结论\n\n**可以发布**，见 [文档](http://x)")).toBe("结论");
    expect(plainPreview("- **可以发布**，见 [文档](http://x)")).toBe("可以发布，见 文档");
    expect(plainPreview("```\ncode\n```\n第二段")).toBe("第二段");
    expect(listPreview(bot({ id: "a", name: "a", last_text: "好了", last_role: "assistant" }), false)).toBe("好了");
    expect(listPreview(bot({ id: "a", name: "a", last_text: "[Offdesk] 主人：去做", last_role: "user" }), false)).toBe("你：去做");
    expect(listPreview(bot({ id: "d", name: "调度" }), true)).toBe(DISPATCHER_EMPTY_PREVIEW);
    expect(listPreview(bot({ id: "a", name: "a" }), false)).toBe("还没有消息");
  });

  it("row marks: waiting beats working beats unread", () => {
    expect(rowMark("waiting", true)).toBe("waiting");
    expect(rowMark("working", true)).toBe("working");
    expect(rowMark("idle", true)).toBe("unread");
    expect(rowMark("idle", false)).toBe("none");
    expect(rowMark(undefined, false)).toBe("none");
  });
});

describe("time labels", () => {
  const now = new Date(2026, 11, 5, 15, 0).getTime();
  const at = (y: number, mo: number, d: number, h = 10, mi = 28) => new Date(y, mo - 1, d, h, mi).getTime();

  it("formats the list time", () => {
    expect(listTimeLabel(at(2026, 12, 5), now)).toBe("10:28");
    expect(listTimeLabel(at(2026, 12, 4, 23, 59), now)).toBe("昨天");
    expect(listTimeLabel(at(2026, 11, 29), now)).toBe("11/29");
    expect(listTimeLabel(at(2025, 11, 29), now)).toBe("2025/11/29");
    expect(listTimeLabel(null, now)).toBe("");
  });

  it("formats the thread separator", () => {
    expect(threadTimeLabel(at(2026, 12, 5), now)).toBe("10:28");
    expect(threadTimeLabel(at(2026, 12, 4), now)).toBe("昨天 10:28");
    expect(threadTimeLabel(at(2026, 11, 29), now)).toBe("11/29 10:28");
  });
});

describe("avatar", () => {
  it("is deterministic per id and picks one of five families", () => {
    expect(avatarFill("bot-1", "light")).toBe(avatarFill("bot-1", "light"));
    expect(avatarBlobPath("bot-1")).toBe(avatarBlobPath("bot-1"));
    expect(avatarBlobPath("bot-1")).not.toBe(avatarBlobPath("bot-2"));
    const families = new Set(Array.from({ length: 60 }, (_, i) => avatarFill(`id-${i}`, "light")));
    expect(families.size).toBe(5);
    expect(avatarBlobPath("x")).toMatch(/^M [\d. ]+( C [\d., ]+){8} Z$/);
    expect(avatarInitial(" ann")).toBe("A");
    expect(avatarInitial("调度")).toBe("调");
    expect(avatarInitial("")).toBe("?");
  });

  for (const scheme of ["light", "dark"] as const) {
    it(`${scheme} fills keep white text at 4.5:1`, () => {
      for (const fill of AVATAR_FILLS[scheme]) {
        expect(contrastRatio("#ffffff", fill), fill).toBeGreaterThanOrEqual(4.5);
      }
    });
  }

  it("fills stay visible against every theme's page", () => {
    for (const id of THEME_IDS) {
      const { scheme, ui } = THEMES[id];
      for (const fill of AVATAR_FILLS[scheme]) {
        expect(contrastRatio(fill, ui.bg0), `${id} ${fill}`).toBeGreaterThanOrEqual(2);
        expect(contrastRatio(fill, ui.bg1), `${id} ${fill} on bg1`).toBeGreaterThanOrEqual(2);
      }
    }
  });
});

describe("artifact references", () => {
  it("reads `offdesk draft write` and `offdesk db create` output", () => {
    const refs = extractArtifactRefs(ARTIFACT_MESSAGE);
    expect(refs).toEqual([
      { kind: "draft", key: `draft:${DRAFT_ID.slice(0, 8)}`, ref: DRAFT_ID.slice(0, 8), title: "发布检查报告" },
      { kind: "database", key: `database:${DB_ID.slice(0, 8)}`, ref: DB_ID.slice(0, 8), title: "测试矩阵" },
    ]);
    expect(artifactSubline(refs[0])).toBe("文档");
    expect(artifactSubline(refs[1])).toBe("表格");
  });

  it("reads `offdesk artifact push` output and full ids", () => {
    const refs = extractArtifactRefs(`artifact ${DRAFT_ID} "原型" (presented)`);
    expect(refs).toHaveLength(1);
    expect(refs[0]).toMatchObject({ kind: "draft", ref: DRAFT_ID, title: "原型", key: `draft:${DRAFT_ID.slice(0, 8)}` });
  });

  it("reads `offdesk fetch` output and file links, one card per path", () => {
    const refs = extractArtifactRefs(LINK_MESSAGE);
    expect(refs.map((r) => [r.kind, r.ref, r.title, r.host ?? null, r.sizeLabel ?? null])).toEqual([
      ["file", "/srv/app/out/report.pdf", "report.pdf", null, "2.1 MB"],
      ["file", "/srv/app/out/summary.csv", "summary.csv", "ann-box", null],
    ]);
    expect(artifactSubline(refs[0])).toBe("文件 · 2.1 MB");
    expect(artifactSubline(refs[1])).toBe("文件");
  });

  it("sees through the terminal's hyperlink escapes and merges the same file", () => {
    const osc =
      "\u001b]8;;file://ann-box/srv/out/a%20b.pdf\u001b\\⬇ a b.pdf (12 B)\u001b]8;;\u001b\\  /srv/out/a b.pdf";
    const refs = extractArtifactRefs(osc);
    expect(refs).toHaveLength(1);
    expect(refs[0]).toMatchObject({ kind: "file", ref: "/srv/out/a b.pdf", host: "ann-box", sizeLabel: "12 B", title: "a b.pdf" });
  });

  it("ignores a fetched folder and plain prose", () => {
    expect(extractArtifactRefs("📁 src/  /home/u/src")).toEqual([]);
    expect(extractArtifactRefs("I saved the draft and created a database earlier.")).toEqual([]);
    expect(extractArtifactRefs('artifact notes "x" in the repo')).toEqual([]);
  });

  it("marks table embeds so the thread does not repeat them", () => {
    const refs = extractArtifactRefs("见 ![[db:tasks|看板]]\n\n```database\n" + DB_ID + "\n```");
    expect(refs.map((r) => [r.ref, r.embedded])).toEqual([
      ["tasks", true],
      [DB_ID, true],
    ]);
    const items = buildThreadItems([{ id: "1:0", role: "agent", text: "见 ![[db:tasks]]" }]);
    expect(items[0].kind === "assistant" && items[0].artifacts).toEqual([]);
  });

  it("attaches cards to the message that mentions them", () => {
    const items = buildThreadItems(FIXTURE_MESSAGES);
    const drafted = items.find((i) => i.kind === "assistant" && i.key === "1500:0");
    expect(drafted?.kind === "assistant" && drafted.artifacts.map((a) => a.kind)).toEqual(["draft", "database"]);
    const links = items.find((i) => i.kind === "assistant" && i.key === "1600:0");
    expect(links?.kind === "assistant" && links.artifacts.map((a) => a.kind)).toEqual(["file", "file"]);
    // The earlier report mentions none.
    const report = items.find((i) => i.kind === "assistant" && i.key === "800:0");
    expect(report?.kind === "assistant" && report.artifacts).toEqual([]);
  });

  it("builds the rail's library: newest mention first, deduplicated", () => {
    const refs = threadArtifacts([
      ...FIXTURE_MESSAGES,
      { id: "1700:0", role: "agent", text: `again: saved draft ${DRAFT_ID.slice(0, 8)} [release] "发布检查报告"` },
      { id: "1800:0", role: "user", text: `[Offdesk] 主人：file:///srv/never-shown.txt` },
    ]);
    expect(refs.map((r) => r.ref)).toEqual([
      DRAFT_ID.slice(0, 8),
      "/srv/app/out/report.pdf",
      "/srv/app/out/summary.csv",
      DB_ID.slice(0, 8),
    ]);
    expect(new Set(refs.map((r) => r.key)).size).toBe(refs.length);
    expect(refs.some((r) => r.ref.includes("never-shown"))).toBe(false);
  });

  it("merges mentions of one artifact, keeping the size and the real title", () => {
    const merged = mergeArtifactRefs(
      [{ kind: "file", key: "file:/a", ref: "/a", title: "a", host: null }],
      [{ kind: "file", key: "file:/a", ref: "/a", title: "a", host: "box", sizeLabel: "1 KB" }],
    );
    expect(merged).toEqual([{ kind: "file", key: "file:/a", ref: "/a", title: "a", host: "box", sizeLabel: "1 KB" }]);
  });
});

describe("raw CLI lines behind cards", () => {
  it("removes the lines that became cards and keeps the words around them", () => {
    const text = stripArtifactLines(ARTIFACT_MESSAGE);
    expect(text).not.toContain("saved draft");
    expect(text).not.toContain("database ");
    expect(text).toContain("发布检查报告已经写好了，结论：可以发布。");
    expect(text).toContain("测试矩阵单独放进了一张表：");
    expect(stripArtifactLines(LINK_MESSAGE)).not.toContain("⬇");
    expect(stripArtifactLines(LINK_MESSAGE)).toContain("导出的文件在这里：");
    // The link inside a sentence is prose, not a CLI line.
    expect(stripArtifactLines(LINK_MESSAGE)).toContain("file://ann-box/srv/app/out/summary.csv");
    expect(stripArtifactLines('artifact notes "x" in the repo')).toBe('artifact notes "x" in the repo');
  });

  it("shows no raw line in the thread, only its card", () => {
    const items = buildThreadItems(FIXTURE_MESSAGES);
    for (const key of ["1500:0", "1600:0"]) {
      const item = items.find((i) => i.kind === "assistant" && i.key === key);
      expect(item?.kind === "assistant" && item.text).not.toMatch(/saved draft|database \w{8}|⬇/);
      expect(item?.kind === "assistant" && item.artifacts.length).toBeGreaterThan(0);
    }
    const only = buildThreadItems([{ id: "1:0", role: "agent", text: `saved draft ${DRAFT_ID.slice(0, 8)} [r] "T"` }]);
    expect(only[0]).toMatchObject({ kind: "assistant", text: "" });
  });

  it("strips Codex <oai-mem-citation> XML from assistant replies and list previews while preserving fenced code", () => {
    const withCitation = [
      "<oai-mem-citation>",
      "<citation_entries>MEMORY.md:1-5</citation_entries>",
      "<rollout_ids>abc-123</rollout_ids>",
      "</oai-mem-citation>",
      "",
      "**结论**：Wave 3 已就绪。",
    ].join("\n");

    expect(plainPreview(withCitation)).toBe("结论：Wave 3 已就绪。");
    expect(stripArtifactLines(withCitation)).toBe("**结论**：Wave 3 已就绪。");
    const items = buildThreadItems([
      { id: "10:0", role: "agent", text: withCitation },
    ]);
    expect(items[0]).toMatchObject({
      kind: "assistant",
      text: "**结论**：Wave 3 已就绪。",
    });

    const inCode = "```xml\n<oai-mem-citation><rollout_ids>keep</rollout_ids></oai-mem-citation>\n```";
    expect(stripArtifactLines(inCode)).toContain("<oai-mem-citation>");
  });
});

describe("Chinese step verbs", () => {
  const verb = (title: string) => {
    const step = { kind: "tool" as const, title };
    return stepVerbZh(step, parseSemanticTool(step));
  };
  it("maps the English verbs and leaves unknown tools alone", () => {
    expect(verb("Read: /a/b.ts")).toBe("读了");
    expect(verb("Grep: x")).toBe("搜索");
    expect(verb("Bash: ls")).toBe("运行");
    expect(verb("Edit: /a/b.ts")).toBe("改了");
    expect(verb("Write: /a/b.ts")).toBe("写了");
    expect(verb("WebFetch: https://x.dev")).toBe("查看网页");
    expect(verb("mystery_tool: z")).toBe("mystery tool");
    expect(stepVerbZh({ kind: "thought", title: "" }, parseSemanticTool({ kind: "thought", title: "" }))).toBe("思考");
  });
});

describe("detail rail helpers", () => {
  const item = (patch: Partial<WorkItem> & { id: string }): WorkItem => ({
    number: 1,
    space_id: null,
    bot_id: "a",
    title: "t",
    body: "",
    done_means: "",
    status: "working",
    waiting_on: "",
    close_note: "",
    canceled_by_owner: false,
    created_at: 1,
    updated_at: 1,
    stale: false,
    waited_days: 0,
    ...patch,
  });
  it("keeps this Bot's open items, newest change first", () => {
    const items = openItemsOf(
      [
        item({ id: "1", updated_at: 1 }),
        item({ id: "2", updated_at: 5, status: "review" }),
        item({ id: "3", updated_at: 9, status: "done" }),
        item({ id: "4", updated_at: 7, bot_id: "b" }),
        item({ id: "5", updated_at: 3, status: "needs_you" }),
      ],
      "a",
    );
    expect(items.map((i) => i.id)).toEqual(["2", "5", "1"]);
  });
  it("names the states in words", () => {
    expect(["working", "waiting", "needs_you", "review", "planned"].map((s) => itemStateWord(s as WorkItem["status"]))).toEqual([
      "进行中",
      "等你",
      "等你",
      "待审核",
      "未开始",
    ]);
  });
});


describe("system lines", () => {
  const LONG =
    '[Offdesk] @e2e 交回 #1 待验收：附了 diff 已原地更新草稿《e2e 测试现状》(47b008ca)：spec 文件数 68→72。对照验收标准检查后用 offdesk item accept 1 --note "…" 或 offdesk item reject 1 --note "…"';

  it("keeps one lead clause and drops the CLI hint from the full text", () => {
    const [item] = buildThreadItems([{ id: "1:0", role: "user", text: LONG }]);
    expect(item).toMatchObject({ kind: "system", lead: "@e2e 交回 #1 待验收" });
    expect(item.kind === "system" && item.text).not.toContain("offdesk");
    expect(item.kind === "system" && item.text).toContain("47b008ca");
  });

  it("ends the lead at the first sentence end when there is no colon", () => {
    expect(systemLead("提醒该跑巡查了。别忘了 offdesk run")).toBe("提醒该跑巡查了");
    expect(systemLead("@调度 移交给你 #3：写文档")).toBe("@调度 移交给你 #3");
    expect(stripCliHint("检查后用 offdesk item accept 1")).toBe("检查后");
  });

  it("shows a system line as a preview without the tag or the 「你：」", () => {
    const row = { last_text: "[Offdesk] #1 被退回，需要修改：数字不对", last_role: "user" } as TerminalBot;
    expect(listPreview(row, false)).toBe("#1 被退回，需要修改");
    expect(listPreview({ last_text: "[Offdesk] 主人：好", last_role: "user" } as TerminalBot, false)).toBe("你：好");
    expect(listPreview({ last_text: "好", last_role: "user" } as TerminalBot, false)).toBe("你：好");
  });
});

describe("replaceHandles", () => {
  const bots = [
    { handle: "bot-a1c1", name: "调度" },
    { handle: "e2e", name: "E2E 调研" },
    { handle: "bot-a1c1x", name: "别人" },
  ];
  it("shows a Bot's name where a line has its handle", () => {
    expect(replaceHandles("@bot-a1c1 移交给你 #1", bots)).toBe("@调度 移交给你 #1");
    expect(replaceHandles("@e2e 交回 #1 待验收，抄送 @bot-a1c1", bots)).toBe("@E2E 调研 交回 #1 待验收，抄送 @调度");
    expect(replaceHandles("@BOT-A1C1 好", bots)).toBe("@调度 好");
  });
  it("prefers the longer handle and leaves unknown handles, emails and longer words alone", () => {
    expect(replaceHandles("@bot-a1c1x 你好", bots)).toBe("@别人 你好");
    expect(replaceHandles("@bot-zzzz 你好", bots)).toBe("@bot-zzzz 你好");
    expect(replaceHandles("发给 me@e2e.com", bots)).toBe("发给 me@e2e.com");
    expect(replaceHandles("@e2eX 你好", bots)).toBe("@e2eX 你好");
    expect(replaceHandles("没有 at", bots)).toBe("没有 at");
    expect(replaceHandles("@bot-a1c1 hi", [])).toBe("@bot-a1c1 hi");
  });
});

describe("liveRowActivity", () => {
  const msgs = [
    { id: "1:0", role: "user" as const, text: "你好", at_ms: 1000 },
    { id: "2:0", role: "agent" as const, text: "你好！我是调度", at_ms: 2000 },
  ];
  it("returns the thread's newest agent text only when it beats the hub's last_at", () => {
    expect(liveRowActivity({ last_at: 1000 }, msgs)).toEqual({ id: "2:0", text: "你好！我是调度", atMs: 2000 });
    expect(liveRowActivity({ last_at: null }, msgs)?.atMs).toBe(2000);
    expect(liveRowActivity({ last_at: 2000 }, msgs)).toBeNull();
    expect(liveRowActivity({ last_at: 0 }, [msgs[0]])).toBeNull();
  });
});

describe("matchDeliveredSends", () => {
  const m = (id: string, role: "user" | "agent", text: string, at: number) => ({ id, role, text, at_ms: at });
  const send = (id: string, text: string, atMs: number, afterId?: string) => ({ id, text, atMs, afterId });

  it("retires a send behind an assistant message (index drift regression)", () => {
    const messages = [
      m("a", "user", "[Offdesk] 主人：你好", 1000),
      m("b", "agent", "你好，我是调度", 2000),
      m("c", "user", "[Offdesk] 主人：看一下当前项目是什么情况了", 3000),
    ];
    const r = matchDeliveredSends(messages, [send("p1", "看一下当前项目是什么情况了", 2900, "b")]);
    expect(r).toEqual({ queued: [], delivered: ["p1"] });
  });

  it("matches plain lines and the owner prefix alike", () => {
    const messages = [m("a", "user", "hi", 1000), m("b", "user", "[Offdesk] 主人: ho", 2000)];
    const r = matchDeliveredSends(messages, [send("p1", "hi", 900), send("p2", "ho", 1900)]);
    expect(r.delivered).toEqual(["p1", "p2"]);
  });

  it("two identical sends retire one line each", () => {
    const messages = [m("a", "user", "继续", 1000), m("b", "agent", "好", 1500)];
    const pending = [send("p1", "继续", 900), send("p2", "继续", 1600, "b")];
    const r = matchDeliveredSends(messages, pending);
    expect(r.delivered).toEqual(["p1"]);
    expect(r.queued.map((p) => p.id)).toEqual(["p2"]);
    const both = matchDeliveredSends([...messages, m("c", "user", "继续", 2000)], pending);
    expect(both).toMatchObject({ delivered: ["p1", "p2"], queued: [] });
  });

  it("falls back to time when afterId is not in the window", () => {
    const messages = [m("x", "user", "旧的", 1000), m("y", "user", "新的", 50_000)];
    const r = matchDeliveredSends(messages, [send("p1", "旧的", 40_000, "gone"), send("p2", "新的", 49_000, "gone")]);
    expect(r.delivered).toEqual(["p2"]);
    expect(r.queued.map((p) => p.id)).toEqual(["p1"]);
  });

  it("keeps a send queued until its line exists", () => {
    const r = matchDeliveredSends([m("a", "agent", "你好", 1000)], [send("p1", "你好", 900)]);
    expect(r).toEqual({ queued: [expect.objectContaining({ id: "p1" })], delivered: [] });
  });

  it("retires a send that waited minutes once its exact line is there after afterId", () => {
    const messages = [m("a", "agent", "忙着", 1000), m("b", "user", "[Offdesk] 主人：帮我看下", 400_000)];
    const r = matchDeliveredSends(messages, [send("p1", "帮我看下", 1500, "a")]);
    expect(r.delivered).toEqual(["p1"]);
  });

  it("compares in the hub's flattened one-line shape", () => {
    const messages = [m("a", "user", "[Offdesk] 主人：第一行 第二行", 1000)];
    const r = matchDeliveredSends(messages, [send("p1", "第一行\n第二行", 900)]);
    expect(r.delivered).toEqual(["p1"]);
  });
});

describe("buildAssistantSections", () => {
  const spaces = [
    { id: "s1", name: "建站v3" },
    { id: "s2", name: "建站运营" },
  ];
  it("groups by Space: waiting Spaces first, then latest activity; dispatcher leads", () => {
    const sections = buildAssistantSections(
      [
        bot({ id: "a", name: "A", space_id: "s1", last_at: 100 }),
        bot({ id: "d1", name: "调度", space_id: "s1", is_manager: true, last_at: 50 }),
        bot({ id: "b", name: "B", space_id: "s2", last_at: 900 }),
        bot({ id: "c", name: "C", space_id: null, last_at: 10, open_asks: 1 }),
        bot({ id: "x", name: "X", space_id: "s2", archived_at: 5 }),
      ],
      spaces,
    );
    expect(sections.map((s) => s.name)).toEqual(["Default", "建站运营", "建站v3"]);
    expect(sections[0].waiting).toBe(1);
    expect(sections[2].dispatcher?.id).toBe("d1");
    expect(sections[2].members.map((m) => m.id)).toEqual(["a"]);
    expect(sections[1].members.map((m) => m.id)).toEqual(["b"]);
  });
  it("keeps an empty section for the Space it was asked to always show, last", () => {
    const sections = buildAssistantSections([bot({ id: "a", name: "A", space_id: "s1", last_at: 5 })], spaces, "s2");
    expect(sections.map((x) => x.spaceId)).toEqual(["s1", "s2"]);
    expect(sections[1].dispatcher).toBeNull();
    expect(sections[1].members).toEqual([]);
  });
  it("is empty without Bots and names unknown Spaces neutrally", () => {
    expect(buildAssistantSections([], spaces)).toEqual([]);
    expect(buildAssistantSections([bot({ id: "z", name: "Z", space_id: "gone" })], spaces)[0].name).toBe("未命名 Space");
  });
});

describe("composerBlock", () => {
  it("allows sending to an online Bot or a not-yet-started dispatcher when a machine is online", () => {
    expect(composerBlock(null, true)).toBeNull();
    expect(composerBlock(bot({ id: "d", name: "调度", reachable: true, machine_online: true }), true)).toBeNull();
  });

  it("blocks with the right reason when no machine is online, machine is disconnected, or terminal is offline", () => {
    expect(composerBlock(null, false)).toBe("没有在线的电脑，暂时没法启动调度。");
    expect(composerBlock(bot({ id: "d", name: "调度", machine_online: false, reachable: false }), true)).toBe(
      "这台电脑断线了，消息暂时发不出去。",
    );
    expect(composerBlock(bot({ id: "d", name: "调度", machine_online: true, reachable: false }), true)).toBe(
      "它的终端已经离线，消息发不出去。",
    );
    expect(
      composerBlock(bot({ id: "d", name: "调度", machine_online: true, reachable: false, sleep_state: "wake_failed" }), true),
    ).toBe("自动唤醒失败，点击重试唤醒或查看终端。");
  });

  it("never blocks hibernated or waking Bots when their machine is online, but still blocks when machine is offline", () => {
    expect(
      composerBlock(bot({ id: "d", name: "调度", machine_online: true, reachable: false, sleep_state: "hibernated" }), true),
    ).toBeNull();
    expect(
      composerBlock(bot({ id: "d", name: "调度", machine_online: true, reachable: false, sleep_state: "hibernating" }), true),
    ).toBeNull();
    expect(
      composerBlock(bot({ id: "d", name: "调度", machine_online: true, reachable: false, sleep_state: "waking" }), true),
    ).toBeNull();
    expect(
      composerBlock(bot({ id: "d", name: "调度", machine_online: false, reachable: false, sleep_state: "hibernated" }), true),
    ).toBe("这台电脑断线了，消息暂时发不出去。");
  });
});

describe("composerPlaceholder / transcriptFetchMode / rowMark", () => {
  it("hints auto-wake in the placeholder only when hibernated", () => {
    expect(composerPlaceholder("调度", "hibernated")).toBe("给 调度 发消息（将自动唤醒）…");
    expect(composerPlaceholder("调度", "waking")).toBe("跟 调度 说…");
    expect(composerPlaceholder("调度", "active")).toBe("跟 调度 说…");
    expect(composerPlaceholder("调度", undefined)).toBe("跟 调度 说…");
  });

  it("fetches transcript once when hibernated/wake_failed, polls when waking/active, and skips when disconnected/offline", () => {
    expect(transcriptFetchMode(null)).toBe("none");
    expect(transcriptFetchMode(bot({ id: "b", name: "ann", machine_online: false, sleep_state: "hibernated" }))).toBe("none");
    expect(transcriptFetchMode(bot({ id: "b", name: "ann", machine_online: true, reachable: false, sleep_state: "hibernated" }))).toBe("once");
    expect(transcriptFetchMode(bot({ id: "b", name: "ann", machine_online: true, reachable: false, sleep_state: "wake_failed" }))).toBe("once");
    expect(transcriptFetchMode(bot({ id: "b", name: "ann", machine_online: true, reachable: false, sleep_state: "waking" }))).toBe("poll");
    expect(transcriptFetchMode(bot({ id: "b", name: "ann", machine_online: true, reachable: true, sleep_state: "active" }))).toBe("poll");
    expect(transcriptFetchMode(bot({ id: "b", name: "ann", machine_online: true, reachable: false, sleep_state: "active" }))).toBe("none");
  });

  it("shows working dots in the list row while waking", () => {
    expect(rowMark("waking", false)).toBe("working");
    expect(rowMark("hibernated", false)).toBe("none");
    expect(rowMark("hibernated", true)).toBe("unread");
  });
});

describe("dispatcherMenuState", () => {
  it("stays enabled with no meta when dispatcher can receive messages", () => {
    expect(dispatcherMenuState(null, { onActiveDispatcher: true, hasMachine: true })).toEqual({
      disabled: false,
      meta: null,
      reason: null,
    });
    expect(
      dispatcherMenuState(bot({ id: "d", name: "调度", reachable: true, machine_online: true }), {
        onActiveDispatcher: true,
        hasMachine: true,
      }),
    ).toEqual({ disabled: false, meta: null, reason: null });
  });

  it("disables 「找调度」 with a status tag when already viewing a blocked dispatcher", () => {
    expect(
      dispatcherMenuState(bot({ id: "d", name: "调度", reachable: false, machine_online: true }), {
        onActiveDispatcher: true,
        hasMachine: true,
      }),
    ).toEqual({
      disabled: true,
      meta: "离线",
      reason: "它的终端已经离线，消息发不出去。",
    });
    expect(
      dispatcherMenuState(bot({ id: "d", name: "调度", reachable: false, machine_online: false }), {
        onActiveDispatcher: true,
        hasMachine: true,
      }),
    ).toEqual({
      disabled: true,
      meta: "断线",
      reason: "这台电脑断线了，消息暂时发不出去。",
    });
    expect(dispatcherMenuState(null, { onActiveDispatcher: true, hasMachine: false })).toEqual({
      disabled: true,
      meta: "无电脑",
      reason: "没有在线的电脑，暂时没法启动调度。",
    });
  });

  it("keeps 「找调度」 enabled (with status tag) when viewing another Bot so the owner can jump back", () => {
    expect(
      dispatcherMenuState(bot({ id: "d", name: "调度", reachable: false, machine_online: true }), {
        onActiveDispatcher: false,
        hasMachine: true,
      }),
    ).toEqual({
      disabled: false,
      meta: "离线",
      reason: "它的终端已经离线，消息发不出去。",
    });
  });

  it("keeps 「找调度」 enabled with 休眠/唤醒中 meta when dispatcher is hibernated or waking", () => {
    expect(
      dispatcherMenuState(bot({ id: "d", name: "调度", reachable: false, machine_online: true, sleep_state: "hibernated" }), {
        onActiveDispatcher: true,
        hasMachine: true,
      }),
    ).toEqual({ disabled: false, meta: "休眠", reason: null });
    expect(
      dispatcherMenuState(bot({ id: "d", name: "调度", reachable: false, machine_online: true, sleep_state: "waking" }), {
        onActiveDispatcher: true,
        hasMachine: true,
      }),
    ).toEqual({ disabled: false, meta: "唤醒中", reason: null });
    expect(
      dispatcherMenuState(bot({ id: "d", name: "调度", reachable: false, machine_online: true, sleep_state: "wake_failed" }), {
        onActiveDispatcher: true,
        hasMachine: true,
      }),
    ).toEqual({
      disabled: true,
      meta: "唤醒失败",
      reason: "自动唤醒失败，点击重试唤醒或查看终端。",
    });
  });
});
