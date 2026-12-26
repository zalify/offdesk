import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import type { CloudTaskItem, LocalAgentTaskRecord } from "@offdesk/shared";
import { MOCK_CLOUD_TASK_LISTS, MOCK_CLOUD_TASKS } from "../lib/cloudMockData";
import { I18nProvider } from "../lib/i18n";
import {
  CloudMultiListView,
  LoggedOutCloudCard,
  NoHubDegradedView,
  countTasksByList,
  countTasksByStatusTab,
  filterCloudTasks,
  formatRecurrenceLabel,
  formatTaskDueDateLabel,
  groupTasksByList,
  isMineTask,
  isPromotableLocalTask,
  mergeLocalTasksWithCloudTasks,
  normalizeRecurrenceSelectValue,
  classifyTaskDueDateBucket,
  toDateInputValue,
} from "./CloudMultiListView.web";
import { LiveCanvasStage } from "./LiveCanvasStage.web";
import { TaskDocStage } from "./TaskDocStage.web";
import { splitMarkdownWithCloudCanvases } from "./CloudCanvasEmbed.web";

describe("CloudMultiListView pure helpers", () => {
  it("identifies promotable local ODK-* tasks accurately", () => {
    const localOdk: CloudTaskItem = {
      id: "t1",
      ref: "ODK-18",
      listKey: "ODK",
      title: "Local benchmark",
      status: "in-progress",
      isLocalOnly: true,
    };
    const implicitOdk: CloudTaskItem = {
      id: "t2",
      ref: "ODK-42",
      listKey: "ODK",
      title: "Local script",
      status: "not-started",
    };
    const teamTask: CloudTaskItem = {
      id: "t3",
      ref: "OFF-162",
      listKey: "OFF",
      title: "Cloud ref promotion",
      status: "in-progress",
    };

    expect(isPromotableLocalTask(localOdk)).toBe(true);
    expect(isPromotableLocalTask(implicitOdk)).toBe(true);
    expect(isPromotableLocalTask(teamTask)).toBe(false);
    // An agent's own task, on Cloud
    expect(isPromotableLocalTask({ ...implicitOdk, isLocalOnly: false })).toBe(false);
  });

  it("filters tasks by listKey, statusTab, and search query", () => {
    const offAll = filterCloudTasks(MOCK_CLOUD_TASKS, {
      listId: "list-off-team",
      lists: MOCK_CLOUD_TASK_LISTS,
      statusTab: "all",
    });
    expect(offAll.length).toBeGreaterThan(0);
    expect(offAll.every((t) => t.listKey === "OFF")).toBe(true);

    const inProgress = filterCloudTasks(MOCK_CLOUD_TASKS, {
      listId: "ALL",
      statusTab: "in-progress",
    });
    expect(inProgress.length).toBeGreaterThan(0);
    expect(inProgress.every((t) => t.status === "in-progress")).toBe(true);

    const inReview = filterCloudTasks(MOCK_CLOUD_TASKS, {
      listId: "ALL",
      statusTab: "in-review",
    });
    expect(inReview.length).toBeGreaterThan(0);
    expect(inReview.every((t) => t.status === "in-review")).toBe(true);

    const queryMatches = filterCloudTasks(MOCK_CLOUD_TASKS, {
      listId: "ALL",
      statusTab: "all",
      query: "OFF-162",
    });
    expect(queryMatches.map((t) => t.ref)).toEqual(["OFF-162"]);
  });

  it("computes Mine tasks excluding done items and matching optional agent names", () => {
    const mineDefault = filterCloudTasks(MOCK_CLOUD_TASKS, { statusTab: "mine" });
    expect(mineDefault.length).toBeGreaterThan(0);
    expect(mineDefault.every((t) => t.status !== "done")).toBe(true);

    const codexTask = MOCK_CLOUD_TASKS.find((t) => t.ref === "OFF-162")!;
    const doneTask = MOCK_CLOUD_TASKS.find((t) => t.status === "done")!;
    expect(isMineTask(codexTask, ["Codex"])).toBe(true);
    expect(isMineTask(codexTask, ["Claude Code"])).toBe(false);
    expect(isMineTask(doneTask)).toBe(false);
  });

  it("a canceled task is in no open bucket or count, however late it is", () => {
    const task: CloudTaskItem = {
      id: "c1",
      ref: "ACM-1",
      listKey: "ACM",
      title: "Old idea",
      status: "canceled",
      dueDate: "2020-01-01",
      agentName: "Codex",
    };
    expect(classifyTaskDueDateBucket(task)).toBe("canceled");
    expect(isMineTask(task)).toBe(false);
    expect(countTasksByList([task], [], true).ALL).toBe(0);
    expect(groupTasksByList([task], [])[0].list.openCount).toBe(0);
  });

  it("groups tasks in list definition order and handles unknown Cloud lists", () => {
    const extraTask: CloudTaskItem = {
      id: "task-ops-7",
      ref: "OPS-7",
      listKey: "OPS",
      teamId: "list-ops-team",
      title: "Rotate relay TLS certs",
      status: "in-progress",
    };

    const grouped = groupTasksByList(
      [...MOCK_CLOUD_TASKS, extraTask],
      MOCK_CLOUD_TASK_LISTS,
    );

    expect(grouped.map((g) => g.list.key)).toEqual(["ODK", "OFF", "ZAL", "MKT", "OPS"]);
    expect(grouped.find((g) => g.list.key === "OPS")?.tasks.map((t) => t.ref)).toEqual(["OPS-7"]);

    const onlyOff = groupTasksByList(
      MOCK_CLOUD_TASKS.filter((t) => t.listKey === "OFF"),
      MOCK_CLOUD_TASK_LISTS,
      false,
    );
    expect(onlyOff.map((g) => g.list.key)).toEqual(["OFF"]);

    const withEmpty = groupTasksByList(
      MOCK_CLOUD_TASKS.filter((t) => t.listKey === "OFF"),
      MOCK_CLOUD_TASK_LISTS,
      true,
    );
    expect(withEmpty.map((g) => g.list.key)).toEqual(["ODK", "OFF", "ZAL", "MKT"]);
    expect(withEmpty.find((g) => g.list.key === "ZAL")?.tasks).toEqual([]);
  });

  it("counts tasks per list and per status tab", () => {
    const listCounts = countTasksByList(MOCK_CLOUD_TASKS, MOCK_CLOUD_TASK_LISTS, false);
    expect(listCounts.ALL).toBe(MOCK_CLOUD_TASKS.length);
    expect(MOCK_CLOUD_TASK_LISTS.reduce((sum, list) => sum + listCounts[list.id], 0)).toBe(
      MOCK_CLOUD_TASKS.length,
    );

    const openCounts = countTasksByList(MOCK_CLOUD_TASKS, MOCK_CLOUD_TASK_LISTS, true);
    expect(openCounts.ALL).toBe(MOCK_CLOUD_TASKS.filter((t) => t.status !== "done").length);

    const tabCounts = countTasksByStatusTab(MOCK_CLOUD_TASKS);
    expect(tabCounts.all).toBe(MOCK_CLOUD_TASKS.length);
    expect(tabCounts["in-progress"]).toBe(
      MOCK_CLOUD_TASKS.filter((t) => t.status === "in-progress").length,
    );
    expect(tabCounts["in-review"]).toBe(
      MOCK_CLOUD_TASKS.filter((t) => t.status === "in-review").length,
    );
  });

  it("merges localTaskRefStore records with Cloud tasks without duplicating existing refs", () => {
    const localRecords: LocalAgentTaskRecord[] = [
      {
        id: "sess-18",
        ref: "ODK-18",
        title: "Verify offline SQLite sync",
        cwd: "/Users/dev/offdesk",
        machineId: "mac-studio-m3",
        agentKind: "Claude Code",
        status: "in-progress",
        createdAt: 1000,
        updatedAt: 2000,
      },
      {
        id: "sess-dup",
        ref: "ODK-1",
        title: "Duplicate existing ODK-1",
        cwd: "/Users/dev/offdesk",
        machineId: "mac-studio-m3",
        agentKind: "Claude Code",
        status: "in-progress",
        createdAt: 1000,
        updatedAt: 2000,
      },
      {
        id: "sess-promoted",
        ref: "ODK-19",
        title: "Promoted to ZAL-409",
        cwd: "/Users/dev/zalify",
        machineId: "linux-dev-01",
        agentKind: "Codex",
        status: "in-review",
        createdAt: 1000,
        updatedAt: 3000,
        cloudBinding: {
          listKey: "ZAL",
          cloudRef: "ZAL-409",
          taskId: "task-zal-409",
        },
      },
    ];

    const merged = mergeLocalTasksWithCloudTasks(localRecords, MOCK_CLOUD_TASKS);
    expect(merged.some((t) => t.ref === "ODK-18" && t.isLocalOnly)).toBe(true);
    expect(merged.some((t) => t.ref === "ZAL-409" && t.listKey === "ZAL" && !t.isLocalOnly)).toBe(
      true,
    );
    expect(merged.filter((t) => t.ref === "ODK-1")).toHaveLength(1);
  });
});

describe("OFF-167 stage & degraded view SSR smoke tests", () => {
  const wrapEn = (node: React.ReactElement) =>
    renderToStaticMarkup(
      createElement(I18nProvider, { initialPreference: "en-US", children: node }),
    );

  it("renders CloudMultiListView (D5) with ALL view and per-list filtering without status tabs or inline row clutter", () => {
    const html = wrapEn(createElement(CloudMultiListView));
    expect(html).toContain('data-testid="cloud-multi-list-view"');
    expect(html).toContain('data-testid="task-row-ODK-1"');
    expect(html).toContain('data-testid="task-row-OFF-159"');
    expect(html).not.toContain('data-testid="status-tab-in-progress"');
    expect(html).not.toContain('data-testid="move-to-cloud-ODK-1"');
    expect(html).not.toContain('data-testid="chat-action-ODK-1"');

    const personalHtml = wrapEn(
      createElement(CloudMultiListView, { initialListId: "list-odk-personal" }),
    );
    expect(personalHtml).toContain('data-testid="task-row-ODK-1"');
    expect(personalHtml).not.toContain('data-testid="task-row-OFF-159"');
  });

  it("folds canceled tasks away in the last group", () => {
    const task = (ref: string, status: CloudTaskItem["status"]): CloudTaskItem => ({
      id: ref,
      ref,
      listKey: "ACM",
      title: ref,
      status,
    });
    const html = wrapEn(
      createElement(CloudMultiListView, {
        lists: [],
        tasks: [task("ACM-1", "canceled"), task("ACM-2", "done"), task("ACM-3", "not-started")],
      }),
    );
    expect(html).toContain('data-testid="task-row-ACM-3"');
    expect(html).not.toContain('data-testid="task-row-ACM-1"');
    expect(html.indexOf("task-group-toggle-canceled")).toBeGreaterThan(
      html.indexOf("task-group-toggle-done"),
    );
  });

  it("renders NoHubDegradedView (D6) and LoggedOutCloudCard (D7)", () => {
    const d6Html = wrapEn(createElement(NoHubDegradedView));
    expect(d6Html).toContain('data-testid="no-hub-degraded-view"');
    expect(d6Html).toContain("mac-studio-m3");
    expect(d6Html).toContain("Enable local node");
    expect(d6Html).toContain("482 917");

    const d7Html = wrapEn(createElement(LoggedOutCloudCard));
    expect(d7Html).toContain('data-testid="logged-out-cloud-card"');
    expect(d7Html).toContain("Sign in to Offdesk Cloud");
    expect(d7Html).toContain("Connect self-hosted server");
    expect(d7Html).toContain("Local Agents, Files, and Terminal");
  });

  it("renders LiveCanvasStage (D1) and TaskDocStage (D2)", () => {
    const canvasHtml = wrapEn(
      createElement(LiveCanvasStage, {
        version: "v9",
        srcDoc: "<html><body><h1>Preview</h1></body></html>",
      }),
    );
    expect(canvasHtml).toContain('data-testid="live-canvas-stage"');
    expect(canvasHtml).toContain("v9");
    expect(canvasHtml).toContain("75%");
    expect(canvasHtml).toContain("100%");
    expect(canvasHtml).toContain("125%");
    expect(canvasHtml).toContain('sandbox="allow-scripts"');
    expect(canvasHtml).toContain('data-testid="canvas-note-strip"');

    const docHtml = wrapEn(createElement(TaskDocStage));
    expect(docHtml).toContain('data-testid="task-doc-stage"');
    expect(docHtml).toContain("OFF-159");
    expect(docHtml).toContain('data-tone="run"');
    expect(docHtml).toContain("Acceptance Checklist");
    expect(docHtml).toContain("Comments");
  });

  it("normalizes Cloud ISO timestamps to YYYY-MM-DD for HTML date inputs", () => {
    expect(toDateInputValue(null)).toBe("");
    expect(toDateInputValue("2026-11-10")).toBe("2026-11-10");
    expect(toDateInputValue("2026-11-10T00:00:00.000Z", false)).toBe(
      "2026-11-10",
    );
    expect(toDateInputValue("2026-11-10T00:00:00Z", false)).toBe("2026-11-10");
  });

  it("maps Cloud-anchored and custom RRULE recurrence strings accurately", () => {
    expect(normalizeRecurrenceSelectValue(null)).toBe("none");
    expect(normalizeRecurrenceSelectValue("FREQ=DAILY")).toBe("FREQ=DAILY");
    expect(normalizeRecurrenceSelectValue("FREQ=WEEKLY;BYDAY=TU")).toBe(
      "FREQ=WEEKLY",
    );
    expect(normalizeRecurrenceSelectValue("FREQ=MONTHLY;BYMONTHDAY=10")).toBe(
      "FREQ=MONTHLY",
    );
    expect(
      normalizeRecurrenceSelectValue("FREQ=YEARLY;BYMONTH=11;BYMONTHDAY=10"),
    ).toBe("FREQ=YEARLY");
    expect(
      normalizeRecurrenceSelectValue("FREQ=WEEKLY;BYDAY=FR,MO,TH,TU,WE"),
    ).toBe("FREQ=WEEKLY;BYDAY=MO,TU,WE,TH,FR");
    expect(
      normalizeRecurrenceSelectValue("FREQ=MONTHLY;INTERVAL=3;BYMONTHDAY=1"),
    ).toBe("FREQ=MONTHLY;INTERVAL=3;BYMONTHDAY=1");

    expect(formatRecurrenceLabel("FREQ=WEEKLY;BYDAY=TU", true)).toBe(
      "每周 (周二)",
    );
    expect(formatRecurrenceLabel("FREQ=MONTHLY;BYMONTHDAY=10", true)).toBe(
      "每月 (10日)",
    );
    expect(
      formatRecurrenceLabel("FREQ=MONTHLY;INTERVAL=3;BYMONTHDAY=1", true),
    ).toBe("每 3 个月 (1日)");
    expect(formatRecurrenceLabel("FREQ=YEARLY;BYMONTH=11;BYMONTHDAY=10", false)).toBe(
      "Yearly (11/10)",
    );
  });

  it("splits embedded Offdesk Cloud wireframe canvas lines out of task description markdown", () => {
    const md = [
      "Intro paragraph.",
      "",
      "![GRO-61 · Mero AI Data-Loop Homepage Wireframe](/api/canvases/c6288d7f-361b-426a-8cd8-2a07e8f97a27)",
      "",
      "Closing notes.",
    ].join("\n");
    expect(splitMarkdownWithCloudCanvases(md)).toEqual([
      { kind: "markdown", content: "Intro paragraph." },
      {
        kind: "canvas",
        id: "c6288d7f-361b-426a-8cd8-2a07e8f97a27",
        title: "GRO-61 · Mero AI Data-Loop Homepage Wireframe",
      },
      { kind: "markdown", content: "Closing notes." },
    ]);
  });
});

describe("formatTaskDueDateLabel", () => {
  const now = new Date(2026, 11, 26, 10, 0);
  const label = (raw: string, weekday: boolean, dueHasTime = false) =>
    formatTaskDueDateLabel(raw, { isZh: true, weekday, dueHasTime, now })?.label;

  it("says a day of the coming week by its name when asked", () => {
    expect(label("2026-12-28", true)).toBe("周一");
    expect(label("2026-12-28T17:30", true, true)).toBe("周一 17:30");
    expect(label("2026-12-28", false)).toBe("12月28日");
    expect(label("2026-12-27", true)).toBe("明天");
    // A week on, the name would mean another day
    expect(label("2027-01-02", true)).toBe("2027/1/2");
  });
});
