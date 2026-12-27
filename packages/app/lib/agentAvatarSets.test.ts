import { describe, expect, it } from "vitest";

import { AGENT_AVATARS } from "./agentAvatars";
import {
  AGENT_AVATAR_SETS,
  GLASS_AVATARS,
  GLASS_DESK_SRC,
  autoGlassAvatar,
  glassAvatarById,
  parseAgentAvatarSet,
  resolveGlassAvatar,
} from "./agentAvatarSets";

describe("agent avatar sets", () => {
  it("has the desk figures first, so a Hub with nothing saved keeps them", () => {
    expect(AGENT_AVATAR_SETS.map((set) => set.id)).toEqual(["standin", "glass"]);
    expect(parseAgentAvatarSet(undefined)).toEqual({ set: "standin", glass: {} });
  });

  it("has nine glass characters, each with its own picture, and one desk", () => {
    expect(GLASS_AVATARS).toHaveLength(9);
    expect(new Set(GLASS_AVATARS.map((def) => def.id)).size).toBe(9);
    expect(new Set(GLASS_AVATARS.map((def) => def.src)).size).toBe(9);
    for (const def of GLASS_AVATARS) {
      expect(def.src).toMatch(/\.jpg/);
      expect(def.bg).toMatch(/^#[0-9A-F]{6}$/);
      expect(def.tint).toMatch(/^#[0-9A-F]{6}$/);
      // Both eyes are inside the picture
      const [x, y, gap] = def.eyes;
      expect(x - gap).toBeGreaterThan(20);
      expect(x + gap).toBeLessThan(80);
      expect(y).toBeGreaterThan(25);
      expect(y).toBeLessThan(70);
    }
    expect(GLASS_DESK_SRC).toMatch(/desk.*\.jpg/);
  });

  it("gives every line of work exactly one glass character", () => {
    const roles = GLASS_AVATARS.flatMap((def) => def.roles);
    expect([...roles].sort()).toEqual(AGENT_AVATARS.map((avatar) => avatar.id).sort());
  });

  it("picks by line of work, else the same one for the same name", () => {
    expect(autoGlassAvatar("开发助手").id).toBe("sphere-blue");
    expect(autoGlassAvatar("阿强", "写发布说明和文案").id).toBe("scallop-orange");
    expect(autoGlassAvatar("Product PM").id).toBe("clover-violet");
    expect(autoGlassAvatar("Zed").id).toBe(autoGlassAvatar(" zed ").id);
  });

  it("reads the set and the picks, and drops what it does not know", () => {
    expect(
      parseAgentAvatarSet(
        JSON.stringify({ set: "glass", picks: { a1: "egg-red", a2: "nothing", a3: 4 } }),
      ),
    ).toEqual({ set: "glass", glass: { a1: "egg-red" } });
    // Picks are kept while the other set is in use
    expect(parseAgentAvatarSet(JSON.stringify({ picks: { a1: "egg-red" } }))).toEqual({
      set: "standin",
      glass: { a1: "egg-red" },
    });
    expect(parseAgentAvatarSet(JSON.stringify({ set: "paper" })).set).toBe("standin");
    expect(parseAgentAvatarSet("{oops").set).toBe("standin");
    expect(parseAgentAvatarSet("[]").set).toBe("standin");
  });

  it("draws the picked character, a preview over it, else the automatic one", () => {
    const choice = { set: "glass" as const, glass: { a1: "egg-red" } };
    const agent = { id: "a1", name: "开发助手" };
    expect(resolveGlassAvatar(choice, agent).id).toBe("egg-red");
    expect(resolveGlassAvatar(choice, agent, "cube-cream").id).toBe("cube-cream");
    expect(resolveGlassAvatar(choice, agent, null).id).toBe("sphere-blue");
    expect(resolveGlassAvatar(choice, { id: "a2", name: "开发助手" }).id).toBe("sphere-blue");
    expect(glassAvatarById("nothing")).toBeNull();
  });
});
