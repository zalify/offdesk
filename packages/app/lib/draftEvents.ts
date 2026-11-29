import type { BrowserEvent, DraftInfo } from "@offdesk/shared";

export type DraftSyncEvent =
  | BrowserEvent.DraftCreated
  | BrowserEvent.DraftUpdated
  | BrowserEvent.DraftDeleted;

type Listener = (event: DraftSyncEvent) => void;

const listeners = new Set<Listener>();

export function isDraftSyncEvent(event: BrowserEvent): event is DraftSyncEvent {
  return (
    event.type === "draft_created" ||
    event.type === "draft_updated" ||
    event.type === "draft_deleted"
  );
}

export function emitDraftSyncEvent(event: DraftSyncEvent): void {
  for (const listener of listeners) {
    try {
      listener(event);
    } catch {
      // Never let one subscriber break others.
    }
  }
}

export function subscribeDraftSyncEvents(listener: Listener): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function sortDraftsByDefault(drafts: DraftInfo[]): DraftInfo[] {
  return [...drafts].sort((a, b) => {
    const pinDiff = Number(Boolean(b.pinned)) - Number(Boolean(a.pinned));
    if (pinDiff !== 0) return pinDiff;
    return b.updated_at - a.updated_at;
  });
}

export function matchesSpaceFilter(
  draft: { space_id?: string | null },
  spaceId: string | null,
  includeUnscoped: boolean,
): boolean {
  if (!spaceId) return true;
  if (draft.space_id === spaceId) return true;
  if (includeUnscoped && (draft.space_id === null || draft.space_id === undefined)) return true;
  return false;
}

export function applyDraftSyncEvent(
  drafts: DraftInfo[],
  event: DraftSyncEvent,
  scope: { spaceId: string | null; includeUnscoped: boolean },
): DraftInfo[] {
  if (event.type === "draft_deleted") {
    if (!drafts.some((d) => d.id === event.draft_id)) return drafts;
    return drafts.filter((d) => d.id !== event.draft_id);
  }
  const incoming = event.draft;
  const inScope = matchesSpaceFilter(incoming, scope.spaceId, scope.includeUnscoped);
  const exists = drafts.some((d) => d.id === incoming.id);
  if (!inScope) {
    return exists ? drafts.filter((d) => d.id !== incoming.id) : drafts;
  }
  const next = exists
    ? drafts.map((d) => (d.id === incoming.id ? incoming : d))
    : [incoming, ...drafts];
  return sortDraftsByDefault(next);
}
