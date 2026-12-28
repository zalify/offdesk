import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import type { EmbedSequencedEvent } from "@/lib/embedChatApi";
import type { DebugSavedPrompt, DebugSessionInfo } from "@/lib/embedOpsDebugApi";
import {
  DebugToolDiagnosticsCard,
  PrecisionOpsDebugTab,
  buildDebugContextSignature,
  buildDebugTurns,
  formatDebugToolSummary,
  formatSavedPromptContextSummary,
  mergeDebugEvents,
  pickDefaultDebugBotId,
  type PrecisionOpsDebugBotOption,
} from "./PrecisionOpsDebugTab.web";

const SAMPLE_BOTS: PrecisionOpsDebugBotOption[] = [
  {
    id: "bot-ops",
    name: "订单核查",
    handle: "order-audit",
    role: "后台巡检",
    spaceId: "space-sales",
  },
  {
    id: "bot-reply",
    name: "业务回复",
    handle: "sales-reply",
    role: "客户询盘回复母体",
    spaceId: "space-sales",
  },
];

const SAMPLE_SESSION: DebugSessionInfo = {
  sessionId: "dbg-sess-12345678",
  botId: "bot-reply",
  botName: "业务回复",
  botHandle: "sales-reply",
  mode: "synthetic",
  customerId: "debug:synthetic:1",
  customerName: "模拟客户",
  threadId: null,
  channel: null,
  isDebug: true,
  lastSeq: 6,
};

const SAMPLE_EVENTS: EmbedSequencedEvent[] = [
  {
    seq: 1,
    event: {
      type: "user_message",
      text: "我们这批 500 件大货运到美国运费大概多少钱？",
    },
  },
  {
    seq: 2,
    event: {
      type: "thought_chunk",
      text: "先检索运费规则文档并执行 policy-check 校验。",
    },
  },
  {
    seq: 3,
    event: {
      type: "tool_call",
      tool_call_id: "tc-kb-1",
      title: "read_file: docs/freight-policy.md",
      kind: "read",
      status: "completed",
    },
  },
  {
    seq: 4,
    event: {
      type: "tool_call",
      tool_call_id: "tc-cli-2",
      title: "Bash: policy-check --stage fulfillment --country US",
      kind: "command",
      status: "completed",
    },
  },
  {
    seq: 5,
    event: {
      type: "tool_call_update",
      tool_call_id: "tc-cli-2",
      status: "completed",
      content: "PASS: freight_quote_guard=require_carton_weight",
    },
  },
  {
    seq: 6,
    event: {
      type: "agent_message_chunk",
      text: "大货运费大约 850 美元，具体看船期。",
    },
  },
];

const SAMPLE_SAVED_PROMPTS: DebugSavedPrompt[] = [
  {
    id: "sp-freight",
    label: "大货运费口径校验",
    question: "我们这批 500 件大货运到美国运费大概多少钱？",
    mode: "synthetic",
    scenario: {
      brand: "Acme Studio",
      country: "US",
      stage: "售后跟进",
    },
    createdAt: 1_700_000_000_000,
  },
  {
    id: "sp-cust",
    label: "Alex 加单交期",
    question: "老客户返单 300 件多久能发？",
    mode: "customer",
    customerId: "cust-88",
    customerName: "Alex",
    channel: "whatsapp",
    createdAt: 1_700_000_100_000,
  },
];

describe("PrecisionOpsDebugTab pure helpers", () => {
  it("picks 业务回复 / sales bot as default target bot", () => {
    expect(pickDefaultDebugBotId(SAMPLE_BOTS)).toBe("bot-reply");
    expect(pickDefaultDebugBotId([SAMPLE_BOTS[0]])).toBe("bot-ops");
    expect(pickDefaultDebugBotId([])).toBe("");
  });

  it("merges and deduplicates sequenced events in ascending order", () => {
    const merged = mergeDebugEvents(
      [SAMPLE_EVENTS[2], SAMPLE_EVENTS[0]],
      [SAMPLE_EVENTS[1], SAMPLE_EVENTS[0]],
    );
    expect(merged.map((e) => e.seq)).toEqual([1, 2, 3]);
  });

  it("groups events into debug turns with tool summaries", () => {
    const turns = buildDebugTurns(SAMPLE_EVENTS);
    expect(turns).toHaveLength(1);
    expect(turns[0].question).toContain("500 件大货");
    expect(turns[0].thoughts).toEqual([
      "先检索运费规则文档并执行 policy-check 校验。",
    ]);
    expect(turns[0].toolSteps).toHaveLength(2);
    expect(turns[0].assistantReply).toBe("大货运费大约 850 美元，具体看船期。");
    expect(turns[0].toolSummary).toContain("read_file: docs/freight-policy.md");
    expect(turns[0].toolSummary).toContain(
      "Bash: policy-check --stage fulfillment --country US",
    );
    expect(formatDebugToolSummary([])).toBeUndefined();
  });

  it("builds distinct context signatures and human-readable saved prompt summaries", () => {
    const sig1 = buildDebugContextSignature({
      botId: "bot-reply",
      mode: "synthetic",
      scenario: { brand: "Acme Studio", country: "US", stage: "首次咨询" },
    });
    const sig2 = buildDebugContextSignature({
      botId: "bot-reply",
      mode: "synthetic",
      scenario: { brand: "Beta Labs", country: "EU", stage: "方案评估" },
    });
    expect(sig1).not.toBe(sig2);

    expect(formatSavedPromptContextSummary(SAMPLE_SAVED_PROMPTS[0], true)).toBe(
      "模拟 · Acme Studio / US / 售后跟进",
    );
    expect(formatSavedPromptContextSummary(SAMPLE_SAVED_PROMPTS[1], true)).toBe(
      "真实客户 · Alex (cust-88)",
    );
  });
});

describe("PrecisionOpsDebugTab SSR rendering", () => {
  it("renders synthetic scenario inputs, safety banner, saved prompts counter, tool diagnostics, reply actions, and correction badge", () => {
    const html = renderToStaticMarkup(
      createElement(PrecisionOpsDebugTab, {
        spaceId: "space-sales",
        spaceName: "示例业务组",
        bots: SAMPLE_BOTS,
        isZh: true,
        onOpenBotChat: () => {},
        initialState: {
          mode: "synthetic",
          scenario: {
            brand: "Acme Studio",
            country: "US",
            stage: "售后跟进",
            notes: "客户要求提前给运费估价",
          },
          session: SAMPLE_SESSION,
          events: SAMPLE_EVENTS,
          savedPrompts: SAMPLE_SAVED_PROMPTS,
          defaultToolsOpen: true,
          correctionByTurnId: {
            "user-1": {
              messageId: "msg-99",
              botId: "bot-reply",
              botName: "业务回复",
              botHandle: "sales-reply",
              delivered: true,
              correction: "不要提前估价，须先核对规则文档。",
              sentAt: 1_700_000_200_000,
            },
          },
        },
      }),
    );

    // Safety pill bar
    expect(html).toContain('data-testid="ops-debug-safety-banner"');
    expect(html).toContain(
      "只读试考 · 仅本人可见 · 不写入客户记忆 · 不外发任何客户消息",
    );

    // Mode toggles & generic synthetic scenario inputs
    expect(html).toContain('data-testid="ops-debug-mode-synthetic"');
    expect(html).toContain('data-testid="ops-debug-mode-customer"');
    expect(html).toContain("模拟场景");
    expect(html).toContain("真实客户（只读）");
    expect(html).toContain('data-testid="ops-debug-scenario-brand"');
    expect(html).toContain('data-testid="ops-debug-scenario-country"');
    expect(html).toContain('data-testid="ops-debug-scenario-stage"');
    expect(html).toContain("Acme Studio");
    expect(html).toContain("US");
    expect(html).toContain("售后跟进");

    // Saved prompts toolbar trigger & reset sandbox button
    expect(html).toContain('data-testid="ops-debug-saved-prompts-trigger"');
    expect(html).toContain("常用考题 (2)");
    expect(html).toContain('data-testid="ops-debug-reset-btn"');
    expect(html).toContain("新开干净沙盒");

    // Tool diagnostics accordion showing knowledge docs & policy-check output
    expect(html).toContain('data-testid="ops-debug-tool-diagnostics"');
    expect(html).toContain("read_file: docs/freight-policy.md");
    expect(html).toContain("Bash: policy-check --stage fulfillment --country US");
    expect(html).toContain("PASS: freight_quote_guard=require_carton_weight");

    // Action bar under assistant reply
    expect(html).toContain('data-testid="ops-debug-correct-btn"');
    expect(html).toContain("纠偏");
    expect(html).toContain('data-testid="ops-debug-rerun-btn"');
    expect(html).toContain("重跑这题");
    expect(html).toContain('data-testid="ops-debug-save-prompt-btn"');
    expect(html).toContain("存为常用考题");

    // Inline delivery status badge + jump to mother Bot chat
    expect(html).toContain('data-testid="ops-debug-correction-badge"');
    expect(html).toContain(
      "已发给「业务回复」更新规则/知识库，落库后点「重跑这题」即可验证",
    );
    expect(html).toContain('data-testid="ops-debug-jump-bot-chat-btn"');

    // Composer
    expect(html).toContain('data-testid="ops-debug-composer-input"');
    expect(html).toContain('data-testid="ops-debug-send-btn"');
  });

  it("renders real customer (read-only) mode with recent customers picker and manual customerId/threadId inputs", () => {
    const html = renderToStaticMarkup(
      createElement(PrecisionOpsDebugTab, {
        spaceId: "space-sales",
        spaceName: "示例业务组",
        bots: SAMPLE_BOTS,
        isZh: true,
        initialState: {
          mode: "customer",
          customerId: "cust-88",
          customerName: "Alex (Outdoor Co.)",
          threadId: "thr-42",
          channel: "whatsapp",
          customers: [
            {
              customerId: "cust-88",
              customerName: "Alex (Outdoor Co.)",
              threadId: "thr-42",
              channel: "whatsapp",
              lastTurnAt: 1_700_000_000_000,
              sessionCount: 4,
            },
            {
              customerId: "cust-99",
              customerName: "Elena",
              threadId: null,
              channel: "email",
              lastTurnAt: 1_700_000_000_000,
              sessionCount: 2,
            },
          ],
        },
      }),
    );

    expect(html).toContain('data-testid="ops-debug-customer-bar"');
    expect(html).toContain('data-testid="ops-debug-customer-search"');
    expect(html).toContain('data-testid="ops-debug-customer-id-input"');
    expect(html).toContain('data-testid="ops-debug-thread-id-input"');
    expect(html).toContain('data-testid="ops-debug-customer-pick-cust-88"');
    expect(html).toContain("Alex (Outdoor Co.)");
    expect(html).toContain("whatsapp");
    expect(html).toContain("Elena");
    expect(html).toContain("email");
    expect(html).toContain("只读试考 · 仅本人可见 · 不写入客户记忆 · 不外发任何客户消息");
  });

  it("renders DebugToolDiagnosticsCard collapsed by default and expanded when requested", () => {
    const turns = buildDebugTurns(SAMPLE_EVENTS);
    const collapsed = renderToStaticMarkup(
      createElement(DebugToolDiagnosticsCard, {
        steps: turns[0].toolSteps,
        isZh: true,
        defaultOpen: false,
      }),
    );
    expect(collapsed).toContain('data-testid="ops-debug-tool-diagnostics"');
    expect(collapsed).toContain("诊断 · 2 步");
    expect(collapsed).not.toContain('data-testid="ops-debug-tool-diagnostics-body"');

    const expanded = renderToStaticMarkup(
      createElement(DebugToolDiagnosticsCard, {
        steps: turns[0].toolSteps,
        isZh: true,
        defaultOpen: true,
      }),
    );
    expect(expanded).toContain('data-testid="ops-debug-tool-diagnostics-body"');
    expect(expanded).toContain("docs/freight-policy.md");
  });
});
