import { describe, expect, it } from "vitest";

import { extractDraftCandidates } from "./assistantDrafts";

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
