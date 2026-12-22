import { useEffect, useRef, useState } from "react";
import type { CloudTaskList } from "@offdesk/shared";
import { ORG_OVERVIEW_SCOPE_ID, type UnifiedSpace } from "@/lib/unifiedSpaces";

export const ALL_TASK_LISTS = "ALL";

/** The list a Space's tasks are in; every list for the overview (or an unknown Space). */
export function taskListKeyForSpace(
  spaceId: string | undefined,
  spaces: readonly UnifiedSpace[],
  lists: readonly CloudTaskList[],
  personalListKey: string,
): string {
  if (!spaceId || spaceId === ORG_OVERVIEW_SCOPE_ID) return ALL_TASK_LISTS;
  const matched = spaces.find((s) => s.id === spaceId);
  if (matched?.cloudListKey) return matched.cloudListKey;
  // `cloud:<teamId|key>` ids before the Spaces have loaded
  if (spaceId.startsWith("cloud:")) {
    const suffix = spaceId.slice("cloud:".length);
    const list = lists.find((l) => l.id === suffix || l.key === suffix);
    if (list) return list.key;
  }
  return matched ? personalListKey : ALL_TASK_LISTS;
}

/**
 * The Space to move to with a list; null to stay. The personal list belongs to no Space,
 * so it leaves the Space as it is.
 */
export function spaceIdForTaskList(
  listKey: string,
  spaces: readonly UnifiedSpace[],
  personalListKey: string,
): string | null {
  if (listKey === ALL_TASK_LISTS) return ORG_OVERVIEW_SCOPE_ID;
  if (listKey === "ODK" || listKey === personalListKey) return null;
  return spaces.find((s) => s.cloudListKey === listKey)?.id ?? null;
}

export interface FocusedTask {
  taskId: string;
  listKey?: string;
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
  personalListKey,
  focusedTask,
}: {
  activeSpaceId: string | undefined;
  onSelectSpace?: (spaceId: string) => void;
  spaces: readonly UnifiedSpace[];
  lists: readonly CloudTaskList[];
  personalListKey: string;
  focusedTask?: T | null;
}) {
  const listKeyFor = (spaceId: string | undefined) =>
    taskListKeyForSpace(spaceId, spaces, lists, personalListKey);

  const [listKey, setListKey] = useState<string>(() => listKeyFor(activeSpaceId));
  const focusSeq = focusedTask?.seq ?? 0;
  // The focus the user has moved on from by picking a list or Space
  const [dismissedFocusSeq, setDismissedFocusSeq] = useState(0);
  const appliedFocusSeqRef = useRef(0);
  const lastSpaceSyncRef = useRef("");

  // Follow the Space, also when Spaces and lists finish loading after mount
  const spaceListKey = listKeyFor(activeSpaceId);
  useEffect(() => {
    const sig = `${activeSpaceId ?? ORG_OVERVIEW_SCOPE_ID}::${spaceListKey}`;
    if (lastSpaceSyncRef.current === sig) return;
    lastSpaceSyncRef.current = sig;
    setListKey(spaceListKey);
  }, [activeSpaceId, spaceListKey]);

  const showList = (next: string) => {
    setListKey(next);
    const spaceId = spaceIdForTaskList(next, spaces, personalListKey);
    if (spaceId && spaceId !== (activeSpaceId ?? ORG_OVERVIEW_SCOPE_ID)) {
      onSelectSpace?.(spaceId);
    }
  };

  useEffect(() => {
    if (!focusSeq || appliedFocusSeqRef.current === focusSeq) return;
    appliedFocusSeqRef.current = focusSeq;
    const target = focusedTask?.listKey;
    if (target && listKey !== ALL_TASK_LISTS && listKey !== target) showList(target);
  }, [focusSeq]);

  return {
    listKey,
    selectList: (next: string) => {
      setDismissedFocusSeq(focusSeq);
      showList(next);
    },
    /** Picking the current Space again still goes back to its list (from the personal one). */
    selectSpace: (spaceId: string) => {
      setDismissedFocusSeq(focusSeq);
      setListKey(listKeyFor(spaceId));
      onSelectSpace?.(spaceId);
    },
    /** The task to open, until the user picks another list or Space. */
    focusedTask: focusSeq > dismissedFocusSeq ? (focusedTask ?? null) : null,
  };
}
