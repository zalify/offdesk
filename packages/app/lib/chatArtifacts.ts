import type { DraftDatabase, DraftInfo } from "@/lib/api";
import { hasStageableArtifact } from "@/lib/artifactStage";
import { draftDisplayTitle } from "@/lib/draftTags";
import type { OpenArtifactInfo, OpenArtifactType } from "@/lib/openArtifactsApi";
import { ORG_OVERVIEW_SCOPE_ID } from "@/lib/unifiedSpaces";

export type ChatArtifactKindFilter = "all" | "open-artifact" | "draft" | "database";

export type ChatArtifactItem =
  | {
      kind: "open-artifact";
      id: string;
      title: string;
      updatedAt: number;
      artifactType: OpenArtifactType;
      artifact: OpenArtifactInfo;
    }
  | {
      kind: "draft";
      id: string;
      title: string;
      updatedAt: number;
      isInteractive: boolean;
      draft: DraftInfo;
    }
  | {
      kind: "database";
      id: string;
      title: string;
      updatedAt: number;
      database: DraftDatabase;
    };

export function chatArtifactKey(
  item: Pick<ChatArtifactItem, "kind" | "id">,
): string {
  return `${item.kind}:${item.id}`;
}

export interface CollectChatArtifactsInput {
  /** All active Hub drafts (used for transcript 8-char ID matching). */
  hubDrafts: readonly DraftInfo[];
  /** Drafts already matched to the active thread or its owning Agent. */
  relatedDrafts: readonly DraftInfo[];
  /** All active Open Artifacts fetched from Hub. */
  openArtifacts: readonly OpenArtifactInfo[];
  /** All Hub structured tables / databases. */
  databases: readonly DraftDatabase[];
  /** Active conversation/terminal ID. */
  activeThreadId?: string | null;
  /** Active owning Agent ID (if any). */
  activeAgentId?: string | null;
  /** All terminal/session IDs owned by the active Agent. */
  agentSessionIds?: readonly string[];
  /** Active Space ID (ignored when overview/default scope). */
  currentSpaceId?: string | null;
  /** Message texts from the current conversation for link/ID matching. */
  transcriptTexts?: readonly string[];
  isZh?: boolean;
}

const OA_ID_RE = /\boa_[0-9a-f]{8,40}\b/gi;

function isScopedSpaceId(spaceId: string | null | undefined): spaceId is string {
  return Boolean(
    spaceId &&
      spaceId !== ORG_OVERVIEW_SCOPE_ID &&
      spaceId !== "all" &&
      spaceId !== "__all__",
  );
}

/**
 * Merges thread/agent/space-relevant Open Artifacts, Docs/HTML Drafts, and
 * Structured Tables into a single recency-sorted list for the Chat right rail
 * and Stage switcher.
 */
export function collectChatArtifacts(
  input: CollectChatArtifactsInput,
): ChatArtifactItem[] {
  const {
    hubDrafts,
    relatedDrafts,
    openArtifacts,
    databases,
    activeThreadId,
    activeAgentId,
    agentSessionIds = [],
    currentSpaceId,
    transcriptTexts = [],
    isZh = false,
  } = input;

  const corpus =
    transcriptTexts.length > 0 ? transcriptTexts.join("\n").toLowerCase() : "";
  const mentionedOaIds = new Set<string>();
  if (corpus) {
    let m: RegExpExecArray | null;
    OA_ID_RE.lastIndex = 0;
    while ((m = OA_ID_RE.exec(corpus)) !== null) {
      mentionedOaIds.add(m[0].toLowerCase());
    }
  }

  const ownedTerminalIds = new Set<string>();
  if (activeThreadId) ownedTerminalIds.add(activeThreadId);
  for (const sid of agentSessionIds) {
    if (sid) ownedTerminalIds.add(sid);
  }
  const scopedSpace = isScopedSpaceId(currentSpaceId) ? currentSpaceId : null;

  // 1. Drafts (Docs + HTML/SVG/Mermaid interactive prototypes)
  const draftsById = new Map<string, DraftInfo>();
  for (const d of relatedDrafts) {
    if (!d.archived) draftsById.set(d.id, d);
  }
  if (corpus && hubDrafts.length > 0) {
    for (const d of hubDrafts) {
      if (d.archived || draftsById.has(d.id)) continue;
      const shortId = d.id.slice(0, 8).toLowerCase();
      if (shortId.length === 8 && corpus.includes(shortId)) {
        draftsById.set(d.id, d);
      }
    }
  }

  // 2. Open Artifacts (Slides, Sheets, Whiteboard, Design, Data, Rich Docs, Motion, Page)
  const oaById = new Map<string, OpenArtifactInfo>();
  for (const oa of openArtifacts) {
    if (oa.archived_at) continue;
    const matchesTerminal = Boolean(
      oa.terminal_id && ownedTerminalIds.has(oa.terminal_id),
    );
    const matchesBot = Boolean(activeAgentId && oa.bot_id === activeAgentId);
    const matchesMention = mentionedOaIds.has(oa.id.toLowerCase());
    const matchesSpace = Boolean(scopedSpace && oa.space_id === scopedSpace);
    if (matchesTerminal || matchesBot || matchesMention || matchesSpace) {
      oaById.set(oa.id, oa);
    }
  }

  // 3. Structured Databases / Tables (matched by space or referenced by id/name in chat)
  const dbById = new Map<string, DraftDatabase>();
  const matchedProjects = new Set<string>();
  for (const d of draftsById.values()) {
    if (d.project_group?.trim()) {
      matchedProjects.add(d.project_group.trim().toLowerCase());
    }
  }
  for (const db of databases) {
    const matchesSpace = Boolean(scopedSpace && db.space_id === scopedSpace);
    const matchesProject = Boolean(
      db.project_group?.trim() &&
        matchedProjects.has(db.project_group.trim().toLowerCase()),
    );
    const matchesMention = Boolean(
      corpus &&
        (corpus.includes(db.id.toLowerCase()) ||
          (db.id.length >= 8 && corpus.includes(db.id.slice(0, 8).toLowerCase()))),
    );
    if (matchesSpace || matchesProject || matchesMention) {
      dbById.set(db.id, db);
    }
  }

  const items: ChatArtifactItem[] = [];

  for (const oa of oaById.values()) {
    items.push({
      kind: "open-artifact",
      id: oa.id,
      title: oa.title?.trim() || (isZh ? "未命名产物" : "Untitled Artifact"),
      updatedAt: oa.updated_at || oa.created_at || 0,
      artifactType: oa.artifact_type,
      artifact: oa,
    });
  }

  for (const d of draftsById.values()) {
    const contentSample = d.summary_only ? (d.content_preview ?? d.content) : d.content;
    const isInteractive =
      hasStageableArtifact(contentSample) ||
      Boolean(
        d.tags?.some(
          (t) => t.toLowerCase() === "#artifact" || t.toLowerCase() === "artifact",
        ),
      );
    items.push({
      kind: "draft",
      id: d.id,
      title:
        draftDisplayTitle(d) ||
        (isZh ? `未命名文档 · ${d.id.slice(0, 8)}` : `Untitled · ${d.id.slice(0, 8)}`),
      updatedAt: d.updated_at || d.created_at || 0,
      isInteractive,
      draft: d,
    });
  }

  for (const db of dbById.values()) {
    items.push({
      kind: "database",
      id: db.id,
      title: db.name?.trim() || (isZh ? "未命名数据表" : "Untitled Table"),
      updatedAt: db.updated_at || db.created_at || 0,
      database: db,
    });
  }

  return items.sort((a, b) => b.updatedAt - a.updatedAt);
}

export function filterChatArtifacts(
  items: readonly ChatArtifactItem[],
  query: string,
  kindFilter: ChatArtifactKindFilter = "all",
): ChatArtifactItem[] {
  const q = query.trim().toLowerCase();
  return items.filter((item) => {
    if (kindFilter !== "all" && item.kind !== kindFilter) return false;
    if (!q) return true;
    if (item.title.toLowerCase().includes(q)) return true;
    if (item.id.toLowerCase().includes(q)) return true;
    if (item.kind === "open-artifact" && item.artifactType.toLowerCase().includes(q)) {
      return true;
    }
    return false;
  });
}
