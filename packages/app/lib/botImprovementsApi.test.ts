import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("./orchestrationApi", () => ({ orchRequest: vi.fn() }));

import { orchRequest } from "./orchestrationApi";
import {
  buildChatMessageImprovementPayload,
  createBotImprovement,
  dismissBotImprovement,
  formatImprovementAreaLabel,
  formatImprovementStatusLabel,
  getBotImprovement,
  getBotImprovementConfig,
  linkBotImprovement,
  listBotImprovements,
  resolveBotImprovement,
  truncateMessagePreview,
  updateBotImprovementConfig,
  verifyBotImprovement,
  type BotImprovementRow,
} from "./botImprovementsApi";

const request = vi.mocked(orchRequest);

function makeImprovement(
  overrides: Partial<BotImprovementRow> = {},
): BotImprovementRow {
  return {
    id: "imp_1",
    seq: 42,
    ref_code: "I-42",
    space_id: "space_1",
    area: "rule",
    key_label: "moq-quote-format",
    observation: "Always show tiered MOQ pricing in USD upfront.",
    status: "open",
    severity: "urgent",
    occurrence_count: 3,
    distinct_bots_count: 2,
    distinct_tasks_count: 2,
    linked_work_item_ref: null,
    maintainer_bot_id: "bot_webmux",
    resolution_note: null,
    last_notified_at: null,
    first_seen_at: 1_700_000_000_000,
    last_seen_at: 1_700_000_500_000,
    updated_at: 1_700_000_500_000,
    ...overrides,
  };
}

beforeEach(() => {
  request.mockReset();
  request.mockResolvedValue(undefined);
});

describe("botImprovementsApi REST client", () => {
  it("createBotImprovement trims fields and omits empty optionals", async () => {
    const sample = makeImprovement();
    const expected = { improvement: sample, created: true, reopened: false };
    request.mockResolvedValueOnce(expected);

    await expect(
      createBotImprovement({
        observation: "  Quote tiered MOQ upfront  ",
        area: "rule",
        key: "  moq-quote  ",
        urgent: true,
        bot_id: " bot_sales ",
        space_id: " space_1 ",
        evidence_ref: " chat-msg:m1 ",
        work_item_ref: " ODK-12 ",
        source: "user",
      }),
    ).resolves.toEqual(expected);

    expect(request).toHaveBeenLastCalledWith("POST", "/api/bot-improvements", {
      observation: "Quote tiered MOQ upfront",
      area: "rule",
      key: "moq-quote",
      urgent: true,
      bot_id: "bot_sales",
      space_id: "space_1",
      evidence_ref: "chat-msg:m1",
      work_item_ref: "ODK-12",
      source: "user",
    });

    request.mockResolvedValueOnce(expected);
    await createBotImprovement({
      observation: "Minimal observation",
      key: "   ",
      bot_id: "",
      space_id: "   ",
    });
    expect(request).toHaveBeenLastCalledWith("POST", "/api/bot-improvements", {
      observation: "Minimal observation",
    });
  });

  it("listBotImprovements serializes query params and normalizes counts", async () => {
    const sample = makeImprovement();
    request.mockResolvedValueOnce({
      improvements: [sample],
      counts: {
        open: 4,
        linked: 2,
        verifying: 1,
        resolved: 5,
        dismissed: 1,
        ready: 2,
      },
    });

    const ac = new AbortController();
    const res = await listBotImprovements(
      {
        status: "open",
        area: "tool",
        space_id: " space_1 ",
        bot_id: " bot_1 ",
        q: " timeout ",
        ready_only: true,
        limit: 50,
      },
      ac.signal,
    );

    expect(res.improvements).toEqual([sample]);
    expect(res.counts).toEqual({
      open: 4,
      linked: 2,
      verifying: 1,
      resolved: 5,
      dismissed: 1,
      ready: 2,
    });
    expect(request).toHaveBeenLastCalledWith(
      "GET",
      "/api/bot-improvements?status=open&area=tool&space_id=space_1&bot_id=bot_1&q=timeout&ready_only=true&limit=50",
      undefined,
      ac.signal,
    );

    request.mockResolvedValueOnce({});
    const empty = await listBotImprovements();
    expect(empty).toEqual({
      improvements: [],
      counts: {
        open: 0,
        linked: 0,
        verifying: 0,
        resolved: 0,
        dismissed: 0,
        ready: 0,
      },
    });
    expect(request).toHaveBeenLastCalledWith(
      "GET",
      "/api/bot-improvements",
      undefined,
      undefined,
    );
  });

  it("getBotImprovement encodes ref/id and normalizes missing events", async () => {
    const sample = makeImprovement();
    const ac = new AbortController();
    request.mockResolvedValueOnce({ improvement: sample, events: undefined });

    const detail = await getBotImprovement("I-42", ac.signal);
    expect(detail).toEqual({ improvement: sample, events: [] });
    expect(request).toHaveBeenLastCalledWith(
      "GET",
      "/api/bot-improvements/I-42",
      undefined,
      ac.signal,
    );
  });

  it("link, verify, resolve, and dismiss call exact routes and unwrap either response shape", async () => {
    const linked = makeImprovement({
      status: "linked",
      linked_work_item_ref: "ODK-99",
    });
    request.mockResolvedValueOnce({ improvement: linked });
    await expect(linkBotImprovement("I-42", " ODK-99 ")).resolves.toEqual(
      linked,
    );
    expect(request).toHaveBeenLastCalledWith(
      "POST",
      "/api/bot-improvements/I-42/link",
      { work_item_ref: "ODK-99" },
    );

    const verifying = makeImprovement({ status: "verifying" });
    request.mockResolvedValueOnce(verifying);
    await expect(
      verifyBotImprovement("imp/1", " Deployed to staging "),
    ).resolves.toEqual(verifying);
    expect(request).toHaveBeenLastCalledWith(
      "POST",
      "/api/bot-improvements/imp%2F1/verify",
      { note: "Deployed to staging" },
    );

    const resolved = makeImprovement({ status: "resolved" });
    request.mockResolvedValueOnce({ improvement: resolved });
    await expect(resolveBotImprovement("I-42", "   ")).resolves.toEqual(
      resolved,
    );
    expect(request).toHaveBeenLastCalledWith(
      "POST",
      "/api/bot-improvements/I-42/resolve",
      {},
    );

    const dismissed = makeImprovement({ status: "dismissed" });
    request.mockResolvedValueOnce(dismissed);
    await expect(
      dismissBotImprovement("I-42", " Duplicate of I-10 "),
    ).resolves.toEqual(dismissed);
    expect(request).toHaveBeenLastCalledWith(
      "POST",
      "/api/bot-improvements/I-42/dismiss",
      { reason: "Duplicate of I-10" },
    );
  });

  it("getBotImprovementConfig and updateBotImprovementConfig call /config", async () => {
    const cfg = {
      default_maintainer: "webmux",
      space_maintainers: { "space-sales": "sales-ops" },
    };
    request.mockResolvedValueOnce(cfg);
    const ac = new AbortController();
    await expect(getBotImprovementConfig(ac.signal)).resolves.toEqual(cfg);
    expect(request).toHaveBeenLastCalledWith(
      "GET",
      "/api/bot-improvements/config",
      undefined,
      ac.signal,
    );

    request.mockResolvedValueOnce(cfg);
    await expect(
      updateBotImprovementConfig({
        default_maintainer: "webmux",
        space_maintainers: { "space-sales": "sales-ops", "space-old": null },
      }),
    ).resolves.toEqual(cfg);
    expect(request).toHaveBeenLastCalledWith(
      "PUT",
      "/api/bot-improvements/config",
      {
        default_maintainer: "webmux",
        space_maintainers: { "space-sales": "sales-ops", "space-old": null },
      },
    );
  });
});

describe("botImprovementsApi formatting and payload helpers", () => {
  it("formats area labels in Chinese and English", () => {
    expect(formatImprovementAreaLabel("unknown", true)).toBe("自动判断");
    expect(formatImprovementAreaLabel("unknown", false)).toBe("Auto");
    expect(formatImprovementAreaLabel("rule", true)).toBe("规则约束");
    expect(formatImprovementAreaLabel("rule", false)).toBe("Rule");
    expect(formatImprovementAreaLabel("tool", true)).toBe("工具能力");
    expect(formatImprovementAreaLabel("tool", false)).toBe("Tool");
    expect(formatImprovementAreaLabel("skill", true)).toBe("Skill 流程");
    expect(formatImprovementAreaLabel("skill", false)).toBe("Skill");
    expect(formatImprovementAreaLabel("knowledge", true)).toBe("知识记忆");
    expect(formatImprovementAreaLabel("knowledge", false)).toBe("Knowledge");
    expect(formatImprovementAreaLabel("platform", true)).toBe("平台问题");
    expect(formatImprovementAreaLabel("platform", false)).toBe("Platform");
  });

  it("formats status labels in Chinese and English", () => {
    expect(formatImprovementStatusLabel("open", true)).toBe("待处理");
    expect(formatImprovementStatusLabel("open", false)).toBe("Open");
    expect(formatImprovementStatusLabel("linked", true)).toBe("已关联");
    expect(formatImprovementStatusLabel("linked", false)).toBe("Linked");
    expect(formatImprovementStatusLabel("verifying", true)).toBe("待验证");
    expect(formatImprovementStatusLabel("verifying", false)).toBe("Verifying");
    expect(formatImprovementStatusLabel("resolved", true)).toBe("已解决");
    expect(formatImprovementStatusLabel("resolved", false)).toBe("Resolved");
    expect(formatImprovementStatusLabel("dismissed", true)).toBe("已忽略");
    expect(formatImprovementStatusLabel("dismissed", false)).toBe("Dismissed");
  });

  it("buildChatMessageImprovementPayload builds user urgent payload with evidence_ref", () => {
    const withNote = buildChatMessageImprovementPayload({
      messageId: "msg-123",
      messagePreview: "Here is the   price:\n$12 per unit",
      note: "Don't quote without asking MOQ first",
      area: "rule",
      botId: "bot-sales",
      spaceId: "space-jiashun",
    });

    expect(withNote).toEqual({
      observation:
        "Don't quote without asking MOQ first\n\n[原回复] Here is the price: $12 per unit",
      area: "rule",
      source: "user",
      urgent: true,
      evidence_ref: "chat-msg:msg-123",
      bot_id: "bot-sales",
      space_id: "space-jiashun",
    });

    const withoutNote = buildChatMessageImprovementPayload({
      messageId: "msg-456",
      messagePreview: "Tool timed out after 5s.",
      botId: null,
      spaceId: null,
    });

    expect(withoutNote).toEqual({
      observation: "用户标记该回复需要改进：Tool timed out after 5s.",
      area: "unknown",
      source: "user",
      urgent: true,
      evidence_ref: "chat-msg:msg-456",
    });
  });

  it("truncateMessagePreview collapses whitespace and clips cleanly", () => {
    expect(truncateMessagePreview("  hello \n\t world  ", 20)).toBe(
      "hello world",
    );
    const clipped = truncateMessagePreview("a".repeat(300), 20);
    expect(clipped.length).toBe(20);
    expect(clipped.endsWith("…")).toBe(true);
  });
});
