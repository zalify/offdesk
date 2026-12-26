import { useEffect, useRef, useState } from "react";
import type { CloudTaskList } from "@offdesk/shared";
import { ORG_OVERVIEW_SCOPE_ID, type UnifiedSpace } from "@/lib/unifiedSpaces";

export const ALL_TASK_LISTS = "ALL";

/** The list a Space's tasks are in; every list for the overview (or an unknown Space). */
export function taskListIdForSpace(
  spaceId: string | undefined,
  spaces: readonly UnifiedSpace[],
  lists: readonly CloudTaskList[],
  personalListId: string,
): string {
  if (!spaceId || spaceId === ORG_OVERVIEW_SCOPE_ID) return ALL_TASK_LISTS;
  const matched = spaces.find((s) => s.id === spaceId);
  if (matched?.cloudListId) return matched.cloudListId;
  // `cloud:<teamId>` ids before the Spaces have loaded
  if (spaceId.startsWith("cloud:")) {
    const suffix = spaceId.slice("cloud:".length);
    const list = lists.find((l) => l.id === suffix);
    if (list) return list.id;
  }
  return matched ? personalListId : ALL_TASK_LISTS;
}

/**
 * The Space to move to with a list; null to stay. The personal list belongs to no Space,
 * so it leaves the Space as it is.
 */
export function spaceIdForTaskList(
  listId: string,
  spaces: readonly UnifiedSpace[],
  personalListId: string,
): string | null {
  if (listId === ALL_TASK_LISTS) return ORG_OVERVIEW_SCOPE_ID;
  if (listId === personalListId) return null;
  return spaces.find((s) => s.cloudListId === listId)?.id ?? null;
}

export interface FocusedTask {
  taskId: string;
  listId?: string;
  seq: number;
}

/**
 * Which list the Tasks page shows. It and the current Space move together: picking either
 * one moves the other.
 *
 * `focusedTask` (a task just created or opened from a link) stays set in the store, so it
 * moves the list once per `seq` and never again: applying it on every list change pulled
 * the list back to that task's list whenever the user switched Space (OFF-208).
 */
export function useTaskListSelection<T extends FocusedTask>({
  activeSpaceId,
  onSelectSpace,
  spaces,
  lists,
  personalListId,
  focusedTask,
}: {
  activeSpaceId: string | undefined;
  onSelectSpace?: (spaceId: string) => void;
  spaces: readonly UnifiedSpace[];
  lists: readonly CloudTaskList[];
  personalListId: string;
  focusedTask?: T | null;
}) {
  const listIdFor = (spaceId: string | undefined) =>
    taskListIdForSpace(spaceId, spaces, lists, personalListId);

  const [listId, setListId] = useState<string>(() => listIdFor(activeSpaceId));
  const focusSeq = focusedTask?.seq ?? 0;
  // The focus the user has moved on from by picking a list or Space
  const [dismissedFocusSeq, setDismissedFocusSeq] = useState(0);
  const appliedFocusSeqRef = useRef(0);
  const lastSpaceSyncRef = useRef("");

  // Follow the Space, also when Spaces and lists finish loading after mount
  const spaceListId = listIdFor(activeSpaceId);
  useEffect(() => {
    const sig = `${activeSpaceId ?? ORG_OVERVIEW_SCOPE_ID}::${spaceListId}`;
    if (lastSpaceSyncRef.current === sig) return;
    lastSpaceSyncRef.current = sig;
    setListId(spaceListId);
  }, [activeSpaceId, spaceListId]);

  const showList = (next: string) => {
    setListId(next);
    const spaceId = spaceIdForTaskList(next, spaces, personalListId);
    if (spaceId && spaceId !== (activeSpaceId ?? ORG_OVERVIEW_SCOPE_ID)) {
      onSelectSpace?.(spaceId);
    }
  };

  useEffect(() => {
    if (!focusSeq || appliedFocusSeqRef.current === focusSeq) return;
    appliedFocusSeqRef.current = focusSeq;
    const target = focusedTask?.listId;
    if (target && listId !== ALL_TASK_LISTS && listId !== target) showList(target);
  }, [focusSeq]);

  return {
    listId,
    selectList: (next: string) => {
      setDismissedFocusSeq(focusSeq);
      showList(next);
    },
    /** Picking the current Space again still goes back to its list (from the personal one). */
    selectSpace: (spaceId: string) => {
      setDismissedFocusSeq(focusSeq);
      setListId(listIdFor(spaceId));
      onSelectSpace?.(spaceId);
    },
    /** The task to open, until the user picks another list or Space. */
    focusedTask: focusSeq > dismissedFocusSeq ? (focusedTask ?? null) : null,
  };
}
