import type { DraftDatabase, DraftInfo } from "@/lib/api";
import { isCanvasDocument } from "@/lib/artifactStage";
import { draftDisplayTitle, excerptFromMarkdown, stripDuplicateLeadingH1 } from "@/lib/draftTags";
import { formatInboxTime } from "@/lib/imInboxModel";
import {
  getOpenArtifactTypeMeta,
  type OpenArtifactInfo,
  type OpenArtifactType,
} from "@/lib/openArtifactsApi";

export type OutputKind = "doc" | "table" | "canvas" | "slides" | "memo";
export type OutputsFilter = "all" | OutputKind;

/** What opens it: a draft as a doc or as a memo, a table, or an editor of its own. */
export type OutputSource = "doc" | "memo" | "table" | "open-artifact";

/** One thing on the 产出 page, whatever made it. */
export interface OutputItem {
  /** `draft:…`, `table:…` or `open-artifact:…`. */
  key: string;
  source: OutputSource;
  kind: OutputKind;
  id: string;
  title: string;
  updatedAt: number;
  icon: OutputKind | OpenArtifactType;
  /** The conversation or agent it came from; both empty for the user's own. */
  terminalId: string | null;
  botId: string | null;
  /** Only on Offdesk Cloud: who wrote it is not known here. */
  cloudOnly: boolean;
  rowCount?: number;
  /** It has no name of its own: `title` is how its text begins. */
  untitled?: boolean;
  /** How it begins, for its cover: only what has text of its own. */
  excerpt?: string;
  /** Lowercase, for the search. */
  searchText: string;
}

export function outputKeyOf(source: OutputSource, id: string): string {
  return `${source === "doc" || source === "memo" ? "draft" : source}:${id}`;
}

type DraftLike = DraftInfo & { origin?: string };

function draftBody(draft: DraftInfo): string {
  return draft.summary_only ? (draft.content_preview ?? draft.content ?? "") : (draft.content ?? "");
}

function fromDraft(draft: DraftLike, source: "doc" | "memo", isZh: boolean): OutputItem {
  const body = draftBody(draft);
  const kind: OutputKind =
    source === "memo" ? "memo" : isCanvasDocument(body) ? "canvas" : "doc";
  const title =
    draft.title.trim() ||
    (body.trim() ? draftDisplayTitle(draft) : isZh ? "未命名" : "Untitled");
  return {
    key: outputKeyOf(source, draft.id),
    source,
    kind,
    id: draft.id,
    title,
    updatedAt: draft.updated_at,
    icon: kind,
    terminalId: draft.source_terminal_id ?? null,
    botId: null,
    cloudOnly: draft.origin === "cloud",
    untitled: !draft.title.trim(),
    excerpt:
      kind === "canvas" ? undefined : excerptFromMarkdown(stripDuplicateLeadingH1(title, body), 160),
    searchText: [title, body, draft.project_group ?? "", ...(draft.tags ?? [])]
      .join("\n")
      .toLowerCase(),
  };
}

/** Everything made, in one list, the latest first. */
export function buildOutputs({
  docs,
  memos,
  tables,
  openArtifacts,
  isZh,
}: {
  docs: readonly DraftLike[];
  memos: readonly DraftInfo[];
  tables: readonly DraftDatabase[];
  openArtifacts: readonly OpenArtifactInfo[];
  isZh: boolean;
}): OutputItem[] {
  return [
    ...docs.map((draft) => fromDraft(draft, "doc", isZh)),
    ...memos.map((draft) => fromDraft(draft, "memo", isZh)),
    ...tables.map(
      (table): OutputItem => ({
        key: outputKeyOf("table", table.id),
        source: "table",
        kind: "table",
        id: table.id,
        title: table.name,
        updatedAt: table.updated_at,
        icon: "table",
        terminalId: null,
        botId: null,
        cloudOnly: false,
        rowCount: table.row_count,
        searchText: `${table.name}\n${table.project_group}`.toLowerCase(),
      }),
    ),
    ...openArtifacts
      .filter((artifact) => !artifact.archived_at)
      .map((artifact): OutputItem => {
        const type = artifact.artifact_type;
        const meta = getOpenArtifactTypeMeta(type);
        return {
          key: outputKeyOf("open-artifact", artifact.id),
          source: "open-artifact",
          kind:
            type === "sheets"
              ? "table"
              : type === "docs"
                ? "doc"
                : type === "slides"
                  ? "slides"
                  : "canvas",
          id: artifact.id,
          title: artifact.title,
          updatedAt: artifact.updated_at,
          icon: type,
          terminalId: artifact.terminal_id ?? null,
          botId: artifact.bot_id ?? null,
          cloudOnly: false,
          excerpt: artifact.excerpt?.trim() || undefined,
          searchText: [
            artifact.title,
            meta.labelZh,
            meta.labelEn,
            artifact.project_group ?? "",
            ...(artifact.tags ?? []),
            artifact.search_text ?? "",
          ]
            .join("\n")
            .toLowerCase(),
        };
      }),
  ].sort((a, b) => b.updatedAt - a.updatedAt);
}

export function filterOutputs(
  items: readonly OutputItem[],
  filter: OutputsFilter,
  query: string,
): OutputItem[] {
  const q = query.trim().toLowerCase();
  return items.filter(
    (item) => (filter === "all" || item.kind === filter) && (!q || item.searchText.includes(q)),
  );
}

export function outputTypeLabel(icon: OutputItem["icon"], isZh: boolean): string {
  switch (icon) {
    case "doc":
      return isZh ? "文档" : "Doc";
    case "memo":
      return isZh ? "闪念" : "Memo";
    case "table":
      return isZh ? "表格" : "Table";
    case "canvas":
      return isZh ? "画布" : "Canvas";
    case "slides":
      return isZh ? "幻灯片" : "Slides";
    default: {
      const meta = getOpenArtifactTypeMeta(icon);
      return isZh ? meta.labelZh : meta.labelEn;
    }
  }
}

/**
 * The colour of a kind, on its cover and its icon: docs blue, tables and data green, slides and
 * motion orange, memos yellow, and what is drawn (canvases, boards, designs, pages) violet.
 */
export function outputKindColour(icon: OutputItem["icon"]): string {
  switch (icon) {
    case "doc":
    case "docs":
      return "#3B82F6";
    case "table":
    case "sheets":
    case "data":
      return "#10B981";
    case "slides":
    case "motion":
      return "#F97316";
    case "memo":
      return "#EAB308";
    default:
      return "#8B5CF6";
  }
}

/** Under its name on a card: what it is and when; a table, how many rows; a memo, only when. */
export function outputCardMeta(item: OutputItem, nowMs: number, isZh: boolean): string {
  if (item.source === "table") return outputRowMeta(item, null, nowMs, isZh);
  if (item.kind === "memo") return formatInboxTime(item.updatedAt, nowMs, isZh);
  return `${outputTypeLabel(item.icon, isZh)} · ${formatInboxTime(item.updatedAt, nowMs, isZh)}`;
}

/**
 * In words, over the thing itself: who made it and when. A table says how many rows it has instead of
 * who, which the Hub doesn't keep; what came from a conversation that is gone says what it is.
 */
export function outputRowMeta(
  item: OutputItem,
  /** The agent it came from, when it can still be told. */
  agentName: string | null,
  nowMs: number,
  isZh: boolean,
): string {
  const time = formatInboxTime(item.updatedAt, nowMs, isZh);
  let who: string;
  if (item.source === "table") {
    const rows = item.rowCount ?? 0;
    who = isZh ? `${rows} 行` : `${rows} ${rows === 1 ? "row" : "rows"}`;
  } else if (agentName) {
    who = agentName;
  } else if (item.cloudOnly || item.terminalId || item.botId) {
    who = outputTypeLabel(item.icon, isZh);
  } else {
    who = isZh ? "你" : "You";
  }
  return time ? `${who} · ${time}` : who;
}
