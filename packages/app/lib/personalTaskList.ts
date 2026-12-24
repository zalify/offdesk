import type { CloudTaskList } from "@offdesk/shared";

/** The person's own list while there is no Cloud one: to-dos on this Hub, `ODK-*`. */
export const LOCAL_PERSONAL_LIST_ID = "local-odk";

const HUB_GROUP_PREFIX = "hub:";

/** The id of the list for a to-do group that exists on this Hub only. */
export function hubGroupListId(group: string): string {
  return `${HUB_GROUP_PREFIX}${group}`;
}

/**
 * The person's own list: the one on Cloud, else the one on this Hub. The Hub's to-do groups
 * are personal too, but none of them is *the* personal list: taking the first of either gave
 * a person's own tasks the key of a group, such as a team's OFF.
 */
export function findPersonalTaskList(
  lists: readonly CloudTaskList[],
): CloudTaskList | undefined {
  const own = lists.filter(
    (list) => list.kind === "personal" && !list.id.startsWith(HUB_GROUP_PREFIX),
  );
  return own.find((list) => list.id !== LOCAL_PERSONAL_LIST_ID) ?? own[0];
}
