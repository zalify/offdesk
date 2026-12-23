import { describe, expect, test } from "vitest";
import type { TodoInfo } from "@offdesk/shared";

import {
  computeLocalTodoCounts,
  displayTodoTitle,
  filterTodos,
  formatDueLabel,
  formatTodoForTerminal,
  isValidDateKey,
  localTodayKey,
  offsetLocalDateKey,
  parseQuickTodoInput,
  priorityLabel,
  sortTodos,
} from "./todoHelpers";

function makeTodo(overrides: Partial<TodoInfo> = {}): TodoInfo {
  return {
    id: "t1",
    user_id: "u1",
    title: "Test todo",
    notes: "",
    status: "open",
    priority: 0,
    due_date: null,
    tags: [],
    inline_tags: [],
    project_group: "~",
    space_id: null,
    draft_id: null,
    source_terminal_id: null,
    completed_at: null,
    created_at: 1000,
    updated_at: 1000,
    ...overrides,
  };
}

describe("date & priority helpers", () => {
  const fixedNow = new Date(2026, 4, 15, 12, 0, 0).getTime(); // 2026-05-15

  test("localTodayKey, offsetLocalDateKey, and isValidDateKey", () => {
    expect(localTodayKey(fixedNow)).toBe("2026-05-15");
    expect(offsetLocalDateKey(1, fixedNow)).toBe("2026-05-16");
    expect(offsetLocalDateKey(-2, fixedNow)).toBe("2026-05-13");
    expect(isValidDateKey("2026-05-15")).toBe(true);
    expect(isValidDateKey("2026-02-29")).toBe(false);
    expect(isValidDateKey("2024-02-29")).toBe(true);
    expect(isValidDateKey("2026-13-01")).toBe(false);
  });

  test("formatDueLabel highlights overdue, today, tomorrow, and future dates", () => {
    expect(formatDueLabel(null, "2026-05-15")).toBeNull();
    expect(formatDueLabel("2026-05-15", "2026-05-15")).toEqual({ text: "Today", tone: "today" });
    expect(formatDueLabel("2026-05-14", "2026-05-15")).toEqual({ text: "Overdue 1d", tone: "overdue" });
    expect(formatDueLabel("2026-05-12", "2026-05-15")).toEqual({ text: "Overdue 3d", tone: "overdue" });
    expect(formatDueLabel("2026-05-16", "2026-05-15")).toEqual({ text: "Tomorrow", tone: "upcoming" });
    expect(formatDueLabel("2026-06-04", "2026-05-15")).toEqual({ text: "Jun 4", tone: "upcoming" });
  });

  test("priorityLabel maps 3->P1, 2->P2, 1->P3, 0->null", () => {
    expect(priorityLabel(3)).toBe("P1");
    expect(priorityLabel(2)).toBe("P2");
    expect(priorityLabel(1)).toBe("P3");
    expect(priorityLabel(0)).toBeNull();
  });
});

describe("parseQuickTodoInput", () => {
  const fixedNow = new Date(2026, 4, 15, 12, 0, 0).getTime(); // 2026-05-15

  test("parses @today, #tag/subtag, and !1 priority", () => {
    expect(parseQuickTodoInput("Fix OAuth refresh #work/auth @today !1", fixedNow)).toEqual({
      title: "Fix OAuth refresh",
      due_date: "2026-05-15",
      priority: 3,
      tags: ["work/auth"],
    });
  });

  test("parses @tmr, @+3d, @+2w, @YYYY-MM-DD, and !2/!3", () => {
    expect(parseQuickTodoInput("Call Alice @tmr !2", fixedNow)).toEqual({
      title: "Call Alice",
      due_date: "2026-05-16",
      priority: 2,
      tags: [],
    });
    expect(parseQuickTodoInput("Follow up @+3d !3 #cafe", fixedNow)).toEqual({
      title: "Follow up",
      due_date: "2026-05-18",
      priority: 1,
      tags: ["cafe"],
    });
    expect(parseQuickTodoInput("Quarterly review @+2w", fixedNow).due_date).toBe("2026-05-29");
    expect(parseQuickTodoInput("Ship v1 @2026-06-01", fixedNow).due_date).toBe("2026-06-01");
  });

  test("does not strip hex colors like #1a2b3c as tags", () => {
    const parsed = parseQuickTodoInput("Fix border color #1a2b3c #ui", fixedNow);
    expect(parsed.title).toBe("Fix border color #1a2b3c");
    expect(parsed.tags).toEqual(["ui"]);
  });
});

describe("filterTodos, sortTodos, computeLocalTodoCounts", () => {
  const today = "2026-05-15";
  const doneTodayMs = new Date(2026, 4, 15, 9, 30, 0).getTime();
  const doneEarlierMs = new Date(2026, 4, 10, 9, 30, 0).getTime();

  const items: TodoInfo[] = [
    makeTodo({ id: "inbox", title: "Untriaged idea", due_date: null, created_at: 200 }),
    makeTodo({ id: "overdue", title: "Overdue bug", due_date: "2026-05-13", priority: 2, tags: ["work/bugs"], created_at: 100 }),
    makeTodo({ id: "today-hi", title: "Today urgent", due_date: today, priority: 3, tags: ["work"], created_at: 300 }),
    makeTodo({ id: "today-lo", title: "Today normal", due_date: today, priority: 0, created_at: 400 }),
    makeTodo({ id: "upcoming", title: "Next week task", due_date: "2026-05-20", priority: 1, created_at: 500 }),
    makeTodo({ id: "done-today", title: "Finished today", status: "done", completed_at: doneTodayMs, updated_at: doneTodayMs }),
    makeTodo({ id: "done-old", title: "Finished earlier", status: "done", completed_at: doneEarlierMs, updated_at: doneEarlierMs }),
  ];

  test("smart views filter & sort cleanly", () => {
    expect(filterTodos(items, { view: "inbox", today, tag: null }).map((t) => t.id)).toEqual(["inbox"]);
    // Overdue first, then today by priority DESC.
    expect(filterTodos(items, { view: "today", today, tag: null }).map((t) => t.id)).toEqual([
      "overdue",
      "today-hi",
      "today-lo",
    ]);
    expect(filterTodos(items, { view: "upcoming", today, tag: null }).map((t) => t.id)).toEqual(["upcoming"]);
    expect(filterTodos(items, { view: "done", today, tag: null }).map((t) => t.id)).toEqual(["done-today", "done-old"]);
    expect(sortTodos(items.filter((i) => i.status === "open"), "open", today).map((t) => t.id)).toEqual([
      "overdue",
      "today-hi",
      "today-lo",
      "upcoming",
      "inbox",
    ]);
  });

  test("a canceled todo is in no open view, nor counted as done", () => {
    const canceled = makeTodo({ id: "canceled", title: "Dropped", due_date: "2026-05-13", status: "canceled" });
    for (const view of ["inbox", "today", "upcoming", "open", "done"] as const) {
      expect(filterTodos([canceled], { view, today, tag: null })).toEqual([]);
    }
    expect(computeLocalTodoCounts([...items, canceled], today)).toEqual(computeLocalTodoCounts(items, today));
  });

  test("multi-token query & hierarchical #tag filter", () => {
    expect(filterTodos(items, { view: "open", today, tag: "work" }).map((t) => t.id)).toEqual([
      "overdue",
      "today-hi",
    ]);
    expect(filterTodos(items, { view: "open", today, tag: null, query: "#work bug" }).map((t) => t.id)).toEqual([
      "overdue",
    ]);
  });

  test("computeLocalTodoCounts computes all counters accurately", () => {
    expect(computeLocalTodoCounts(items, today)).toEqual({
      inbox: 1,
      today: 3,
      overdue: 1,
      upcoming: 1,
      open: 5,
      done_today: 1,
    });
  });

  test("formatTodoForTerminal formats title, notes, and metadata", () => {
    const out = formatTodoForTerminal(
      makeTodo({ title: "Fix CI", notes: "Check shard 2", priority: 3, due_date: today, tags: ["ci"] }),
    );
    expect(out).toBe(`Fix CI\n\nCheck shard 2\n\nP1 due:${today} #ci`);
  });
});

describe("displayTodoTitle", () => {
  const shown = (title: string, tags: string[]) => displayTodoTitle(makeTodo({ title, tags }));

  test("drops an inline tag at the end or in the middle that the todo also carries", () => {
    expect(shown("回复 Redmond 的 3 个 Tech Pack 链接 #嘉顺", ["嘉顺"])).toBe("回复 Redmond 的 3 个 Tech Pack 链接");
    expect(shown("Reply to #Acme about samples", ["acme"])).toBe("Reply to about samples");
  });

  test("matches subtags as a whole path", () => {
    expect(shown("Ship #work/release today", ["Work/Release"])).toBe("Ship today");
    expect(shown("Ship #work/release today", ["work"])).toBe("Ship #work/release today");
  });

  test("keeps tags the todo does not carry, and hex colors", () => {
    expect(shown("Check #later  notes", ["other"])).toBe("Check #later  notes");
    // A color stays: #fff is not one of the tags, and #09f never counts as a tag.
    expect(shown("Paint it #fff #09f #ui", ["09f", "ui"])).toBe("Paint it #fff #09f");
  });

  test("falls back to the stored title when only tags are left", () => {
    expect(shown("#嘉顺", ["嘉顺"])).toBe("#嘉顺");
  });
});
