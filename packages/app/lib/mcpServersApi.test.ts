import { describe, expect, it } from "vitest";
import {
  findMcpCallback,
  importMcpJson,
  joinCommandLine,
  mcpErrorText,
  mcpServerTarget,
  parsePairs,
  splitCommandLine,
} from "./mcpServersApi";

describe("splitCommandLine", () => {
  it("splits words and keeps quoted spaces", () => {
    expect(splitCommandLine(`npx -y "@scope/pkg" --dir 'a b'  x\\ y`)).toEqual([
      "npx",
      "-y",
      "@scope/pkg",
      "--dir",
      "a b",
      "x y",
    ]);
    expect(splitCommandLine("   ")).toEqual([]);
    expect(splitCommandLine(`run ""`)).toEqual(["run", ""]);
  });

  it("round-trips through joinCommandLine", () => {
    const words = ["/Applications/My App/bin", "--name", 'say "hi"', ""];
    expect(splitCommandLine(joinCommandLine(words))).toEqual(words);
  });
});

describe("parsePairs", () => {
  it("reads KEY=value and Name: value lines", () => {
    expect(parsePairs("A=1\n\n B = x=y \nbad line", "=")).toEqual({
      pairs: { A: "1", B: "x=y" },
      bad: ["bad line"],
    });
    expect(parsePairs("Authorization: Bearer a:b", ":").pairs).toEqual({
      Authorization: "Bearer a:b",
    });
  });
});

describe("importMcpJson", () => {
  it("reads a README's mcpServers snippet", () => {
    expect(
      importMcpJson(
        JSON.stringify({
          mcpServers: {
            github: { command: "npx", args: ["-y", "pkg"], env: { TOKEN: "t" } },
          },
        }),
      ),
    ).toEqual({
      name: "github",
      spec: { transport: "stdio", command: "npx", args: ["-y", "pkg"], env: { TOKEN: "t" } },
    });
  });

  it("reads a bare map with a remote server", () => {
    expect(
      importMcpJson(`{"linear": {"type": "sse", "url": "https://x.test/sse", "headers": {"A": "b"}}}`),
    ).toEqual({
      name: "linear",
      spec: { transport: "sse", url: "https://x.test/sse", headers: { A: "b" } },
    });
  });

  it("refuses what isn't a server", () => {
    expect(importMcpJson("not json")).toBeNull();
    expect(importMcpJson(`{"mcpServers": {}}`)).toBeNull();
    expect(importMcpJson(`{"x": {"args": []}}`)).toBeNull();
  });
});

describe("display helpers", () => {
  it("shows a server's target and the hub's words", () => {
    expect(
      mcpServerTarget({ name: "a", transport: "stdio", command: "npx", args: ["-y", "a b"], enabled: true }),
    ).toBe('npx -y "a b"');
    expect(mcpServerTarget({ name: "b", transport: "http", url: "https://x", enabled: true })).toBe(
      "https://x",
    );
    expect(mcpErrorText(new Error("503: The machine is offline"))).toBe("The machine is offline");
    expect(mcpErrorText(new Error("404: "), true)).toBe("升级 Hub 后才能在这里管理 MCP 服务");
  });
});

describe("findMcpCallback", () => {
  it("finds the sign-in's callback on its port in copied text", () => {
    const url = "http://localhost:60557/callback?code=abc&state=s1&iss=https%3A%2F%2Fapp.zalify.com%2Fapi%2Fauth";
    expect(findMcpCallback(url, 60557)).toBe(url);
    expect(findMcpCallback(`地址：${url} 复制好了`, 60557)).toBe(url);
    expect(findMcpCallback("http://127.0.0.1:60557/callback?error=access_denied&state=s1", 60557)).toBe(
      "http://127.0.0.1:60557/callback?error=access_denied&state=s1",
    );
    expect(findMcpCallback(url, 60558)).toBeNull();
    expect(findMcpCallback("http://localhost:60557/callback?state=s1", 60557)).toBeNull();
    expect(findMcpCallback("https://example.com/callback?code=abc", 60557)).toBeNull();
  });
});

