import { describe, expect, it } from "vitest";
import type { DraftDatabase, DraftInfo } from "@/lib/api";
import type { OpenArtifactInfo } from "@/lib/openArtifactsApi";
import {
  chatArtifactKey,
  collectChatArtifacts,
  filterChatArtifacts,
} from "./chatArtifacts";

function makeDraft(overrides: Partial<DraftInfo> & { id: string }): DraftInfo {
  return {
    user_id: "u1",
    title: "Draft Title",
    content: "# Hello",
    project_group: "",
    source_terminal_id: null,
    pinned: false,
    archived: false,
    created_at: 1000,
    updated_at: 1000,
    ...overrides,
  };
}

function makeOa(
  overrides: Partial<OpenArtifactInfo> & { id: string },
): OpenArtifactInfo {
  return {
    user_id: "u1",
    artifact_type: "slides",
    title: "Q4 Deck",
    created_at: 2000,
    updated_at: 2000,
    ...overrides,
  };
}

function makeDb(
  overrides: Partial<DraftDatabase> & { id: string },
): DraftDatabase {
  return {
    name: "Orders Table",
    project_group: "",
    space_id: null,
    columns: [],
    views: [],
    created_at: 1500,
    updated_at: 1500,
    ...overrides,
  } as DraftDatabase;
}

describe("collectChatArtifacts", () => {
  it("merges open artifacts, drafts, and databases sorted by updatedAt desc without duplicates", () => {
    const d1 = makeDraft({
      id: "29d04726-aaaa-bbbb-cccc-111111111111",
      title: "Email v5",
      source_terminal_id: "term-1",
      updated_at: 3000,
    });
    const dMentioned = makeDraft({
      id: "b7add352-aaaa-bbbb-cccc-222222222222",
      title: "HTML Prototype",
      content: "```html\n<div>hi</div>\n```",
      updated_at: 5000,
    });
    const dArchived = makeDraft({
      id: "aaaaaaaa-aaaa-bbbb-cccc-333333333333",
      title: "Archived",
      source_terminal_id: "term-1",
      archived: true,
      updated_at: 9000,
    });
    const oaTerminal = makeOa({
      id: "oa_1111222233334444",
      title: "Pricing Sheet",
      artifact_type: "sheets",
      terminal_id: "term-1",
      updated_at: 6000,
    });
    const oaMentioned = makeOa({
      id: "oa_abcdef0123456789",
      title: "Launch Deck",
      artifact_type: "slides",
      updated_at: 4000,
    });
    const oaUnrelated = makeOa({
      id: "oa_9999888877776666",
      title: "Other Space Board",
      artifact_type: "whiteboard",
      space_id: "space-other",
      updated_at: 8000,
    });
    const dbSpace = makeDb({
      id: "db-11112222",
      name: "CRM Leads",
      space_id: "space-1",
      updated_at: 3500,
    });

    const items = collectChatArtifacts({
      hubDrafts: [d1, dMentioned, dArchived],
      relatedDrafts: [d1, dArchived],
      openArtifacts: [oaTerminal, oaMentioned, oaUnrelated],
      databases: [dbSpace],
      activeThreadId: "term-1",
      currentSpaceId: "space-1",
      transcriptTexts: [
        "Check draft b7add352 and slides odk://open-artifact/oa_abcdef0123456789",
      ],
    });

    expect(items.map(chatArtifactKey)).toEqual([
      "open-artifact:oa_1111222233334444",
      "draft:b7add352-aaaa-bbbb-cccc-222222222222",
      "open-artifact:oa_abcdef0123456789",
      "database:db-11112222",
      "draft:29d04726-aaaa-bbbb-cccc-111111111111",
    ]);

    const proto = items.find((i) => i.id === dMentioned.id);
    expect(proto?.kind === "draft" && proto.isInteractive).toBe(true);
  });

  it("filters by kind and search query across title, id, and open-artifact type", () => {
    const items = collectChatArtifacts({
      hubDrafts: [],
      relatedDrafts: [
        makeDraft({ id: "11112222-0000", title: "Spec Doc", updated_at: 100 }),
      ],
      openArtifacts: [
        makeOa({
          id: "oa_12345678",
          title: "Budget",
          artifact_type: "sheets",
          terminal_id: "t1",
          updated_at: 200,
        }),
      ],
      databases: [
        makeDb({
          id: "db-99998888",
          name: "Tasks",
          space_id: "sp-1",
          updated_at: 150,
        }),
      ],
      activeThreadId: "t1",
      currentSpaceId: "sp-1",
    });

    expect(filterChatArtifacts(items, "", "open-artifact")).toHaveLength(1);
    expect(filterChatArtifacts(items, "sheets", "all").map((i) => i.id)).toEqual([
      "oa_12345678",
    ]);
    expect(filterChatArtifacts(items, "11112222", "all").map((i) => i.id)).toEqual([
      "11112222-0000",
    ]);
    expect(filterChatArtifacts(items, "tasks", "database").map((i) => i.id)).toEqual([
      "db-99998888",
    ]);
  });
});
