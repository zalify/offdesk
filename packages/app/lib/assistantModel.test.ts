import { describe, expect, it } from "vitest";

import {
  AVATAR_FILLS,
  avatarBlobPath,
  avatarFill,
  avatarInitial,
  buildAssistantRows,
  buildThreadItems,
  deliveredOwnerTexts,
  foldSummary,
  listPreview,
  listTimeLabel,
  plainPreview,
  rowMark,
  stripOwnerPrefix,
  threadTimeLabel,
  DISPATCHER_EMPTY_PREVIEW,
} from "./assistantModel";
import { FIXTURE_MESSAGES } from "./assistantFixture";
import { THEME_IDS, THEMES, contrastRatio } from "./themes";
import type { TerminalBot } from "./terminalBotsApi";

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
