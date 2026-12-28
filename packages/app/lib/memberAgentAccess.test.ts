import { describe, expect, it } from "vitest";
import type { BotShare } from "./botSharesApi";
import {
  canShareAgent,
  isEmptyPlan,
  memberSharesIn,
  parseMonthlyLimit,
  planMemberAccess,
} from "./memberAgentAccess";

function share(id: string, bot: string, member: string, monthly: number | null = 20): BotShare {
  return {
    id,
    bot_id: bot,
    member_id: member,
    member_name: member,
    tools: [],
    mcp_servers: {},
    network_domains: [],
    instructions: null,
    monthly_usd: monthly,
    state: "active",
    created_at: 1,
    updated_at: 1,
    folder: "",
    usage: null,
  };
}

describe("a member's use of the AI employees in a project", () => {
  const all = [share("s1", "bot-a", "lin"), share("s2", "bot-b", "lin", null), share("s3", "bot-a", "zhou"), share("s4", "bot-z", "lin")];

  it("only counts the member's shares among the project's AI employees", () => {
    expect(memberSharesIn(all, "lin", ["bot-a", "bot-b", "bot-c"]).map((s) => s.id)).toEqual(["s1", "s2"]);
    expect(memberSharesIn(all, "chen", ["bot-a"])).toEqual([]);
  });

  it("plans what to share, change and stop", () => {
    const mine = memberSharesIn(all, "lin", ["bot-a", "bot-b", "bot-c"]);
    expect(planMemberAccess(mine, ["bot-a", "bot-c"], 20)).toEqual({
      create: ["bot-c"],
      update: [],
      remove: ["s2"],
    });
    expect(planMemberAccess(mine, ["bot-a", "bot-b"], 50)).toEqual({
      create: [],
      update: [
        { id: "s1", monthly_usd: 50 },
        { id: "s2", monthly_usd: 50 },
      ],
      remove: [],
    });
    // Turning it off stops every share
    expect(planMemberAccess(mine, [], null)).toEqual({ create: [], update: [], remove: ["s1", "s2"] });
    expect(isEmptyPlan(planMemberAccess([mine[0]], ["bot-a"], 20))).toBe(true);
    expect(isEmptyPlan(planMemberAccess(mine, ["bot-a"], 20))).toBe(false);
  });

  it("reads the monthly limit", () => {
    expect(parseMonthlyLimit(" 20 ")).toEqual({ ok: true, value: 20 });
    expect(parseMonthlyLimit("")).toEqual({ ok: true, value: null });
    expect(parseMonthlyLimit("0")).toEqual({ ok: true, value: 0 });
    expect(parseMonthlyLimit("-1")).toEqual({ ok: false });
    expect(parseMonthlyLimit("abc")).toEqual({ ok: false });
  });

  it("shares only Claude's AI employees", () => {
    expect(canShareAgent({ engine: "claude" })).toBe(true);
    expect(canShareAgent({ engine: null })).toBe(true);
    expect(canShareAgent({ engine: "codex" })).toBe(false);
  });
});
