import { describe, expect, it, vi } from 'vitest'
import type {
  CloudCanvasSummary,
  CloudDocSummary,
  CloudTaskItem,
  CloudTaskList,
} from '@offdesk/shared'
import {
  CLOUD_CONFIG_STORAGE_KEY,
  CloudApiError,
  CloudClient,
  DEFAULT_CLOUD_BASE_URL,
  clearCloudConfig,
  createCloudClient,
  createCloudWorkspaceController,
  hydrateCloudConfig,
  loadCloudConfig,
  normalizeCloudBaseUrl,
  saveCloudConfig,
  setCloudConfigPersistence,
  startOfflineRetry,
  takeLegacyCloudConfig,
  type CloudFetch,
} from './cloudClient'
import { createMemoryStorage } from './localTaskRefs'
import { setCloudCachePersistence, type CloudCacheEntry } from './cloudListCache'

function jsonResponse(body: unknown, status = 200, statusText = 'OK'): Response {
  return new Response(JSON.stringify(body), {
    status,
    statusText,
    headers: { 'Content-Type': 'application/json' },
  })
}

describe('normalizeCloudBaseUrl', () => {
  it('defaults to https://app.offdesk.so when omitted or blank', () => {
    expect(normalizeCloudBaseUrl()).toBe(DEFAULT_CLOUD_BASE_URL)
    expect(normalizeCloudBaseUrl('')).toBe(DEFAULT_CLOUD_BASE_URL)
    expect(normalizeCloudBaseUrl('   ')).toBe(DEFAULT_CLOUD_BASE_URL)
    expect(normalizeCloudBaseUrl(null)).toBe(DEFAULT_CLOUD_BASE_URL)
  })

  it('normalizes trailing slashes, legacy offdesk.so, missing schemes, and redundant /api/v1 suffixes', () => {
    expect(normalizeCloudBaseUrl('https://app.offdesk.so/')).toBe('https://app.offdesk.so')
    expect(normalizeCloudBaseUrl('https://offdesk.so/')).toBe('https://app.offdesk.so')
    expect(normalizeCloudBaseUrl('https://www.offdesk.so///')).toBe('https://app.offdesk.so')
    expect(normalizeCloudBaseUrl('cloud.acme.internal/')).toBe('https://cloud.acme.internal')
    expect(normalizeCloudBaseUrl('https://cloud.acme.internal/api/v1/')).toBe(
      'https://cloud.acme.internal',
    )
    expect(normalizeCloudBaseUrl('http://localhost:8787/')).toBe('http://localhost:8787')
  })
})

describe('Cloud sign-in kept in the Hub, not the browser', () => {
  it('reads what the Hub hydrated and writes changes back to the Hub only', () => {
    const written: Array<string | null> = []
    setCloudConfigPersistence((raw) => written.push(raw))
    try {
      hydrateCloudConfig(JSON.stringify({ baseUrl: 'https://app.offdesk.so', token: 'hub-tok' }))
      expect(loadCloudConfig()?.token).toBe('hub-tok')
      expect(written).toEqual([])

      saveCloudConfig({ baseUrl: 'https://app.offdesk.so', token: 'hub-tok' })
      expect(written).toEqual([]) // unchanged: nothing to write
      saveCloudConfig({ baseUrl: 'https://app.offdesk.so', token: 'new-tok' })
      expect(JSON.parse(written[0] ?? '{}').token).toBe('new-tok')

      clearCloudConfig()
      expect(written[1]).toBeNull()
      expect(loadCloudConfig()).toBeNull()
      expect(globalThis.localStorage?.getItem?.(CLOUD_CONFIG_STORAGE_KEY) ?? null).toBeNull()
    } finally {
      setCloudConfigPersistence(null)
      hydrateCloudConfig(null)
    }
  })

  it('hands over a sign-in an older version left in the browser, once', () => {
    const store = new Map<string, string>()
    const fake = {
      getItem: (k: string) => store.get(k) ?? null,
      setItem: (k: string, v: string) => void store.set(k, v),
      removeItem: (k: string) => void store.delete(k),
    }
    const g = globalThis as { window?: unknown }
    const had = g.window
    g.window = { localStorage: fake }
    try {
      store.set(CLOUD_CONFIG_STORAGE_KEY, '{"token":"old"}')
      expect(takeLegacyCloudConfig()).toBe('{"token":"old"}')
      expect(store.has(CLOUD_CONFIG_STORAGE_KEY)).toBe(false)
      expect(takeLegacyCloudConfig()).toBeNull()
    } finally {
      g.window = had
    }
  })
})

describe('Cloud config persistence (offdesk:cloud:config)', () => {
  it('saves, loads, and clears config safely under offdesk:cloud:config', () => {
    const storage = createMemoryStorage()

    expect(loadCloudConfig(storage)).toBeNull()

    const saved = saveCloudConfig(
      { baseUrl: 'https://cloud.selfhosted.io/', token: '  tok_secret_123  ' },
      storage,
    )
    expect(saved).toEqual({
      baseUrl: 'https://cloud.selfhosted.io',
      token: 'tok_secret_123',
    })
    expect(storage.getItem(CLOUD_CONFIG_STORAGE_KEY)).toBe(JSON.stringify(saved))

    expect(loadCloudConfig(storage)).toEqual(saved)

    clearCloudConfig(storage)
    expect(loadCloudConfig(storage)).toBeNull()
  })

  it('handles corrupted JSON and SSR/no-storage environments gracefully', () => {
    const storage = createMemoryStorage()
    storage.setItem(CLOUD_CONFIG_STORAGE_KEY, '{broken-json')
    expect(loadCloudConfig(storage)).toBeNull()

    // In Node/SSR without window.localStorage, default calls should never throw
    expect(() => loadCloudConfig()).not.toThrow()
    expect(() => saveCloudConfig({ baseUrl: 'https://offdesk.so', token: 't' })).not.toThrow()
    expect(() => clearCloudConfig()).not.toThrow()
  })
})

describe('CloudClient', () => {
  const sampleLists: CloudTaskList[] = [
    { id: 'l-off', orgSlug: 'zalify', key: 'OFF', name: 'OffDesk Core', kind: 'team', openCount: 4 },
    { id: 'l-zal', orgSlug: 'zalify', key: 'ZAL', name: 'Zalify Platform', kind: 'team', openCount: 2 },
  ]
  const sampleTasks: CloudTaskItem[] = [
    { id: 't-1', ref: 'OFF-163', listKey: 'OFF', title: 'Cloud API client', status: 'in-progress' },
    { id: 't-2', ref: 'ZAL-10', listKey: 'ZAL', title: 'Billing webhook', status: 'not-started' },
  ]
  const sampleDocs: CloudDocSummary[] = [
    { id: 'd-1', title: 'Architecture Spec', listKey: 'OFF', updatedAt: 1_700_000_000_000 },
  ]
  const sampleCanvases: CloudCanvasSummary[] = [
    { id: 'c-1', title: 'System Diagram', listKey: 'OFF', updatedAt: 1_700_000_000_000, nodeCount: 12 },
  ]

  it('sends Bearer auth headers and targets /api/v1 on default baseUrl', async () => {
    const fetchMock = vi.fn<CloudFetch>(async (input) => {
      const url = String(input)
      if (url.endsWith('/api/v1/lists')) return jsonResponse({ lists: sampleLists })
      if (url.endsWith('/api/v1/tasks')) return jsonResponse({ tasks: sampleTasks })
      if (url.includes('/api/v1/tasks?listId=l-off')) return jsonResponse([sampleTasks[0]])
      if (url.includes('/api/v1/docs?teamId=team-1')) return jsonResponse({ docs: sampleDocs })
      if (url.includes('/api/v1/canvases?docId=d-1')) {
        return jsonResponse({ canvases: sampleCanvases })
      }
      return jsonResponse({}, 404, 'Not Found')
    })

    const client = createCloudClient({ token: 'tok_abc', fetchImpl: fetchMock })
    expect(client.baseUrl).toBe('https://app.offdesk.so')
    expect(client.isSelfHosted).toBe(false)

    const lists = await client.fetchTeamsAndLists()
    const allTasks = await client.fetchTasks()
    const filteredTasks = await client.fetchTasks('l-off')
    const docs = await client.fetchDocs('team-1')
    const canvases = await client.fetchCanvases('d-1')

    expect(lists).toEqual(sampleLists)
    expect(allTasks).toEqual(sampleTasks)
    expect(filteredTasks).toEqual([sampleTasks[0]])
    expect(docs).toEqual(sampleDocs)
    expect(canvases).toEqual(sampleCanvases)

    const [firstUrl, firstInit] = fetchMock.mock.calls[0]
    expect(firstUrl).toBe('https://app.offdesk.so/api/teams')
    expect(firstInit?.headers).toMatchObject({
      Accept: 'application/json',
      Authorization: 'Bearer tok_abc',
    })
  })

  it('posts a comment with files uploaded as its drafts (OFF-215)', async () => {
    const attachment = {
      id: 'a-1', url: '/api/attachments/a-1', thumbUrl: null,
      contentType: 'application/octet-stream', name: 'demo.mp4',
      size: 2048, width: 0, height: 0, duration: null, createdAt: '2026-12-23T00:00:00Z',
    }
    const fetchMock = vi.fn<CloudFetch>(async (url, init) => {
      if (url.endsWith('/api/tasks/t-1/attachments')) return jsonResponse(attachment)
      if (url.endsWith('/api/tasks/t-1/comments') && init?.method === 'POST') {
        return jsonResponse({
          id: 'c-1', body: 'See the recording', createdAt: '2026-12-23T00:00:01Z',
          author: { name: 'Ada' }, attachments: [attachment],
        })
      }
      if (url.endsWith('/api/tasks/t-1/comments')) {
        return jsonResponse([
          { id: 'c-0', body: 'No files', createdAt: '2026-12-22T00:00:00Z' },
          { id: 'c-1', body: '', createdAt: '2026-12-23T00:00:01Z', attachments: [attachment] },
        ])
      }
      return jsonResponse({ message: 'The file is too large (max 25 MB)' }, 413, 'Payload Too Large')
    })
    const client = createCloudClient({ token: 'tok', fetchImpl: fetchMock })

    const file = new File(['video'], 'demo.mp4', { type: 'video/mp4' })
    const uploaded = await client.uploadAttachment('t-1', file, { draft: true })
    expect(uploaded.id).toBe('a-1')
    const form = fetchMock.mock.calls[0][1]?.body as FormData
    expect(form.get('draft')).toBe('1')
    expect((form.get('file') as File).name).toBe('demo.mp4')

    const comment = await client.addComment('t-1', 'See the recording', ['a-1'])
    expect(JSON.parse(String(fetchMock.mock.calls[1][1]?.body))).toEqual({
      body: 'See the recording',
      attachmentIds: ['a-1'],
      bots: true,
    })
    expect(comment.attachments).toEqual([attachment])

    const listed = await client.listComments('t-1')
    expect(listed.map((c) => c.attachments.length)).toEqual([0, 1])

    await expect(client.uploadAttachment('t-2', file)).rejects.toMatchObject({
      status: 413,
      message: 'The file is too large (max 25 MB)',
    })
  })

  it('supports custom self-hosted base URLs without leaking auth header when logged out', async () => {
    const fetchMock = vi.fn<CloudFetch>(async () => jsonResponse({ lists: sampleLists }))
    const client = new CloudClient({
      baseUrl: 'https://offdesk.company.internal/api/v1/',
      fetchImpl: fetchMock,
    })

    expect(client.baseUrl).toBe('https://offdesk.company.internal')
    expect(client.isSelfHosted).toBe(true)

    await client.fetchTeamsAndLists()

    const [url, init] = fetchMock.mock.calls[0]
    expect(url).toBe('https://offdesk.company.internal/api/teams')
    expect((init?.headers as Record<string, string>).Authorization).toBeUndefined()
  })

  it('promotes a local ODK-* task to a Cloud team list and validates localRef', async () => {
    const fetchMock = vi.fn<CloudFetch>(async () =>
      jsonResponse({ cloudRef: 'OFF-204', taskId: 'task_204', listId: 'l-off' }),
    )
    const client = createCloudClient({
      baseUrl: 'https://offdesk.so',
      token: 'tok_promote',
      fetchImpl: fetchMock,
    })

    const promoted = await client.promoteLocalTask({
      localRef: 'ODK-7',
      title: 'Fix terminal scrollback',
      targetListId: 'l-off',
      description: 'Promoted from local session',
    })

    expect(promoted).toEqual({
      cloudRef: 'OFF-204',
      taskId: 'task_204',
      listId: 'l-off',
    })

    const [url, init] = fetchMock.mock.calls[0]
    expect(url).toBe('https://app.offdesk.so/api/v1/tasks/promote')
    expect(init?.method).toBe('POST')
    expect(init?.headers).toMatchObject({
      'Content-Type': 'application/json',
      Authorization: 'Bearer tok_promote',
    })
    expect(JSON.parse(String(init?.body))).toEqual({
      localRef: 'ODK-7',
      title: 'Fix terminal scrollback',
      targetListId: 'l-off',
      description: 'Promoted from local session',
    })

    await expect(
      client.promoteLocalTask({
        localRef: 'OFF-12',
        title: 'Not a local ref',
        targetListId: 'l-off',
      }),
    ).rejects.toThrow(CloudApiError)
  })

  it('probes health without throwing on errors or offline failures', async () => {
    const healthyFetch = vi.fn<CloudFetch>(async () =>
      jsonResponse({ ok: true, version: '2.4.1' }),
    )
    const healthyClient = createCloudClient({ fetchImpl: healthyFetch })
    const okRes = await healthyClient.checkHealth()
    expect(okRes.ok).toBe(true)
    expect(okRes.serverVersion).toBe('2.4.1')
    expect(okRes.latencyMs).toBeGreaterThanOrEqual(0)

    const offlineFetch = vi.fn<CloudFetch>(async () => {
      throw new TypeError('Failed to fetch')
    })
    const offlineClient = createCloudClient({ fetchImpl: offlineFetch })
    const failRes = await offlineClient.checkHealth()
    expect(failRes.ok).toBe(false)
    expect(failRes.serverVersion).toBeUndefined()
  })

  it('throws structured CloudApiError on HTTP 401 and network failures', async () => {
    const unauthFetch = vi.fn<CloudFetch>(async () =>
      jsonResponse({ message: 'Invalid token', code: 'TOKEN_EXPIRED' }, 401, 'Unauthorized'),
    )
    const client = createCloudClient({ token: 'expired', fetchImpl: unauthFetch })

    await expect(client.fetchTeamsAndLists()).rejects.toMatchObject({
      name: 'CloudApiError',
      status: 401,
      code: 'TOKEN_EXPIRED',
      isUnauthorized: true,
      isNetworkError: false,
    })

    const netFetch = vi.fn<CloudFetch>(async () => {
      throw new TypeError('ECONNREFUSED')
    })
    const offlineClient = createCloudClient({ token: 'tok', fetchImpl: netFetch })

    await expect(offlineClient.fetchTasks()).rejects.toMatchObject({
      name: 'CloudApiError',
      isNetworkError: true,
    })
  })
})

describe('createCloudWorkspaceController (useCloudWorkspace state machine)', () => {
  it('stays logged-out with local ODK list when no token is present, and supports mock preview', () => {
    const storage = createMemoryStorage()

    const localOnly = createCloudWorkspaceController({ storage, fallbackToMock: false })
    const snap1 = localOnly.getSnapshot()
    expect(snap1.status).toBe('logged-out')
    expect(snap1.isPreview).toBe(false)
    expect(snap1.lists.some((l) => l.key === 'ODK')).toBe(true)

    const preview = createCloudWorkspaceController({ storage, fallbackToMock: true })
    const snap2 = preview.getSnapshot()
    expect(snap2.status).toBe('logged-out')
    expect(snap2.isPreview).toBe(true)
    expect(snap2.lists.length).toBeGreaterThan(1)
    expect(snap2.tasks.length).toBeGreaterThan(0)
  })

  it('connects, fetches multi-list data, promotes ODK tasks, and disconnects cleanly', async () => {
    const storage = createMemoryStorage()
    const fetchMock = vi.fn<CloudFetch>(async (input) => {
      const url = String(input)
      if (url.endsWith('/api/v1/lists')) {
        return jsonResponse({
          lists: [
            { id: 'l-off', orgSlug: 'zalify', key: 'OFF', name: 'OffDesk Core', kind: 'team', openCount: 3 },
          ],
        })
      }
      if (url.endsWith('/api/v1/tasks')) {
        return jsonResponse({
          tasks: [
            { id: 't-1', ref: 'OFF-163', listKey: 'OFF', title: 'Cloud client', status: 'in-progress' },
          ],
        })
      }
      if (url.endsWith('/api/v1/docs')) return jsonResponse({ docs: [] })
      if (url.endsWith('/api/v1/canvases')) return jsonResponse({ canvases: [] })
      if (url.endsWith('/api/v1/tasks/promote')) {
        return jsonResponse({ cloudRef: 'OFF-301', taskId: 'task_301', listId: 'l-off' })
      }
      return jsonResponse({}, 404)
    })

    const controller = createCloudWorkspaceController({
      storage,
      fetchImpl: fetchMock,
      fallbackToMock: false,
    })

    await expect(
      controller.promoteLocalTask({ localRef: 'ODK-1', title: 'Fail logged out', targetListId: 'l-off' }),
    ).rejects.toThrow(CloudApiError)

    const statuses: string[] = []
    controller.subscribe(() => {
      statuses.push(controller.getSnapshot().status)
    })

    await controller.connect({
      baseUrl: 'https://selfhosted.example.com/',
      token: 'tok_live',
    })

    expect(statuses[0]).toBe('loading')
    expect(statuses.at(-1)).toBe('connected')
    const connected = controller.getSnapshot()
    expect(connected.status).toBe('connected')
    expect(connected.isPreview).toBe(false)
    expect(connected.baseUrl).toBe('https://selfhosted.example.com')
    expect(connected.isSelfHosted).toBe(true)
    expect(connected.lists).toHaveLength(1)
    expect(connected.tasks).toHaveLength(1)
    expect(loadCloudConfig(storage)).toEqual({
      baseUrl: 'https://selfhosted.example.com',
      token: 'tok_live',
    })

    const promoted = await controller.promoteLocalTask({
      localRef: 'ODK-1',
      title: 'Promote me',
      targetListId: 'l-off',
    })
    expect(promoted.cloudRef).toBe('OFF-301')

    controller.disconnect()
    expect(controller.getSnapshot().status).toBe('logged-out')
    expect(loadCloudConfig(storage)).toBeNull()
  })

  it('cancels one of a repeating task, and shows the next one Cloud created', async () => {
    const task = { id: 't-1', ref: 'ACM-1', kind: 'task', name: 'Weekly report', status: 'not-started', recurrence: 'FREQ=WEEKLY', team: { id: 'l-acm', name: 'Acme' } }
    let tasks: Array<Record<string, unknown>> = [task]
    const puts: unknown[] = []
    const controller = createCloudWorkspaceController({
      storage: createMemoryStorage(),
      fallbackToMock: false,
      fetchImpl: vi.fn<CloudFetch>(async (input, init) => {
        const url = String(input)
        if (init?.method === 'PUT') {
          puts.push(JSON.parse(String(init.body)))
          tasks = [{ ...task, status: 'canceled' }, { ...task, id: 't-2', ref: 'ACM-2' }]
          return jsonResponse(tasks[0])
        }
        if (url.endsWith('/api/teams')) return jsonResponse({ teams: [{ id: 'l-acm', name: 'Acme', key: 'ACM', slug: 'acme' }] })
        if (url.includes('kind=doc')) return jsonResponse([])
        if (url.includes('/api/tasks')) return jsonResponse(tasks)
        return jsonResponse({}, 404)
      }),
    })
    await controller.connect({ baseUrl: 'https://cloud.example.com', token: 'tok' })
    await controller.updateTask('t-1', { status: 'canceled', cancelScope: 'this' })
    expect(puts).toEqual([{ id: 't-1', status: 'canceled', cancelScope: 'this' }])
    expect(controller.getSnapshot().tasks.find((t) => t.id === 't-1')?.status).toBe('canceled')
    await vi.waitFor(() => expect(controller.getSnapshot().tasks.map((t) => t.ref)).toContain('ACM-2'))
    controller.disconnect()
  })

  it('keeps two lists with the same key apart, and tasks that have an older one', async () => {
    const team = (id: string) => ({ id, name: id, key: 'NEW', slug: id })
    const task = (id: string, ref: string, teamId: string | null) => ({
      id, ref, kind: 'task', name: ref, status: 'not-started', team: teamId ? { id: teamId, name: teamId } : null,
    })
    const rows: Record<string, unknown[]> = {
      '': [task('p-1', 'NEW-9', null)],
      a: [task('a-1', 'OLD-1', 'a'), task('a-2', 'NEW-2', 'a')],
      b: [task('b-1', 'NEW-1', 'b')],
    }
    const controller = createCloudWorkspaceController({
      storage: createMemoryStorage(),
      fallbackToMock: false,
      fetchImpl: vi.fn<CloudFetch>(async (input, init) => {
        const url = String(input)
        if (url.endsWith('/api/teams')) return jsonResponse({ teams: [team('a'), team('b')] })
        if (url.includes('kind=doc')) return jsonResponse([])
        if (url.includes('/api/tasks')) {
          return jsonResponse(rows[new Headers(init?.headers).get('x-offdesk-team') ?? ''])
        }
        return jsonResponse({}, 404)
      }),
    })
    const ids = () => controller.getSnapshot().tasks.map((t) => t.id).sort()
    const openCounts = () =>
      Object.fromEntries(controller.getSnapshot().lists.map((l) => [l.kind === 'personal' ? 'me' : l.id, l.openCount]))
    await controller.connect({ baseUrl: 'https://cloud.example.com', token: 'tok' })
    expect(ids()).toEqual(['a-1', 'a-2', 'b-1', 'p-1'])
    expect(openCounts()).toEqual({ me: 1, a: 2, b: 1 })

    rows.b = [task('b-1', 'NEW-1', 'b'), task('b-2', 'NEW-3', 'b')]
    expect((await controller.fetchTasksForList('b')).map((t) => t.id)).toEqual(['b-1', 'b-2'])
    expect(ids()).toEqual(['a-1', 'a-2', 'b-1', 'b-2', 'p-1'])
    expect(openCounts()).toEqual({ me: 1, a: 2, b: 2 })
    controller.disconnect()
  })

  it('keeps every task in place through a refresh, whichever list answers first', async () => {
    const team = (id: string) => ({ id, name: id, key: id.toUpperCase(), slug: id })
    const task = (id: string, teamId: string | null) => ({
      id, ref: id, kind: 'task', name: id, status: 'not-started', team: teamId ? { id: teamId, name: teamId } : null,
    })
    const rows: Record<string, unknown[]> = {
      '': [task('p-1', null), task('p-2', null)],
      a: [task('a-1', 'a'), task('a-2', 'a')],
      b: [task('b-1', 'b')],
    }
    // The order the lists answer in; the ones not named answer at once
    let slowFirst: string[] = []
    const controller = createCloudWorkspaceController({
      storage: createMemoryStorage(),
      fallbackToMock: false,
      fetchImpl: vi.fn<CloudFetch>(async (input, init) => {
        const url = String(input)
        if (url.endsWith('/api/teams')) return jsonResponse({ teams: [team('a'), team('b')] })
        if (url.includes('kind=doc')) return jsonResponse([])
        if (url.includes('/api/tasks')) {
          const list = new Headers(init?.headers).get('x-offdesk-team') ?? ''
          const wait = slowFirst.indexOf(list)
          if (wait >= 0) await new Promise((r) => setTimeout(r, 30 - wait * 10))
          return jsonResponse(rows[list])
        }
        return jsonResponse({}, 404)
      }),
    })
    const ids = () => controller.getSnapshot().tasks.map((t) => t.id)
    await controller.connect({ baseUrl: 'https://cloud.example.com', token: 'tok' })
    const settled = ['p-1', 'p-2', 'a-1', 'a-2', 'b-1']
    expect(ids()).toEqual(settled)

    // The person's own list answers last, then the first team: nothing moves, at any moment
    slowFirst = ['', 'a']
    const seen: string[][] = []
    const stop = controller.subscribe(() => seen.push(ids()))
    await controller.refresh({ silent: true })
    stop()
    expect(seen.length).toBeGreaterThan(0)
    for (const order of seen) expect(order).toEqual(settled)

    // One list alone, asked for again: it stays where it was among the others
    await controller.fetchTasksForList('a')
    expect(ids()).toEqual(settled)
    controller.disconnect()
  })

  it('opens with what the Hub kept, asks Cloud only for the lists that changed, and keeps those', async () => {
    const team = (id: string, openCount: number) => ({ id, name: id, key: id.toUpperCase(), slug: id, openCount })
    const task = (id: string, teamId: string | null) => ({
      id, ref: id, kind: 'task', name: id, status: 'not-started', team: teamId ? { id: teamId, name: teamId } : null,
    })
    const rows: Record<string, unknown[]> = {
      '': [task('p-1', null)],
      a: [task('a-1', 'a'), task('a-2', 'a')],
      b: [task('b-1', 'b')],
    }
    const tagOf = (list: string) => `W/"${list}-${JSON.stringify(rows[list]).length}"`
    const asked: Array<[string, string | null, number]> = []
    let holdTasks: Promise<void> | null = null
    const fetchImpl = vi.fn<CloudFetch>(async (input, init) => {
      const url = String(input)
      if (url.endsWith('/api/teams')) {
        return jsonResponse({ teams: [team('a', 7), team('b', 3)], personalOpenCount: 5 })
      }
      if (url.includes('kind=doc')) return jsonResponse([])
      if (url.includes('/api/tasks')) {
        await holdTasks
        const headers = new Headers(init?.headers)
        const list = headers.get('x-offdesk-team') ?? ''
        const known = headers.get('if-none-match')
        const same = known === tagOf(list)
        asked.push([list, known, same ? 304 : 200])
        return same
          ? new Response(null, { status: 304, headers: { etag: tagOf(list) } })
          : new Response(JSON.stringify(rows[list]), { status: 200, headers: { etag: tagOf(list) } })
      }
      return jsonResponse({}, 404)
    })
    const kept = new Map<string, CloudCacheEntry>()
    let cleared = 0
    setCloudCachePersistence({
      put: (entries, remove) => {
        for (const entry of entries) kept.set(entry.key, entry)
        for (const key of remove) kept.delete(key)
      },
      clear: () => {
        cleared += 1
        kept.clear()
      },
    })
    try {
      const config = { baseUrl: 'https://cloud.example.com', token: 'tok' }
      const first = createCloudWorkspaceController({ storage: createMemoryStorage(), fallbackToMock: false, fetchImpl })
      // Before any list has answered, the numbers are the ones Cloud gave with the lists
      let release = () => {}
      holdTasks = new Promise((resolve) => (release = resolve))
      const connecting = first.connect(config)
      await vi.waitFor(() => expect(first.getSnapshot().lists.length).toBe(3))
      expect(first.getSnapshot().lists.map((l) => l.openCount)).toEqual([5, 7, 3])
      release()
      holdTasks = null
      await connecting
      expect(first.getSnapshot().lists.map((l) => l.openCount)).toEqual([1, 2, 1])
      expect([...kept.keys()].sort()).toEqual(['lists', 'tasks:a', 'tasks:b', 'tasks:personal'])
      expect(kept.get('tasks:a')?.etag).toBe(tagOf('a'))

      // A refresh with nothing changed downloads no list and writes nothing
      asked.length = 0
      const written = new Map(kept)
      await first.refresh({ silent: true })
      expect(asked.map(([, , status]) => status)).toEqual([304, 304, 304])
      expect([...kept.values()]).toEqual([...written.values()])

      // Another device opens: the kept lists show at once, and only the changed list is read
      rows.b = [task('b-1', 'b'), task('b-2', 'b')]
      asked.length = 0
      const second = createCloudWorkspaceController({ storage: createMemoryStorage(), fallbackToMock: false, fetchImpl })
      const statuses: string[] = []
      const stop = second.subscribe(() => statuses.push(second.getSnapshot().status))
      holdTasks = new Promise((resolve) => (release = resolve))
      const opening = second.connect(config, [...kept.values()])
      expect(second.getSnapshot().status).toBe('connected')
      expect(second.getSnapshot().tasks.map((t) => t.id)).toEqual(['p-1', 'a-1', 'a-2', 'b-1'])
      expect(second.getSnapshot().lists.map((l) => l.openCount)).toEqual([1, 2, 1])
      release()
      holdTasks = null
      await opening
      stop()
      expect(statuses.every((status) => status === 'connected')).toBe(true)
      expect(asked.sort()).toEqual([
        ['', tagOf(''), 304],
        ['a', tagOf('a'), 304],
        ['b', expect.stringMatching(/^W\/"b-/), 200],
      ])
      expect(second.getSnapshot().tasks.map((t) => t.id)).toEqual(['p-1', 'a-1', 'a-2', 'b-1', 'b-2'])
      expect(JSON.parse(kept.get('tasks:b')?.body ?? '[]')).toHaveLength(2)

      // Kept for another Cloud, or unreadable: read from Cloud as if nothing were kept
      const third = createCloudWorkspaceController({ storage: createMemoryStorage(), fallbackToMock: false, fetchImpl })
      void third.connect({ baseUrl: 'https://other.example.com', token: 'tok' }, [...kept.values()])
      expect(third.getSnapshot().tasks).toEqual([])
      third.disconnect()

      // Signing out drops what is kept
      second.disconnect()
      expect(cleared).toBeGreaterThan(0)
      expect(kept.size).toBe(0)
      first.disconnect()
    } finally {
      setCloudCachePersistence(null)
    }
  })

  it('falls back gracefully on offline errors and reports HTTP errors accurately', async () => {
    const storage = createMemoryStorage()
    const offlineFetch = vi.fn<CloudFetch>(async () => {
      throw new TypeError('Network unreachable')
    })

    const controller = createCloudWorkspaceController({
      storage,
      fetchImpl: offlineFetch,
      fallbackToMock: true,
    })

    await controller.connect({ token: 'tok_offline' })
    const snap = controller.getSnapshot()
    expect(snap.status).toBe('offline')
    expect(snap.isPreview).toBe(true)
    expect(snap.lists.length).toBeGreaterThan(0)
    expect(snap.error).toContain('Network unreachable')

    const authFailFetch = vi.fn<CloudFetch>(async () =>
      jsonResponse({ message: 'Unauthorized' }, 401, 'Unauthorized'),
    )
    const errController = createCloudWorkspaceController({
      storage: createMemoryStorage(),
      fetchImpl: authFailFetch,
      fallbackToMock: false,
    })
    await errController.connect({ token: 'bad_tok' })
    expect(errController.getSnapshot().status).toBe('error')
    expect(errController.getSnapshot().error).toBe('Unauthorized')
  })

  it('counts a Cloud that answers 5xx as out of reach, keeps the sign-in, and recovers', async () => {
    let down = true
    const storage = createMemoryStorage()
    const controller = createCloudWorkspaceController({
      storage,
      fetchImpl: vi.fn<CloudFetch>(async () =>
        down ? jsonResponse({ message: 'Bad gateway' }, 502, 'Bad Gateway') : jsonResponse([]),
      ),
    })
    await controller.connect({ token: 'tok' })
    expect(controller.getSnapshot().status).toBe('offline')
    expect(loadCloudConfig(storage)?.token).toBe('tok')

    down = false
    await controller.refresh({ silent: true })
    expect(controller.getSnapshot().status).toBe('connected')
    controller.disconnect()
  })
})

describe('startOfflineRetry', () => {
  it('retries less and less often until stopped, whether or not a try throws', async () => {
    vi.useFakeTimers()
    try {
      const retry = vi.fn(async () => {
        throw new Error('still offline')
      })
      const stop = startOfflineRetry(retry)
      await vi.advanceTimersByTimeAsync(2_999)
      expect(retry).toHaveBeenCalledTimes(0)
      await vi.advanceTimersByTimeAsync(1)
      expect(retry).toHaveBeenCalledTimes(1)
      await vi.advanceTimersByTimeAsync(5_000)
      expect(retry).toHaveBeenCalledTimes(2)
      await vi.advanceTimersByTimeAsync(10_000 + 20_000 + 40_000 + 60_000)
      expect(retry).toHaveBeenCalledTimes(6)
      await vi.advanceTimersByTimeAsync(60_000)
      expect(retry).toHaveBeenCalledTimes(7)
      stop()
      await vi.advanceTimersByTimeAsync(600_000)
      expect(retry).toHaveBeenCalledTimes(7)
    } finally {
      vi.useRealTimers()
    }
  })

  it('waits while the app is hidden and retries as soon as it is back', async () => {
    vi.useFakeTimers()
    const page = Object.assign(new EventTarget(), { visibilityState: 'hidden' })
    vi.stubGlobal('document', page)
    try {
      const retry = vi.fn(async () => {})
      const stop = startOfflineRetry(retry)
      await vi.advanceTimersByTimeAsync(600_000)
      expect(retry).toHaveBeenCalledTimes(0)
      page.visibilityState = 'visible'
      page.dispatchEvent(new Event('visibilitychange'))
      expect(retry).toHaveBeenCalledTimes(1)
      stop()
    } finally {
      vi.unstubAllGlobals()
      vi.useRealTimers()
    }
  })
})

// OFF-191: the Hub saves a local AI draft to Cloud with the person's own token.
describe('getHandOffAccess', () => {
  const base = 'https://app.offdesk.so'

  it('refreshes a token that would expire before the Hub is done, once for concurrent callers', async () => {
    const fetchMock = vi.fn<CloudFetch>(async (input) => {
      if (String(input).endsWith('/api/auth/oauth2/token')) {
        return jsonResponse({ access_token: 'fresh', refresh_token: 'r2', expires_in: 3600 })
      }
      return jsonResponse({}, 404)
    })
    const controller = createCloudWorkspaceController({
      storage: createMemoryStorage(),
      fetchImpl: fetchMock,
      initialConfig: { baseUrl: base, token: 'old', refreshToken: 'r1', expiresAt: Date.now() + 5 * 60_000 },
    })
    const [a, b] = await Promise.all([controller.getHandOffAccess(), controller.getHandOffAccess()])
    expect(a).toEqual({ baseUrl: base, token: 'fresh' })
    expect(b).toEqual({ baseUrl: base, token: 'fresh' })
    expect(fetchMock).toHaveBeenCalledTimes(1)
  })

  it("doesn't wait long on a refresh that can't reach Cloud, and hands over a token still good for a while", async () => {
    vi.useFakeTimers()
    try {
      const controller = createCloudWorkspaceController({
        storage: createMemoryStorage(),
        fetchImpl: vi.fn<CloudFetch>(() => new Promise<Response>(() => {})),
        initialConfig: { baseUrl: base, token: 'still-good', refreshToken: 'r1', expiresAt: Date.now() + 5 * 60_000 },
      })
      const access = controller.getHandOffAccess()
      await vi.advanceTimersByTimeAsync(6_000)
      expect(await access).toEqual({ baseUrl: base, token: 'still-good' })
    } finally {
      vi.useRealTimers()
    }
  })

  it('hands over nothing when signed out or about to expire', async () => {
    const signedOut = createCloudWorkspaceController({ storage: createMemoryStorage() })
    expect(await signedOut.getHandOffAccess()).toBeNull()
    const expiring = createCloudWorkspaceController({
      storage: createMemoryStorage(),
      initialConfig: { baseUrl: base, token: 'nearly-gone', expiresAt: Date.now() + 30_000 },
    })
    expect(await expiring.getHandOffAccess()).toBeNull()
  })
})
