import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import type {
  EmbedConsultWhitelistResponse,
  EmbedOpsGapItem,
  EmbedOpsGapsResponse,
  EmbedOpsOverviewResponse,
} from "@/lib/embedOpsApi";
import {
  PrecisionTeamOpsDashboard,
  buildGapRuleSuggestion,
  buildGapWorkItemDefaults,
  formatGapActionBadge,
  formatOpsRelativeTime,
  normalizeWhitelistToggle,
} from "./PrecisionTeamOpsDashboard.web";

const SAMPLE_OVERVIEW: EmbedOpsOverviewResponse = {
  spaceId: "space-sales",
  days: 7,
  summary: {
    totalMembers: 8,
    activeMembersToday: 5,
    activeMembersPeriod: 7,
    activeConcurrency: 2,
    maxConcurrency: 10,
    totalSessions: 42,
    activeSessions24h: 11,
    totalTurns: 196,
    totalConsultations: 14,
    repliedConsultations: 13,
    customerScopeCount: 28,
    customerMemoryCount: 64,
  },
  members: [
    {
      externalUserId: "u-mary",
      displayName: "Mary",
      tenantId: "jiashun",
      activeConcurrency: 1,
      customerCount: 12,
      sessionCount: 18,
      turnCount: 74,
      consultCount: 6,
      repliedConsultCount: 6,
      lastActiveAt: 1_700_000_000_000,
    },
  ],
  daily: [],
  bots: [
    {
      id: "bot-mother",
      handle: "sales-coach",
      name: "嘉顺销售教练",
      role: "外贸跟单母体",
      spaceId: "space-sales",
      dossierVersion: 12,
      machineId: "mac-1",
      machineOnline: true,
    },
  ],
  autoReply: {
    botId: "bot-3211-id",
    botHandle: "bot-3211",
    botName: "外发自动回复助手",
    activeLocksCount: 3,
    handoffsTotal: 27,
    handoffsPeriod: 11,
    repliedCount: 8,
    skippedCount: 3,
    recentHandoffs: [
      {
        id: "ho-1",
        botHandle: "bot-3211",
        customerId: "cust-88",
        customerName: "Alex (Outdoor Co.)",
        outcome: "replied",
        summary: "已发送防晒帽基础目录并告知明天业务员跟进定制报价。",
        createdAt: 1_700_000_000_000,
      },
    ],
  },
};

const SAMPLE_WHITELIST: EmbedConsultWhitelistResponse = {
  spaceId: "space-sales",
  defaultHandles: ["bot-81b4"],
  denylistedHandles: ["bot-3211"],
  bots: [
    {
      id: "bot-81b4-id",
      handle: "bot-81b4",
      name: "订单跟进核查",
      role: "只读核查单据",
      allowed: true,
      denylisted: false,
      reason: null,
    },
    {
      id: "bot-3211-id",
      handle: "bot-3211",
      name: "外发自动回复助手",
      role: "外发自动回复",
      allowed: false,
      denylisted: true,
      reason: "Outbound auto-reply physically blocked",
    },
  ],
};

const SAMPLE_GAP: EmbedOpsGapItem = {
  fingerprint: "fp-moq-sunhat",
  topic: "防晒帽定制起订量",
  question: "冰丝防晒帽刺绣定制 Logo 最低起订量是多少？",
  stage: "询盘报价",
  category: "MOQ",
  totalCount: 9,
  memberCount: 4,
  reporters: ["Mary", "Mia"],
  memberIds: ["u-mary", "u-mia"],
  firstSeenAt: "2026-12-20T08:00:00Z",
  lastSeenAt: "2026-12-23T10:30:00Z",
  actions: [
    {
      id: "act-1",
      actionType: "work_item",
      targetRef: "#175",
      summary: "Created work item #175",
      createdAt: 1_700_000_000_000,
    },
  ],
};

const SAMPLE_GAPS: EmbedOpsGapsResponse = {
  tenantSlug: "jiashun",
  scannedMembers: 8,
  warnings: [],
  gaps: [SAMPLE_GAP],
};

describe("PrecisionTeamOpsDashboard pure helpers", () => {
  it("formats relative timestamps cleanly", () => {
    const now = 1_700_000_600_000;
    expect(formatOpsRelativeTime(null, now, true)).toBe("暂无");
    expect(formatOpsRelativeTime(now - 20_000, now, true)).toBe("刚刚");
    expect(formatOpsRelativeTime(now - 5 * 60_000, now, true)).toBe("5 分钟前");
    expect(formatOpsRelativeTime(now - 2 * 3600_000, now, false)).toBe("2h ago");
  });

  it("builds default work item and rule text from a knowledge gap", () => {
    const wi = buildGapWorkItemDefaults(SAMPLE_GAP, true);
    expect(wi.title).toContain("防晒帽定制起订量");
    expect(wi.doneMeans).toContain("9 次");
    expect(wi.doneMeans).toContain("Mary、Mia");

    const suggestion = buildGapRuleSuggestion(SAMPLE_GAP, true);
    expect(suggestion).toContain("防晒帽定制起订量");
    expect(suggestion).toContain(SAMPLE_GAP.question);

    expect(formatGapActionBadge(SAMPLE_GAP.actions[0], true)).toBe("#175");
    expect(
      formatGapActionBadge(
        { id: "2", actionType: "team_rule", targetRef: "sp", summary: "", createdAt: 1 },
        true,
      ),
    ).toBe("Space 规矩");
  });

  it("never allows denylisted bots (e.g. @bot-3211) into allowedBotIds", () => {
    expect(
      normalizeWhitelistToggle(SAMPLE_WHITELIST.bots, "bot-3211-id", true),
    ).toEqual(["bot-81b4-id"]);
    expect(
      normalizeWhitelistToggle(SAMPLE_WHITELIST.bots, "bot-81b4-id", false),
    ).toEqual([]);
  });
});

describe("PrecisionTeamOpsDashboard SSR rendering", () => {
  it("renders usage KPIs, salesperson table, and consult whitelist with hard-denylisted @bot-3211 badge", () => {
    const html = renderToStaticMarkup(
      createElement(PrecisionTeamOpsDashboard, {
        spaceId: "space-sales",
        spaceName: "嘉顺外贸",
        isZh: true,
        initialTab: "usage",
        initialData: {
          overview: SAMPLE_OVERVIEW,
          whitelist: SAMPLE_WHITELIST,
        },
      }),
    );

    expect(html).toContain('data-testid="precision-team-ops-dashboard"');
    expect(html).toContain("7 / 8");
    expect(html).toContain("2 / 10");
    expect(html).toContain("196");
    expect(html).toContain("13/14");
    expect(html).toContain("Mary");
    expect(html).toContain("@bot-81b4");
    expect(html).toContain("@bot-3211");
    expect(html).toContain('data-testid="whitelist-denylisted-bot-3211"');
    expect(html).toContain('data-testid="team-ops-auto-reply-card"');
    expect(html).toContain("后台自动回复概览");
    expect(html).toContain('data-testid="team-ops-auto-reply-locks"');
    expect(html).toContain("Alex (Outdoor Co.)");
    expect(html).toContain("已发送防晒帽基础目录并告知明天业务员跟进定制报价。");
  });

  it("renders knowledge gaps leaderboard with promotion badges and actions", () => {
    const html = renderToStaticMarkup(
      createElement(PrecisionTeamOpsDashboard, {
        spaceId: "space-sales",
        spaceName: "嘉顺外贸",
        isZh: true,
        initialTab: "gaps",
        initialData: {
          overview: SAMPLE_OVERVIEW,
          gaps: SAMPLE_GAPS,
        },
      }),
    );

    expect(html).toContain('data-testid="team-ops-panel-gaps"');
    expect(html).toContain("×9");
    expect(html).toContain("防晒帽定制起订量");
    expect(html).toContain("#175");
    expect(html).toContain('data-testid="gap-promote-work-item-fp-moq-sunhat"');
    expect(html).toContain('data-testid="gap-promote-rule-fp-moq-sunhat"');
  });

  it("renders Space-scoped team rules editor clearly identifying active Space", () => {
    const html = renderToStaticMarkup(
      createElement(PrecisionTeamOpsDashboard, {
        spaceId: "space-sales",
        spaceName: "嘉顺外贸",
        isZh: true,
        initialTab: "rules",
        initialData: {
          teamRules: {
            space_id: "space-sales",
            text: "所有报价均按 EXW 美元计价。",
            updated_at: 1_700_000_000_000,
          },
        },
      }),
    );

    expect(html).toContain('data-testid="team-ops-panel-rules"');
    expect(html).toContain("当前 Space：嘉顺外贸");
    expect(html).toContain("所有报价均按 EXW 美元计价。");
  });

  it("renders the 「调试」 (Debug) tab beside existing Ops tabs with read-only sandbox controls", () => {
    const html = renderToStaticMarkup(
      createElement(PrecisionTeamOpsDashboard, {
        spaceId: "space-sales",
        spaceName: "嘉顺外贸",
        isZh: true,
        initialTab: "debug",
        initialData: {
          overview: SAMPLE_OVERVIEW,
          debug: {
            mode: "synthetic",
            events: [
              { seq: 1, event: { type: "user_message", text: "打样多久出货？" } },
              {
                seq: 2,
                event: {
                  type: "agent_message_chunk",
                  text: "常规打样 7-10 天左右。",
                },
              },
            ],
          },
        },
      }),
    );

    expect(html).toContain('data-testid="team-ops-tab-debug"');
    expect(html).toContain("调试");
    expect(html).toContain('data-testid="team-ops-panel-debug"');
    expect(html).toContain('data-testid="ops-debug-safety-banner"');
    expect(html).toContain("只读试考 · 仅本人可见 · 不写入客户记忆 · 不外发任何客户消息");
    expect(html).toContain('data-testid="ops-debug-correct-btn"');
    expect(html).toContain('data-testid="ops-debug-rerun-btn"');
    expect(html).toContain('data-testid="ops-debug-save-prompt-btn"');
  });

  it("renders the 「改进线索」 (Improvements) tab with BotImprovementsPanel", () => {
    const html = renderToStaticMarkup(
      createElement(PrecisionTeamOpsDashboard, {
        spaceId: "space-sales",
        spaceName: "嘉顺外贸",
        isZh: true,
        initialTab: "improvements",
        initialData: {
          improvements: {
            improvements: [
              {
                id: "imp-7",
                seq: 7,
                ref_code: "I-7",
                space_id: "space-sales",
                area: "skill",
                key_label: "sample-follow-up",
                observation: "打样确认后未自动附上交期与运费口径。",
                status: "open",
                severity: "urgent",
                occurrence_count: 3,
                distinct_bots_count: 1,
                distinct_tasks_count: 2,
                linked_work_item_ref: null,
                maintainer_bot_id: null,
                resolution_note: null,
                last_notified_at: null,
                first_seen_at: 1_700_000_000_000,
                last_seen_at: 1_700_000_500_000,
                updated_at: 1_700_000_500_000,
              },
            ],
            counts: {
              open: 1,
              linked: 0,
              verifying: 0,
              resolved: 0,
              dismissed: 0,
              ready: 1,
            },
          },
        },
      }),
    );

    expect(html).toContain('data-testid="team-ops-tab-improvements"');
    expect(html).toContain('data-testid="team-ops-panel-improvements"');
    expect(html).toContain('data-testid="bot-improvements-panel"');
    expect(html).toContain("I-7");
    expect(html).toContain("Skill 流程");
    expect(html).toContain("打样确认后未自动附上交期与运费口径。");
  });
});
