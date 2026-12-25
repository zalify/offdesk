import { describe, expect, it } from "vitest";
import { summarizeTools, toolKind } from "./toolSummary";

const tools = (...names: (string | undefined)[]) => names.map((tool_name) => ({ tool_name }));

describe("summarizeTools", () => {
  it("says what ran, commands and edits before reads", () => {
    expect(summarizeTools(tools("Read", "Bash", "Bash", "Edit"), true)).toBe(
      "运行了 2 条命令，改了 1 次文件，查看了 1 次文件",
    );
    expect(summarizeTools(tools("Bash", "Bash"), false)).toBe("Ran 2 commands");
    expect(summarizeTools(tools("Bash", "Read", "Grep"), false)).toBe(
      "Ran 1 command, looked at files 2 times",
    );
  });

  it("knows the same tool under each agent's name", () => {
    for (const name of ["Bash", "shell", "exec_command", "run_shell_command", "run_command"]) {
      expect(toolKind(name)).toBe("command");
    }
    expect(toolKind("apply_patch")).toBe("edit");
    expect(toolKind("mcp__acme__list")).toBe("other");
  });

  it("falls back to a count of tools", () => {
    expect(summarizeTools(tools(undefined, "mcp__acme__list"), true)).toBe("用了 2 次工具");
    expect(summarizeTools(tools(undefined), false)).toBe("Used 1 tool");
  });
});
