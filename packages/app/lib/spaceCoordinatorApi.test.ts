import { describe, expect, it } from "vitest";
import type { SpaceInfo } from "@offdesk/shared";
import {
  channelSlug,
  findSpaceForChannel,
  summarizeCoordinatorDirectory,
  type SpaceBotDirectoryEntry,
} from "./spaceCoordinatorApi";

function makeSpace(id: string, name: string): SpaceInfo {
  return {
    id,
    name,
    icon: null,
    color: null,
    default_cwd: null,
    sort_order: 0,
    created_at: 0,
    updated_at: 0,
  };
}

describe("spaceCoordinatorApi helpers", () => {
  it("normalizes channel slugs and matches spaces case-insensitively", () => {
    expect(channelSlug("#Orca Space")).toBe("orca-space");
    expect(channelSlug("  ##WebMux  ")).toBe("webmux");

    const spaces = [makeSpace("sp-1", "Orca Space"), makeSpace("sp-2", "Infra")];
    expect(findSpaceForChannel(spaces, "#orca-space")?.id).toBe("sp-1");
    expect(findSpaceForChannel(spaces, "#INFRA")?.id).toBe("sp-2");
    expect(findSpaceForChannel(spaces, "#general")).toBeNull();
  });

  it("summarizes Space Bot directory counts and coordinator handle", () => {
    const entries: SpaceBotDirectoryEntry[] = [
      {
        session_id: "b1",
        title: "Offdesk Bot",
        handle: "offdesk-bot",
        status: "idle",
        is_coordinator: true,
        persistent: true,
        soul_excerpt: "Coordinator",
        active_items_count: 2,
        needs_you_count: 1,
      },
      {
        session_id: "b2",
        title: "Reviewer",
        handle: "reviewer",
        status: "working",
        is_coordinator: false,
        persistent: true,
        soul_excerpt: "Reviews PRs",
        active_items_count: 3,
        needs_you_count: 2,
      },
    ];
    expect(summarizeCoordinatorDirectory(entries)).toEqual({
      botCount: 2,
      activeItems: 5,
      needsYouItems: 3,
      coordinatorHandle: "@offdesk-bot",
    });
  });
});
