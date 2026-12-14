import type { CloudDocSummary } from "@offdesk/shared";
import type { DraftInfo } from "./api";

export type OutputSyncOrigin = "local" | "synced" | "cloud";

/**
 * Unified Output (产出) item merging local Hub SQLite drafts with Offdesk Cloud docs.
 * - Offline / disconnected: all items are `origin: "local"`.
 * - Connected to Offdesk Cloud: migrated local drafts show `origin: "synced"` (deduped against
 *   their Cloud counterpart by `cloud_id`), and Cloud-only team docs appear seamlessly as `origin: "cloud"`.
 */
export interface UnifiedDocDraft extends DraftInfo {
  origin: OutputSyncOrigin;
  cloudListKey?: string;
}

export function mergeLocalAndCloudDocs(
  localDrafts: readonly DraftInfo[],
  cloudDocs: readonly CloudDocSummary[],
): UnifiedDocDraft[] {
  const cloudById = new Map<string, CloudDocSummary>();
  for (const doc of cloudDocs) {
    cloudById.set(doc.id, doc);
  }

  const matchedCloudIds = new Set<string>();
  const merged: UnifiedDocDraft[] = [];

  for (const draft of localDrafts) {
    const cloudMatch = draft.cloud_id ? cloudById.get(draft.cloud_id) : undefined;
    if (cloudMatch) {
      matchedCloudIds.add(cloudMatch.id);
    }
    merged.push({
      ...draft,
      origin: draft.cloud_id ? "synced" : "local",
      cloudListKey: cloudMatch?.listKey,
    });
  }

  for (const doc of cloudDocs) {
    if (matchedCloudIds.has(doc.id)) continue;
    merged.push({
      id: `cloud-doc:${doc.id}`,
      user_id: "cloud",
      title: doc.title,
      content: doc.excerpt || "",
      project_group: doc.listKey || "Cloud",
      source_terminal_id: null,
      source_machine_id: null,
      pinned: false,
      archived: false,
      created_at: doc.updatedAt || Date.now(),
      updated_at: doc.updatedAt || Date.now(),
      tags: doc.listKey ? [doc.listKey] : [],
      inline_tags: [],
      space_id: null,
      cloud_id: doc.id,
      cloud_ref: doc.listKey ? `${doc.listKey}` : null,
      cloud_synced_at: doc.updatedAt || Date.now(),
      origin: "cloud",
      cloudListKey: doc.listKey,
    });
  }

  return merged.sort((a, b) => (b.updated_at || 0) - (a.updated_at || 0));
}

export function isCloudOnlyDocId(id: string): boolean {
  return id.startsWith("cloud-doc:");
}

export function extractCloudDocId(id: string): string {
  return id.startsWith("cloud-doc:") ? id.slice("cloud-doc:".length) : id;
}
