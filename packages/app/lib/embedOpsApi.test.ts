import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("./orchestrationApi", () => ({ orchRequest: vi.fn() }));

import { orchRequest } from "./orchestrationApi";
import {
  getEmbedActiveLocks,
  getEmbedConsultWhitelist,
  getEmbedOpsOverview,
  getEmbedOpsSessionTranscript,
  listEmbedOpsGaps,
  listEmbedOpsSessions,
  promoteEmbedGapToRule,
  promoteEmbedGapToWorkItem,
  putEmbedConsultWhitelist,
  revokeEmbedCustomerAccess,
} from "./embedOpsApi";

const request = vi.mocked(orchRequest);

beforeEach(() => {
  request.mockReset();
  request.mockResolvedValue(undefined);
});

describe("embedOpsApi client", () => {
  it("getEmbedOpsOverview builds space_id and days query params", async () => {
    const ac = new AbortController();
    request.mockResolvedValueOnce({ spaceId: "sp-sales", days: 14 });
    await getEmbedOpsOverview({ spaceId: "sp-sales", days: 14 }, ac.signal);
    expect(request).toHaveBeenLastCalledWith(
      "GET",
      "/api/embed-ops/overview?space_id=sp-sales&days=14",
      undefined,
      ac.signal,
    );

    await getEmbedOpsOverview();
    expect(request).toHaveBeenLastCalledWith(
      "GET",
      "/api/embed-ops/overview",
      undefined,
      undefined,
    );
  });

  it("listEmbedOpsGaps encodes optional space_id and tenant", async () => {
    await listEmbedOpsGaps({ spaceId: "sp 1", tenant: "jiashun" });
    expect(request).toHaveBeenLastCalledWith(
      "GET",
      "/api/embed-ops/gaps?space_id=sp+1&tenant=jiashun",
      undefined,
      undefined,
    );
  });

  it("promoteEmbedGapToWorkItem and promoteEmbedGapToRule post JSON payloads", async () => {
    const workItemInput = {
      botId: "bot-mother",
      spaceId: "sp-sales",
      fingerprint: "fp-1",
      topic: "防晒帽 MOQ",
      question: "100顶起订还是300顶？",
      title: "补充防晒帽 MOQ 梯度",
      doneMeans: "更新报价手册并回复业务员",
    };
    await promoteEmbedGapToWorkItem(workItemInput);
    expect(request).toHaveBeenLastCalledWith(
      "POST",
      "/api/embed-ops/gaps/promote-work-item",
      workItemInput,
    );

    const ruleInput = {
      target: "team_rule" as const,
      spaceId: "sp-sales",
      fingerprint: "fp-1",
      ruleText: "防晒帽标准款起订量 100 顶，定制 Logo 300 顶。",
    };
    await promoteEmbedGapToRule(ruleInput);
    expect(request).toHaveBeenLastCalledWith(
      "POST",
      "/api/embed-ops/gaps/promote-rule",
      ruleInput,
    );
  });

  it("listEmbedOpsSessions and getEmbedOpsSessionTranscript encode filters and sessionId", async () => {
    await listEmbedOpsSessions({
      spaceId: "sp-sales",
      member: "mary",
      customer: "cust-88",
      limit: 50,
    });
    expect(request).toHaveBeenLastCalledWith(
      "GET",
      "/api/embed-ops/sessions?space_id=sp-sales&member=mary&customer=cust-88&limit=50",
      undefined,
      undefined,
    );

    await getEmbedOpsSessionTranscript("sess/123");
    expect(request).toHaveBeenLastCalledWith(
      "GET",
      "/api/embed-ops/sessions/sess%2F123/transcript",
      undefined,
      undefined,
    );
  });

  it("getEmbedConsultWhitelist, putEmbedConsultWhitelist, and revokeEmbedCustomerAccess call expected routes", async () => {
    await getEmbedConsultWhitelist("sp-sales");
    expect(request).toHaveBeenLastCalledWith(
      "GET",
      "/api/embed-ops/consult-whitelist?space_id=sp-sales",
      undefined,
      undefined,
    );

    await putEmbedConsultWhitelist({
      spaceId: "sp-sales",
      allowedBotIds: ["bot-81b4"],
    });
    expect(request).toHaveBeenLastCalledWith(
      "PUT",
      "/api/embed-ops/consult-whitelist",
      { spaceId: "sp-sales", allowedBotIds: ["bot-81b4"] },
    );

    await revokeEmbedCustomerAccess({
      tenantId: "jiashun",
      externalUserId: "mary",
      customerId: "cust-88",
    });
    expect(request).toHaveBeenLastCalledWith(
      "POST",
      "/api/embed-ops/revoke-customer",
      { tenantId: "jiashun", externalUserId: "mary", customerId: "cust-88" },
    );

    const ac = new AbortController();
    await getEmbedActiveLocks(
      {
        tenantId: "jiashun",
        customerId: "cust-88",
        spaceId: "sp-sales",
        windowSecs: 900,
      },
      ac.signal,
    );
    expect(request).toHaveBeenLastCalledWith(
      "GET",
      "/api/embed/active-locks?tenantId=jiashun&customerId=cust-88&spaceId=sp-sales&windowSecs=900",
      undefined,
      ac.signal,
    );
  });
});
