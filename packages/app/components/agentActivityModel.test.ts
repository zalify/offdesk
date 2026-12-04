import { describe, expect, it } from "vitest";
import { parseSemanticTool, summarizeToolRun, type ActivityStep } from "./agentActivityModel";

describe("parseSemanticTool", () => {
  it("parses file reads with shortened paths", () => {
    const res = parseSemanticTool({
      kind: "tool",
      title: "read_file: /home/chareice/projects/webmux/docs/STYLEGUIDE.md",
    });
    expect(res.category).toBe("read");
    expect(res.verb).toBe("Read");
    expect(res.target).toBe("docs/STYLEGUIDE.md");
  });

  it("parses shell commands cleanly", () => {
    const res = parseSemanticTool({
      kind: "tool",
      title: "run_command: git status -sb",
    });
    expect(res.category).toBe("command");
    expect(res.verb).toBe("Ran");
    expect(res.target).toBe("git status -sb");
    expect(res.isCommand).toBe(true);
  });

  it("parses edits and searches", () => {
    expect(parseSemanticTool({ kind: "tool", title: "edit_file: src/app.tsx" })).toMatchObject({
      category: "edit",
      verb: "Edited",
      target: "src/app.tsx",
    });
    expect(parseSemanticTool({ kind: "tool", title: "grep_search: agent_sessions" })).toMatchObject({
      category: "search",
      verb: "Searched",
      target: "agent_sessions",
    });
  });
});

describe("summarizeToolRun", () => {
  it("groups settled runs into semantic counts and failed tally", () => {
    const steps: ActivityStep[] = [
      { key: "1", kind: "tool", title: "read_file: /a/b/c.ts", status: "completed", text: "" },
      { key: "2", kind: "tool", title: "read_file: /a/b/d.ts", status: "completed", text: "" },
      { key: "3", kind: "tool", title: "Bash: cargo test", status: "error", text: "failed" },
    ];
    const summary = summarizeToolRun(steps, false);
    expect(summary.headline).toBe("Read 2 files · Ran 1 command");
    expect(summary.failedCount).toBe(1);
  });

  it("shows live verb for an active running step", () => {
    const steps: ActivityStep[] = [
      { key: "1", kind: "tool", title: "run_command: git diff", status: "running", text: "" },
    ];
    const summary = summarizeToolRun(steps, true);
    expect(summary.headline).toBe("Running git diff");
  });
});
