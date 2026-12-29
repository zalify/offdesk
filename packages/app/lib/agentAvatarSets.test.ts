import { describe, expect, it } from "vitest";

import { AGENT_AVATARS } from "./agentAvatars";
import {
  BLOUB_COLORS,
  BLOUB_EXPRESSIONS,
  BLOUB_MATERIALS,
  BLOUB_PREVIEW_SAMPLES,
  BLOUB_SHAPES,
  autoBloubAvatar,
  parseAgentAvatarSet,
  resolveBloubAvatar,
} from "./agentAvatarSets";

describe("agent characters", () => {
  it("has nothing picked on a Hub with nothing saved", () => {
    expect(parseAgentAvatarSet(undefined)).toEqual({ bloub: {}, bloubMaterial: "flat" });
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
    expect(autoBloubAvatar("开发助手")).toEqual({
      shape: "cloud",
      material: "flat",
      color: "purple",
      expression: "natural",
    });
    expect(autoBloubAvatar("Product PM", undefined, "plush")).toEqual({
      shape: "squircle",
      material: "plush",
      color: "red",
      expression: "natural",
    });
    expect(autoBloubAvatar("Zed")).toEqual(autoBloubAvatar(" zed "));
    // Two of one line of work share the shape and differ in colour
    expect(autoBloubAvatar("app全栈工程师").shape).toBe("cloud");
    expect(autoBloubAvatar("app全栈工程师").color).not.toBe(autoBloubAvatar("开发助手").color);
    // A line of work picked by hand (the CLI's `--avatar`) wins over the guess from the name
    expect(autoBloubAvatar("开发助手", undefined, "flat", "design").shape).toBe("flower");
  });

  it("reads the picks, and drops what it does not know or what an earlier version kept", () => {
    expect(
      parseAgentAvatarSet(
        JSON.stringify({
          set: "glass",
          picks: { a1: "egg-red" },
          bloubMaterial: "plush",
          bloub: {
            a1: { shape: "ghost", material: "sticker", color: "purple", expression: "smile" },
            a2: { shape: "nope", color: "bad" },
            a3: "invalid",
          },
        }),
      ),
    ).toEqual({
      bloubMaterial: "plush",
      bloub: {
        a1: { shape: "ghost", material: "sticker", color: "purple", expression: "smile" },
      },
    });
    const none = { bloub: {}, bloubMaterial: "flat" };
    expect(parseAgentAvatarSet(JSON.stringify({ set: "glass", picks: { a1: "egg-red" } }))).toEqual(none);
    expect(parseAgentAvatarSet("{oops")).toEqual(none);
    expect(parseAgentAvatarSet("[]")).toEqual(none);
  });

  it("draws the picked character, a preview over it, else the automatic one", () => {
    const choice = {
      bloub: { a1: { shape: "octopus" as const, material: "matrix" as const } },
      bloubMaterial: "plush" as const,
    };
    const agent = { id: "a1", name: "开发助手" };
    // A saved pick takes its shape's colour when it has none, and the default finish likewise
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
      color: "purple",
      expression: "natural",
    });
  });
});
