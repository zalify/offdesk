import { describe, expect, it } from "vitest";

import { AGENT_AVATARS } from "./agentAvatars";
import {
  AGENT_AVATAR_SETS,
  BLOUB_COLORS,
  BLOUB_EXPRESSIONS,
  BLOUB_MATERIALS,
  BLOUB_PREVIEW_SAMPLES,
  BLOUB_SHAPES,
  GLASS_AVATARS,
  GLASS_DESK_SRC,
  autoBloubAvatar,
  autoGlassAvatar,
  glassAvatarById,
  parseAgentAvatarSet,
  resolveBloubAvatar,
  resolveGlassAvatar,
} from "./agentAvatarSets";

describe("agent avatar sets", () => {
  it("has the desk figures first, so a Hub with nothing saved keeps them", () => {
    expect(AGENT_AVATAR_SETS.map((set) => set.id)).toEqual(["standin", "glass", "bloub"]);
    expect(parseAgentAvatarSet(undefined)).toEqual({
      set: "standin",
      glass: {},
      bloub: {},
      bloubMaterial: "flat",
    });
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

  it("gives every line of work exactly one Bloub shape and covers all built-in presets", () => {
    expect(BLOUB_SHAPES).toHaveLength(14);
    expect(BLOUB_MATERIALS.map((m) => m.id)).toEqual(["flat", "plush", "sticker", "matrix"]);
    expect(BLOUB_COLORS).toHaveLength(11);
    expect(BLOUB_EXPRESSIONS).toHaveLength(9);
    expect(BLOUB_PREVIEW_SAMPLES).toHaveLength(3);
    const roles = BLOUB_SHAPES.flatMap((def) => def.roles);
    expect([...roles].sort()).toEqual(AGENT_AVATARS.map((avatar) => avatar.id).sort());
  });

  it("picks by line of work, else the same one for the same name", () => {
    expect(autoGlassAvatar("开发助手").id).toBe("sphere-blue");
    expect(autoGlassAvatar("阿强", "写发布说明和文案").id).toBe("scallop-orange");
    expect(autoGlassAvatar("Product PM").id).toBe("clover-violet");
    expect(autoGlassAvatar("Zed").id).toBe(autoGlassAvatar(" zed ").id);

    expect(autoBloubAvatar("开发助手")).toEqual({
      shape: "cloud",
      material: "flat",
      color: "blue",
      expression: "natural",
    });
    expect(autoBloubAvatar("Product PM", undefined, "plush")).toEqual({
      shape: "squircle",
      material: "plush",
      color: "purple",
      expression: "natural",
    });
    expect(autoBloubAvatar("Zed")).toEqual(autoBloubAvatar(" zed "));
  });

  it("reads the set and the picks, and drops what it does not know", () => {
    expect(
      parseAgentAvatarSet(
        JSON.stringify({ set: "glass", picks: { a1: "egg-red", a2: "nothing", a3: 4 } }),
      ),
    ).toEqual({ set: "glass", glass: { a1: "egg-red" }, bloub: {}, bloubMaterial: "flat" });

    expect(
      parseAgentAvatarSet(
        JSON.stringify({
          set: "bloub",
          bloubMaterial: "plush",
          bloub: {
            a1: { shape: "ghost", material: "sticker", color: "purple", expression: "smile" },
            a2: { shape: "nope", color: "bad" },
            a3: "invalid",
          },
        }),
      ),
    ).toEqual({
      set: "bloub",
      glass: {},
      bloubMaterial: "plush",
      bloub: {
        a1: { shape: "ghost", material: "sticker", color: "purple", expression: "smile" },
      },
    });

    // Picks are kept while the other set is in use
    expect(parseAgentAvatarSet(JSON.stringify({ picks: { a1: "egg-red" } }))).toEqual({
      set: "standin",
      glass: { a1: "egg-red" },
      bloub: {},
      bloubMaterial: "flat",
    });
    expect(parseAgentAvatarSet(JSON.stringify({ set: "paper" })).set).toBe("standin");
    expect(parseAgentAvatarSet("{oops").set).toBe("standin");
    expect(parseAgentAvatarSet("[]").set).toBe("standin");
  });

  it("draws the picked character, a preview over it, else the automatic one", () => {
    const choice = {
      set: "glass" as const,
      glass: { a1: "egg-red" },
      bloub: { a1: { shape: "octopus" as const, material: "matrix" as const } },
      bloubMaterial: "plush" as const,
    };
    const agent = { id: "a1", name: "开发助手" };
    expect(resolveGlassAvatar(choice, agent).id).toBe("egg-red");
    expect(resolveGlassAvatar(choice, agent, "cube-cream").id).toBe("cube-cream");
    expect(resolveGlassAvatar(choice, agent, null).id).toBe("sphere-blue");
    expect(resolveGlassAvatar(choice, { id: "a2", name: "开发助手" }).id).toBe("sphere-blue");
    expect(glassAvatarById("nothing")).toBeNull();

    // Bloub: saved pick uses shape defaultColor when color omitted, and inherits default material when omitted
    expect(resolveBloubAvatar(choice, agent)).toEqual({
      shape: "octopus",
      material: "matrix",
      color: "orange",
      expression: "natural",
    });
    expect(
      resolveBloubAvatar(choice, agent, { shape: "ghost", color: "pink", expression: "curious" }),
    ).toEqual({
      shape: "ghost",
      material: "plush",
      color: "pink",
      expression: "curious",
    });
    expect(resolveBloubAvatar(choice, agent, null)).toEqual({
      shape: "cloud",
      material: "plush",
      color: "blue",
      expression: "natural",
    });
  });
});
