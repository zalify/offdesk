// Drafts the Bots mention by id in plain words (「交付物是草稿《…》（id `47b008ca`）」). The id is only
// a candidate until the drafts API knows it, so a stray hex string never becomes a card.

import { listDrafts, type DraftInfo } from "./api";
import type { ArtifactRef } from "./assistantModel";

const HEX_ID = /(?<![0-9A-Za-z_-])[0-9a-f]{8}(?:-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})?(?![0-9A-Za-z_])/gi;
const KEYWORD = /草稿|draft|文档|document|\bdoc\b|\bid\b/i;
/** How far back, on the same line, the naming word may sit: 「草稿《某某标题》（id `…」 fits. */
const LOOKBACK = 36;

/** Hex ids (8 characters or a full UUID) written near 草稿 / draft / 文档 / id, lower-cased, in order. */
export function extractDraftCandidates(text: string): string[] {
  if (!text) return [];
  const out: string[] = [];
  for (const m of text.matchAll(HEX_ID)) {
    const at = m.index ?? 0;
    const lineStart = text.lastIndexOf("\n", at - 1) + 1;
    const before = text.slice(Math.max(lineStart, at - LOOKBACK), at);
    if (!KEYWORD.test(before)) continue;
    const id = m[0].toLowerCase();
    if (!out.includes(id)) out.push(id);
  }
  return out;
}

export function draftArtifactRef(id: string, title: string): ArtifactRef {
  return { kind: "draft", key: `draft:${id.slice(0, 8).toLowerCase()}`, ref: id, title };
}

const CACHE_MS = 20_000;
let cache: { at: number; drafts: DraftInfo[] } | null = null;
let inflight: Promise<DraftInfo[]> | null = null;

async function loadDrafts(): Promise<DraftInfo[]> {
  if (cache && Date.now() - cache.at < CACHE_MS) return cache.drafts;
  inflight ??= listDrafts({
    includeArchived: true,
    sort: "updated",
    limit: 500,
    summaryOnly: true,
  })
    .then((drafts) => {
      cache = { at: Date.now(), drafts };
      return drafts;
    })
    .finally(() => {
      inflight = null;
    });
  return inflight;
}

/** The candidates the drafts API knows (by full id or 8-character prefix), as artifact refs. */
export async function resolveDraftCandidates(candidates: string[]): Promise<ArtifactRef[]> {
  if (candidates.length === 0) return [];
  const drafts = await loadDrafts();
  const out: ArtifactRef[] = [];
  for (const id of candidates) {
    const found = drafts.find((d) => d.id.toLowerCase() === id) ?? drafts.find((d) => d.id.toLowerCase().startsWith(id));
    if (found && !out.some((r) => r.ref === found.id)) out.push(draftArtifactRef(found.id, found.title || "未命名文档"));
  }
  return out;
}

/** The resolved drafts one text names (by the same candidate rule), in order. */
export function draftsNamedIn(text: string, resolved: ArtifactRef[]): ArtifactRef[] {
  const out: ArtifactRef[] = [];
  for (const id of extractDraftCandidates(text)) {
    const hit = resolved.find((r) => r.key === `draft:${id.slice(0, 8)}`);
    if (hit && !out.includes(hit)) out.push(hit);
  }
  return out;
}

/**
 * Which thread item carries each mentioned draft's card: the item of its LAST mention, once per thread.
 * A draft an item already shows as its own card (`explicit`, from a CLI line) gets no second one.
 */
export function lastMentionCards(
  items: Array<{ key: string; text: string; explicit?: ArtifactRef[] }>,
  resolved: ArtifactRef[],
): Map<string, ArtifactRef[]> {
  const shown = new Set(items.flatMap((i) => (i.explicit ?? []).map((r) => r.key)));
  const owner = new Map<string, string>();
  for (const item of items) {
    for (const ref of draftsNamedIn(item.text, resolved)) if (!shown.has(ref.key)) owner.set(ref.key, item.key);
  }
  const out = new Map<string, ArtifactRef[]>();
  for (const ref of resolved) {
    const at = owner.get(ref.key);
    if (at) out.set(at, [...(out.get(at) ?? []), ref]);
  }
  return out;
}

/** For tests: forget the short-lived cache. */
export function resetDraftCache(): void {
  cache = null;
  inflight = null;
}
