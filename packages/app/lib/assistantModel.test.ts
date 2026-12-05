import { describe, expect, it } from "vitest";

import {
  AVATAR_FILLS,
  avatarBlobPath,
  avatarFill,
  avatarInitial,
  buildAssistantRows,
  buildThreadItems,
  deliveredOwnerTexts,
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
    expect(stripOwnerPrefix("[Offdesk] 主人: ascii colon")).toBe("ascii colon");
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

  it("folds consecutive tool calls into one item and splits at assistant text", () => {
    const items = buildThreadItems([
      { id: "1:0", role: "agent", text: "on it" },
      { id: "2:0", role: "tool", text: "Read: /a/b.ts" },
      { id: "3:0", role: "tool", text: "Bash: ls" },
      { id: "4:0", role: "agent", text: "done" },
      { id: "5:0", role: "tool", text: "Bash: pwd" },
    ]);
    expect(items.map((i) => i.kind)).toEqual(["assistant", "fold", "assistant", "fold"]);
    const first = items[1];
    expect(first.kind === "fold" && first.summary).toBe("做了 2 步");
    expect(first.kind === "fold" && first.steps).toHaveLength(2);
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
      "assistant",
      "fold",
      "assistant",
      "system",
      "fold",
      "time",
      "owner",
      "assistant",
      "fold",
      "assistant",
      "assistant",
    ]);
    const fold = items[2];
    expect(fold.kind === "fold" && fold.steps).toHaveLength(5);
    expect(fold.kind === "fold" && fold.summary).toBe("做了 5 步");
    const report = items[3];
    expect(report.kind === "assistant" && report.text).toContain("## 本周发布检查：结论");
    const system = items[4];
    expect(system).toMatchObject({ kind: "system", icon: "handoff" });
    const edits = items[5];
    expect(edits.kind === "fold" && edits.summary).toBe("改了 1 个文件");
    const owner = items[7];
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
      "在做",
      "等你",
      "等你",
      "待验收",
      "待开始",
    ]);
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
