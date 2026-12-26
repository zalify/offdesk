import {
  formatOdkRef,
  isOdkRef,
  parseOdkRefNumber,
  type CloudTaskBinding,
  type LocalAgentTaskRecord,
  type LocalAgentTaskStatus,
  type LocalTaskRef,
} from '@offdesk/shared'
import { TASK_STATUSES } from './taskStatus'

export const DEFAULT_LOCAL_TASK_REFS_STORAGE_KEY = 'offdesk.localTaskRefs.v1'

export interface StorageAdapter {
  getItem(key: string): string | null
  setItem(key: string, value: string): void
  removeItem?(key: string): void
}

export interface AllocateLocalTaskInput {
  sessionId: string
  title: string
  cwd: string
  machineId: string
  agentKind: string
  status?: LocalAgentTaskStatus
}

export interface UpdateLocalTaskInput {
  title?: string
  cwd?: string
  machineId?: string
  agentKind?: string
  status?: LocalAgentTaskStatus
  /** When its last message was. Left out, it stays: no other change makes a conversation recent. */
  updatedAt?: number
}

export interface LocalTaskRefStoreOptions {
  /** Custom storage backend; defaults to safe `localStorage` with in-memory fallback. */
  storage?: StorageAdapter | null
  /** Storage key used to persist records. */
  storageKey?: string
  /** Clock function for `createdAt` / `updatedAt` timestamps (ms since epoch). */
  now?: () => number
}

interface PersistedPayload {
  version: 1
  nextSeq: number
  records: LocalAgentTaskRecord[]
}

export interface LocalTaskRefStore {
  /**
   * Ensure a session has a local `ODK-<n>` ref.
   * Idempotent: if `sessionId` is already tracked, returns the existing record without allocating a new ref.
   */
  allocate(input: AllocateLocalTaskInput): LocalAgentTaskRecord
  /** Lookup a local task record by its Agent/Bot session id. */
  getBySessionId(sessionId: string): LocalAgentTaskRecord | undefined
  /** Lookup a local task record by its `ODK-<n>` ref. */
  getByRef(ref: string): LocalAgentTaskRecord | undefined
  /** Lookup a local task record that has been promoted to a given cloud ref (e.g. `OFF-162`). */
  getByCloudRef(cloudRef: string): LocalAgentTaskRecord | undefined
  /** List all tracked local task records in ascending `ODK-<n>` order. */
  list(): LocalAgentTaskRecord[]
  /** Update mutable fields on a tracked record (lookup by sessionId or `ODK-<n>` ref). */
  update(sessionIdOrRef: string, patch: UpdateLocalTaskInput): LocalAgentTaskRecord | undefined
  /** Bind a local `ODK-<n>` record to a promoted cloud task. */
  promoteToCloud(odkRef: string, cloudBinding: CloudTaskBinding): LocalAgentTaskRecord | undefined
  /**
   * Atomically reconcile the store against authoritative Hub-synced records
   * (preserving exact Hub `ODK-<n>` refs and pruning closed sessions).
   */
  reconcile(records: readonly LocalAgentTaskRecord[]): void
  /** Remove a record by sessionId or `ODK-<n>` ref. Allocated ref numbers are never recycled. */
  remove(sessionIdOrRef: string): boolean
  /** Remove all records and reset sequence numbering to 1. */
  clear(): void
  /** Next sequence number that will be allocated. */
  getNextSeq(): number
  /** Subscribe to store mutations (compatible with `useSyncExternalStore`). */
  subscribe(listener: () => void): () => void
  /** Referentially stable snapshot of all records for `useSyncExternalStore`. */
  getSnapshot(): readonly LocalAgentTaskRecord[]
}

/** Create an isolated in-memory StorageAdapter (for SSR, Node, and tests). */
export function createMemoryStorage(): StorageAdapter {
  const map = new Map<string, string>()
  return {
    getItem(key: string): string | null {
      return map.has(key) ? (map.get(key) ?? null) : null
    },
    setItem(key: string, value: string): void {
      map.set(key, value)
    },
    removeItem(key: string): void {
      map.delete(key)
    },
  }
}

/** Resolve `window.localStorage` safely; falls back to in-memory storage in SSR/Node or restricted environments. */
export function resolveDefaultStorage(): StorageAdapter {
  try {
    if (typeof window === 'undefined') {
      return createMemoryStorage()
    }
    const candidate = (window as unknown as { localStorage?: StorageAdapter }).localStorage
    if (
      candidate &&
      typeof candidate.getItem === 'function' &&
      typeof candidate.setItem === 'function'
    ) {
      const probeKey = '__offdesk_storage_probe__'
      candidate.setItem(probeKey, '1')
      candidate.removeItem?.(probeKey)
      return candidate
    }
  } catch {
    // Ignore storage access errors (private browsing, SSR shims, quota errors).
  }
  return createMemoryStorage()
}

function cloneRecord(record: LocalAgentTaskRecord): LocalAgentTaskRecord {
  return record.cloudBinding
    ? { ...record, cloudBinding: { ...record.cloudBinding } }
    : { ...record }
}

function isValidPersistedRecord(value: unknown): value is LocalAgentTaskRecord {
  if (!value || typeof value !== 'object') return false
  const rec = value as Record<string, unknown>
  if (
    typeof rec.id !== 'string' ||
    typeof rec.ref !== 'string' ||
    !isOdkRef(rec.ref) ||
    typeof rec.title !== 'string' ||
    typeof rec.cwd !== 'string' ||
    typeof rec.machineId !== 'string' ||
    typeof rec.agentKind !== 'string' ||
    typeof rec.status !== 'string' ||
    typeof rec.createdAt !== 'number' ||
    typeof rec.updatedAt !== 'number'
  ) {
    return false
  }
  if (rec.cloudBinding !== undefined) {
    if (!rec.cloudBinding || typeof rec.cloudBinding !== 'object') return false
    const cb = rec.cloudBinding as Record<string, unknown>
    if (
      typeof cb.listKey !== 'string' ||
      typeof cb.cloudRef !== 'string' ||
      typeof cb.taskId !== 'string'
    ) {
      return false
    }
  }
  return true
}

function sortByRefAsc(records: LocalAgentTaskRecord[]): LocalAgentTaskRecord[] {
  return records.sort((a, b) => {
    const na = parseOdkRefNumber(a.ref) ?? Number.MAX_SAFE_INTEGER
    const nb = parseOdkRefNumber(b.ref) ?? Number.MAX_SAFE_INTEGER
    return na - nb
  })
}

export function createLocalTaskRefStore(
  options: LocalTaskRefStoreOptions = {},
): LocalTaskRefStore {
  const storage = options.storage === null ? createMemoryStorage() : (options.storage ?? resolveDefaultStorage())
  const storageKey = options.storageKey ?? DEFAULT_LOCAL_TASK_REFS_STORAGE_KEY
  const now = options.now ?? (() => Date.now())

  const bySessionId = new Map<string, LocalAgentTaskRecord>()
  const byRef = new Map<LocalTaskRef, LocalAgentTaskRecord>()
  const listeners = new Set<() => void>()

  let nextSeq = 1
  let snapshot: readonly LocalAgentTaskRecord[] = []

  function rebuildSnapshot(): void {
    snapshot = sortByRefAsc(Array.from(bySessionId.values()).map(cloneRecord))
  }

  function hydrate(): void {
    let raw: string | null = null
    try {
      raw = storage.getItem(storageKey)
    } catch {
      return
    }
    if (!raw) return

    let parsed: unknown
    try {
      parsed = JSON.parse(raw)
    } catch {
      return
    }
    if (!parsed || typeof parsed !== 'object') return
    const payload = parsed as Partial<PersistedPayload>
    const records = Array.isArray(payload.records) ? payload.records : []

    let maxRefNum = 0
    for (const item of records) {
      if (!isValidPersistedRecord(item)) continue
      const num = parseOdkRefNumber(item.ref)
      if (num === null) continue
      if (bySessionId.has(item.id) || byRef.has(item.ref)) continue
      const cloned = cloneRecord(item)
      bySessionId.set(cloned.id, cloned)
      byRef.set(cloned.ref, cloned)
      if (num > maxRefNum) maxRefNum = num
    }

    const persistedNext =
      typeof payload.nextSeq === 'number' && Number.isSafeInteger(payload.nextSeq) && payload.nextSeq >= 1
        ? payload.nextSeq
        : 1
    nextSeq = Math.max(persistedNext, maxRefNum + 1)
    rebuildSnapshot()
  }

  function persist(): void {
    const payload: PersistedPayload = {
      version: 1,
      nextSeq,
      records: Array.from(bySessionId.values()),
    }
    try {
      storage.setItem(storageKey, JSON.stringify(payload))
    } catch {
      // Best-effort persistence: in-memory state remains authoritative.
    }
  }

  function emit(): void {
    rebuildSnapshot()
    persist()
    for (const listener of listeners) {
      listener()
    }
  }

  function resolveRecord(sessionIdOrRef: string): LocalAgentTaskRecord | undefined {
    const direct = bySessionId.get(sessionIdOrRef)
    if (direct) return direct
    if (isOdkRef(sessionIdOrRef)) {
      return byRef.get(sessionIdOrRef)
    }
    return undefined
  }

  hydrate()

  return {
    allocate(input: AllocateLocalTaskInput): LocalAgentTaskRecord {
      const existing = bySessionId.get(input.sessionId)
      if (existing) {
        return cloneRecord(existing)
      }

      let ref = formatOdkRef(nextSeq)
      while (byRef.has(ref)) {
        nextSeq += 1
        ref = formatOdkRef(nextSeq)
      }
      nextSeq += 1

      const ts = now()
      const record: LocalAgentTaskRecord = {
        id: input.sessionId,
        ref,
        title: input.title,
        cwd: input.cwd,
        machineId: input.machineId,
        agentKind: input.agentKind,
        status: input.status ?? 'in-progress',
        createdAt: ts,
        updatedAt: ts,
      }

      bySessionId.set(record.id, record)
      byRef.set(record.ref, record)
      emit()
      return cloneRecord(record)
    },

    getBySessionId(sessionId: string): LocalAgentTaskRecord | undefined {
      const rec = bySessionId.get(sessionId)
      return rec ? cloneRecord(rec) : undefined
    },

    getByRef(ref: string): LocalAgentTaskRecord | undefined {
      if (!isOdkRef(ref)) return undefined
      const rec = byRef.get(ref)
      return rec ? cloneRecord(rec) : undefined
    },

    getByCloudRef(cloudRef: string): LocalAgentTaskRecord | undefined {
      for (const rec of bySessionId.values()) {
        if (rec.cloudBinding?.cloudRef === cloudRef) {
          return cloneRecord(rec)
        }
      }
      return undefined
    },

    list(): LocalAgentTaskRecord[] {
      return snapshot.map(cloneRecord)
    },

    update(sessionIdOrRef: string, patch: UpdateLocalTaskInput): LocalAgentTaskRecord | undefined {
      const rec = resolveRecord(sessionIdOrRef)
      if (!rec) return undefined

      if (patch.title !== undefined) rec.title = patch.title
      if (patch.cwd !== undefined) rec.cwd = patch.cwd
      if (patch.machineId !== undefined) rec.machineId = patch.machineId
      if (patch.agentKind !== undefined) rec.agentKind = patch.agentKind
      if (patch.status !== undefined) rec.status = patch.status
      if (patch.updatedAt !== undefined) rec.updatedAt = patch.updatedAt

      emit()
      return cloneRecord(rec)
    },

    promoteToCloud(
      odkRef: string,
      cloudBinding: CloudTaskBinding,
    ): LocalAgentTaskRecord | undefined {
      if (!isOdkRef(odkRef)) return undefined
      const rec = byRef.get(odkRef)
      if (!rec) return undefined

      rec.cloudBinding = {
        listKey: cloudBinding.listKey,
        cloudRef: cloudBinding.cloudRef,
        taskId: cloudBinding.taskId,
      }

      emit()
      return cloneRecord(rec)
    },

    reconcile(incoming: readonly LocalAgentTaskRecord[]): void {
      const nextBySession = new Map<string, LocalAgentTaskRecord>()
      const nextByRef = new Map<LocalTaskRef, LocalAgentTaskRecord>()
      let maxNum = nextSeq - 1

      for (const item of incoming) {
        if (!isOdkRef(item.ref)) continue
        const num = parseOdkRefNumber(item.ref)
        if (num === null) continue
        if (nextBySession.has(item.id) || nextByRef.has(item.ref)) continue
        const cloned = cloneRecord(item)
        nextBySession.set(cloned.id, cloned)
        nextByRef.set(cloned.ref, cloned)
        if (num > maxNum) maxNum = num
      }

      // Check if anything actually changed before emitting to avoid render churn
      let changed = nextBySession.size !== bySessionId.size
      if (!changed) {
        for (const [id, nextRec] of nextBySession) {
          const prevRec = bySessionId.get(id)
          if (
            !prevRec ||
            prevRec.ref !== nextRec.ref ||
            prevRec.title !== nextRec.title ||
            prevRec.cwd !== nextRec.cwd ||
            prevRec.machineId !== nextRec.machineId ||
            prevRec.agentKind !== nextRec.agentKind ||
            prevRec.status !== nextRec.status ||
            prevRec.updatedAt !== nextRec.updatedAt ||
            prevRec.createdAt !== nextRec.createdAt ||
            prevRec.spaceId !== nextRec.spaceId ||
            prevRec.groupId !== nextRec.groupId ||
            prevRec.cloudBinding?.cloudRef !== nextRec.cloudBinding?.cloudRef
          ) {
            changed = true
            break
          }
        }
      }

      if (!changed) return

      bySessionId.clear()
      byRef.clear()
      for (const [id, rec] of nextBySession) {
        bySessionId.set(id, rec)
        byRef.set(rec.ref, rec)
      }
      nextSeq = Math.max(nextSeq, maxNum + 1)
      emit()
    },

    remove(sessionIdOrRef: string): boolean {
      const rec = resolveRecord(sessionIdOrRef)
      if (!rec) return false

      bySessionId.delete(rec.id)
      byRef.delete(rec.ref)
      emit()
      return true
    },

    clear(): void {
      bySessionId.clear()
      byRef.clear()
      nextSeq = 1
      snapshot = []
      try {
        if (storage.removeItem) {
          storage.removeItem(storageKey)
        } else {
          storage.setItem(storageKey, JSON.stringify({ version: 1, nextSeq: 1, records: [] }))
        }
      } catch {
        // Ignore storage errors.
      }
      for (const listener of listeners) {
        listener()
      }
    },

    getNextSeq(): number {
      return nextSeq
    },

    subscribe(listener: () => void): () => void {
      listeners.add(listener)
      return () => {
        listeners.delete(listener)
      }
    },

    getSnapshot(): readonly LocalAgentTaskRecord[] {
      return snapshot
    },
  }
}

/** Shared default local task ref store instance. */
export const localTaskRefStore = createLocalTaskRefStore()

const LOCAL_TASK_STATUS_OVERRIDES_KEY = 'offdesk:local-task-status-overrides'

function readAllStatusOverrides(): Record<string, LocalAgentTaskStatus> {
  if (typeof window === 'undefined' || !window.localStorage) return {}
  try {
    const raw = window.localStorage.getItem(LOCAL_TASK_STATUS_OVERRIDES_KEY)
    if (!raw) return {}
    const parsed = JSON.parse(raw) as Record<string, unknown> | null
    if (!parsed || typeof parsed !== 'object') return {}
    const out: Record<string, LocalAgentTaskStatus> = {}
    for (const [k, v] of Object.entries(parsed)) {
      if (TASK_STATUSES.some((status) => status === v)) {
        out[k] = v as LocalAgentTaskStatus
      }
    }
    return out
  } catch {
    return {}
  }
}

export function readLocalTaskStatusOverride(
  sessionId: string,
): LocalAgentTaskStatus | undefined {
  return readAllStatusOverrides()[sessionId]
}

export function setLocalTaskStatusOverride(
  sessionId: string,
  status: LocalAgentTaskStatus,
): void {
  if (typeof window === 'undefined' || !window.localStorage) return
  try {
    const next = readAllStatusOverrides()
    next[sessionId] = status
    window.localStorage.setItem(LOCAL_TASK_STATUS_OVERRIDES_KEY, JSON.stringify(next))
  } catch {
    // Best-effort persistence
  }
}
