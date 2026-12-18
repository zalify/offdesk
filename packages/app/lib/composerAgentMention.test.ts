import { describe, expect, it } from "vitest";
import type { PrecisionAgentMember } from "@/components/PrecisionDesktopShell.web";
import {
  applyAgentMention,
  buildMentionDispatchPrompt,
  extractInlineMentionQuery,
  filterMentionAgents,
  parseLeadingAgentDispatch,
  stripLeadingAgentMention,
} from "./composerAgentMention";

const AGENTS: PrecisionAgentMember[] = [
  {
    id: "b1",
    terminalId: "t1",
    machineId: "m1",
    name: "ODK开发",
    handle: "odk",
    role: "ODK全栈主程",
    spaceId: "sp-odk",
    status: "working",
  },
  {
    id: "b2",
    terminalId: "t2",
    machineId: "m1",
    name: "ODK PM",
    handle: "odk-pm",
    role: "产品经理",
    spaceId: "sp-odk",
    status: "idle",
  },
  {
    id: "b3",
    terminalId: "t3",
    machineId: "m1",
    name: "销售",
    handle: "zalify-sales-en",
    role: "独立站报价顾问",
    spaceId: "sp-zalify",
    status: "offline",
  },
];

describe("composerAgentMention", () => {
  it("extracts leading and inline @mention queries while ignoring emails", () => {
    expect(extractInlineMentionQuery("@")).toEqual({
      query: "",
      start: 0,
      end: 1,
      isLeading: true,
    });
    expect(extractInlineMentionQuery("@odk-p")).toEqual({
      query: "odk-p",
      start: 0,
      end: 6,
      isLeading: true,
    });
    expect(extractInlineMentionQuery("请帮我同步给 @odk")).toEqual({
      query: "odk",
      start: 7,
      end: 11,
      isLeading: false,
    });
    expect(extractInlineMentionQuery("contact dev@zalify.com")).toBeNull();
  });

  it("filters and ranks agents by handle, name, and role", () => {
    const byHandle = filterMentionAgents(AGENTS, "odk-");
    expect(byHandle.map((a) => a.handle)).toEqual(["odk-pm"]);

    const byChineseName = filterMentionAgents(AGENTS, "销售");
    expect(byChineseName.map((a) => a.id)).toEqual(["b3"]);

    const byRole = filterMentionAgents(AGENTS, "产品");
    expect(byRole.map((a) => a.id)).toEqual(["b2"]);

    // Current space agents sort ahead of other spaces even if offline
    const zalifyFirst = filterMentionAgents(AGENTS, "", "sp-zalify");
    expect(zalifyFirst[0]?.id).toBe("b3");
  });

  it("applies mention cleanly and preserves trailing text", () => {
    const match = extractInlineMentionQuery("请 @odk 看看", 6)!;
    const res = applyAgentMention("请 @odk 看看", match, "odk-pm");
    expect(res.nextValue).toBe("请 @odk-pm 看看");
    expect(res.nextCursor).toBe("请 @odk-pm ".length);
  });

  it("detects leading @agent dispatch vs mid-sentence mention", () => {
    const leading = parseLeadingAgentDispatch("@odk-pm 整理一下这份 PRD", AGENTS);
    expect(leading?.agent.id).toBe("b2");
    expect(leading?.handle).toBe("odk-pm");
    expect(leading?.body).toBe("整理一下这份 PRD");

    // Mid-sentence @agent is NOT a leading dispatch
    expect(
      parseLeadingAgentDispatch("帮我把这份方案发给 @odk-pm 看一下", AGENTS),
    ).toBeNull();

    expect(stripLeadingAgentMention("@odk-pm 整理一下")).toBe("整理一下");
  });

  it("builds a concise context-enriched dispatch prompt", () => {
    const prompt = buildMentionDispatchPrompt({
      body: "把这份需求写成 PRD",
      sourceThreadTitle: "ODK重构",
      sourceThreadRef: "ODK-12",
      recentMessages: [
        { role: "user", text: "输入框加上 @agent 功能" },
        { role: "assistant", text: "行首派活 + 句中提及最顺手" },
      ],
      isZh: true,
    });
    expect(prompt).toContain("ODK-12 · ODK重构");
    expect(prompt).toContain("输入框加上 @agent 功能");
    expect(prompt).toContain("请处理：把这份需求写成 PRD");
  });
});
