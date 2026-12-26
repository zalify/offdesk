import { describe, expect, it, vi } from 'vitest'
import {
  formatOdkRef,
  isOdkRef,
  parseOdkRefNumber,
  type CloudTaskBinding,
} from '@offdesk/shared'
import {
  createLocalTaskRefStore,
  createMemoryStorage,
  resolveDefaultStorage,
  type StorageAdapter,
} from './localTaskRefs'

describe('ODK ref helpers (@offdesk/shared)', () => {
  it('formats positive integers as ODK-<number>', () => {
    expect(formatOdkRef(1)).toBe('ODK-1')
    expect(formatOdkRef(42)).toBe('ODK-42')
    expect(formatOdkRef(1000)).toBe('ODK-1000')
  })

  it('rejects non-positive or non-integer values in formatOdkRef', () => {
    expect(() => formatOdkRef(0)).toThrow(RangeError)
    expect(() => formatOdkRef(-3)).toThrow(RangeError)
    expect(() => formatOdkRef(1.5)).toThrow(RangeError)
    expect(() => formatOdkRef(Number.NaN)).toThrow(RangeError)
    expect(() => formatOdkRef(Number.POSITIVE_INFINITY)).toThrow(RangeError)
  })

  it('validates and parses ODK refs strictly', () => {
    expect(isOdkRef('ODK-1')).toBe(true)
    expect(isOdkRef('ODK-159')).toBe(true)
    expect(parseOdkRefNumber('ODK-1')).toBe(1)
    expect(parseOdkRefNumber('ODK-159')).toBe(159)

    for (const invalid of [
      '',
      'ODK-0',
      'ODK-01',
      'ODK--1',
      'ODK-abc',
      'odk-1',
      'OFF-1',
      'ODK-1 ',
      ' ODK-1',
      'ODK-999999999999999999999',
    ]) {
      expect(isOdkRef(invalid)).toBe(false)
      expect(parseOdkRefNumber(invalid)).toBeNull()
    }
  })
})

describe('createLocalTaskRefStore', () => {
  it('allocates sequential ODK-1, ODK-2, ODK-3 refs for new sessions', () => {
    let clock = 1_700_000_000_000
    const store = createLocalTaskRefStore({
      storage: createMemoryStorage(),
      now: () => (clock += 1000),
    })

    const r1 = store.allocate({
      sessionId: 'sess-a',
      title: 'Fix terminal scrollback',
      cwd: '/repo/offdesk',
      machineId: 'mac-studio',
      agentKind: 'claude',
    })
    const r2 = store.allocate({
      sessionId: 'sess-b',
      title: 'Audit auth token refresh',
      cwd: '/repo/offdesk',
      machineId: 'mac-studio',
      agentKind: 'codex',
      status: 'not-started',
    })
    const r3 = store.allocate({
      sessionId: 'sess-c',
      title: 'Review release notes',
      cwd: '/repo/docs',
      machineId: 'linux-box',
      agentKind: 'bot',
    })

    expect(r1.ref).toBe('ODK-1')
    expect(r1.status).toBe('in-progress')
    expect(r2.ref).toBe('ODK-2')
    expect(r2.status).toBe('not-started')
    expect(r3.ref).toBe('ODK-3')
    expect(store.getNextSeq()).toBe(4)
    expect(store.list().map((r) => r.ref)).toEqual(['ODK-1', 'ODK-2', 'ODK-3'])
  })

  it('is idempotent when allocating for an existing sessionId', () => {
    const store = createLocalTaskRefStore({ storage: createMemoryStorage() })

    const first = store.allocate({
      sessionId: 'sess-1',
      title: 'Initial title',
      cwd: '/app',
      machineId: 'm1',
      agentKind: 'claude',
    })
    const second = store.allocate({
      sessionId: 'sess-1',
      title: 'Different title ignored on duplicate allocate',
      cwd: '/other',
      machineId: 'm2',
      agentKind: 'codex',
    })

    expect(second).toEqual(first)
    expect(store.getNextSeq()).toBe(2)
    expect(store.list()).toHaveLength(1)
  })

  it('supports lookup by sessionId, ODK ref, and promoted cloudRef', () => {
    const store = createLocalTaskRefStore({ storage: createMemoryStorage() })
    store.allocate({
      sessionId: 'sess-lookup',
      title: 'Lookup test',
      cwd: '/work',
      machineId: 'm1',
      agentKind: 'claude',
    })

    expect(store.getBySessionId('sess-lookup')?.ref).toBe('ODK-1')
    expect(store.getByRef('ODK-1')?.id).toBe('sess-lookup')
    expect(store.getByRef('OFF-1')).toBeUndefined()
    expect(store.getBySessionId('missing')).toBeUndefined()
    expect(store.getByCloudRef('OFF-162')).toBeUndefined()

    const binding: CloudTaskBinding = {
      listKey: 'OFF',
      cloudRef: 'OFF-162',
      taskId: 'task_off_162',
    }
    store.promoteToCloud('ODK-1', binding)

    expect(store.getByCloudRef('OFF-162')?.ref).toBe('ODK-1')
    expect(store.getBySessionId('sess-lookup')?.cloudBinding).toEqual(binding)
  })

  it('promotes a local ODK ref to cloud', () => {
    let clock = 10_000
    const store = createLocalTaskRefStore({
      storage: createMemoryStorage(),
      now: () => (clock += 500),
    })

    const created = store.allocate({
      sessionId: 'sess-promote',
      title: 'Draft sidebar redesign',
      cwd: '/repo/offdesk',
      machineId: 'mac-pro',
      agentKind: 'claude',
    })
    expect(created.cloudBinding).toBeUndefined()

    const promoted = store.promoteToCloud('ODK-1', {
      listKey: 'OFF',
      cloudRef: 'OFF-201',
      taskId: 'cloud-task-201',
    })

    expect(promoted).toBeDefined()
    expect(promoted?.cloudBinding).toEqual({
      listKey: 'OFF',
      cloudRef: 'OFF-201',
      taskId: 'cloud-task-201',
    })
    expect(promoted?.updatedAt).toBe(created.updatedAt)

    expect(
      store.promoteToCloud('ODK-999', {
        listKey: 'OFF',
        cloudRef: 'OFF-999',
        taskId: 'missing',
      }),
    ).toBeUndefined()

    expect(
      store.promoteToCloud('OFF-1', {
        listKey: 'OFF',
        cloudRef: 'OFF-1',
        taskId: 'invalid-ref',
      }),
    ).toBeUndefined()
  })

  it('updates mutable fields by sessionId or ODK ref', () => {
    let clock = 5_000
    const store = createLocalTaskRefStore({
      storage: createMemoryStorage(),
      now: () => (clock += 100),
    })

    store.allocate({
      sessionId: 'sess-u',
      title: 'Old title',
      cwd: '/a',
      machineId: 'm1',
      agentKind: 'claude',
    })

    const updated1 = store.update('sess-u', { title: 'New title', status: 'in-review' })
    expect(updated1?.title).toBe('New title')
    expect(updated1?.status).toBe('in-review')

    const updated2 = store.update('ODK-1', { status: 'done', cwd: '/b' })
    expect(updated2?.status).toBe('done')
    expect(updated2?.cwd).toBe('/b')

    expect(store.update('nonexistent', { status: 'done' })).toBeUndefined()
  })

  it('keeps the time of the last message when anything else changes', () => {
    let clock = 5_000
    const store = createLocalTaskRefStore({
      storage: createMemoryStorage(),
      now: () => (clock += 100),
    })
    const { updatedAt } = store.allocate({
      sessionId: 'sess-t',
      title: 'Old title',
      cwd: '/a',
      machineId: 'm1',
      agentKind: 'claude',
    })

    expect(store.update('sess-t', { title: 'New title', status: 'done' })?.updatedAt).toBe(updatedAt)
    const bound = store.promoteToCloud('ODK-1', { listKey: 'OFF', cloudRef: 'OFF-1', taskId: 't1' })
    expect(bound?.updatedAt).toBe(updatedAt)

    // A message says when it was
    expect(store.update('sess-t', { updatedAt: 9_000 })?.updatedAt).toBe(9_000)
  })

  it('does not recycle ODK sequence numbers after remove', () => {
    const store = createLocalTaskRefStore({ storage: createMemoryStorage() })

    store.allocate({
      sessionId: 's1',
      title: 'One',
      cwd: '/w',
      machineId: 'm1',
      agentKind: 'claude',
    })
    store.allocate({
      sessionId: 's2',
      title: 'Two',
      cwd: '/w',
      machineId: 'm1',
      agentKind: 'claude',
    })

    expect(store.remove('ODK-2')).toBe(true)
    expect(store.remove('ODK-2')).toBe(false)
    expect(store.getByRef('ODK-2')).toBeUndefined()

    const r3 = store.allocate({
      sessionId: 's3',
      title: 'Three',
      cwd: '/w',
      machineId: 'm1',
      agentKind: 'claude',
    })
    expect(r3.ref).toBe('ODK-3')
  })

  it('persists to pluggable storage and re-hydrates across instances', () => {
    const storage = createMemoryStorage()
    const storeA = createLocalTaskRefStore({ storage, storageKey: 'test.odk' })

    storeA.allocate({
      sessionId: 's1',
      title: 'First task',
      cwd: '/repo',
      machineId: 'm1',
      agentKind: 'claude',
    })
    storeA.allocate({
      sessionId: 's2',
      title: 'Second task',
      cwd: '/repo',
      machineId: 'm1',
      agentKind: 'codex',
    })
    storeA.promoteToCloud('ODK-1', {
      listKey: 'ZAL',
      cloudRef: 'ZAL-12',
      taskId: 't-zal-12',
    })

    const storeB = createLocalTaskRefStore({ storage, storageKey: 'test.odk' })
    expect(storeB.list()).toHaveLength(2)
    expect(storeB.getByRef('ODK-1')?.cloudBinding?.cloudRef).toBe('ZAL-12')
    expect(storeB.getNextSeq()).toBe(3)

    const r3 = storeB.allocate({
      sessionId: 's3',
      title: 'Third task after reload',
      cwd: '/repo',
      machineId: 'm1',
      agentKind: 'claude',
    })
    expect(r3.ref).toBe('ODK-3')
  })

  it('recovers gracefully from corrupted storage payloads and stale nextSeq', () => {
    const corrupted = createMemoryStorage()
    corrupted.setItem('bad.key', '{not-valid-json')
    const store1 = createLocalTaskRefStore({ storage: corrupted, storageKey: 'bad.key' })
    expect(store1.list()).toEqual([])
    expect(store1.allocate({
      sessionId: 's1',
      title: 'Fresh',
      cwd: '/w',
      machineId: 'm1',
      agentKind: 'claude',
    }).ref).toBe('ODK-1')

    const staleSeq = createMemoryStorage()
    staleSeq.setItem(
      'stale.key',
      JSON.stringify({
        version: 1,
        nextSeq: 2,
        records: [
          {
            id: 's5',
            ref: 'ODK-5',
            title: 'Existing high ref',
            cwd: '/w',
            machineId: 'm1',
            agentKind: 'claude',
            status: 'in-progress',
            createdAt: 1,
            updatedAt: 1,
          },
          { id: 'invalid-entry', ref: 'BAD-99' },
        ],
      }),
    )
    const store2 = createLocalTaskRefStore({ storage: staleSeq, storageKey: 'stale.key' })
    expect(store2.list()).toHaveLength(1)
    expect(store2.getNextSeq()).toBe(6)
    expect(
      store2.allocate({
        sessionId: 's6',
        title: 'Next',
        cwd: '/w',
        machineId: 'm1',
        agentKind: 'claude',
      }).ref,
    ).toBe('ODK-6')
  })

  it('continues operating in-memory if storage throws on read/write', () => {
    const brokenStorage: StorageAdapter = {
      getItem: () => {
        throw new Error('storage read failed')
      },
      setItem: () => {
        throw new Error('quota exceeded')
      },
      removeItem: () => {
        throw new Error('storage remove failed')
      },
    }

    const store = createLocalTaskRefStore({ storage: brokenStorage })
    const rec = store.allocate({
      sessionId: 's1',
      title: 'Still works in memory',
      cwd: '/w',
      machineId: 'm1',
      agentKind: 'claude',
    })
    expect(rec.ref).toBe('ODK-1')
    expect(store.getByRef('ODK-1')?.id).toBe('s1')
    store.clear()
    expect(store.list()).toEqual([])
  })

  it('notifies subscribers and updates snapshot references on mutations', () => {
    const store = createLocalTaskRefStore({ storage: createMemoryStorage() })
    const listener = vi.fn()
    const unsubscribe = store.subscribe(listener)

    const snap0 = store.getSnapshot()
    expect(snap0).toEqual([])

    store.allocate({
      sessionId: 's1',
      title: 'Task 1',
      cwd: '/w',
      machineId: 'm1',
      agentKind: 'claude',
    })
    expect(listener).toHaveBeenCalledTimes(1)
    const snap1 = store.getSnapshot()
    expect(snap1).not.toBe(snap0)
    expect(snap1).toHaveLength(1)

    // Duplicate allocate should not trigger a notification
    store.allocate({
      sessionId: 's1',
      title: 'Task 1',
      cwd: '/w',
      machineId: 'm1',
      agentKind: 'claude',
    })
    expect(listener).toHaveBeenCalledTimes(1)

    store.promoteToCloud('ODK-1', {
      listKey: 'OFF',
      cloudRef: 'OFF-10',
      taskId: 't10',
    })
    expect(listener).toHaveBeenCalledTimes(2)

    unsubscribe()
    store.clear()
    expect(listener).toHaveBeenCalledTimes(2)
    expect(store.getNextSeq()).toBe(1)
  })

  it('returns defensive clones so external mutation cannot corrupt store state', () => {
    const store = createLocalTaskRefStore({ storage: createMemoryStorage() })
    const rec = store.allocate({
      sessionId: 's1',
      title: 'Immutable check',
      cwd: '/w',
      machineId: 'm1',
      agentKind: 'claude',
    })
    rec.title = 'Mutated externally'

    expect(store.getByRef('ODK-1')?.title).toBe('Immutable check')
  })

  it('resolveDefaultStorage is safe in SSR/Node without localStorage', () => {
    const storage = resolveDefaultStorage()
    storage.setItem('ssr-probe', 'ok')
    expect(storage.getItem('ssr-probe')).toBe('ok')
    storage.removeItem?.('ssr-probe')
    expect(storage.getItem('ssr-probe')).toBeNull()
  })

  it('reconcile emits and persists when only updatedAt or spaceId changes on existing records', () => {
    const storage = createMemoryStorage()
    const store = createLocalTaskRefStore({ storage })
    const initial = {
      id: 'sess-1',
      ref: 'ODK-1' as const,
      title: 'Playwright thread',
      cwd: '/repo',
      machineId: 'm1',
      agentKind: 'antigravity',
      status: 'in-progress' as const,
      createdAt: 1_797_000_000_000,
      updatedAt: 1_797_527_450_000, // stale Hub-restart timestamp (1h ago)
      spaceId: null,
      groupId: null,
    }
    store.reconcile([initial])
    const listener = vi.fn()
    store.subscribe(listener)

    // Reconcile with the exact same metadata except corrected updatedAt (3 days ago)
    store.reconcile([{ ...initial, updatedAt: 1_797_260_417_000 }])
    expect(listener).toHaveBeenCalledTimes(1)
    expect(store.getBySessionId('sess-1')?.updatedAt).toBe(1_797_260_417_000)

    // Reconcile with only spaceId change
    store.reconcile([{ ...initial, updatedAt: 1_797_260_417_000, spaceId: 'sp-1' }])
    expect(listener).toHaveBeenCalledTimes(2)
    expect(store.getBySessionId('sess-1')?.spaceId).toBe('sp-1')

    // Reconcile with identical fields does not emit
    store.reconcile([{ ...initial, updatedAt: 1_797_260_417_000, spaceId: 'sp-1' }])
    expect(listener).toHaveBeenCalledTimes(2)
  })
})
