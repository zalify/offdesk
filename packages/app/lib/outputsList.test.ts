import { describe, expect, it } from "vitest";
import type { DraftDatabase, DraftInfo } from "@/lib/api";
import type { OpenArtifactInfo } from "@/lib/openArtifactsApi";
import { buildOutputs, filterOutputs, outputCardMeta, outputRowMeta } from "./outputsList";

const now = new Date(2026, 11, 25, 12, 0).getTime();
const HOUR = 3_600_000;

const draft = (id: string, o: Partial<DraftInfo> = {}): DraftInfo => ({
  id,
  user_id: "u1",
  title: id,
  content: "",
  project_group: "~",
  source_terminal_id: null,
  pinned: false,
  archived: false,
  created_at: now,
  updated_at: now,
  ...o,
});
const table = (id: string, o: Partial<DraftDatabase> = {}): DraftDatabase => ({
  id,
  name: id,
  project_group: "~",
  columns: [],
  views: [],
  row_count: 3,
  created_at: now,
  updated_at: now,
  ...o,
});
const artifact = (id: string, o: Partial<OpenArtifactInfo> = {}): OpenArtifactInfo => ({
  id,
  user_id: "u1",
  artifact_type: "slides",
  title: id,
  created_at: now,
  updated_at: now,
  ...o,
});

const build = (o: Partial<Parameters<typeof buildOutputs>[0]>) =>
  buildOutputs({ docs: [], memos: [], tables: [], openArtifacts: [], isZh: true, ...o });

describe("buildOutputs", () => {
  it("puts everything in one list, the latest first", () => {
    const items = build({
      docs: [draft("plan", { updated_at: now - HOUR })],
      memos: [draft("idea", { updated_at: now - 4 * HOUR })],
      tables: [table("leads", { updated_at: now - 2 * HOUR })],
      openArtifacts: [artifact("deck", { updated_at: now })],
    });
    expect(items.map((i) => [i.key, i.kind])).toEqual([
      ["open-artifact:deck", "slides"],
      ["draft:plan", "doc"],
      ["table:leads", "table"],
      ["draft:idea", "memo"],
    ]);
  });

  it("tells a pushed page from a doc, from its preview alone", () => {
    const items = build({
      docs: [
        draft("page", {
          summary_only: true,
          content_preview: "<!doctype html><html><body><h1>Home</h1>",
        }),
      ],
    });
    expect(items[0]).toMatchObject({ kind: "canvas", source: "doc", icon: "canvas" });
  });

  it("puts spreadsheets with the tables and rich docs with the docs", () => {
    const items = build({
      openArtifacts: [
        artifact("budget", { artifact_type: "sheets" }),
        artifact("brief", { artifact_type: "docs" }),
        artifact("gone", { archived_at: now }),
      ],
    });
    expect(items.map((i) => [i.id, i.kind, i.icon])).toEqual([
      ["budget", "table", "sheets"],
      ["brief", "doc", "docs"],
    ]);
  });

  it("keeps slides apart from the canvases", () => {
    const items = build({
      openArtifacts: [
        artifact("deck", { artifact_type: "slides" }),
        artifact("board", { artifact_type: "whiteboard" }),
      ],
    });
    expect(items.map((i) => [i.id, i.kind])).toEqual([
      ["deck", "slides"],
      ["board", "canvas"],
    ]);
  });

  it("gives a cover the first words after the title, and a page of markup none", () => {
    const items = build({
      docs: [
        draft("Plan", { content: "# Plan\n\nStart with **pricing**." }),
        draft("Home", { content: "<!doctype html><html><body><h1>Home</h1></body></html>" }),
      ],
    });
    expect(items.map((i) => i.excerpt)).toEqual(["Start with pricing.", undefined]);
  });

  it("names a memo by what it says, and an empty draft 未命名", () => {
    const items = build({
      docs: [draft("a", { title: " ", content: "" })],
      memos: [draft("b", { title: "", content: "Ship it on Friday" })],
    });
    expect(items.map((i) => i.title)).toEqual(["未命名", "Ship it on Friday"]);
    expect(items.every((i) => i.untitled)).toBe(true);
  });
});

describe("filterOutputs", () => {
  const items = build({
    docs: [draft("Launch plan", { content: "Pricing for Acme" })],
    memos: [draft("Idea", { tags: ["pricing"] })],
    tables: [table("Leads")],
    openArtifacts: [artifact("Partner deck")],
  });
  it("keeps one kind", () => {
    expect(filterOutputs(items, "memo", "").map((i) => i.title)).toEqual(["Idea"]);
    expect(filterOutputs(items, "all", "")).toHaveLength(4);
  });
  it("searches titles, text, tags and what it is", () => {
    expect(filterOutputs(items, "all", " PRICING ").map((i) => i.title)).toEqual(["Launch plan", "Idea"]);
    expect(filterOutputs(items, "all", "ppt").map((i) => i.title)).toEqual(["Partner deck"]);
    expect(filterOutputs(items, "table", "pricing")).toEqual([]);
  });
  it("indexes Open Artifact excerpt, tags and search_text for unified search and covers", () => {
    const rich = build({
      openArtifacts: [
        artifact("Interactive Board", {
          artifact_type: "page",
          tags: ["visual/v4"],
          excerpt: "Side-by-side monochrome layout comparison",
          search_text: "Interactive Board monochrome raw indigo archive",
        }),
      ],
    });
    expect(rich[0]?.excerpt).toBe("Side-by-side monochrome layout comparison");
    expect(filterOutputs(rich, "canvas", "visual/v4").map((i) => i.title)).toEqual(["Interactive Board"]);
    expect(filterOutputs(rich, "all", "indigo archive").map((i) => i.title)).toEqual(["Interactive Board"]);
  });
});

describe("outputRowMeta", () => {
  const one = (o: Partial<Parameters<typeof buildOutputs>[0]>) => build(o)[0];
  it("says who made it and when", () => {
    const item = one({ docs: [draft("a", { source_terminal_id: "t1", updated_at: now - 20 * 60_000 })] });
    expect(outputRowMeta(item, "Acme Dev", now, true)).toBe("Acme Dev · 20 分钟");
    expect(outputRowMeta(item, null, now, true)).toBe("文档 · 20 分钟");
  });
  it("says 你 for the user's own, and what it is for one on Cloud", () => {
    expect(outputRowMeta(one({ memos: [draft("a")] }), null, now, true)).toBe("你 · 刚刚");
    expect(outputRowMeta(one({ docs: [{ ...draft("a"), origin: "cloud" }] }), null, now, false)).toBe("Doc · now");
  });
  it("says what it is on a card, and leaves out who, whose picture is there", () => {
    const item = one({ docs: [draft("a", { source_terminal_id: "t1", updated_at: now - 20 * 60_000 })] });
    expect(outputCardMeta(item, now, true)).toBe("文档 · 20 分钟");
    expect(outputCardMeta(one({ memos: [draft("a")] }), now, true)).toBe("刚刚");
    expect(outputCardMeta(one({ tables: [table("a")] }), now, true)).toBe("3 行 · 刚刚");
  });
  it("counts a table's rows", () => {
    expect(outputRowMeta(one({ tables: [table("a", { row_count: 1 })] }), null, now, false)).toBe("1 row · now");
    expect(outputRowMeta(one({ tables: [table("a", { updated_at: now - 24 * HOUR })] }), null, now, true)).toBe("3 行 · 昨天");
  });
});
