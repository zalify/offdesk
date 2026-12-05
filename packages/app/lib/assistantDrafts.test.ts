import { describe, expect, it } from "vitest";

import { draftArtifactRef, extractDraftCandidates, lastMentionCards } from "./assistantDrafts";

describe("extractDraftCandidates", () => {
  it("finds ids written after 草稿 / draft / 文档 / id", () => {
    expect(extractDraftCandidates("《e2e 测试现状》整理好了，是草稿 47b008ca。")).toEqual(["47b008ca"]);
    expect(extractDraftCandidates("交付物是草稿《e2e 测试现状》（id `47b008ca`），我手上暂时没有别的事了。")).toEqual(["47b008ca"]);
    expect(extractDraftCandidates("updated draft 1a2b3c4d with the diff")).toEqual(["1a2b3c4d"]);
    expect(extractDraftCandidates("文档 (47B008CA) 已更新")).toEqual(["47b008ca"]);
    expect(extractDraftCandidates("附了 diff 已原地更新草稿《e2e 测试现状》(47b008ca)：spec 文件数")).toEqual(["47b008ca"]);
  });

  it("accepts a full UUID and returns each id once, in order", () => {
    const full = "47b008ca-1111-2222-3333-444455556666";
    expect(extractDraftCandidates(`草稿 ${full}，另见草稿 1a2b3c4d，再看草稿 47b008ca-1111-2222-3333-444455556666`)).toEqual([
      full,
      "1a2b3c4d",
    ]);
  });

  it("ignores hex that is not named as a draft, or is part of a longer word", () => {
    expect(extractDraftCandidates("commit 47b008ca fixed it")).toEqual([]);
    expect(extractDraftCandidates("草稿已经写好了\n颜色是 deadbeef")).toEqual([]);
    expect(extractDraftCandidates("草稿 47b008caff")).toEqual([]);
    expect(extractDraftCandidates("草稿 abc")).toEqual([]);
    expect(extractDraftCandidates("")).toEqual([]);
  });
});

describe("lastMentionCards", () => {
  const doc = draftArtifactRef("2166e2ae-1111-2222-3333-444455556666", "e2e 测试现状");
  const other = draftArtifactRef("47b008ca-1111-2222-3333-444455556666", "别的文档");

  it("shows a draft's card once per thread, at its last mention", () => {
    const cards = lastMentionCards(
      [
        { key: "sys", text: "@e2e 交回 #1：已更新草稿《e2e 测试现状》(2166e2ae)" },
        { key: "mid", text: "我先看看" },
        { key: "final", text: "《e2e 测试现状》整理好了，是草稿 2166e2ae。" },
      ],
      [doc],
    );
    expect([...cards.keys()]).toEqual(["final"]);
    expect(cards.get("final")).toEqual([doc]);
  });

  it("keeps different drafts on their own last mentions", () => {
    const cards = lastMentionCards(
      [
        { key: "a", text: "草稿 2166e2ae 和草稿 47b008ca" },
        { key: "b", text: "再说一次草稿 47b008ca" },
      ],
      [doc, other],
    );
    expect(cards.get("a")).toEqual([doc]);
    expect(cards.get("b")).toEqual([other]);
  });

  it("adds nothing for a draft an item already shows as its own card, or an id the API did not resolve", () => {
    const cards = lastMentionCards(
      [
        { key: "cli", text: "", explicit: [doc] },
        { key: "say", text: "草稿 2166e2ae，另有草稿 deadbeef" },
      ],
      [doc],
    );
    expect(cards.size).toBe(0);
  });
});
