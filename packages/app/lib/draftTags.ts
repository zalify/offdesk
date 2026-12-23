// Pure helpers for draft tags, flomo-style search, heatmap, inline #tag
// extraction/linkifying, memo-vs-document detection, and client-side validation
// that mirrors the hub's contract.

export const MAX_TAG_SEGMENTS = 4;
export const MAX_TAG_SEGMENT_LEN = 32;
export const MAX_EXPLICIT_TAGS = 20;
export const EXCERPT_MAX = 220;
export const SHORT_MEMO_MAX_CHARS = 400;

interface Taggable {
  tags?: string[];
}

export interface TagNode {
  /** Lower-cased path; stable identity for comparisons and storage. */
  key: string;
  /** Last segment, in the first spelling seen. */
  name: string;
  /** Full path, in the first spelling seen. */
  path: string;
  /** Drafts carrying exactly this tag. */
  own: number;
  /** Drafts carrying this tag or any descendant (each draft counted once). */
  total: number;
  children: TagNode[];
}

interface WorkNode {
  key: string;
  name: string;
  path: string;
  own: Set<number>;
  all: Set<number>;
  children: Map<string, WorkNode>;
}

function compareNames(a: { key: string; name: string }, b: { key: string; name: string }): number {
  if (a.key < b.key) return -1;
  if (a.key > b.key) return 1;
  return a.name < b.name ? -1 : a.name > b.name ? 1 : 0;
}

/** Builds the tag tree from drafts. Merging is case-insensitive, first spelling wins. */
export function buildTagTree(drafts: Taggable[]): TagNode[] {
  const roots = new Map<string, WorkNode>();
  drafts.forEach((draft, index) => {
    for (const tag of draft.tags ?? []) {
      const segments = tag.split("/").filter((s) => s.length > 0);
      let level = roots;
      let parentPath = "";
      segments.forEach((segment, i) => {
        const segKey = segment.toLowerCase();
        let node = level.get(segKey);
        if (!node) {
          const path = parentPath ? `${parentPath}/${segment}` : segment;
          node = {
            key: path.toLowerCase(),
            name: segment,
            path,
            own: new Set(),
            all: new Set(),
            children: new Map(),
          };
          level.set(segKey, node);
        }
        node.all.add(index);
        if (i === segments.length - 1) node.own.add(index);
        parentPath = node.path;
        level = node.children;
      });
    }
  });
  const finish = (nodes: Map<string, WorkNode>): TagNode[] =>
    Array.from(nodes.values())
      .sort(compareNames)
      .map((n) => ({
        key: n.key,
        name: n.name,
        path: n.path,
        own: n.own.size,
        total: n.all.size,
        children: finish(n.children),
      }));
  return finish(roots);
}

/** Every path in the tree (parents included), depth-first in display order. */
export function flattenTagPaths(tree: TagNode[]): string[] {
  const out: string[] = [];
  const walk = (nodes: TagNode[]) => {
    for (const n of nodes) {
      out.push(n.path);
      walk(n.children);
    }
  };
  walk(tree);
  return out;
}

/** True when the draft carries `selected` or any descendant of it (case-insensitive). */
export function matchesTag(draft: Taggable, selected: string): boolean {
  const sel = selected.toLowerCase();
  return (draft.tags ?? []).some((t) => {
    const lower = t.toLowerCase();
    return lower === sel || lower.startsWith(`${sel}/`);
  });
}

/** A hub without tag support returns drafts with no `tags` field at all. */
export function hubSupportsTags(drafts: Taggable[]): boolean {
  return drafts.some((d) => Array.isArray(d.tags));
}

export type DraftSmartView = "all" | "untagged" | "archived";

export interface DraftLike extends Taggable {
  title: string;
  content: string;
  project_group: string;
  archived?: boolean;
  created_at?: number;
  updated_at?: number;
  summary_only?: boolean;
  content_bytes?: number;
  content_preview?: string;
}

export interface DraftFilter {
  project: string | null;
  tag: string | null;
  query?: string;
  untaggedOnly?: boolean;
  /** Local YYYY-MM-DD matched against `created_at`. */
  date?: string | null;
}

/** Project AND tag AND untagged/date AND multi-token text/`#tag` query. */
export function filterDrafts<T extends DraftLike>(drafts: T[], filter: DraftFilter): T[] {
  const tokens = (filter.query ?? "")
    .trim()
    .split(/\s+/)
    .filter((t) => t.length > 0);
  return drafts.filter((d) => {
    if (filter.project !== null && d.project_group !== filter.project) return false;
    if (filter.tag !== null && !matchesTag(d, filter.tag)) return false;
    if (filter.untaggedOnly && (d.tags ?? []).length > 0) return false;
    if (filter.date) {
      const ts = d.created_at ?? d.updated_at;
      if (ts === undefined || localDateKey(ts) !== filter.date) return false;
    }
    if (tokens.length > 0) {
      const bodyText = d.summary_only ? (d.content_preview ?? d.content) : d.content;
      const hay = `${d.title}\n${bodyText}\n${d.project_group}\n${(d.tags ?? []).join(" ")}`.toLowerCase();
      for (const tok of tokens) {
        if (tok.startsWith("#") && tok.length > 1) {
          if (!matchesTag(d, tok.slice(1))) return false;
        } else {
          if (!hay.includes(tok.toLowerCase())) return false;
        }
      }
    }
    return true;
  });
}

export function projectCounts(drafts: { project_group: string }[]): { name: string; count: number }[] {
  const counts = new Map<string, number>();
  for (const d of drafts) {
    if (!d.project_group) continue;
    counts.set(d.project_group, (counts.get(d.project_group) ?? 0) + 1);
  }
  return Array.from(counts, ([name, count]) => ({ name, count })).sort((a, b) =>
    a.name < b.name ? -1 : a.name > b.name ? 1 : 0,
  );
}

/**
 * Hex-color mask matching backend `db/draft_tags.rs`:
 * Only treat `#token` as a hex color when it has 3/4/6/8 ASCII hex chars AND
 * contains at least one ASCII digit (`0-9`), so words like `#cafe`, `#feed`,
 * `#dead`, `#face`, `#fade`, `#bad`, `#add`, `#bed`, `#ace` remain valid tags.
 */
export function isHexColorToken(token: string): boolean {
  const s = token.startsWith("#") ? token.slice(1) : token;
  if (s.length !== 3 && s.length !== 4 && s.length !== 6 && s.length !== 8) {
    return false;
  }
  let hasDigit = false;
  for (let i = 0; i < s.length; i++) {
    const ch = s.charCodeAt(i);
    const isDigit = ch >= 48 && ch <= 57;
    const isHexAlpha = (ch >= 65 && ch <= 70) || (ch >= 97 && ch <= 102);
    if (!isDigit && !isHexAlpha) return false;
    if (isDigit) hasDigit = true;
  }
  return hasDigit;
}

const INLINE_TAG_RE = /(^|[^\p{L}\p{N}_/\\&#])#([\p{L}\p{N}_-][\p{L}\p{N}_/-]*)/gu;

/**
 * Extracts inline `#tag/subtag` tokens from markdown content, ignoring fenced
 * code blocks, inline code spans, URLs, and hex color tokens.
 */
export function extractInlineTags(markdown: string): string[] {
  // Raw HTML/SVG documents: `#fff` / `#eee` in CSS are colours, never tags.
  if (isRawMarkupDocument(markdown)) return [];
  // Mask fenced code blocks and inline code spans with spaces.
  let masked = markdown
    .replace(/<(style|script)\b[^>]*>[\s\S]*?<\/\1>/gi, (m) => " ".repeat(m.length))
    .replace(/(^|\n)[ \t]*(```|~~~)[^\n]*\n[\s\S]*?(?:\n[ \t]*\2[^\n]*|$)/g, (m) => " ".repeat(m.length))
    .replace(/`[^`\n]+`/g, (m) => " ".repeat(m.length))
    .replace(/https?:\/\/\S+/gi, (m) => " ".repeat(m.length));

  const seen = new Set<string>();
  const out: string[] = [];
  for (const match of masked.matchAll(INLINE_TAG_RE)) {
    const raw = match[2].replace(/\/+$/, "");
    if (!raw || isHexColorToken(raw)) continue;
    const parsed = normalizeTag(raw);
    if (!parsed.ok) continue;
    const key = parsed.tag.toLowerCase();
    if (!seen.has(key)) {
      seen.add(key);
      out.push(parsed.tag);
    }
  }
  return out;
}

const DROPPED_FENCE_LANGS = new Set(["mermaid", "svg", "html", "xml", "artifact", "database", "db", "dot", "graphviz"]);
const HEAVY_FENCE_RE = /(^|\n)[ \t]*(?:```|~~~)[ \t]*(mermaid|svg|html|database|db)\b/i;
const INLINE_DB_RE = /!\[\[db:[^\]\n]+\]\]/i;
const INLINE_SVG_RE = /<svg\b[^>]*>[\s\S]*?<\/svg>/i;
const TABLE_SEP_RE = /^[ \t]*\|?[ \t]*:?-{2,}:?[ \t]*(\|[ \t]*:?-{2,}:?[ \t]*)+(\|[ \t]*)?$/m;
const IMAGE_MD_RE = /!\[[^\]]*\]\([^)]+\)|\[[^\]]+\.(?:png|jpe?g|webp|gif|bmp|avif|svg)\]\(file:\/\/[^)]+\)/i;

/** True when the whole draft is a raw HTML or SVG document (not Markdown). */
export function isRawMarkupDocument(content: string): boolean {
  const head = content.trimStart().slice(0, 200).toLowerCase();
  return (
    head.startsWith("<!doctype html") ||
    /^<html[\s>]/.test(head) ||
    /^<svg[\s>]/.test(head) ||
    (/^<(head|style|body|meta)[\s>]/.test(head))
  );
}

/** True if the content contains heavy artifacts (diagrams, HTML/SVG, database embeds, or GFM tables). */
export function hasHeavyArtifacts(content: string): boolean {
  const trimmed = content.trim();
  if (!trimmed) return false;
  if (/^<!doctype\s+html|^<html[\s>]/i.test(trimmed)) return true;
  if (/^<svg[\s>]/i.test(trimmed) && trimmed.endsWith("</svg>")) return true;
  if (HEAVY_FENCE_RE.test(content)) return true;
  if (INLINE_DB_RE.test(content)) return true;
  if (INLINE_SVG_RE.test(content)) return true;
  if (TABLE_SEP_RE.test(content)) return true;
  return false;
}

/** Returns concise artifact badge labels for long-form report cards. */
export function detectArtifactBadges(content: string): string[] {
  const badges: string[] = [];
  const trimmed = content.trim();
  if (/(^|\n)[ \t]*(?:```|~~~)[ \t]*mermaid\b/i.test(content)) badges.push("Mermaid");
  if (/(^|\n)[ \t]*(?:```|~~~)[ \t]*(?:database|db)\b/i.test(content) || INLINE_DB_RE.test(content)) {
    badges.push("Table DB");
  }
  if (/^<!doctype\s+html|^<html[\s>]/i.test(trimmed) || /(^|\n)[ \t]*(?:```|~~~)[ \t]*html\b/i.test(content)) {
    badges.push("HTML");
  }
  if (
    INLINE_SVG_RE.test(trimmed) ||
    /(^|\n)[ \t]*(?:```|~~~)[ \t]*svg\b/i.test(content)
  ) {
    badges.push("SVG");
  }
  if (TABLE_SEP_RE.test(content)) badges.push("Table");
  if (IMAGE_MD_RE.test(content)) badges.push("Images");
  return badges;
}

const DOC_HEADING_RE = /^[ \t]*#{1,3}[ \t]+\S/m;

function draftPreviewOrContent(draft: {
  content: string;
  summary_only?: boolean;
  content_preview?: string;
}): string {
  return draft.summary_only ? (draft.content_preview ?? draft.content ?? "") : (draft.content ?? "");
}

function draftEffectiveBodyLength(draft: {
  content: string;
  summary_only?: boolean;
  content_bytes?: number;
  content_preview?: string;
}): number {
  if (draft.summary_only && typeof draft.content_bytes === "number") {
    return draft.content_bytes;
  }
  return draftPreviewOrContent(draft).trim().length;
}

/**
 * True when a draft should render directly as a formatted flomo memo card
 * rather than a document-style summary card:
 * no heavy artifacts AND (empty title OR content <= SHORT_MEMO_MAX_CHARS).
 */
export function isShortMemo(draft: {
  title: string;
  content: string;
  summary_only?: boolean;
  content_bytes?: number;
  content_preview?: string;
}): boolean {
  const sample = draftPreviewOrContent(draft);
  if (hasHeavyArtifacts(sample)) return false;
  if (draft.title.trim() === "") return true;
  return draftEffectiveBodyLength(draft) <= SHORT_MEMO_MAX_CHARS;
}

/**
 * Classifies a local Hub draft as a quick memo (闪念) vs a formal document (文档).
 *
 * A draft belongs in 文档 (returns `false`) when ANY of the following holds:
 * - Already synced to Cloud Docs (`cloud_id` present)
 * - Contains heavy artifacts (HTML/SVG, Mermaid, GFM tables, embedded DBs)
 * - Contains Markdown document headings (`# ` / `## ` / `### `, never matching `#tag`)
 * - Has an explicit title and exceeds `SHORT_MEMO_MAX_CHARS`
 *
 * Everything else lives exclusively in 闪念 (Memos) so the two tabs never duplicate items.
 */
export function isMemoDraft(
  draft: {
    title: string;
    content: string;
    cloud_id?: string | null;
    summary_only?: boolean;
    content_bytes?: number;
    content_preview?: string;
  },
): boolean {
  if (draft.cloud_id) return false;
  const sample = draftPreviewOrContent(draft);
  if (hasHeavyArtifacts(sample)) return false;
  if (DOC_HEADING_RE.test(sample)) return false;
  if (draft.title.trim() === "") return true;
  return draftEffectiveBodyLength(draft) <= SHORT_MEMO_MAX_CHARS;
}

/**
 * Produces the title + content patch that promotes a 闪念 into a formal 文档.
 * Ensures a Markdown H1 heading is present so `isMemoDraft` immediately returns `false`
 * without requiring any backend schema migration (Preview mode strips duplicate leading H1s).
 */
export function buildPromotedDocPatch(
  draft: { title: string; content: string },
  fallbackTitle = "Untitled Doc",
): { title: string; content: string } {
  const rawTitle = draft.title.trim();
  const derived = excerptFromMarkdown(draft.content, 60).trim();
  const title = rawTitle || derived || fallbackTitle;
  const trimmedContent = draft.content.trim();
  const content = DOC_HEADING_RE.test(trimmedContent)
    ? trimmedContent
    : trimmedContent
      ? `# ${title}\n\n${trimmedContent}`
      : `# ${title}\n`;
  return { title, content };
}

/** Human-readable title fallback for titleless memos (used for aria-label, detail header, etc.). */
export function draftDisplayTitle(
  draft: {
    title: string;
    content: string;
    summary_only?: boolean;
    content_preview?: string;
  },
  max = 80,
): string {
  const t = draft.title.trim();
  if (t) return t;
  const snippet = excerptFromMarkdown(draftPreviewOrContent(draft), max);
  return snippet || "(empty memo)";
}

/** Plain-text preview of markdown for a card. Cheap on purpose: never renders markup. */
export function excerptFromMarkdown(markdown: string, max: number = EXCERPT_MAX): string {
  // Only the head matters; keeps the regex passes cheap for huge drafts.
  let text = markdown.length > 6000 ? markdown.slice(0, 6000) : markdown;
  // Fenced blocks: keep plain code, drop diagrams/artifacts. An unclosed fence runs to the end.
  text = text.replace(/(^|\n)[ \t]*(```|~~~)([^\n]*)\n([\s\S]*?)(?:\n[ \t]*\2[^\n]*|$)/g, (_m, lead, _f, info, body) => {
    const lang = String(info).trim().split(/\s+/)[0]?.toLowerCase() ?? "";
    return DROPPED_FENCE_LANGS.has(lang) ? `${lead} ` : `${lead}${body}`;
  });
  text = text
    .replace(/<(style|script|head|template)\b[^>]*>[\s\S]*?(?:<\/\1>|$)/gi, " ")
    .replace(/<!--[\s\S]*?-->/g, " ")
    .replace(/<[^>\n]+>/g, " ")
    .replace(/!\[([^\]]*)\]\([^)]*\)/g, "$1")
    .replace(/\[([^\]]+)\]\([^)]*\)/g, "$1")
    .replace(/^[ \t]*\|?[ \t]*:?-{2,}:?[ \t]*(\|[ \t]*:?-{2,}:?[ \t]*)*\|?[ \t]*$/gm, " ")
    .replace(/\|/g, " ")
    .replace(/^[ \t]*#{1,6}[ \t]+/gm, "")
    .replace(/^[ \t]*>+[ \t]?/gm, "")
    .replace(/^[ \t]*(?:[-*+]|\d+[.)])[ \t]+(?:\[[ xX]\][ \t]+)?/gm, "")
    .replace(/(\*\*|__|~~|`|\*)/g, "")
    .replace(/\s+/g, " ")
    .trim();
  if (text.length <= max) return text;
  let cut = text.slice(0, max);
  // Do not split a surrogate pair.
  const last = cut.charCodeAt(cut.length - 1);
  if (last >= 0xd800 && last <= 0xdbff) cut = cut.slice(0, -1);
  return `${cut.trimEnd()}…`;
}

export type TagValidation = { ok: true; tag: string } | { ok: false; error: string };

/** Mirrors the hub's normalisation for explicit tags. */
export function normalizeTag(input: string): TagValidation {
  let s = input.trim();
  if (s.startsWith("#")) s = s.slice(1);
  if (s.trim() === "") return { ok: false, error: "Tag is empty." };
  const segments = s.split("/").map((x) => x.trim());
  if (segments.some((x) => x === "")) return { ok: false, error: "Tag has an empty segment." };
  if (segments.length > MAX_TAG_SEGMENTS) {
    return { ok: false, error: `At most ${MAX_TAG_SEGMENTS} levels (a/b/c/d).` };
  }
  for (const seg of segments) {
    // eslint-disable-next-line no-control-regex
    if (/[\s#,"'\u0000-\u001f\u007f]/.test(seg)) {
      return { ok: false, error: "Tags cannot contain spaces or # , \" '." };
    }
    if (Array.from(seg).length > MAX_TAG_SEGMENT_LEN) {
      return { ok: false, error: `Each level is at most ${MAX_TAG_SEGMENT_LEN} characters.` };
    }
  }
  return { ok: true, tag: segments.join("/") };
}

export type AddTagResult = { ok: true; explicit: string[]; tag: string } | { ok: false; error: string };

/**
 * Validates `input` and appends it to the explicit set.
 * `allTags` is everything already on the draft (explicit + inline) for the duplicate check.
 */
export function addExplicitTag(explicit: string[], allTags: string[], input: string): AddTagResult {
  const parsed = normalizeTag(input);
  if (!parsed.ok) return parsed;
  const lower = parsed.tag.toLowerCase();
  if (allTags.some((t) => t.toLowerCase() === lower)) {
    return { ok: false, error: "Already on this draft." };
  }
  if (explicit.length >= MAX_EXPLICIT_TAGS) {
    return { ok: false, error: `At most ${MAX_EXPLICIT_TAGS} tags per draft.` };
  }
  return { ok: true, explicit: [...explicit, parsed.tag], tag: parsed.tag };
}

/** The explicit tag set: tags minus the ones that only come from the body. */
export function explicitTags(tags: string[], inlineTags: string[]): string[] {
  const inline = new Set(inlineTags.map((t) => t.toLowerCase()));
  return tags.filter((t) => !inline.has(t.toLowerCase()));
}

/** Suggestions for the tag input: paths containing the typed text, not already used. */
export function suggestTags(paths: string[], typed: string, used: string[], limit = 6): string[] {
  const q = typed.trim().replace(/^#/, "").toLowerCase();
  const usedSet = new Set(used.map((t) => t.toLowerCase()));
  const out: string[] = [];
  for (const p of paths) {
    const lower = p.toLowerCase();
    if (usedSet.has(lower)) continue;
    if (q && !lower.includes(q)) continue;
    out.push(p);
    if (out.length >= limit) break;
  }
  return out;
}

/**
 * Detects an active `#tag` token right before `caret` inside a composer textarea,
 * so the UI can show inline `#` tag autocomplete.
 */
export function findActiveHashTrigger(
  text: string,
  caret: number,
): { start: number; query: string } | null {
  const before = text.slice(0, caret);
  const match = /(^|[\s([{"'])#([\p{L}\p{N}_/-]*)$/u.exec(before);
  if (!match) return null;
  const hashPos = match.index + match[1].length;
  return { start: hashPos, query: match[2] };
}

/** Local timezone `YYYY-MM-DD` date key. */
export function localDateKey(ms: number): string {
  const d = new Date(ms);
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, "0");
  const day = String(d.getDate()).padStart(2, "0");
  return `${y}-${m}-${day}`;
}

/** Compact local timestamp (`YYYY-MM-DD HH:mm`) for flomo card headers. */
export function formatFullTimestamp(ms: number): string {
  const d = new Date(ms);
  const hh = String(d.getHours()).padStart(2, "0");
  const mm = String(d.getMinutes()).padStart(2, "0");
  return `${localDateKey(ms)} ${hh}:${mm}`;
}

export interface HeatmapCell {
  date: string;
  count: number;
  level: 0 | 1 | 2 | 3 | 4;
  isToday: boolean;
  isFuture: boolean;
}

export interface HeatmapGrid {
  /** Column-major weeks (`weeks` columns × 7 rows, Sun..Sat). */
  columns: HeatmapCell[][];
  activeDays: number;
  maxCount: number;
}

/**
 * Builds a `weeks`-column (default 12) local-timezone activity heatmap grid
 * from drafts' `created_at` timestamps.
 */
export function buildHeatmapGrid(
  drafts: { created_at: number }[],
  weeks = 12,
  now: number = Date.now(),
): HeatmapGrid {
  const counts = new Map<string, number>();
  for (const d of drafts) {
    const key = localDateKey(d.created_at);
    counts.set(key, (counts.get(key) ?? 0) + 1);
  }
  const today = new Date(now);
  today.setHours(0, 0, 0, 0);
  const todayKey = localDateKey(today.getTime());

  // End on Saturday of the current week so columns stay aligned Sun..Sat.
  const end = new Date(today);
  end.setDate(today.getDate() + (6 - today.getDay()));

  const totalDays = weeks * 7;
  const start = new Date(end);
  start.setDate(end.getDate() - (totalDays - 1));

  const flat: { date: string; count: number; isToday: boolean; isFuture: boolean }[] = [];
  let maxCount = 0;
  for (let i = 0; i < totalDays; i++) {
    const cur = new Date(start);
    cur.setDate(start.getDate() + i);
    const key = localDateKey(cur.getTime());
    const isFuture = cur.getTime() > today.getTime();
    const count = isFuture ? 0 : counts.get(key) ?? 0;
    if (count > maxCount) maxCount = count;
    flat.push({ date: key, count, isToday: key === todayKey, isFuture });
  }

  const levelFor = (count: number): 0 | 1 | 2 | 3 | 4 => {
    if (count <= 0) return 0;
    if (maxCount <= 1) return 3;
    const ratio = count / maxCount;
    if (ratio <= 0.25) return 1;
    if (ratio <= 0.5) return 2;
    if (ratio <= 0.75) return 3;
    return 4;
  };

  const columns: HeatmapCell[][] = [];
  for (let w = 0; w < weeks; w++) {
    const col: HeatmapCell[] = [];
    for (let r = 0; r < 7; r++) {
      const item = flat[w * 7 + r];
      col.push({ ...item, level: levelFor(item.count) });
    }
    columns.push(col);
  }

  return {
    columns,
    activeDays: counts.size,
    maxCount,
  };
}

function escapeAttr(val: string): string {
  return val
    .replace(/&/g, "&amp;")
    .replace(/"/g, "&quot;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;");
}

/**
 * Turns inline `#tag/subtag` tokens inside rendered markdown HTML into clickable
 * accent pills (`.odk-inline-tag`), skipping `<code>`, `<pre>`, `<a>`, `<script>`,
 * `<style>`, HTML tags, and hex color tokens.
 */
export function linkifyInlineTagsInHtml(html: string): string {
  const skipTags = new Set(["code", "pre", "a", "script", "style", "button", "svg"]);
  const tagStack: string[] = [];
  // Split HTML into tags and text segments.
  const parts = html.split(/(<[^>]+>)/g);
  return parts
    .map((part) => {
      if (!part) return part;
      if (part.startsWith("<") && part.endsWith(">")) {
        const closeMatch = /^<\/\s*([a-z0-9-]+)/i.exec(part);
        if (closeMatch) {
          const name = closeMatch[1].toLowerCase();
          if (skipTags.has(name) && tagStack[tagStack.length - 1] === name) {
            tagStack.pop();
          }
        } else {
          const openMatch = /^<\s*([a-z0-9-]+)/i.exec(part);
          if (openMatch && !/\/>\s*$/.test(part)) {
            const name = openMatch[1].toLowerCase();
            if (skipTags.has(name)) tagStack.push(name);
          }
        }
        return part;
      }
      if (tagStack.length > 0) return part;
      return part.replace(INLINE_TAG_RE, (full, lead: string, rawTag: string) => {
        const cleaned = rawTag.replace(/\/+$/, "");
        if (!cleaned || isHexColorToken(cleaned)) return full;
        const parsed = normalizeTag(cleaned);
        if (!parsed.ok) return full;
        const trailingSlashes = rawTag.slice(cleaned.length);
        const safe = escapeAttr(parsed.tag);
        return `${lead}<span role="button" tabindex="0" class="odk-inline-tag" data-tag="${safe}">#${safe}</span>${trailingSlashes}`;
      });
    })
    .join("");
}

export function relativeTime(ms: number, now: number = Date.now()): string {
  const diffSec = Math.max(0, Math.floor((now - ms) / 1000));
  if (diffSec < 60) return "just now";
  const mins = Math.floor(diffSec / 60);
  if (mins < 60) return `${mins}m ago`;
  const hrs = Math.floor(mins / 60);
  if (hrs < 24) return `${hrs}h ago`;
  return `${Math.floor(hrs / 24)}d ago`;
}

/** Test-id fragment for a tag path (`a/b` -> `a__b`). */
export function tagTestId(path: string): string {
  return path.replace(/\//g, "__");
}

function normalizeHeadingForCompare(raw: string): string {
  return raw
    .replace(/[*_`~]/g, "")
    .toLowerCase()
    .replace(/[\p{P}\p{S}\s]+/gu, "");
}

function lcsLength(a: string, b: string): number {
  const m = a.length;
  const n = b.length;
  if (m === 0 || n === 0) return 0;
  let prev = new Uint16Array(n + 1);
  let curr = new Uint16Array(n + 1);
  for (let i = 1; i <= m; i++) {
    const ch = a.charCodeAt(i - 1);
    for (let j = 1; j <= n; j++) {
      if (ch === b.charCodeAt(j - 1)) {
        curr[j] = prev[j - 1] + 1;
      } else {
        curr[j] = prev[j] >= curr[j - 1] ? prev[j] : curr[j - 1];
      }
    }
    const tmp = prev;
    prev = curr;
    curr = tmp;
    curr.fill(0);
  }
  return prev[n];
}

/**
 * Strips a redundant leading Markdown H1 (`# ...`) when it duplicates or
 * closely overlaps the Note's explicit `title` (exact match, substring match,
 * or >=70% normalized character-sequence overlap such as minor wording/punctuation
 * differences), so the title is never rendered twice in Preview mode.
 */
export function stripDuplicateLeadingH1(title: string, markdown: string): string {
  const normTitle = normalizeHeadingForCompare(title);
  if (!normTitle || !markdown) return markdown;

  const lines = markdown.split(/\r?\n/);
  let firstIdx = 0;
  while (firstIdx < lines.length && lines[firstIdx].trim() === "") {
    firstIdx++;
  }
  if (firstIdx >= lines.length) return markdown;

  const h1Match = /^#\s+(.+?)\s*#*\s*$/.exec(lines[firstIdx].trim());
  if (!h1Match) return markdown;

  const normH1 = normalizeHeadingForCompare(h1Match[1]);
  if (!normH1) return markdown;

  let isDuplicate = normTitle === normH1;
  if (!isDuplicate) {
    const minLen = Math.min(normTitle.length, normH1.length);
    const maxLen = Math.max(normTitle.length, normH1.length);
    if (minLen >= 4) {
      if ((normTitle.includes(normH1) || normH1.includes(normTitle)) && minLen / maxLen >= 0.6) {
        isDuplicate = true;
      } else if (maxLen <= 240 && lcsLength(normTitle, normH1) / maxLen >= 0.7) {
        isDuplicate = true;
      }
    }
  }

  if (!isDuplicate) return markdown;

  let nextIdx = firstIdx + 1;
  while (nextIdx < lines.length && lines[nextIdx].trim() === "") {
    nextIdx++;
  }
  return lines.slice(nextIdx).join("\n");
}
