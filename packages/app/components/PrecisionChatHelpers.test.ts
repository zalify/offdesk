import { describe, expect, it } from "vitest";
import { helpersLabel, partitionHelpers, workingHelpers } from "./PrecisionChatHelpers.web";
import type { SwarmMemberInfo } from "@/lib/terminalTranscriptApi";

describe("PrecisionChatHelpers", () => {
  const sample: SwarmMemberInfo[] = [
    {
      name: "backend",
      conversation_id: "c-1",
      model: "gemini-3-pro",
      state: "working",
    },
    {
      name: "frontend",
      conversation_id: "c-2",
      model: "claude-opus-4-6",
      state: "working",
    },
    {
      name: "verifier",
      conversation_id: "c-3",
      state: "idle",
    },
    {
      name: "old-helper",
      conversation_id: "c-4",
      state: "stopped",
    },
  ];

  it("counts who works, then live idle helpers, then ended", () => {
    expect(workingHelpers(sample)).toBe(2);
    expect(workingHelpers(undefined)).toBe(0);
    expect(helpersLabel(sample, true)).toBe("2 个帮手");
    expect(helpersLabel(sample, false)).toBe("2 helpers");
    const idleAndEnded = sample.slice(2);
    expect(helpersLabel(idleAndEnded, true)).toBe("1 个帮手");
    const ended = sample.slice(3);
    expect(helpersLabel(ended, true)).toBe("1 个帮手");
    expect(helpersLabel(ended, false)).toBe("1 helper");
  });

  it("partitions live helpers (working before idle) separately from historical ended helpers", () => {
    const { active, ended } = partitionHelpers([sample[2], sample[3], sample[0], sample[1]]);
    expect(active.map((m) => m.name)).toEqual(["backend", "frontend", "verifier"]);
    expect(ended.map((m) => m.name)).toEqual(["old-helper"]);
  });
});
