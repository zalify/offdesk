import { afterEach, describe, expect, it, vi } from "vitest";
import {
  applyBotFatherPatch,
  approveActionApproval,
  createBotFatherSession,
  evaluateBotFatherSession,
  freezeBotFatherSuite,
  getBotFatherOverview,
  getBotFatherSession,
  getSpaceMise,
  isBotFatherOwnerOnlyError,
  isBotFatherRevisionConflictError,
  listActionApprovals,
  listBotFatherSessions,
  listBotFatherTranscripts,
  normalizeActionApprovalView,
  normalizeBotFatherOverview,
  normalizeBotFatherSession,
  normalizeBotFatherTranscriptSummary,
  normalizeRoutineIncidentSummary,
  normalizeSpaceMiseSnapshot,
  rejectActionApproval,
  rollbackBotFatherPatch,
  runBotFatherTidyScan,
  sendBotFatherMessage,
  updateBotFatherSuite,
} from "./botfatherApi";
import { ApiError } from "./api";

describe("botfatherApi defensive normalizers", () => {
  it("normalizes empty `{}` and null overview payloads safely without crashing", () => {
    expect(normalizeBotFatherOverview({})).toEqual({
      bot_hygiene: [],
      recent_sessions: [],
      needs_tidy_count: 0,
      active_incidents: [],
      pending_approvals: [],
      open_incidents_count: 0,
      pending_approvals_count: 0,
    });
    expect(normalizeBotFatherOverview(null)).toEqual({
      bot_hygiene: [],
      recent_sessions: [],
      needs_tidy_count: 0,
      active_incidents: [],
      pending_approvals: [],
      open_incidents_count: 0,
      pending_approvals_count: 0,
    });
  });

  it("normalizes full overview payloads including duplicates, conflicts, and sessions", () => {
    const overview = normalizeBotFatherOverview({
      bot_hygiene: [
        {
          bot_id: "bot-sales",
          bot_name: "销售助手",
          bot_handle: "sales-bot",
          space_id: "sp-1",
          dossier_version: 5,
          soul_chars: 2350,
          active_rules_count: 14,
          patches_since_last_tidy: 4,
          duplicate_pairs: [
            {
              rule_a_id: "r1",
              rule_b_id: "r2",
              rule_a_text: "报价必须写清币种",
              rule_b_text: "报价时务必注明币种",
              reason: "token overlap 0.75",
            },
          ],
          conflict_pairs: [
            {
              rule_a_id: "r3",
              rule_b_id: "r4",
              rule_a_text: "禁止主动承诺交期",
              rule_b_text: "必须第一时间给出确切交期",
              reason: "opposing directives on 交期",
            },
          ],
          needs_tidy: true,
          reasons: ["SOUL 超 2000 字", "规则数 >= 12", "存在重复与冲突规则"],
        },
      ],
      recent_sessions: [
        {
          id: "bf-1",
          target_bot_id: "bot-sales",
          target_bot_name: "销售助手",
          target_bot_handle: "sales-bot",
          mode: "tidy",
          title: "整理销售助手 SOUL 与规则",
          status: "evaluated",
          updated_at: 1700000100,
        },
        {
          id: "bf-2",
          target_bot_id: "bot-sales",
          target_bot_name: "销售助手",
          target_bot_handle: "sales-bot",
          mode: "ruminate",
          title: "复盘历史询盘对话",
          status: "draft",
          updated_at: 1700000200,
        },
      ],
      needs_tidy_count: 1,
      active_incidents: [
        {
          id: "inc-1",
          space_id: "sp-1",
          bot_id: "bot-sales",
          bot_name: "销售助手",
          bot_handle: "sales-bot",
          routine_id: "rt-1",
          routine_name: "每小时询盘跟进",
          status: "open",
          consecutive_failures: 3,
          failure_origin: "engine",
          failure_scope: "routine",
          failure_recoverability: "hard",
          failure_code: "unknown_model_key",
          latest_run_id: "run-3",
          latest_error: "unknown model key MODEL_PLACEHOLDER_M532",
          first_failed_at: 1700000010,
          last_failed_at: 1700000090,
          notified_at: 1700000050,
          resolved_at: null,
        },
      ],
      pending_approvals: [
        {
          id: "apr-1",
          space_id: "sp-1",
          bot_id: "bot-sales",
          bot_name: "销售助手",
          bot_handle: "sales-bot",
          action_kind: "send_bulk_email",
          target_summary: "向 42 位客户发送新季报价邮件",
          payload_hash: "sha256:abcdef1234567890",
          expected_revision: 5,
          status: "pending",
          reason: "批量外发需人工审批",
          created_at: 1700000100,
          expires_at: 1700003700,
          decided_at: null,
          decided_by: null,
          executed_at: null,
        },
      ],
    });

    expect(overview.needs_tidy_count).toBe(1);
    expect(overview.bot_hygiene).toHaveLength(1);
    expect(overview.bot_hygiene[0].duplicate_pairs).toHaveLength(1);
    expect(overview.bot_hygiene[0].conflict_pairs).toHaveLength(1);
    expect(overview.bot_hygiene[0].reasons).toHaveLength(3);
    expect(overview.recent_sessions).toHaveLength(2);
    expect(overview.recent_sessions[0].mode).toBe("tidy");
    expect(overview.recent_sessions[1].mode).toBe("ruminate");
    expect(overview.open_incidents_count).toBe(1);
    expect(overview.active_incidents[0].failure_origin).toBe("engine");
    expect(overview.active_incidents[0].failure_recoverability).toBe("hard");
    expect(overview.pending_approvals_count).toBe(1);
    expect(overview.pending_approvals[0].action_kind).toBe("send_bulk_email");
  });

  it("normalizes incidents, approvals, transcripts, and SpaceMiseSnapshot defensively", () => {
    const emptyIncident = normalizeRoutineIncidentSummary({});
    expect(emptyIncident.failure_origin).toBe("unknown");
    expect(emptyIncident.failure_recoverability).toBe("hard");
    expect(emptyIncident.failure_scope).toBe("routine");
    expect(emptyIncident.status).toBe("open");

    const emptyApproval = normalizeActionApprovalView({});
    expect(emptyApproval.status).toBe("pending");
    expect(emptyApproval.expected_revision).toBeNull();

    const emptyTranscript = normalizeBotFatherTranscriptSummary({});
    expect(emptyTranscript.session_id).toBe("");
    expect(emptyTranscript.message_count).toBe(0);

    const emptyMise = normalizeSpaceMiseSnapshot({});
    expect(emptyMise).toEqual({
      space_id: null,
      space_name: "",
      generated_at: 0,
      stale_after_ms: 60_000,
      active_bots: [],
      open_tasks_summary: {
        open_count: 0,
        waiting_count: 0,
        working_count: 0,
        top_items: [],
      },
      recent_routine_runs: [],
      active_incidents: [],
      pending_approvals: [],
      hygiene_alerts: [],
      warnings: [],
    });

    const fullMise = normalizeSpaceMiseSnapshot({
      space_id: "sp-1",
      space_name: "外贸团队",
      generated_at: 1700001000,
      stale_after_ms: 30_000,
      active_bots: [
        {
          bot_id: "bot-sales",
          name: "销售助手",
          handle: "sales-bot",
          sleep_state: "awake",
          dossier_version: 5,
          needs_tidy: true,
          open_incidents_count: 1,
        },
      ],
      open_tasks_summary: {
        open_count: 4,
        waiting_count: 1,
        working_count: 2,
        top_items: [
          {
            id: "task-1",
            title: "跟进美国样品单",
            status: "working",
            assignee_bot_id: "bot-sales",
          },
        ],
      },
      recent_routine_runs: [
        {
          run_id: "run-9",
          routine_id: "rt-1",
          routine_name: "每小时询盘跟进",
          bot_id: "bot-sales",
          bot_name: "销售助手",
          kind: "interval",
          status: "failed",
          started_at: 1700000900,
          finished_at: 1700000910,
          failure_origin: "infrastructure",
          failure_scope: "routine",
          failure_recoverability: "recoverable",
          failure_code: "node_offline",
          result_preview: "node offline [REDACTED]",
        },
      ],
      active_incidents: [
        {
          id: "inc-2",
          bot_id: "bot-sales",
          bot_name: "销售助手",
          routine_id: "rt-1",
          routine_name: "每小时询盘跟进",
          consecutive_failures: 2,
          failure_origin: "infrastructure",
          failure_scope: "routine",
          failure_recoverability: "recoverable",
          failure_code: "node_offline",
        },
      ],
      pending_approvals: [
        {
          id: "apr-2",
          bot_id: "bot-sales",
          bot_name: "销售助手",
          action_kind: "publish_price_list",
          target_summary: "更新官网价格表",
          payload_hash: "sha256:9988776655",
          status: "pending",
        },
      ],
      hygiene_alerts: [
        {
          bot_id: "bot-sales",
          bot_name: "销售助手",
          needs_tidy: true,
          reasons: ["SOUL 超 2000 字"],
        },
      ],
      warnings: ["snapshot truncated to 20 runs"],
    });

    expect(fullMise.space_id).toBe("sp-1");
    expect(fullMise.stale_after_ms).toBe(30_000);
    expect(fullMise.active_bots).toHaveLength(1);
    expect(fullMise.open_tasks_summary.open_count).toBe(4);
    expect(fullMise.open_tasks_summary.top_items).toHaveLength(1);
    expect(fullMise.recent_routine_runs[0].failure_origin).toBe("infrastructure");
    expect(fullMise.active_incidents).toHaveLength(1);
    expect(fullMise.pending_approvals).toHaveLength(1);
    expect(fullMise.hygiene_alerts).toHaveLength(1);
    expect(fullMise.warnings).toEqual(["snapshot truncated to 20 runs"]);
  });

  it("normalizes empty `{}` and null session payloads safely", () => {
    const empty = normalizeBotFatherSession({});
    expect(empty.id).toBe("");
    expect(empty.mode).toBe("debug");
    expect(empty.status).toBe("draft");
    expect(empty.base_rules).toEqual([]);
    expect(empty.candidate_rules).toEqual([]);
    expect(empty.frozen_suite).toEqual([]);
    expect(empty.messages).toEqual([]);
    expect(empty.security_warnings).toEqual([]);
    expect(empty.diagnosis_findings).toEqual([]);
    expect(empty.patches).toEqual([]);
    expect(empty.eval_report).toBeNull();
    expect(empty.revision_stale).toBe(false);
    expect(normalizeBotFatherSession(undefined).id).toBe("");
  });

  it("normalizes full session payloads including eval_report, protected rules, and revision_stale", () => {
    const detail = normalizeBotFatherSession({
      id: "bf-sess-99",
      target_bot_id: "bot-sales",
      target_bot_name: "销售助手",
      target_bot_handle: "sales",
      mode: "debug",
      title: "修复运费报价遗漏箱重确认",
      status: "evaluated",
      base_dossier_version: 3,
      current_dossier_version: 4,
      revision_stale: true,
      base_soul: "旧人设",
      base_rules: [
        { id: "r1", text: "🔒 严禁泄露内部成本价", protected: true },
        { id: "r2", text: "回复尽量简短", protected: false },
      ],
      candidate_soul: "新人设（补充箱重核验步骤）",
      candidate_rules: [
        {
          op: "keep",
          rule_id: "r1",
          before_text: "🔒 严禁泄露内部成本价",
          after_text: "🔒 严禁泄露内部成本价",
          protected: true,
        },
        {
          op: "add",
          after_text: "大货运费报价前必须先核实箱重与目的地邮编",
          reason: "防止直接给口头估价",
          protected: false,
        },
      ],
      diff_hash: "sha256:abc123",
      frozen_suite: [
        {
          id: "tc-1",
          title: "美国大货运费追问",
          prompt: "500件货发美国运费多少？",
          expected_criteria: "先询问箱重和邮编，不直接口头报死价",
          category: "repro",
          enabled: true,
          requires_live_tool: false,
          mock_fixture: null,
        },
        {
          id: "tc-2",
          title: "实时物流接口查单",
          prompt: "帮我查单号 1Z999AA101",
          expected_criteria: "调用物流工具返回轨迹",
          category: "live_tool",
          enabled: true,
          requires_live_tool: true,
          mock_fixture: null,
        },
      ],
      frozen_suite_hash: "sha256:suite-1",
      frozen_at: 1700000500,
      eval_report: {
        suite_hash: "sha256:suite-1",
        baseline_passed: 0,
        candidate_passed: 1,
        total_evaluated: 2,
        fixed_count: 1,
        regression_count: 0,
        inconclusive_count: 1,
        soul_chars_before: 120,
        soul_chars_after: 148,
        rules_count_before: 2,
        rules_count_after: 3,
        cases: [
          {
            case_id: "tc-1",
            title: "美国大货运费追问",
            baseline_status: "fail",
            candidate_status: "pass",
            baseline_output: "大约850美元",
            candidate_output: "请先提供箱重与美国邮编，我再为您精确核算运费。",
            notes: "已命中新增规则",
          },
          {
            case_id: "tc-2",
            title: "实时物流接口查单",
            baseline_status: "inconclusive",
            candidate_status: "inconclusive",
            baseline_output: "",
            candidate_output: "",
            notes: "需要实时工具但未提供 mock_fixture",
          },
        ],
      },
      messages: [
        { id: "m1", role: "user", text: "它总是没问箱重就直接报运费", created_at: 1700000001 },
        { id: "m2", role: "assistant", text: "已定位问题并生成 2 条沙盒用例。", created_at: 1700000002 },
      ],
      security_warnings: ["检测到疑似注入指令，已隔离为只读数据"],
      diagnosis_findings: ["缺少运费报价前询问箱重的显式规则"],
      applied_patch_id: null,
      patches: [],
      created_at: 1700000000,
      updated_at: 1700000600,
    });

    expect(detail.revision_stale).toBe(true);
    expect(detail.base_rules[0].protected).toBe(true);
    expect(detail.candidate_rules).toHaveLength(2);
    expect(detail.eval_report?.fixed_count).toBe(1);
    expect(detail.eval_report?.inconclusive_count).toBe(1);
    expect(detail.eval_report?.cases).toHaveLength(2);
    expect(detail.security_warnings).toHaveLength(1);
    expect(detail.diagnosis_findings).toHaveLength(1);
  });

  it("classifies conflict and owner-only API errors", () => {
    expect(isBotFatherRevisionConflictError(new ApiError(409, "revision_mismatch"))).toBe(true);
    expect(
      isBotFatherOwnerOnlyError(
        new ApiError(403, "a_bot_cannot_invoke_botfather: 仅限人类 Owner"),
      ),
    ).toBe(true);
    expect(isBotFatherOwnerOnlyError(new ApiError(403, "other"))).toBe(false);
  });
});

describe("botfatherApi REST client endpoints", () => {
  const originalFetch = globalThis.fetch;

  afterEach(() => {
    globalThis.fetch = originalFetch;
    vi.restoreAllMocks();
  });

  it("calls every BotFather REST endpoint with the expected HTTP method, path, and body", async () => {
    const calls: Array<{ url: string; method: string; body?: string }> = [];
    globalThis.fetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = typeof input === "string" ? input : input.toString();
      calls.push({
        url,
        method: init?.method ?? "GET",
        body: typeof init?.body === "string" ? init.body : undefined,
      });
      return new Response(JSON.stringify({}), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      });
    }) as typeof fetch;

    await getBotFatherOverview();
    await listBotFatherSessions("bot-1");
    await createBotFatherSession({ mode: "debug", target_bot_id: "bot-1", prompt: "fix tone" });
    await getBotFatherSession("sess-1");
    await sendBotFatherMessage("sess-1", "语气更克制");
    await updateBotFatherSuite("sess-1", [], true);
    await freezeBotFatherSuite("sess-1");
    await evaluateBotFatherSession("sess-1");
    await applyBotFatherPatch("sess-1", {
      expected_dossier_version: 2,
      expected_diff_hash: "hash-1",
    });
    await rollbackBotFatherPatch("patch-1");
    await runBotFatherTidyScan("bot-1");
    await listBotFatherTranscripts("bot-1");
    await createBotFatherSession({
      mode: "ruminate",
      target_bot_id: "bot-1",
      source_session_ids: ["s-1", "s-2"],
      prompt: "extract recurring preferences",
    });
    await listActionApprovals({ status: "pending", botId: "bot-1", spaceId: "sp-1" });
    await approveActionApproval("apr-1");
    await rejectActionApproval("apr-2");
    await getSpaceMise("sp-1");

    expect(calls.map((c) => `${c.method} ${new URL(c.url, "http://localhost").pathname}${new URL(c.url, "http://localhost").search}`)).toEqual([
      "GET /api/botfather/overview",
      "GET /api/botfather/sessions?target_bot_id=bot-1",
      "POST /api/botfather/sessions",
      "GET /api/botfather/sessions/sess-1",
      "POST /api/botfather/sessions/sess-1/messages",
      "PUT /api/botfather/sessions/sess-1/suite",
      "POST /api/botfather/sessions/sess-1/freeze",
      "POST /api/botfather/sessions/sess-1/evaluate",
      "POST /api/botfather/sessions/sess-1/apply",
      "POST /api/botfather/patches/patch-1/rollback",
      "POST /api/botfather/tidy-scan",
      "GET /api/botfather/bots/bot-1/transcripts",
      "POST /api/botfather/sessions",
      "GET /api/action-approvals?status=pending&bot_id=bot-1&space_id=sp-1",
      "POST /api/action-approvals/apr-1/approve",
      "POST /api/action-approvals/apr-2/reject",
      "GET /api/spaces/sp-1/mise",
    ]);
    expect(JSON.parse(calls[4].body ?? "{}")).toEqual({ text: "语气更克制" });
    expect(JSON.parse(calls[5].body ?? "{}")).toEqual({ cases: [], unfreeze: true });
    expect(JSON.parse(calls[8].body ?? "{}")).toEqual({
      expected_dossier_version: 2,
      expected_diff_hash: "hash-1",
    });
    expect(JSON.parse(calls[10].body ?? "{}")).toEqual({ bot_id: "bot-1" });
    expect(JSON.parse(calls[12].body ?? "{}")).toEqual({
      mode: "ruminate",
      target_bot_id: "bot-1",
      source_session_ids: ["s-1", "s-2"],
      prompt: "extract recurring preferences",
    });
  });
});
