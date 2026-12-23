import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("./orchestrationApi", () => ({ orchRequest: vi.fn() }));

import { orchRequest } from "./orchestrationApi";
import {
  bindBotSessionScope,
  createBotMemory,
  createBotMemoryScope,
  getTeamRules,
  getTerminalDossier,
  listBotMemoryScopes,
  putTeamRules,
  searchBotMemories,
  setMemoryPinned,
  type BotMemory,
  type BotMemoryScope,
} from "./botDossierApi";
import { bindBotSessionScope as bindFromTerminalBotsApi } from "./terminalBotsApi";
import {
  buildMemoryScopeOptions,
  filterMemoriesClientSide,
  stripMemoryScopePrefix,
} from "@/components/PrecisionAgentDossierPanel.web";

const request = vi.mocked(orchRequest);

beforeEach(() => {
  request.mockReset();
  request.mockResolvedValue(undefined);
});

describe("botDossierApi Memory v2 helpers", () => {
  it("pins a memory and reads the dossier of one conversation", async () => {
    await setMemoryPinned("bot/1", "m/1", true);
    expect(request).toHaveBeenLastCalledWith(
      "PATCH",
      "/api/terminal-bots/bot%2F1/memories/m%2F1",
      { pinned: true },
    );
    await getTerminalDossier("t/1");
    expect(request).toHaveBeenLastCalledWith(
      "GET",
      "/api/terminal-bots/by-terminal/t%2F1/dossier",
      undefined,
      undefined,
    );
  });

  it("searchBotMemories sends encoded query, limit, and optional scope and unwraps envelope", async () => {
    const sample: BotMemory = {
      id: "m1",
      bot_id: "bot/1",
      topic: "quote",
      text: "SKU AB-123 quoted $4.20 FOB",
      created_at: 1000,
      updated_at: 1000,
      forgotten_at: null,
      scope_key: "c:alex",
      kind: "note",
      source: "extract",
      evidence: "we agreed on $4.20 FOB for AB-123",
      pinned: true,
    };
    request.mockResolvedValueOnce({ memories: [sample] });

    const res = await searchBotMemories("bot/1", "报价 AB-123", {
      limit: 15,
      scope: "c:alex",
    });
    expect(res).toEqual([sample]);
    expect(request).toHaveBeenLastCalledWith(
      "GET",
      "/api/terminal-bots/bot%2F1/memories/search?q=%E6%8A%A5%E4%BB%B7+AB-123&limit=15&scope=c%3Aalex",
      undefined,
      undefined,
    );
  });

  it("searchBotMemories omits scope when null/empty and handles raw array responses", async () => {
    request.mockResolvedValueOnce([]);
    const res = await searchBotMemories("b1", " 交期 ", { scope: null });
    expect(res).toEqual([]);
    expect(request).toHaveBeenLastCalledWith(
      "GET",
      "/api/terminal-bots/b1/memories/search?q=%E4%BA%A4%E6%9C%9F",
      undefined,
      undefined,
    );
  });

  it("createBotMemory sends only defined optional v2 fields", async () => {
    request.mockResolvedValueOnce({ id: "m1" });
    await createBotMemory("b1", {
      topic: "pricing",
      text: "MOQ 500",
      global: true,
      kind: "decision",
      pinned: true,
    });
    expect(request).toHaveBeenLastCalledWith("POST", "/api/terminal-bots/b1/memories", {
      topic: "pricing",
      text: "MOQ 500",
      global: true,
      kind: "decision",
      pinned: true,
    });

    await createBotMemory("b1", { topic: "note", text: "plain" });
    expect(request).toHaveBeenLastCalledWith("POST", "/api/terminal-bots/b1/memories", {
      topic: "note",
      text: "plain",
    });
  });

  it("listBotMemoryScopes and createBotMemoryScope unwrap envelopes cleanly", async () => {
    const scope: BotMemoryScope = {
      scope_key: "c:alex",
      label: "Alex",
      aliases: ["亚历克斯"],
      memory_count: 3,
      created_at: 1000,
    };
    request.mockResolvedValueOnce({ scopes: [scope] });
    await expect(listBotMemoryScopes("b 1")).resolves.toEqual([scope]);
    expect(request).toHaveBeenLastCalledWith(
      "GET",
      "/api/terminal-bots/b%201/scopes",
      undefined,
      undefined,
    );

    request.mockResolvedValueOnce({ scope });
    await expect(
      createBotMemoryScope("b 1", { label: " Alex ", aliases: ["亚历克斯"] }),
    ).resolves.toEqual(scope);
    expect(request).toHaveBeenLastCalledWith("POST", "/api/terminal-bots/b%201/scopes", {
      label: "Alex",
      aliases: ["亚历克斯"],
    });
  });

  it("bindBotSessionScope updates or clears a session's bound customer scope", async () => {
    expect(bindFromTerminalBotsApi).toBe(bindBotSessionScope);
    request.mockResolvedValueOnce({
      terminal_id: "t/1",
      scope_key: "c:alex",
      binding_version: 2,
    });
    await expect(
      bindBotSessionScope("b1", "t/1", { scope_key: null, label: " Alex " }),
    ).resolves.toEqual({
      terminal_id: "t/1",
      scope_key: "c:alex",
      binding_version: 2,
    });
    expect(request).toHaveBeenLastCalledWith(
      "PUT",
      "/api/terminal-bots/b1/sessions/t%2F1/scope",
      { scope_key: null, label: "Alex" },
    );

    request.mockResolvedValueOnce({
      terminal_id: "t1",
      scope_key: null,
      binding_version: 3,
    });
    await bindBotSessionScope("b1", "t1", { scope_key: null });
    expect(request).toHaveBeenLastCalledWith(
      "PUT",
      "/api/terminal-bots/b1/sessions/t1/scope",
      { scope_key: null },
    );
  });

  it("getTeamRules and putTeamRules route Space-scoped vs global team rules cleanly", async () => {
    request.mockResolvedValueOnce({
      space_id: "space/sales",
      text: "EXW USD only",
      updated_at: 1000,
    });
    await getTeamRules("space/sales");
    expect(request).toHaveBeenLastCalledWith(
      "GET",
      "/api/spaces/space%2Fsales/team-rules",
      undefined,
      undefined,
    );

    const ac = new AbortController();
    request.mockResolvedValueOnce({
      space_id: null,
      text: "Global rule",
      updated_at: 1000,
    });
    await getTeamRules(ac.signal);
    expect(request).toHaveBeenLastCalledWith(
      "GET",
      "/api/team-rules",
      undefined,
      ac.signal,
    );

    request.mockResolvedValueOnce({
      space_id: "space-sales",
      text: "Updated",
      updated_at: 2000,
      bumped_bots: 3,
    });
    await putTeamRules("Updated", "space-sales");
    expect(request).toHaveBeenLastCalledWith(
      "PUT",
      "/api/spaces/space-sales/team-rules",
      { text: "Updated" },
    );

    request.mockResolvedValueOnce({
      space_id: null,
      text: "Global updated",
      updated_at: 2001,
      bumped_bots: 5,
    });
    await putTeamRules("Global updated");
    expect(request).toHaveBeenLastCalledWith("PUT", "/api/team-rules", {
      text: "Global updated",
    });
  });
});

describe("PrecisionAgentDossierPanel memory scope helpers", () => {
  const mems: BotMemory[] = [
    {
      id: "1",
      bot_id: "b1",
      topic: "factory",
      text: "Standard MOQ is 500 pcs",
      created_at: 1,
      updated_at: 1,
      forgotten_at: null,
      scope_key: null,
    },
    {
      id: "2",
      bot_id: "b1",
      topic: "quote",
      text: "SKU AB-123 quoted $4.20 FOB",
      created_at: 2,
      updated_at: 2,
      forgotten_at: null,
      scope_key: "c:alex",
      source: "extract",
      evidence: "Agreed $4.20 FOB on AB-123",
    },
    {
      id: "3",
      bot_id: "b1",
      topic: "packaging",
      text: "Needs kraft gift box",
      created_at: 3,
      updated_at: 3,
      forgotten_at: null,
      scope_key: "c:danny",
    },
  ];

  it("buildMemoryScopeOptions merges Hub scopes and memory-only scope keys with accurate counts", () => {
    const scopes: BotMemoryScope[] = [
      {
        scope_key: "c:alex",
        label: "Alex",
        aliases: [],
        memory_count: 1,
        created_at: 1,
      },
    ];
    const withCustomerScope: BotMemory[] = [
      ...mems,
      {
        id: "4",
        bot_id: "b1",
        topic: "prefs",
        text: "Prefers FOB Shenzhen",
        created_at: 4,
        updated_at: 4,
        forgotten_at: null,
        scope_key: "customer:cust_8899",
      },
    ];
    expect(stripMemoryScopePrefix("customer:cust_8899")).toBe("cust_8899");
    expect(stripMemoryScopePrefix("c:alex")).toBe("alex");
    expect(buildMemoryScopeOptions(scopes, withCustomerScope)).toEqual([
      { scopeKey: "c:alex", label: "Alex", count: 1 },
      { scopeKey: "c:danny", label: "danny", count: 1 },
      { scopeKey: "customer:cust_8899", label: "cust_8899", count: 1 },
    ]);
  });

  it("filterMemoriesClientSide isolates global vs customer scopes and matches topic/text/evidence", () => {
    expect(filterMemoriesClientSide(mems, "all", "").map((m) => m.id)).toEqual([
      "1",
      "2",
      "3",
    ]);
    expect(filterMemoriesClientSide(mems, "global", "").map((m) => m.id)).toEqual([
      "1",
    ]);
    expect(filterMemoriesClientSide(mems, "c:alex", "").map((m) => m.id)).toEqual([
      "2",
    ]);
    expect(filterMemoriesClientSide(mems, "all", "AB-123 FOB").map((m) => m.id)).toEqual([
      "2",
    ]);
    expect(filterMemoriesClientSide(mems, "c:danny", "AB-123").map((m) => m.id)).toEqual([]);
  });
});
