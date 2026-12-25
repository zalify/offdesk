import { describe, expect, it } from "vitest";
import type { ChatArtifactItem } from "./chatArtifacts";
import { mentionedArtifactsByMessage } from "./mentionedArtifacts";

const draft = (id: string, title: string) =>
  ({ kind: "draft", id, title, updatedAt: 1, isInteractive: false }) as ChatArtifactItem;
const PLAN = draft("1a2b3c4d-1111-4222-8333-444455556666", "Launch plan");
const deck = { kind: "open-artifact", id: "oa_deck01", title: "Deck", updatedAt: 1 } as ChatArtifactItem;
const artifacts = [PLAN, deck];
const titles = (text: string) =>
  (mentionedArtifactsByMessage([{ id: "m", role: "agent", text }], artifacts).get("m") ?? []).map(
    (a) => a.title,
  );

describe("mentionedArtifactsByMessage", () => {
  it("finds an output by its link, its id or the id's first 8 characters", () => {
    expect(titles(`[Plan](odk://draft/${PLAN.id})`)).toEqual(["Launch plan"]);
    expect(titles("Saved as `1a2b3c4d`.")).toEqual(["Launch plan"]);
    expect(titles("odk://open-artifact/oa_deck01")).toEqual(["Deck"]);
  });

  it("ignores code blocks, commit hashes and unknown ids", () => {
    expect(titles("```\n1a2b3c4d\n```")).toEqual([]);
    expect(titles("Merged as 1a2b3c4d5e6f.")).toEqual([]);
    expect(titles("See 99999999.")).toEqual([]);
  });

  it("shows a card once per reply, and again after the person writes", () => {
    const shown = mentionedArtifactsByMessage(
      [
        { id: "u1", role: "user", text: "1a2b3c4d" },
        { id: "a1", role: "agent", text: "1a2b3c4d" },
        { id: "a2", role: "agent", text: "Updated 1a2b3c4d" },
        { id: "u2", role: "user", text: "ok" },
        { id: "a3", role: "agent", text: "1a2b3c4d" },
      ],
      artifacts,
    );
    expect([...shown.keys()]).toEqual(["a1", "a3"]);
  });
});
