import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("./orchestrationApi", () => ({ orchRequest: vi.fn() }));

import { orchRequest } from "./orchestrationApi";
import { TestProviders } from "./testProviders";
import { odkQueryClient, odkQueryKeys } from "./queryClient";
import {
  botSkillsErrorText,
  buildBotSkillSavePayload,
  filterBotSkills,
  getBotSkills,
  isUnsupportedBotSkillsError,
  listMachineSkills,
  mergeBotSkills,
  saveBotSkills,
  type BotSkillsResponse,
  type MergedBotSkill,
} from "./botSkillsApi";
import { PrecisionBotSkillsSection } from "@/components/PrecisionBotSkillsSection.web";

const request = vi.mocked(orchRequest);

beforeEach(() => {
  request.mockReset();
  request.mockResolvedValue(undefined);
  odkQueryClient.clear();
});

describe("botSkillsApi requests", () => {
  it("encodes machineId and botId in GET and PUT requests", async () => {
    await listMachineSkills("mac/1");
    expect(request).toHaveBeenLastCalledWith(
      "GET",
      "/api/machines/mac%2F1/skills",
      undefined,
      undefined,
    );

    await getBotSkills("bot 1");
    expect(request).toHaveBeenLastCalledWith(
      "GET",
      "/api/bots/bot%201/skills",
      undefined,
      undefined,
    );

    await saveBotSkills("bot-1", [
      {
        skill_name: "code-review",
        source_path: "/home/u/.agents/skills/code-review",
        enabled: true,
      },
    ]);
    expect(request).toHaveBeenLastCalledWith("PUT", "/api/bots/bot-1/skills", {
      skills: [
        {
          skill_name: "code-review",
          source_path: "/home/u/.agents/skills/code-review",
          enabled: true,
        },
      ],
    });
  });

  it("defensively normalizes empty/non-array payloads and older-Hub 404 responses", async () => {
    request.mockResolvedValueOnce({});
    const emptyRes = await getBotSkills("bot-empty");
    expect(emptyRes).toEqual({
      bot_id: "bot-empty",
      machine_id: "",
      cwd: null,
      configured_skills: [],
      available_skills: [],
      machine_online: false,
      machine_error: null,
    });

    request.mockResolvedValueOnce(null);
    const nullRes = await getBotSkills("bot-null");
    expect(nullRes.configured_skills).toEqual([]);
    expect(nullRes.available_skills).toEqual([]);

    request.mockRejectedValueOnce(new Error("404: Not Found"));
    const olderHubRes = await getBotSkills("bot-old");
    expect(olderHubRes.unsupported).toBe(true);
    expect(olderHubRes.configured_skills).toEqual([]);
    expect(olderHubRes.available_skills).toEqual([]);
  });
});

describe("botSkillsApi pure helpers", () => {
  const sampleData: Pick<BotSkillsResponse, "available_skills" | "configured_skills"> = {
    available_skills: [
      {
        name: "tdd",
        description: "Test-driven development workflow",
        source_path: "/home/u/.claude/skills/tdd",
        scope: "claude",
      },
      {
        name: "code-review",
        description: "Review PRs cleanly",
        source_path: "/home/u/.agents/skills/code-review",
        scope: "agents",
      },
    ],
    configured_skills: [
      {
        bot_id: "bot-1",
        skill_name: "code-review",
        source_path: "/home/u/.agents/skills/code-review",
        enabled: true,
        updated_at: 1000,
      },
      {
        bot_id: "bot-1",
        skill_name: "legacy-skill",
        source_path: "/home/u/.gemini/skills/legacy-skill",
        enabled: true,
        updated_at: 900,
      },
    ],
  };

  it("merges available and configured skills sorted by name and flags missing ones", () => {
    const merged = mergeBotSkills(sampleData);
    expect(merged.map((s) => s.name)).toEqual(["code-review", "legacy-skill", "tdd"]);
    expect(merged[0]).toMatchObject({
      name: "code-review",
      enabled: true,
      scope: "agents",
      missingOnMachine: false,
    });
    expect(merged[1]).toMatchObject({
      name: "legacy-skill",
      enabled: true,
      missingOnMachine: true,
    });
    expect(merged[2]).toMatchObject({
      name: "tdd",
      enabled: false,
      scope: "claude",
      missingOnMachine: false,
    });
  });

  it("defensively returns [] when mergeBotSkills receives empty or malformed payloads", () => {
    expect(mergeBotSkills({} as unknown as BotSkillsResponse)).toEqual([]);
    expect(mergeBotSkills(null)).toEqual([]);
    expect(mergeBotSkills(undefined)).toEqual([]);
    expect(
      mergeBotSkills({
        available_skills: "bad" as unknown as BotSkillsResponse["available_skills"],
        configured_skills: {} as unknown as BotSkillsResponse["configured_skills"],
      }),
    ).toEqual([]);
  });

  it("filters skills by name, description, or scope case-insensitively", () => {
    const merged: MergedBotSkill[] = mergeBotSkills(sampleData);
    expect(filterBotSkills(merged, "").length).toBe(3);
    expect(filterBotSkills(merged, "PRs").map((s) => s.name)).toEqual(["code-review"]);
    expect(filterBotSkills(merged, "CLAUDE").map((s) => s.name)).toEqual(["tdd"]);
    expect(filterBotSkills(merged, "nonexistent")).toEqual([]);
  });

  it("builds save payload containing only enabled skills after toggling", () => {
    const merged = mergeBotSkills(sampleData);

    const enabledTdd = buildBotSkillSavePayload(merged, "tdd", true);
    expect(enabledTdd.map((s) => s.skill_name)).toEqual([
      "code-review",
      "legacy-skill",
      "tdd",
    ]);

    const disabledReview = buildBotSkillSavePayload(merged, "code-review", false);
    expect(disabledReview.map((s) => s.skill_name)).toEqual(["legacy-skill"]);
  });

  it("formats unsupported and HTTP errors cleanly", () => {
    expect(isUnsupportedBotSkillsError(new Error("404: Not Found"))).toBe(true);
    expect(isUnsupportedBotSkillsError(new Error("503: offline"))).toBe(false);
    expect(botSkillsErrorText(new Error("404: Not Found"), false)).toContain("Update the Hub");
    expect(botSkillsErrorText(new Error("503: The machine is offline"), false)).toBe(
      "The machine is offline",
    );
  });
});

describe("PrecisionBotSkillsSection SSR rendering", () => {
  it("renders enabled badge, skills list, and offline notice when populated in query cache", () => {
    const cached: BotSkillsResponse = {
      bot_id: "bot-1",
      machine_id: "mac-1",
      cwd: "/work/bot-1",
      machine_online: true,
      configured_skills: [
        {
          bot_id: "bot-1",
          skill_name: "code-review",
          source_path: "/home/u/.agents/skills/code-review",
          enabled: true,
          updated_at: 1000,
        },
      ],
      available_skills: [
        {
          name: "code-review",
          description: "Review pull requests",
          source_path: "/home/u/.agents/skills/code-review",
          scope: "agents",
        },
        {
          name: "tdd",
          description: "Test-driven development",
          source_path: "/home/u/.claude/skills/tdd",
          scope: "claude",
        },
      ],
    };
    odkQueryClient.setQueryData(odkQueryKeys.botSkills("bot-1"), cached);

    const html = renderToStaticMarkup(
      createElement(TestProviders, {
        children: createElement(PrecisionBotSkillsSection, {
          botId: "bot-1",
          machineId: "mac-1",
        }),
      }),
    );

    expect(html).toContain("data-testid=\"bot-skills-section\"");
    expect(html).toContain("1 / 2");
    expect(html).toContain("code-review");
    expect(html).toContain("Review pull requests");
    expect(html).toContain("tdd");
  });
});
