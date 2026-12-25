// @ts-ignore Vitest runs this in Node; the app tsconfig omits Node types.
import fs from "node:fs";
// @ts-ignore Vitest runs this in Node; the app tsconfig omits Node types.
import path from "node:path";
// @ts-ignore Vitest runs this in Node; the app tsconfig omits Node types.
import { fileURLToPath } from "node:url";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import type { LocalAgentTaskRecord } from "@offdesk/shared";
import { I18nProvider } from "@/lib/i18n";
import type { BotGroupSummary } from "@/lib/botGroupsApi";
import type { ThreadLiveActivity } from "@/lib/threadLiveActivity";
import type { PrecisionAgentMember } from "./PrecisionDesktopShell.web";
import { PrecisionSidebarInbox } from "./PrecisionSidebarInbox.web";
import { PrecisionSidebar } from "./PrecisionSidebar.web";

const NOW = 1_735_000_000_000;

function makeThread(
  overrides: Partial<LocalAgentTaskRecord> &
    Pick<LocalAgentTaskRecord, "id" | "ref">,
): LocalAgentTaskRecord {
  return {
    title: "Default thread",
    cwd: "/srv/offdesk",
    machineId: "mac-1",
    agentKind: "claude",
    status: "in-progress",
    createdAt: NOW - 300_000,
    updatedAt: NOW - 60_000,
    ...overrides,
  };
}

function makeAgent(
  overrides: Partial<PrecisionAgentMember> &
    Pick<PrecisionAgentMember, "id" | "terminalId" | "name">,
): PrecisionAgentMember {
  return {
    machineId: "mac-1",
    status: "idle",
    sessionIds: [overrides.terminalId],
    ...overrides,
  };
}

function makeGroup(
  overrides: Partial<BotGroupSummary> & Pick<BotGroupSummary, "id" | "name">,
): BotGroupSummary {
  return {
    user_id: "user-1",
    space_id: null,
    created_at: NOW - 600_000,
    updated_at: NOW - 30_000,
    latest_seq: 4,
    stopped_through_seq: 0,
    members: [
      {
        group_id: overrides.id,
        bot_id: "bot-ops",
        bot_name: "运维助手",
        bot_handle: "ops",
        bot_role: "运维与部署",
        sleep_state: "hibernated",
        last_seen_seq: 4,
        added_at: NOW - 600_000,
      },
      {
        group_id: overrides.id,
        bot_id: "bot-dev",
        bot_name: "全栈开发",
        bot_handle: "dev",
        bot_role: "全栈交付",
        sleep_state: "active",
        last_seen_seq: 4,
        added_at: NOW - 600_000,
      },
    ],
    last_message: {
      id: "msg-4",
      group_id: overrides.id,
      seq: 4,
      author_kind: "bot",
      author_bot_id: "bot-dev",
      author_name: "全栈开发",
      text: "构建已通过，准备灰度发布",
      root_message_id: null,
      mentioned_bot_ids: [],
      hop_depth: 0,
      status: "posted",
      created_at: NOW - 30_000,
    },
    ...overrides,
  };
}

describe("PrecisionSidebarInbox", () => {
  const threadA = makeThread({
    id: "term-alpha",
    ref: "ODK-1",
    title: "Alpha 主线",
    updatedAt: NOW - 120_000,
  });
  const threadB = makeThread({
    id: "term-beta",
    ref: "ODK-2",
    title: "Beta 审批发布",
    updatedAt: NOW - 60_000,
    status: "in-review",
  });
  const threadC = makeThread({
    id: "term-gamma",
    ref: "ODK-3",
    title: "Gamma 日常巡检",
    updatedAt: NOW - 10_000,
  });
  const threadD = makeThread({
    id: "term-delta",
    ref: "ODK-4",
    title: "Delta 启动测试",
    updatedAt: NOW - 5_000,
  });

  const agentAlpha = makeAgent({
    id: "bot-alpha",
    terminalId: "term-alpha",
    name: "Alpha 助手",
    status: "idle",
    sleepState: "hibernated",
    unread: false,
  });
  const agentBeta = makeAgent({
    id: "bot-beta",
    terminalId: "term-beta",
    name: "Beta 审批官",
    status: "waiting",
    waitingCount: 1,
    unread: true,
  });
  const agentGamma = makeAgent({
    id: "bot-gamma",
    terminalId: "term-gamma",
    name: "Gamma 巡检",
    status: "idle",
    unread: true,
  });
  const agentDelta = makeAgent({
    id: "bot-delta",
    terminalId: "term-delta",
    name: "Delta 启动器",
    status: "working",
    sleepState: "waking",
    unread: false,
  });
  const agentHibernatedNoThread = makeAgent({
    id: "bot-sleepy",
    terminalId: "term-sleepy-offline",
    name: "休眠归档专员",
    status: "offline",
    sleepState: "hibernated",
    unread: false,
  });

  const groupRoom = makeGroup({
    id: "grp-release",
    name: "发布作战室",
  });

  const liveActivity = new Map<string, ThreadLiveActivity>([
    [
      "term-beta",
      {
        state: "waiting",
        summary: "请确认是否执行生产部署",
      },
    ],
  ]);

  const baseProps = {
    threads: [threadA, threadB, threadC, threadD],
    agents: [
      agentAlpha,
      agentBeta,
      agentGamma,
      agentDelta,
      agentHibernatedNoThread,
    ],
    botGroups: [groupRoom],
    pinnedThreadIds: ["term-gamma", "term-alpha"],
    threadLiveActivityById: liveActivity,
    onSelectThread: () => {},
    onSelectAgent: () => {},
    onSelectBotGroup: () => {},
    onTogglePinThread: () => {},
    nowMs: NOW,
  };

  const render = (props: Partial<Parameters<typeof PrecisionSidebarInbox>[0]> = {}) =>
    renderToStaticMarkup(
      createElement(I18nProvider, {
        initialPreference: "zh-CN",
        children: createElement(PrecisionSidebarInbox, { ...baseProps, ...props }),
      }),
    );
  const at = (html: string, id: string) => {
    const index = html.indexOf(`data-testid="${id}"`);
    expect(index, id).toBeGreaterThan(-1);
    return index;
  };

  it("lists what waits for the user, then pins in their order, then the rest, and never leaks sleep states", () => {
    const html = render();
    const order = [
      "desktop-im-section-approval",
      "desktop-im-row-term-beta",
      "desktop-im-section-pinned",
      "desktop-im-row-term-gamma",
      "desktop-im-row-term-alpha",
      "desktop-im-section-recent",
    ].map((id) => at(html, id));
    expect(order).toEqual([...order].sort((a, b) => a - b));
    at(html, "desktop-im-row-group:grp-release");
    // An agent that has no open conversation is listed too
    at(html, "desktop-im-row-term-sleepy-offline");
    // Search and filters are in the column's header
    expect(html).not.toContain("desktop-im-inbox-search");
    expect(html).not.toContain("desktop-im-filter-");
    for (const raw of ["hibernated", "waking"]) expect(html.toLowerCase()).not.toContain(raw);
  });

  it("shows only unread conversations, those waiting for the user included", () => {
    const html = render({ unreadOnly: true });
    at(html, "desktop-im-row-term-beta");
    at(html, "desktop-im-row-term-gamma");
    expect(html).not.toContain('data-testid="desktop-im-row-term-alpha"');
    at(render({ unreadOnly: true, threads: [], agents: [], botGroups: [] }), "desktop-im-inbox-empty");
  });

  it("folds the user's groups, keeping the unread count in sight", () => {
    const html = render({
      pinnedThreadIds: [],
      defaultCustomFolders: {
        folders: [{ id: "vip", name: "重点客户" }],
        assignments: { "term-gamma": "vip" },
      },
      defaultCollapsedMap: { "custom:vip": true, __recent__: true },
    });
    at(html, "desktop-im-section-toggle-custom:vip");
    expect(html).toContain("重点客户");
    expect(html).not.toContain('data-testid="desktop-im-row-term-gamma"');
    at(html, "desktop-im-section-unread-custom:vip");
    // Only the user's own groups fold
    at(html, "desktop-im-row-term-alpha");
  });

  it("integrates into PrecisionSidebar with 消息流 / 团队树 toggle and preserves Manage Agents + New Group actions", () => {
    const inboxSidebarHtml = renderToStaticMarkup(
      createElement(I18nProvider, {
        initialPreference: "zh-CN",
        children: createElement(PrecisionSidebar, {
          tauriDesktop: false,
          isMacTauri: false,
          navItems: [
            { id: "chat", labelKey: "nav.chat" },
            { id: "bots", labelKey: "nav.bots" },
          ],
          activeNav: "bots",
          onSelectNav: () => {},
          agents: [agentAlpha, agentBeta],
          botGroups: [groupRoom],
          activeThread: threadA,
          pinnedThreadIds: ["term-alpha"],
          regularThreads: [threadA, threadB],
          formatThreadRef: (r) => r.ref,
          onTriggerCommandPalette: () => {},
          onSelectAgent: () => {},
          onOpenAgentProfile: () => {},
          onOpenPixelOffice: () => {},
          onNewBotGroup: () => {},
          onSelectThread: () => {},
          onDeleteThread: () => {},
          relayLabel: "Mac · 直连",
          relayDotVariant: "ok",
          resolvedTheme: "dark",
          accent: "blue",
          defaultAgentsListMode: "inbox",
        }),
      }),
    );

    expect(inboxSidebarHtml).toContain('data-testid="precision-agents-list"');
    expect(inboxSidebarHtml).toContain(
      'data-testid="precision-sidebar-mode-inbox"',
    );
    expect(inboxSidebarHtml).toContain(
      'data-testid="precision-sidebar-mode-tree"',
    );
    expect(inboxSidebarHtml).toContain('data-testid="desktop-im-inbox"');
    expect(inboxSidebarHtml).toContain(
      'data-testid="precision-pixel-office-nav"',
    );
    expect(inboxSidebarHtml).toContain(
      'data-testid="precision-bot-groups-new"',
    );
    expect(inboxSidebarHtml.toLowerCase()).not.toContain("hibernated");
    expect(inboxSidebarHtml.toLowerCase()).not.toContain("waking");
  });
  it("enforces Clone-as-Entity safety: removes archive-agent from message list, allows closing any clone session, and offers Fork into new Agent", () => {
    const src = fs.readFileSync(
      path.join(
        path.dirname(fileURLToPath(import.meta.url)),
        "PrecisionSidebarInbox.web.tsx",
      ),
      "utf8",
    );
    // Message list must NEVER archive a Bot entity
    expect(src).not.toContain("移除智能体");
    expect(src).not.toContain("desktop-im-archive-agent");
    expect(src).not.toContain("desktop-im-ctx-archive-agent");
    // Bot clone rows offer Fork into new Agent in the unified row menu
    expect(src).toContain("独立分叉为新智能体…");
    expect(src).toContain("desktop-im-ctx-fork-thread");
    // Deleting/closing is allowed on ANY row with ctxRow.thread (including Bot clones)
    expect(src).toContain("ctxRow.thread && onDeleteThread");
    expect(src).toContain("关闭此分身");
    expect(src).toContain("智能体本体（记忆、规则与外部嵌入绑定）完全不受影响");
  });
});
