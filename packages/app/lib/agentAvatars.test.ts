import { describe, expect, it } from "vitest";

import { parseAgentAvatarChoices, resolveAgentAvatar } from "./agentAvatarChoice";
import {
  AGENT_AVATARS,
  AGENT_AVATAR_BG_COLORS,
  agentAvatarById,
  agentAvatarSrc,
  autoAgentAvatar,
  autoAgentAvatarBg,
} from "./agentAvatars";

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

  it("gives multiple dev Bots distinct background colors based on their names", () => {
    const odk = resolveAgentAvatar({}, { id: "1", name: "ODK开发", role: "ODK的全能工程师" });
    const horow = resolveAgentAvatar({}, { id: "2", name: "horow", role: "开发工程师" });
    const app = resolveAgentAvatar({}, { id: "3", name: "app全栈工程师", role: "全栈开发" });

    expect(odk.id).toBe("dev");
    expect(horow.id).toBe("dev");
    expect(app.id).toBe("dev");
    expect(new Set([odk.bg, horow.bg, app.bg]).size).toBe(3);

    // Same name always maps to the same color across devices (trimmed & case-insensitive)
    expect(autoAgentAvatarBg("ODK开发")).toBe(odk.bg);
    expect(autoAgentAvatarBg(" odk开发 ")).toBe(odk.bg);

    // Re-colored SVG replaces the background rect fill cleanly
    const svg = decodeURIComponent(odk.src.slice("data:image/svg+xml,".length));
    expect(svg).toContain(`<rect width="64" height="64" fill="${odk.bg}"/>`);
    expect(agentAvatarSrc(odk.avatar, AGENT_AVATAR_BG_COLORS[1])).toContain(
      encodeURIComponent(`fill="${AGENT_AVATAR_BG_COLORS[1]}"`),
    );
  });

  it("prefers picked portraits, background colors, and custom images while rejecting unsafe URLs", () => {
    const pngUrl = "data:image/png;base64,iVBORw0KGgo=";
    const choices = parseAgentAvatarChoices(
      JSON.stringify({
        a1: "night",
        a2: "nope",
        a3: 7,
        a4: { avatarId: "design", bg: "#ffd84d" },
        a5: { bg: "#7dd3fc" },
        a6: { bg: "javascript:alert(1)", imageUrl: "javascript:alert(1)" },
        a7: { avatarId: "research", bg: "#6ee7b7", imageUrl: pngUrl },
      }),
    );
    expect(choices).toEqual({
      a1: { avatarId: "night", bg: null },
      a4: { avatarId: "design", bg: "#FFD84D" },
      a5: { avatarId: null, bg: "#7DD3FC" },
      a7: { avatarId: "research", bg: "#6EE7B7", imageUrl: pngUrl },
    });
    expect(resolveAgentAvatar(choices, { id: "a1", name: "开发助手" }).id).toBe("night");
    expect(resolveAgentAvatar(choices, { id: "a2", name: "开发助手" }).id).toBe("dev");
    const a4 = resolveAgentAvatar(choices, { id: "a4", name: "开发助手" });
    expect(a4.id).toBe("design");
    expect(a4.bg).toBe("#FFD84D");
    const a5 = resolveAgentAvatar(choices, { id: "a5", name: "开发助手" });
    expect(a5.id).toBe("dev");
    expect(a5.bg).toBe("#7DD3FC");
    const a7 = resolveAgentAvatar(choices, { id: "a7", name: "开发助手" });
    expect(a7.id).toBe("custom");
    expect(a7.src).toBe(pngUrl);
    expect(a7.isCustomImage).toBe(true);
    expect(parseAgentAvatarChoices("not json")).toEqual({});
    expect(parseAgentAvatarChoices("[1]")).toEqual({});
    expect(agentAvatarById("missing")).toBeNull();
  });
});
