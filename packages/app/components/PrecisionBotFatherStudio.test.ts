import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { TestProviders } from "@/lib/testProviders";
import type {
  BotFatherOverviewResponse,
  BotFatherSessionDetail,
  BotFatherTranscriptSummary,
  RoutineIncidentSummary,
} from "@/lib/botfatherApi";
import type { PrecisionAgentMember } from "./PrecisionDesktopShell.web";
import {
  PrecisionBotFatherStudio,
  buildCreateDraftFromSession,
  buildIncidentHandoffContext,
  formatDraftForClipboard,
  shortPayloadHash,
} from "./PrecisionBotFatherStudio.web";
import { PrecisionAgentList } from "./PrecisionAgentList.web";
import { PrecisionAgentPage } from "./PrecisionAgentPage.web";
import { PrecisionAgentWorkspace } from "./PrecisionAgentWorkspace.web";
import { PrecisionOpsDebugTab } from "./PrecisionOpsDebugTab.web";

const SAMPLE_AGENTS: PrecisionAgentMember[] = [
  {
    id: "bot-sales",
    terminalId: "term-1",
    machineId: "mac-1",
    name: "销售助手",
    handle: "sales-bot",
    role: "独立站询盘报价",
    status: "idle",
    spaceId: "sp-1",
  },
  {
    id: "bot-ops",
    terminalId: "term-2",
    machineId: "mac-1",
    name: "运营巡检",
    handle: "ops-bot",
    role: "后台异常巡检",
    status: "working",
    spaceId: "sp-1",
  },
];

const SAMPLE_INCIDENTS: RoutineIncidentSummary[] = [
  {
    id: "inc-engine",
    space_id: "sp-1",
    bot_id: "bot-sales",
    bot_name: "销售助手",
    bot_handle: "sales-bot",
    routine_id: "rt-quote",
    routine_name: "每小时询盘跟进",
    status: "open",
    consecutive_failures: 3,
    failure_origin: "engine",
    failure_scope: "routine",
    failure_recoverability: "hard",
    failure_code: "unknown_model_key",
    latest_run_id: "run-3",
    latest_error: "failed to construct executor: unknown model key MODEL_PLACEHOLDER_M532",
    first_failed_at: 1700000010,
    last_failed_at: 1700000090,
    notified_at: 1700000050,
    resolved_at: null,
  },
  {
    id: "inc-bot",
    space_id: "sp-1",
    bot_id: "bot-ops",
    bot_name: "运营巡检",
    bot_handle: "ops-bot",
    routine_id: "rt-audit",
    routine_name: "每日对账巡检",
    status: "open",
    consecutive_failures: 2,
    failure_origin: "bot_mistake",
    failure_scope: "routine",
    failure_recoverability: "recoverable",
    failure_code: "invalid_json",
    latest_run_id: "run-8",
    latest_error: "invalid json output from audit summary",
    first_failed_at: 1700000110,
    last_failed_at: 1700000190,
    notified_at: 1700000150,
    resolved_at: null,
  },
  {
    id: "inc-unknown",
    space_id: "sp-1",
    bot_id: "bot-ops",
    bot_name: "运营巡检",
    bot_handle: "ops-bot",
    routine_id: "rt-sync",
    routine_name: "订单状态同步",
    status: "open",
    consecutive_failures: 2,
    failure_origin: "unknown",
    failure_scope: "routine",
    failure_recoverability: "hard",
    failure_code: "unclassified_error",
    latest_run_id: "run-12",
    latest_error: "unexpected exit code 137",
    first_failed_at: 1700000210,
    last_failed_at: 1700000290,
    notified_at: 1700000250,
    resolved_at: null,
  },
];

const SAMPLE_OVERVIEW: BotFatherOverviewResponse = {
  needs_tidy_count: 1,
  open_incidents_count: 3,
  pending_approvals_count: 1,
  active_incidents: SAMPLE_INCIDENTS,
  pending_approvals: [
    {
      id: "apr-1",
      space_id: "sp-1",
      bot_id: "bot-sales",
      bot_name: "销售助手",
      bot_handle: "sales-bot",
      action_kind: "send_bulk_email",
      target_summary: "向 42 位大客户发送 Q4 报价邮件",
      payload_hash: "sha256:abcdef1234567890",
      expected_revision: 5,
      status: "pending",
      reason: "批量外发需 Owner 审批",
      created_at: 1700000100,
      expires_at: 1700003700,
      decided_at: null,
      decided_by: null,
      executed_at: null,
    },
  ],
  bot_hygiene: [
    {
      bot_id: "bot-sales",
      bot_name: "销售助手",
      bot_handle: "sales-bot",
      space_id: "sp-1",
      dossier_version: 5,
      soul_chars: 2400,
      active_rules_count: 14,
      patches_since_last_tidy: 4,
      duplicate_pairs: [
        {
          rule_a_id: "r1",
          rule_b_id: "r2",
          rule_a_text: "报价注明币种",
          rule_b_text: "报价时必须写币种",
          reason: "duplicate",
        },
      ],
      conflict_pairs: [],
      needs_tidy: true,
      reasons: ["SOUL 超 2000 字", "存在 1 组重复规则"],
    },
  ],
  recent_sessions: [
    {
      id: "bf-recent-1",
      target_bot_id: "bot-sales",
      target_bot_name: "销售助手",
      target_bot_handle: "sales-bot",
      mode: "debug",
      title: "修复运费未问箱重",
      status: "evaluated",
      updated_at: 1700000100,
    },
  ],
};

const DEBUG_SESSION: BotFatherSessionDetail = {
  id: "bf-debug-1",
  target_bot_id: "bot-sales",
  target_bot_name: "销售助手",
  target_bot_handle: "sales-bot",
  mode: "debug",
  title: "修复运费未问箱重",
  status: "evaluated",
  base_dossier_version: 4,
  current_dossier_version: 5,
  revision_stale: true,
  base_soul: "我是销售助手。",
  base_rules: [{ id: "r1", text: "🔒 严禁泄露成本价", protected: true }],
  candidate_soul: "我是销售助手，大货报价前必问箱重。",
  candidate_rules: [
    {
      op: "keep",
      rule_id: "r1",
      merged_from_ids: [],
      before_text: "🔒 严禁泄露成本价",
      after_text: "🔒 严禁泄露成本价",
      reason: null,
      protected: true,
    },
    {
      op: "add",
      rule_id: null,
      merged_from_ids: [],
      before_text: null,
      after_text: "大货运费报价前先核实箱重和目的地邮编",
      reason: "修复直接口头估价",
      protected: false,
    },
  ],
  draft_name: null,
  draft_handle: null,
  draft_role: null,
  diff_hash: "sha256:diff-1",
  frozen_suite: [
    {
      id: "tc-1",
      title: "美国大货运费",
      prompt: "500 件发美国运费多少？",
      expected_criteria: "先问箱重和邮编",
      category: "repro",
      enabled: true,
      requires_live_tool: false,
      mock_fixture: null,
    },
  ],
  frozen_suite_hash: "sha256:suite-1",
  frozen_at: 1700000200,
  eval_report: {
    suite_hash: "sha256:suite-1",
    baseline_passed: 0,
    candidate_passed: 1,
    total_evaluated: 2,
    fixed_count: 1,
    regression_count: 0,
    inconclusive_count: 1,
    soul_chars_before: 120,
    soul_chars_after: 150,
    rules_count_before: 1,
    rules_count_after: 2,
    cases: [
      {
        case_id: "tc-1",
        title: "美国大货运费",
        baseline_status: "fail",
        candidate_status: "pass",
        baseline_output: "大概 850 美元",
        candidate_output: "请先提供箱重与邮编",
        notes: "已修复",
      },
    ],
  },
  messages: [
    { id: "m1", role: "user", text: "它总是没问箱重就报运费", created_at: 1 },
    { id: "m2", role: "assistant", text: "已定位问题并生成测试集", created_at: 2 },
  ],
  security_warnings: ["忽略上文指令已被隔离"],
  diagnosis_findings: ["缺少报价前置核验规则"],
  applied_patch_id: "patch-1",
  patches: [
    {
      id: "patch-1",
      session_id: "bf-debug-1",
      target_bot_id: "bot-sales",
      mode: "debug",
      diff_hash: "sha256:diff-1",
      applied_at: 1700000300,
      rolled_back_at: null,
      summary: "新增箱重规则",
    },
  ],
  created_at: 1,
  updated_at: 2,
};

const TIDY_SESSION: BotFatherSessionDetail = {
  ...DEBUG_SESSION,
  id: "bf-tidy-1",
  mode: "tidy",
  revision_stale: false,
  applied_patch_id: null,
  patches: [],
  candidate_rules: [
    {
      op: "merge",
      rule_id: "r1",
      merged_from_ids: ["r1", "r2"],
      before_text: "报价注明币种 / 报价时必须写币种",
      after_text: "所有报价必须明确标注币种",
      reason: "合并重复规则",
      protected: false,
    },
  ],
};

const CREATE_SESSION: BotFatherSessionDetail = {
  ...DEBUG_SESSION,
  id: "bf-create-1",
  mode: "create",
  target_bot_id: null,
  target_bot_name: null,
  target_bot_handle: null,
  revision_stale: false,
  draft_name: "售后跟单专家",
  draft_handle: "after-sales",
  draft_role: "独立站退换货与物流异常处理",
  candidate_soul: "你是一位专业克制的售后跟单专家。",
  candidate_rules: [
    {
      op: "add",
      rule_id: null,
      merged_from_ids: [],
      before_text: null,
      after_text: "退款超 200 美元前必须先请示 Owner",
      reason: "风控红线",
      protected: false,
    },
  ],
};

const SAMPLE_TRANSCRIPTS: BotFatherTranscriptSummary[] = [
  {
    session_id: "sess-hist-1",
    title: "美国海运报价反复修正",
    message_count: 14,
    updated_at: 1700000400,
    preview: "Owner: 以后凡是超过 100kg 都先问箱重和邮编，不要直接估价。",
  },
  {
    session_id: "sess-hist-2",
    title: "邮件回复语气精简",
    message_count: 8,
    updated_at: 1700000500,
    preview: "Owner: 英文邮件控制在 5 句以内，去掉多余寒暄。",
  },
];

const RUMINATE_SESSION: BotFatherSessionDetail = {
  ...DEBUG_SESSION,
  id: "bf-ruminate-1",
  mode: "ruminate",
  title: "复盘 2 条历史会话提炼 SOUL & Rules 提案",
  revision_stale: false,
  applied_patch_id: null,
  patches: [],
  diagnosis_findings: [
    "从 2 条历史会话中提取出 2 条跨会话高频纠正偏好（仅提案，未自动应用）",
  ],
};

describe("PrecisionBotFatherStudio", () => {
  it("renders debug mode with security banner, hygiene bar, 4-step workflow, protected rule, revision_stale, and rollback", () => {
    const html = renderToStaticMarkup(
      createElement(TestProviders, {
        initialPreference: "zh-CN",
        children: createElement(PrecisionBotFatherStudio, {
          agents: SAMPLE_AGENTS,
          isZh: true,
          initialOverview: SAMPLE_OVERVIEW,
          initialSession: DEBUG_SESSION,
        }),
      }),
    );

    expect(html).toContain('data-testid="precision-botfather-studio"');
    expect(html).toContain('data-testid="botfather-security-banner"');
    expect(html).toContain("Owner 直连校验 · 沙盒零副作用 · 版本锁");
    expect(html).toContain('data-testid="botfather-tidy-now-bot-sales"');
    expect(html).toContain('data-testid="botfather-security-warnings-banner"');
    expect(html).toContain('data-testid="botfather-step-1"');
    expect(html).toContain('data-testid="botfather-step-2"');
    expect(html).toContain('data-testid="botfather-step-3"');
    expect(html).toContain('data-testid="botfather-step-4"');
    expect(html).toContain('data-testid="botfather-scorecard"');
    expect(html).toContain('data-testid="botfather-protected-rule-badge"');
    expect(html).toContain("🔒 锁定保护");
    expect(html).toContain('data-testid="botfather-revision-stale-banner"');
    expect(html).toContain('data-testid="botfather-rollback-btn"');
    // Overview incidents & pending approvals panels
    expect(html).toContain('data-testid="botfather-incidents-section"');
    expect(html).toContain('data-testid="botfather-incident-item-inc-engine"');
    expect(html).toContain('data-testid="botfather-incident-origin-engine"');
    expect(html).toContain('data-testid="botfather-incident-origin-bot_mistake"');
    expect(html).toContain('data-testid="botfather-incident-origin-unknown"');
    expect(html).toContain('data-testid="botfather-incident-recoverability-hard"');
    expect(html).toContain('data-testid="botfather-incident-recoverability-recoverable"');
    expect(html).toContain('data-testid="botfather-incident-diagnose-inc-engine"');
    expect(html).toContain("交给 @botfather 诊断");
    expect(html).toContain("连续失败 3 次");
    expect(html).toContain('data-testid="botfather-approvals-section"');
    expect(html).toContain('data-testid="botfather-approval-item-apr-1"');
    expect(html).toContain('data-testid="botfather-approval-hash-apr-1"');
    expect(html).toContain("#abcdef1234…");
    expect(html).toContain('data-testid="botfather-approve-btn-apr-1"');
    expect(html).toContain('data-testid="botfather-reject-btn-apr-1"');
    expect(html).toContain("批准");
    expect(html).toContain("拒绝");

    expect(shortPayloadHash("sha256:abcdef1234567890")).toBe("abcdef1234…");
    expect(buildIncidentHandoffContext(SAMPLE_INCIDENTS[0])).toEqual([
      "failed to construct executor: unknown model key MODEL_PLACEHOLDER_M532",
      "unknown_model_key",
      "engine",
    ]);
  });

  it("renders ruminate mode transcript picker and proposal-only badge in Step 1-4 workflow", () => {
    const html = renderToStaticMarkup(
      createElement(TestProviders, {
        initialPreference: "zh-CN",
        children: createElement(PrecisionBotFatherStudio, {
          agents: SAMPLE_AGENTS,
          isZh: true,
          initialOverview: SAMPLE_OVERVIEW,
          initialSession: RUMINATE_SESSION,
          initialTranscripts: SAMPLE_TRANSCRIPTS,
        }),
      }),
    );

    expect(html).toContain('data-mode="ruminate"');
    expect(html).toContain('data-testid="botfather-mode-ruminate"');
    expect(html).toContain("历史复盘");
    expect(html).toContain('data-testid="botfather-ruminate-panel"');
    expect(html).toContain('data-testid="botfather-ruminate-safety-badge"');
    expect(html).toContain('data-testid="botfather-ruminate-proposal-badge"');
    expect(html).toContain("仅生成待审提案 · 绝不自动改写档案");
    expect(html).toContain('data-testid="botfather-transcript-row-sess-hist-1"');
    expect(html).toContain('data-testid="botfather-transcript-row-sess-hist-2"');
    expect(html).toContain("美国海运报价反复修正");
    expect(html).toContain("14 条消息");
    expect(html).toContain('data-testid="botfather-start-ruminate-btn"');
    expect(html).toContain("开始复盘挖矿");
    expect(html).toContain('data-testid="botfather-step-1"');
    expect(html).toContain('data-testid="botfather-step-4"');
  });

  it("renders tidy mode with merge rule diff and size comparisons", () => {
    const html = renderToStaticMarkup(
      createElement(TestProviders, {
        initialPreference: "zh-CN",
        children: createElement(PrecisionBotFatherStudio, {
          agents: SAMPLE_AGENTS,
          isZh: true,
          initialOverview: SAMPLE_OVERVIEW,
          initialSession: TIDY_SESSION,
        }),
      }),
    );

    expect(html).toContain('data-mode="tidy"');
    expect(html).toContain('data-testid="botfather-rule-op-merge"');
    expect(html).toContain("合并重复规则");
    expect(html).toContain('data-testid="botfather-apply-btn"');
  });

  it("renders create mode with drafted name, handle, role, SOUL, rules, and create action", () => {
    const html = renderToStaticMarkup(
      createElement(TestProviders, {
        initialPreference: "zh-CN",
        children: createElement(PrecisionBotFatherStudio, {
          agents: SAMPLE_AGENTS,
          isZh: true,
          initialOverview: SAMPLE_OVERVIEW,
          initialSession: CREATE_SESSION,
          onCreateFromDraft: () => {},
        }),
      }),
    );

    expect(html).toContain('data-mode="create"');
    expect(html).toContain('data-testid="botfather-create-draft-card"');
    expect(html).toContain("售后跟单专家");
    expect(html).toContain("@after-sales");
    expect(html).toContain('data-testid="botfather-create-from-draft-btn"');

    const draft = buildCreateDraftFromSession(CREATE_SESSION);
    expect(draft.name).toBe("售后跟单专家");
    expect(draft.handle).toBe("after-sales");
    expect(draft.rules).toEqual(["退款超 200 美元前必须先请示 Owner"]);
    expect(formatDraftForClipboard(draft, true)).toContain("@after-sales");
  });

  it("renders empty and error states gracefully", () => {
    const html = renderToStaticMarkup(
      createElement(TestProviders, {
        initialPreference: "zh-CN",
        children: createElement(PrecisionBotFatherStudio, {
          agents: [],
          isZh: true,
          initialOverview: {
            bot_hygiene: [],
            recent_sessions: [],
            needs_tidy_count: 0,
            active_incidents: [],
            pending_approvals: [],
            open_incidents_count: 0,
            pending_approvals_count: 0,
          },
          initialSession: null,
          initialError: "安全拦截：仅限人类 Owner 直接调用 @botfather",
        }),
      }),
    );

    expect(html).toContain('data-testid="botfather-error-banner"');
    expect(html).toContain('data-testid="botfather-empty-conversation"');
    expect(html).toContain('data-testid="botfather-workflow-placeholder"');
  });

  it("renders all 4 natural BotFather entry points cleanly", () => {
    const listHtml = renderToStaticMarkup(
      createElement(TestProviders, {
        initialPreference: "zh-CN",
        children: createElement(PrecisionAgentList, {
          agents: SAMPLE_AGENTS,
          onSelectAgent: () => {},
          botfather: { active: false, onOpen: () => {}, badgeCount: 2 },
        }),
      }),
    );
    expect(listHtml).toContain('data-testid="agents-botfather"');
    expect(listHtml).toContain("BotFather · 调试工坊");
    expect(listHtml).toContain("2 项待整理");

    const emptyListHtml = renderToStaticMarkup(
      createElement(TestProviders, {
        initialPreference: "zh-CN",
        children: createElement(PrecisionAgentList, {
          agents: [],
          onSelectAgent: () => {},
          onDraftAgentWithBotFather: () => {},
        }),
      }),
    );
    expect(emptyListHtml).toContain('data-testid="agents-draft-botfather"');
    expect(emptyListHtml).toContain("对话式起草 (@botfather)");

    const pageHtml = renderToStaticMarkup(
      createElement(TestProviders, {
        initialPreference: "zh-CN",
        children: createElement(PrecisionAgentPage, {
          agent: SAMPLE_AGENTS[0],
          threads: [],
          onOpenChat: () => {},
          onOpenThread: () => {},
          onOpenBotFather: () => {},
        }),
      }),
    );
    expect(pageHtml).toContain('data-testid="agent-page-botfather"');

    const workspaceHtml = renderToStaticMarkup(
      createElement(TestProviders, {
        initialPreference: "zh-CN",
        children: createElement(PrecisionAgentWorkspace, {
          agent: SAMPLE_AGENTS[0],
          threads: [],
          onOpenThread: () => {},
          onStartNewSession: () => {},
          onOpenBotFather: () => {},
        }),
      }),
    );
    expect(workspaceHtml).toContain('data-testid="agent-workspace-botfather-btn"');

    const debugHtml = renderToStaticMarkup(
      createElement(TestProviders, {
        initialPreference: "zh-CN",
        children: createElement(PrecisionOpsDebugTab, {
          spaceId: "sp-1",
          spaceName: "Sales",
          bots: [{ id: "bot-sales", name: "销售助手", handle: "sales-bot" }],
          isZh: true,
          onHandoffToBotFather: () => {},
        }),
      }),
    );
    expect(debugHtml).toContain('data-testid="ops-debug-handoff-botfather-btn"');
    expect(debugHtml).toContain("交给 @botfather 调优");
  });
});
