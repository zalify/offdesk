import { describe, expect, it } from "vitest";

import { parseAgentAvatarChoices, resolveAgentAvatar } from "./agentAvatarChoice";
import { AGENT_AVATARS, agentAvatarById, autoAgentAvatar } from "./agentAvatars";

describe("agent avatars", () => {
  it("has 20 portraits with unique ids, each a self-contained SVG image", () => {
    expect(AGENT_AVATARS).toHaveLength(20);
    expect(new Set(AGENT_AVATARS.map((a) => a.id)).size).toBe(20);
    for (const avatar of AGENT_AVATARS) {
      expect(avatar.src.startsWith("data:image/svg+xml,")).toBe(true);
      const svg = decodeURIComponent(avatar.src.slice("data:image/svg+xml,".length));
      expect(svg).toContain('viewBox="0 0 64 64"');
      expect(svg).not.toMatch(/<script|<image|<foreignObject|href|<text/i);
    }
  });

  it("picks by what the name or role says the Agent does", () => {
    expect(autoAgentAvatar("开发助手").id).toBe("dev");
    expect(autoAgentAvatar("阿强", "写发布说明和文案").id).toBe("writing");
    expect(autoAgentAvatar("Product PM").id).toBe("product");
    expect(autoAgentAvatar("ODK开发", "全能工程师").id).toBe("dev");
  });

  it("matches English keywords as words, not inside other words", () => {
    // "pm" must not match "development"; "ui" must not match "builder".
    expect(autoAgentAvatar("Development lead").id).not.toBe("product");
    expect(autoAgentAvatar("Builder").id).not.toBe("design");
  });

  it("gives an unrecognized name the same portrait every time", () => {
    const first = autoAgentAvatar("小明");
    expect(autoAgentAvatar("小明")).toBe(first);
    expect(autoAgentAvatar(" 小明 ")).toBe(first);
  });

  it("prefers the picked portrait and ignores unknown ids", () => {
    const choices = parseAgentAvatarChoices(JSON.stringify({ a1: "night", a2: "nope", a3: 7 }));
    expect(choices).toEqual({ a1: "night" });
    expect(resolveAgentAvatar(choices, { id: "a1", name: "开发助手" }).id).toBe("night");
    expect(resolveAgentAvatar(choices, { id: "a2", name: "开发助手" }).id).toBe("dev");
    expect(parseAgentAvatarChoices("not json")).toEqual({});
    expect(parseAgentAvatarChoices("[1]")).toEqual({});
    expect(agentAvatarById("missing")).toBeNull();
  });
});
