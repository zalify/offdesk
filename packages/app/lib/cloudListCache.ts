// What the app last read from Cloud (the lists, and each list's tasks), kept on the Hub
// (`/api/cloud-cache`, SQLite) so every device paired to it opens with the lists already
// there and asks Cloud only for the ones that changed. Nothing is kept in the browser.
import type { CloudTaskItem, CloudTaskList, CloudUserProfile } from '@offdesk/shared'

/** One kept answer. `etag` is the tag Cloud gave it; '' when it gave none. */
export interface CloudCacheEntry {
  key: string
  etag: string
  body: string
}

/** Where kept answers go (the Hub); `clear` when the person signs out of Cloud. */
export interface CloudCacheWriter {
  put(entries: CloudCacheEntry[], remove: string[]): void
  clear(): void
}

let writer: CloudCacheWriter | null = null

/** Where kept answers are written (the Hub's `/api/cloud-cache`); `null` to stop. */
export function setCloudCachePersistence(next: CloudCacheWriter | null): void {
  writer = next
}

export function cloudCacheWriter(): CloudCacheWriter | null {
  return writer
}

export const CLOUD_CACHE_LISTS_KEY = 'lists'
const TASKS_PREFIX = 'tasks:'
export const cloudCacheTasksKey = (listId: string) => `${TASKS_PREFIX}${listId}`

export interface CloudCacheContents {
  me: CloudUserProfile | null
  lists: CloudTaskList[]
  /** Every kept list's tasks, in the order of the lists */
  tasks: CloudTaskItem[]
  /** The tag of each kept list that has one, by list id */
  etags: Map<string, string>
  /** The ids of the lists whose tasks are kept */
  listIds: Set<string>
}

export function cloudCacheListsBody(
  baseUrl: string,
  me: CloudUserProfile | null,
  lists: readonly CloudTaskList[],
): string {
  return JSON.stringify({ v: 1, baseUrl, me, lists })
}

/**
 * What is kept for this Cloud, or `null` when there is nothing usable: no lists, another
 * Cloud's, or something this version can't read. A list whose tasks can't be read is left
 * out and simply read from Cloud again.
 */
export function readCloudCache(
  entries: readonly CloudCacheEntry[] | null | undefined,
  baseUrl: string,
): CloudCacheContents | null {
  if (!entries || entries.length === 0) return null
  const parse = (body: string): unknown => {
    try {
      return JSON.parse(body)
    } catch {
      return null
    }
  }
  const head = parse(entries.find((entry) => entry.key === CLOUD_CACHE_LISTS_KEY)?.body ?? '') as {
    v?: number
    baseUrl?: string
    me?: CloudUserProfile | null
    lists?: CloudTaskList[]
  } | null
  if (!head || head.v !== 1 || head.baseUrl !== baseUrl || !Array.isArray(head.lists)) return null
  const lists = head.lists.filter((list) => list && typeof list.id === 'string')
  if (lists.length === 0) return null

  const tasks: CloudTaskItem[] = []
  const etags = new Map<string, string>()
  const listIds = new Set<string>()
  for (const list of lists) {
    const entry = entries.find((candidate) => candidate.key === cloudCacheTasksKey(list.id))
    if (!entry) continue
    const kept = parse(entry.body)
    if (!Array.isArray(kept)) continue
    listIds.add(list.id)
    if (entry.etag) etags.set(list.id, entry.etag)
    for (const task of kept as CloudTaskItem[]) {
      if (task && typeof task.id === 'string') tasks.push(task)
    }
  }
  return { me: head.me ?? null, lists, tasks, etags, listIds }
}
