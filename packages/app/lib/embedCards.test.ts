import { describe, expect, it } from "vitest";
import {
  buildFallbackBriefingBlock,
  collectQueryStatusEntities,
  mergeHostStatusMap,
  parseOffdeskCardsBlock,
  resolveCardNavigateInput,
  resolveCardOverlayState,
  splitMessageWithOffdeskCards,
} from "./embedCards";

const VALID_CARDS_JSON = JSON.stringify(
  {
    version: 1,
    kind: "morning_briefing",
    snapshotAt: "2026-12-26T08:30:00+08:00",
    summary: {
      totalAuthorized: 12,
      omittedByPriority: { P2: 4, P3: 6 },
    },
    items: [
      {
        entityType: "customer",
        entityId: "cust_01J9Z1234567",
        priority: "P0",
        title: "Acme Apparel",
        subtitle: "WhatsApp · 2h 未回复",
        reason: "客户昨晚询问 500 件重磅卫衣报价与打样周期",
        nextStep: "发送阶梯报价并确认克重偏好",
        actionLabel: "去回复 →",
        issueVersion: "v2",
        navigate: {
          target: "customer",
          customerId: "cust_01J9Z1234567",
          channel: "whatsapp",
          threadId: "thr_99",
        },
      },
      {
        entityType: "customer",
        entityId: "cust_01J9Z7654321",
        priority: "P1",
        title: "Nordic Studio",
        reason: "样品签收 3 天未跟进",
      },
    ],
  },
  null,
  2,
);

describe("embedCards parser & splitter", () => {
  it("parses valid offdesk-cards v1 JSON blocks cleanly", () => {
    const block = parseOffdeskCardsBlock(VALID_CARDS_JSON);
    expect(block).not.toBeNull();
    expect(block?.version).toBe(1);
    expect(block?.kind).toBe("morning_briefing");
    expect(block?.snapshotAt).toBe("2026-12-26T08:30:00+08:00");
    expect(block?.summary).toEqual({
      totalAuthorized: 12,
      omittedByPriority: { P2: 4, P3: 6 },
    });
    expect(block?.items).toHaveLength(2);
    expect(block?.items[0].priority).toBe("P0");
    expect(block?.items[0].navigate?.threadId).toBe("thr_99");
  });

  it("rejects malformed JSON, unsupported versions, and __all__ entityIds", () => {
    expect(parseOffdeskCardsBlock("{broken json")).toBeNull();
    expect(
      parseOffdeskCardsBlock(
        JSON.stringify({ version: 2, kind: "morning_briefing", items: [] }),
      ),
    ).toBeNull();
    expect(
      parseOffdeskCardsBlock(
        JSON.stringify({
          version: 1,
          kind: "morning_briefing",
          items: [
            {
              entityType: "customer",
              entityId: "__all__",
              priority: "P0",
              title: "All",
            },
          ],
        }),
      ),
    ).toBeNull();
    // Empty items array IS valid
    expect(
      parseOffdeskCardsBlock(
        JSON.stringify({ version: 1, kind: "evening_summary", items: [] }),
      ),
    ).toEqual({
      version: 1,
      kind: "evening_summary",
      items: [],
    });
  });

  it("splits markdown into alternating prose and cards segments, falling back cleanly on malformed blocks", () => {
    const md = [
      "早上好，以下为今日优先事项：",
      "",
      "```offdesk-cards",
      VALID_CARDS_JSON,
      "```",
      "",
      "如需补充详情请告诉我。",
      "",
      "```offdesk-cards",
      "{ not valid json",
      "```",
    ].join("\n");

    const segments = splitMessageWithOffdeskCards(md);
    expect(segments).toHaveLength(3);
    expect(segments[0]).toEqual({
      type: "prose",
      text: "早上好，以下为今日优先事项：",
    });
    expect(segments[1].type).toBe("cards");
    if (segments[1].type === "cards") {
      expect(segments[1].block.items).toHaveLength(2);
    }
    expect(segments[2].type).toBe("prose");
    if (segments[2].type === "prose") {
      expect(segments[2].text).toContain("如需补充详情请告诉我。");
      expect(segments[2].text).toContain("{ not valid json");
    }
  });

  it("falls back to prose for unclosed streaming offdesk-cards fences without crashing", () => {
    const streaming = '今日概览：\n```offdesk-cards\n{"version":1,"kind":"morning_briefing"';
    const segments = splitMessageWithOffdeskCards(streaming);
    expect(segments).toHaveLength(1);
    expect(segments[0].type).toBe("prose");
  });
});

describe("embedCards entity collection, status overlay & fallback", () => {
  it("collects deduplicated entities from both offdesk-cards and kitik://customer links, capped at 50", () => {
    const md1 = [
      "```offdesk-cards",
      VALID_CARDS_JSON,
      "```",
      "另见 [Acme Apparel](kitik://customer/cust_01J9Z1234567) 与 [Beta Co](kitik://customer/cust_01J9Z9999999?channel=email)。",
      "```md",
      "[忽略代码块](kitik://customer/cust_01J9Z8888888)",
      "```",
    ].join("\n");

    const collected = collectQueryStatusEntities([md1]);
    expect(collected).toEqual([
      {
        entityType: "customer",
        entityId: "cust_01J9Z1234567",
        since: "2026-12-26T08:30:00+08:00",
        issueVersion: "v2",
      },
      {
        entityType: "customer",
        entityId: "cust_01J9Z7654321",
        since: "2026-12-26T08:30:00+08:00",
      },
      {
        entityType: "customer",
        entityId: "cust_01J9Z9999999",
      },
    ]);

    // Verify hard cap of 50
    const manyLinks = Array.from(
      { length: 65 },
      (_, i) => `[C${i}](kitik://customer/cust_${String(i).padStart(8, "0")})`,
    ).join(" ");
    expect(collectQueryStatusEntities([manyLinks])).toHaveLength(50);
  });

  it("merges host status map immutably and masks unavailable cards to prevent stale-privilege leaks", () => {
    const prev = {
      cust_1: { state: "open" as const },
    };
    const merged = mergeHostStatusMap(prev, {
      cust_1: { state: "done", label: "✅ 已处理", updatedAt: "2026-12-26T09:00:00Z" },
      "customer:cust_2": { state: "reopened", label: "有新消息" },
      cust_3: { state: "unavailable" },
    });

    // Original map is NOT mutated
    expect(prev.cust_1.state).toBe("open");

    expect(
      resolveCardOverlayState({ entityType: "customer", entityId: "cust_1" }, merged),
    ).toEqual({
      state: "done",
      label: "✅ 已处理",
      updatedAt: "2026-12-26T09:00:00Z",
      masked: false,
      navigable: true,
      muted: true,
    });

    expect(
      resolveCardOverlayState({ entityType: "customer", entityId: "cust_2" }, merged),
    ).toEqual({
      state: "reopened",
      label: "有新消息",
      masked: false,
      navigable: true,
      muted: false,
    });

    // Unavailable MUST be masked and non-navigable
    expect(
      resolveCardOverlayState({ entityType: "customer", entityId: "cust_3" }, merged),
    ).toEqual({
      state: "unavailable",
      masked: true,
      navigable: false,
      muted: true,
    });

    // Unknown defaults to open, unmasked, navigable
    expect(
      resolveCardOverlayState({ entityType: "customer", entityId: "cust_4" }, merged),
    ).toEqual({
      state: "open",
      masked: false,
      navigable: true,
      muted: false,
    });
  });

  it("resolves navigation inputs for customer, message, and generic entity cards", () => {
    const block = parseOffdeskCardsBlock(VALID_CARDS_JSON)!;
    expect(resolveCardNavigateInput(block.items[0])).toEqual({
      target: "customer",
      customerId: "cust_01J9Z1234567",
      targetType: "customer",
      targetId: "cust_01J9Z1234567",
      channel: "whatsapp",
      threadId: "thr_99",
    });

    expect(
      resolveCardNavigateInput({
        entityType: "ticket",
        entityId: "tkt_12345678",
        priority: "P2",
        title: "Refund review",
      }),
    ).toEqual({
      target: "entity",
      targetType: "ticket",
      targetId: "tkt_12345678",
    });
  });

  it("builds deterministic fallback briefing block when auto-briefing fails or times out", () => {
    const fallback = buildFallbackBriefingBlock("节点暂时离线");
    expect(fallback).toEqual({
      version: 1,
      kind: "morning_briefing",
      items: [],
      isFallback: true,
      fallbackReason: "节点暂时离线",
    });
    expect(buildFallbackBriefingBlock().fallbackReason).toBeTruthy();
  });
});
