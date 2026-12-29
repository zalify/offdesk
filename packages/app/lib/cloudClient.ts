import { useCallback, useEffect, useMemo, useRef, useSyncExternalStore } from 'react'
import { DEFAULT_CLOUD_URL, USES_OFFDESK_CLOUD } from './cloudEndpoints'
import {
  isOdkRef,
  type CloudCanvasSummary,
  type CloudDocSummary,
  type CloudTaskItem,
  type CloudTaskList,
  type CloudUserProfile,
} from '@offdesk/shared'
import {
  MOCK_CLOUD_CANVASES,
  MOCK_CLOUD_DOCS,
  MOCK_CLOUD_TASK_LISTS,
  MOCK_CLOUD_TASKS,
} from './cloudMockData'
import { replaceEqualDeep } from '@tanstack/react-query'
import { odkQueryClient, odkQueryKeys, setSharedQueryData } from './queryClient'
import type { StorageAdapter } from './localTaskRefs'
import { refreshCloudAccessToken } from './cloudOAuth'
import { isInCloudList, orderTasksByList } from './taskListId'
import {
  CLOUD_CACHE_LISTS_KEY,
  cloudCacheListsBody,
  cloudCacheTasksKey,
  cloudCacheWriter,
  readCloudCache,
  type CloudCacheEntry,
} from './cloudListCache'
import { isTaskEnded, type TaskCancelScope } from './taskStatus'
import {
  mapCloudTaskToUnifiedTask,
  type CloudTaskRecord,
  type UnifiedTaskStatus,
} from './cloudDataSource'

export const DEFAULT_CLOUD_BASE_URL = DEFAULT_CLOUD_URL
export const CLOUD_CONFIG_STORAGE_KEY = 'offdesk:cloud:config'

export type CloudFetch = (input: string, init?: RequestInit) => Promise<Response>

export interface CloudTeamMember {
  id: string
  userId?: string
  name: string
  email?: string | null
  role?: string | null
  image?: string | null
  /** What `@` mentions them by in comments (username or email local part; null: none). */
  handle?: string | null
  username?: string | null
}

export interface CloudCreateTeamResult {
  id: string
  name: string
  slug: string
  key?: string | null
  org?: { id: string; name: string; slug: string } | null
}

export interface CloudClientConfig {
  baseUrl?: string
  token?: string | null
  refreshToken?: string | null
  expiresAt?: number | null
  fetchImpl?: CloudFetch
}

export interface PersistedCloudConfig {
  baseUrl: string
  token?: string
  refreshToken?: string
  expiresAt?: number
}

export interface CloudCreateTaskInput {
  title: string
  description?: string | null
  status?: UnifiedTaskStatus
  teamId?: string | null
  assigneeId?: string | null
  tags?: string[]
  startDate?: string | null
  dueDate?: string | null
  dueHasTime?: boolean
  reminderMinutes?: number | null
  recurrence?: string | null
  sourceId?: string | null
}

export interface CloudUpdateTaskInput {
  title?: string
  description?: string | null
  status?: UnifiedTaskStatus
  teamId?: string | null
  assigneeId?: string | null
  tags?: string[]
  startDate?: string | null
  dueDate?: string | null
  dueHasTime?: boolean
  reminderMinutes?: number | null
  recurrence?: string | null
  /** With status `canceled` on a repeating task: `this` skips one, `series` (default) ends it. */
  cancelScope?: TaskCancelScope
  /** Target team id to move this task into, or `null` to move to personal list. */
  moveTo?: string | null
}

export interface CloudAttachmentItem {
  id: string
  url: string
  thumbUrl: string | null
  contentType: string
  name: string | null
  size: number
  width: number
  height: number
  duration: number | null
  createdAt: string
}

export interface CloudFollowerItem {
  id: string
  name: string
  username?: string | null
  image?: string | null
}

export interface CloudFollowersResult {
  following: boolean
  followers: CloudFollowerItem[]
}

export interface CloudPublicShareResult {
  publicToken: string | null
  shareUrl: string | null
}

/** A draft of this Hub copied to Cloud for anyone with the link (`/s/p/<token>`). */
export interface CloudSharedPage {
  publicToken: string
  title: string
  url: string
  expiresAt: string | null
  updatedAt: string
}

/** With `content`, the public copy is made or replaced; without it only the end changes. */
export type CloudSharePageInput =
  | { title: string; content: string; expiresInDays?: number | null }
  | { expiresInDays: number | null }

export interface CloudCommentItem {
  id: string
  body: string
  authorName: string
  via: string
  createdAt: number
  /** Images, videos and files posted with the comment */
  attachments: CloudAttachmentItem[]
  /**
   * The person's own Bots the comment just posted mentions that Cloud handed the task to,
   * through the hub each is on (OFF-227). Absent from a Cloud that doesn't.
   */
  handedTo?: CloudBot[]
}

/** One of the person's own Bots on a paired computer, as Cloud knows it. */
export interface CloudBot {
  id: string
  name: string
  handle: string
  machine: string
  online: boolean
}

export interface CloudFullDoc {
  id: string
  ref: string
  title: string
  content: string
  tags: string[]
  updatedAt: number
  createdAt: number
  teamId?: string | null
  publicToken?: string | null
}

export interface PromoteLocalTaskParams {
  localRef: string
  title: string
  targetListId: string
  description?: string
}

export interface PromoteLocalTaskResult {
  cloudRef: string
  taskId: string
  listId: string
}

export interface CloudHealthResult {
  ok: boolean
  latencyMs: number
  serverVersion?: string
}

export type CloudWorkspaceStatus =
  | 'connected'
  | 'logged-out'
  | 'offline'
  | 'loading'
  | 'error'

export interface UseCloudWorkspaceOptions {
  fallbackToMock?: boolean
  fetchImpl?: CloudFetch
  storage?: StorageAdapter
  initialConfig?: CloudClientConfig
}

/** An invitation to a Space (Cloud team) waiting for the signed-in address. */
export interface CloudMyInvitation {
  id: string
  role: string
  expiresAt: string
  teamId: string
  team: string
  org: string | null
  inviter: string
}

export interface CloudWorkspaceSnapshot {
  status: CloudWorkspaceStatus
  isPreview: boolean
  baseUrl: string
  isSelfHosted: boolean
  me: CloudUserProfile | null
  lists: CloudTaskList[]
  tasks: CloudTaskItem[]
  docs: CloudDocSummary[]
  canvases: CloudCanvasSummary[]
  membersByTeamId: Record<string, CloudTeamMember[]>
  error: string | null
  lastSyncedAt: number | null
}

export interface CloudCanvasBoard {
  name: string
  title?: string | null
  x?: number
  y?: number
  w?: number
  h?: number
  url?: string | null
  html?: string | null
}

export interface CloudFullCanvas {
  id: string
  /** Shared to the web on its own, at `/s/c/<publicToken>`; null when it isn't. */
  publicToken?: string | null
  taskId?: string | null
  title: string
  version?: number
  boards: CloudCanvasBoard[]
}

export type ResolvedCloudRef =
  | { kind: 'doc'; doc: CloudDocSummary; fullDoc: CloudFullDoc }
  | { kind: 'task'; task: CloudTaskItem }

/** What the Hub needs to write to Cloud as the signed-in person, for one job. */
export interface CloudHandOffAccess {
  baseUrl: string
  token: string
}

export interface CloudWorkspaceState extends CloudWorkspaceSnapshot {
  /** `kept`: what the Hub kept of the last read, shown at once while Cloud is asked what changed */
  connect(config: CloudClientConfig, kept?: readonly CloudCacheEntry[] | null): Promise<void>
  getHandOffAccess?(minValidityMs?: number): Promise<CloudHandOffAccess | null>
  disconnect(): void
  refresh(options?: { silent?: boolean }): Promise<void>
  fetchTasksForList(listId: string): Promise<CloudTaskItem[]>
  fetchCanvas(canvasId: string): Promise<CloudFullCanvas>
  promoteLocalTask(params: PromoteLocalTaskParams): Promise<PromoteLocalTaskResult>
  createTask(input: CloudCreateTaskInput): Promise<CloudTaskItem>
  updateTask(taskId: string, patch: CloudUpdateTaskInput): Promise<CloudTaskItem>
  deleteTask(taskId: string, teamId?: string | null): Promise<void>
  fetchFullDoc(docId: string): Promise<CloudFullDoc>
  resolveCloudRef?(ref: string): Promise<ResolvedCloudRef | null>
  createDoc(input: { title: string; content: string; tags?: string[]; teamId?: string | null }): Promise<CloudFullDoc>
  updateDoc(docId: string, patch: { title?: string; content?: string; tags?: string[]; teamId?: string | null }): Promise<CloudFullDoc>
  deleteDoc(docId: string, teamId?: string | null): Promise<void>
  listComments(taskOrDocId: string): Promise<CloudCommentItem[]>
  addComment(taskOrDocId: string, body: string, attachmentIds?: string[]): Promise<CloudCommentItem>
  listMyBots?(): Promise<CloudBot[]>
  deleteComment(taskOrDocId: string, commentId: string): Promise<void>
  listAttachments(taskId: string): Promise<CloudAttachmentItem[]>
  /** `draft`: for a comment being written; posted by naming its id in addComment */
  uploadAttachment(taskId: string, file: File, opts?: { draft?: boolean }): Promise<CloudAttachmentItem>
  deleteAttachment(taskId: string, attachmentId: string): Promise<void>
  fetchAttachmentBlobUrl(urlPath: string): Promise<string>
  listFollowers(taskId: string): Promise<CloudFollowersResult>
  setFollowing(taskId: string, following: boolean): Promise<CloudFollowersResult>
  setTaskPublic(taskOrDocId: string, isPublic: boolean): Promise<CloudPublicShareResult>
  setCanvasPublic(canvasId: string, isPublic: boolean): Promise<CloudPublicShareResult>
  /** The public copy of a draft kept on this Hub, or null when it isn't shared. */
  fetchSharedPage(draftId: string): Promise<CloudSharedPage | null>
  sharePage(draftId: string, input: CloudSharePageInput): Promise<CloudSharedPage>
  unsharePage(draftId: string): Promise<void>
  uploadOrgLogo?(orgIdOrSlug: string, blob: Blob, contentType: string): Promise<string>
  deleteOrgLogo?(orgIdOrSlug: string): Promise<void>
  uploadTeamLogo?(teamId: string, blob: Blob, contentType: string): Promise<string>
  deleteTeamLogo?(teamId: string): Promise<void>
}

export class CloudApiError extends Error {
  readonly status: number
  readonly code?: string
  readonly isNetworkError: boolean
  readonly isUnauthorized: boolean

  constructor(
    message: string,
    options: {
      status?: number
      code?: string
      isNetworkError?: boolean
      cause?: unknown
    } = {},
  ) {
    super(message)
    this.name = 'CloudApiError'
    this.status = options.status ?? 0
    this.code = options.code
    this.isNetworkError = Boolean(options.isNetworkError)
    this.isUnauthorized = this.status === 401 || this.status === 403
    if (options.cause !== undefined) {
      ;(this as Error & { cause?: unknown }).cause = options.cause
    }
  }
}

/**
 * Normalize a Cloud server base URL:
 * - Defaults to this build's Cloud (`DEFAULT_CLOUD_URL`) when omitted or blank
 * - With Offdesk's own Cloud, migrates the legacy `https://offdesk.so` / `https://www.offdesk.so`
 * - Prepends `https://` when scheme is omitted
 * - Strips trailing slashes and any redundant `/api/v1` suffix
 */
export function normalizeCloudBaseUrl(baseUrl?: string | null): string {
  const trimmed = (baseUrl ?? '').trim()
  if (!trimmed) {
    return DEFAULT_CLOUD_BASE_URL
  }

  const withScheme = /^https?:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`
  let cleaned = withScheme.replace(/\/+$/, '')
  if (/\/api\/v1$/i.test(cleaned)) {
    cleaned = cleaned.replace(/\/api\/v1$/i, '').replace(/\/+$/, '')
  }

  if (USES_OFFDESK_CLOUD && /^https?:\/\/(?:www\.)?offdesk\.so$/i.test(cleaned)) {
    return DEFAULT_CLOUD_BASE_URL
  }

  return cleaned || DEFAULT_CLOUD_BASE_URL
}

/**
 * The Cloud sign-in lives in the Hub (per-user setting `cloud.config`), so every device
 * paired to it shares one sign-in and nothing is kept in the browser's storage. This
 * process holds the current copy: the Hub hydrates it, and changes are written back
 * through the persistence the app wires up (`setCloudConfigPersistence`).
 */
const hubCloudConfig: { raw: string | null } = { raw: null }
let persistCloudConfig: ((raw: string | null) => void) | null = null

/** Where changes to the sign-in go (the Hub's `cloud.config`); `null` to stop. */
export function setCloudConfigPersistence(fn: ((raw: string | null) => void) | null): void {
  persistCloudConfig = fn
}

/** Take the Hub's copy of the sign-in (`cloud.config`), without writing it back. */
export function hydrateCloudConfig(raw: string | null | undefined): void {
  hubCloudConfig.raw = raw && raw.trim() ? raw : null
}

const hubBackedStorage: StorageAdapter = {
  getItem: () => hubCloudConfig.raw,
  setItem: (_key, value) => {
    const next = value && value.trim() ? value : null
    if (next === hubCloudConfig.raw) return
    hubCloudConfig.raw = next
    persistCloudConfig?.(next)
  },
  removeItem: () => {
    hubCloudConfig.raw = null
    persistCloudConfig?.(null)
  },
}

/**
 * A sign-in older versions kept in the browser's storage: returned once and removed, so
 * the app can hand it to the Hub.
 */
export function takeLegacyCloudConfig(): string | null {
  try {
    if (typeof window === 'undefined') return null
    const store = window.localStorage
    const raw = store?.getItem(CLOUD_CONFIG_STORAGE_KEY) ?? null
    store?.removeItem(CLOUD_CONFIG_STORAGE_KEY)
    return raw && raw.trim() ? raw : null
  } catch {
    return null
  }
}

export function loadCloudConfig(storage?: StorageAdapter): PersistedCloudConfig | null {
  const store = storage ?? hubBackedStorage
  if (!store) return null

  try {
    const raw = store.getItem(CLOUD_CONFIG_STORAGE_KEY)
    if (!raw) return null
    const parsed = JSON.parse(raw) as Partial<PersistedCloudConfig> | null
    if (!parsed || typeof parsed !== 'object') return null

    const baseUrl = normalizeCloudBaseUrl(
      typeof parsed.baseUrl === 'string' ? parsed.baseUrl : undefined,
    )
    const token =
      typeof parsed.token === 'string' && parsed.token.trim().length > 0
        ? parsed.token.trim()
        : undefined
    const refreshToken =
      typeof parsed.refreshToken === 'string' && parsed.refreshToken.trim().length > 0
        ? parsed.refreshToken.trim()
        : undefined
    const expiresAt =
      typeof parsed.expiresAt === 'number' && Number.isFinite(parsed.expiresAt)
        ? parsed.expiresAt
        : undefined

    return {
      baseUrl,
      ...(token ? { token } : {}),
      ...(refreshToken ? { refreshToken } : {}),
      ...(expiresAt ? { expiresAt } : {}),
    }
  } catch {
    return null
  }
}

export function saveCloudConfig(
  config: CloudClientConfig,
  storage?: StorageAdapter,
): PersistedCloudConfig {
  const normalized: PersistedCloudConfig = {
    baseUrl: normalizeCloudBaseUrl(config.baseUrl),
    ...(config.token && config.token.trim().length > 0 ? { token: config.token.trim() } : {}),
    ...(config.refreshToken && config.refreshToken.trim().length > 0
      ? { refreshToken: config.refreshToken.trim() }
      : {}),
    ...(typeof config.expiresAt === 'number' && Number.isFinite(config.expiresAt)
      ? { expiresAt: config.expiresAt }
      : {}),
  }

  const store = storage ?? hubBackedStorage
  if (store) {
    try {
      store.setItem(CLOUD_CONFIG_STORAGE_KEY, JSON.stringify(normalized))
    } catch {
      // Best-effort persistence
    }
  }

  return normalized
}

export function clearCloudConfig(storage?: StorageAdapter): void {
  const store = storage ?? hubBackedStorage
  if (!store) return

  try {
    if (store.removeItem) {
      store.removeItem(CLOUD_CONFIG_STORAGE_KEY)
    } else {
      store.setItem(CLOUD_CONFIG_STORAGE_KEY, '')
    }
  } catch {
    // Best-effort cleanup
  }
}

function extractArrayPayload<T>(payload: unknown, key: string): T[] {
  if (Array.isArray(payload)) {
    return payload as T[]
  }
  if (payload && typeof payload === 'object') {
    const nested = (payload as Record<string, unknown>)[key]
    if (Array.isArray(nested)) {
      return nested as T[]
    }
  }
  return []
}

function getLocalPersonalLists(): CloudTaskList[] {
  return MOCK_CLOUD_TASK_LISTS.filter((list) => list.kind === 'personal').map((list) => ({
    ...list,
  }))
}

function cloudTaskRecordToItem(
  rec: CloudTaskRecord & { recurrence?: string | null },
  fallbackTeamId?: string | null,
): CloudTaskItem {
  const unified = mapCloudTaskToUnifiedTask(rec)
  const listKey = rec.ref?.includes('-') ? rec.ref.split('-')[0] || 'ME' : 'ME'
  return {
    id: unified.id,
    ref: unified.ref ?? unified.id,
    listKey,
    teamId: rec.team?.id ?? fallbackTeamId ?? null,
    title: unified.title,
    description: rec.description ?? null,
    status: unified.status,
    tags: Array.isArray(rec.tags) ? rec.tags : [],
    startDate: rec.startDate ?? null,
    dueDate: rec.dueDate ?? null,
    dueHasTime: Boolean(rec.dueHasTime),
    recurrence: rec.recurrence ?? null,
    assigneeId: rec.assignee?.id ?? null,
    assigneeName: rec.assignee?.name ?? null,
    workedOnBy: rec.agent?.name ?? null,
    commentCount: typeof rec.commentCount === 'number' ? rec.commentCount : 0,
    attachmentCount: typeof rec.attachmentCount === 'number' ? rec.attachmentCount : 0,
    publicToken: rec.publicToken ?? null,
    version: typeof rec.version === 'number' ? rec.version : undefined,
    createdAt: rec.createdAt ?? null,
    updatedAt: rec.updatedAt ?? null,
    isLocalOnly: false,
  }
}

export class CloudClient {
  readonly baseUrl: string
  readonly isSelfHosted: boolean
  private readonly token: string | undefined
  private readonly fetchImpl: CloudFetch

  constructor(config: CloudClientConfig = {}) {
    this.baseUrl = normalizeCloudBaseUrl(config.baseUrl)
    this.isSelfHosted = this.baseUrl !== DEFAULT_CLOUD_BASE_URL
    this.token =
      typeof config.token === 'string' && config.token.trim().length > 0
        ? config.token.trim()
        : undefined

    const resolvedFetch: CloudFetch | undefined =
      config.fetchImpl ??
      (typeof globalThis.fetch === 'function'
        ? (input: string, init?: RequestInit) => globalThis.fetch(input, init)
        : undefined)
    if (!resolvedFetch) {
      throw new Error('No fetch implementation available for CloudClient')
    }
    this.fetchImpl = resolvedFetch
  }

  getToken(): string | undefined {
    return this.token
  }

  private buildUrl(path: string, query?: Record<string, string | undefined>): string {
    const normalizedPath = path.startsWith('/') ? path : `/${path}`
    const url = new URL(`${this.baseUrl}/api/v1${normalizedPath}`)
    if (query) {
      for (const [key, value] of Object.entries(query)) {
        if (value !== undefined && value !== '') {
          url.searchParams.set(key, value)
        }
      }
    }
    return url.toString()
  }

  private buildHeaders(hasJsonBody: boolean): Record<string, string> {
    const headers: Record<string, string> = {
      Accept: 'application/json',
    }
    if (hasJsonBody) {
      headers['Content-Type'] = 'application/json'
    }
    if (this.token) {
      headers.Authorization = `Bearer ${this.token}`
    }
    return headers
  }

  private async requestJson<T>(
    method: 'GET' | 'POST',
    path: string,
    options: {
      query?: Record<string, string | undefined>
      body?: unknown
    } = {},
  ): Promise<T> {
    const url = this.buildUrl(path, options.query)
    const hasBody = options.body !== undefined
    let response: Response

    try {
      response = await this.fetchImpl(url, {
        method,
        headers: this.buildHeaders(hasBody),
        ...(hasBody ? { body: JSON.stringify(options.body) } : {}),
      })
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Network request failed'
      throw new CloudApiError(`Cloud request failed (${url}): ${message}`, {
        isNetworkError: true,
        cause: err,
      })
    }

    let parsedBody: unknown = null
    try {
      const text = await response.text()
      parsedBody = text ? JSON.parse(text) : null
    } catch {
      parsedBody = null
    }

    if (!response.ok) {
      const errObj =
        parsedBody && typeof parsedBody === 'object'
          ? (parsedBody as Record<string, unknown>)
          : null
      const serverMessage =
        typeof errObj?.message === 'string'
          ? errObj.message
          : typeof errObj?.error === 'string'
            ? errObj.error
            : response.statusText || `HTTP ${response.status}`
      const code = typeof errObj?.code === 'string' ? errObj.code : undefined

      throw new CloudApiError(serverMessage, {
        status: response.status,
        code,
        isNetworkError: false,
      })
    }

    return parsedBody as T
  }

  private buildDirectApiUrl(path: string, query?: Record<string, string | undefined>): string {
    const normalizedPath = path.startsWith('/') ? path : `/${path}`
    const url = new URL(`${this.baseUrl}/api${normalizedPath}`)
    if (query) {
      for (const [key, value] of Object.entries(query)) {
        if (value !== undefined && value !== '') {
          url.searchParams.set(key, value)
        }
      }
    }
    return url.toString()
  }

  private async requestDirectJson<T>(
    method: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE',
    path: string,
    options: {
      query?: Record<string, string | undefined>
      body?: unknown
      teamId?: string | null
      timeoutMs?: number
      /** The tag of the answer already held: Cloud says "the same" (304) when it still is */
      ifNoneMatch?: string | null
      /** Filled in with the answer's tag, and whether Cloud said "the same" */
      tagged?: { etag: string | null; notModified: boolean }
    } = {},
  ): Promise<T> {
    const timeoutMs = options.timeoutMs ?? 20_000
    const url = this.buildDirectApiUrl(path, options.query)
    const hasBody = options.body !== undefined
    const headers = this.buildHeaders(hasBody)
    if (options.teamId) {
      headers['X-Offdesk-Team'] = options.teamId
    }
    if (options.ifNoneMatch) {
      headers['If-None-Match'] = options.ifNoneMatch
    }
    let response: Response
    const controller =
      typeof AbortController !== 'undefined' ? new AbortController() : null
    const timeoutId = controller
      ? setTimeout(() => controller.abort(), timeoutMs)
      : null
    try {
      response = await this.fetchImpl(url, {
        method,
        headers,
        ...(hasBody ? { body: JSON.stringify(options.body) } : {}),
        ...(controller ? { signal: controller.signal } : {}),
      })
    } catch (err) {
      const isAbort =
        err instanceof Error &&
        (err.name === 'AbortError' || err.message.toLowerCase().includes('abort'))
      const message = isAbort
        ? `Request timed out after ${timeoutMs / 1000}s`
        : err instanceof Error
          ? err.message
          : 'Network request failed'
      throw new CloudApiError(`Cloud request failed (${url}): ${message}`, {
        isNetworkError: true,
        cause: err,
      })
    } finally {
      if (timeoutId !== null) clearTimeout(timeoutId)
    }
    if (options.tagged) {
      options.tagged.etag = response.headers?.get?.('etag') ?? null
      options.tagged.notModified = response.status === 304
      if (options.tagged.notModified) return null as T
    }
    let parsedBody: unknown = null
    try {
      const text = await response.text()
      parsedBody = text ? JSON.parse(text) : null
    } catch {
      parsedBody = null
    }
    if (!response.ok) {
      const errObj =
        parsedBody && typeof parsedBody === 'object'
          ? (parsedBody as Record<string, unknown>)
          : null
      const serverMessage =
        typeof errObj?.message === 'string'
          ? errObj.message
          : typeof errObj?.error === 'string'
            ? errObj.error
            : response.statusText || `HTTP ${response.status}`
      throw new CloudApiError(serverMessage, {
        status: response.status,
        code: typeof errObj?.code === 'string' ? errObj.code : undefined,
        isNetworkError: false,
      })
    }
    return parsedBody as T
  }

  async fetchTeamMembers(teamId: string): Promise<CloudTeamMember[]> {
    const payload = await this.requestDirectJson<{
      members?: Array<{
        id?: string
        userId?: string
        user_id?: string
        name?: string
        email?: string | null
        role?: string | null
        image?: string | null
        handle?: string | null
        username?: string | null
      }>
    }>('GET', `/teams/${encodeURIComponent(teamId)}/members`)
    const list = Array.isArray(payload?.members) ? payload.members : []
    return list.map((m, idx) => ({
      id: m.id || m.userId || m.user_id || `member-${idx}`,
      userId: m.userId || m.user_id,
      name: m.name || m.email || 'Teammate',
      email: m.email ?? null,
      role: m.role ?? null,
      image: m.image ?? null,
      // Older Clouds send no handle (undefined); null means the member has none
      ...(m.handle !== undefined ? { handle: m.handle } : {}),
      username: m.username ?? null,
    }))
  }

  /**
   * Space (team) invitations waiting for the signed-in address. A Cloud without the
   * route (before it was added) has none to show.
   */
  async listMyInvitations(): Promise<CloudMyInvitation[]> {
    try {
      const payload = await this.requestDirectJson<{ invitations?: CloudMyInvitation[] }>(
        'GET',
        '/me/invitations',
      )
      return Array.isArray(payload?.invitations) ? payload.invitations : []
    } catch (error) {
      if (error instanceof CloudApiError && error.status === 404) return []
      throw error
    }
  }

  /** Accept (joins the Space and its org) or decline an invitation to this address. */
  async answerInvitation(
    invitationId: string,
    accept: boolean,
  ): Promise<{ team?: { id: string; role: string } }> {
    return await this.requestDirectJson<{ team?: { id: string; role: string } }>(
      'POST',
      `/me/invitations/${encodeURIComponent(invitationId)}/${accept ? 'accept' : 'reject'}`,
    )
  }

  /** Rename an org (`:org` is its id or slug); owners and admins only. */
  async updateOrg(orgIdOrSlug: string, patch: { name?: string; slug?: string }): Promise<void> {
    await this.requestDirectJson<unknown>('PATCH', `/orgs/${encodeURIComponent(orgIdOrSlug)}`, {
      body: patch,
    })
  }

  async createTeam(
    name: string,
    org?: string | null,
  ): Promise<CloudCreateTeamResult> {
    const payload = await this.requestDirectJson<{
      team?: CloudCreateTeamResult
    }>('POST', '/teams', {
      body: { name, ...(org ? { org } : {}) },
    })
    if (!payload?.team?.id) {
      throw new CloudApiError('Cloud did not return created team', { status: 500 })
    }
    return payload.team
  }

  private resolveAssetUrl(pathOrUrl: string | null | undefined): string | null {
    if (!pathOrUrl) return null
    const trimmed = pathOrUrl.trim()
    if (!trimmed) return null
    if (
      trimmed.startsWith('https://') ||
      trimmed.startsWith('http://') ||
      trimmed.startsWith('data:image/')
    ) {
      return trimmed
    }
    return `${this.baseUrl}${trimmed.startsWith('/') ? '' : '/'}${trimmed}`
  }

  private async requestDirectBinary<T>(
    method: 'POST',
    path: string,
    blob: Blob,
    contentType: string,
  ): Promise<T> {
    const url = `${this.baseUrl}/api${path.startsWith('/') ? path : `/${path}`}`
    const headers: Record<string, string> = {
      Accept: 'application/json',
      'Content-Type': contentType,
    }
    if (this.token) {
      headers.Authorization = `Bearer ${this.token}`
    }
    let response: Response
    try {
      response = await this.fetchImpl(url, {
        method,
        headers,
        body: blob,
      })
    } catch (err) {
      throw new CloudApiError(
        err instanceof Error ? err.message : 'Network error reaching Offdesk Cloud',
        { isNetworkError: true, cause: err },
      )
    }
    const rawText = await response.text()
    let parsedBody: unknown = null
    if (rawText) {
      try {
        parsedBody = JSON.parse(rawText)
      } catch {
        parsedBody = rawText
      }
    }
    if (!response.ok) {
      const errObj =
        parsedBody && typeof parsedBody === 'object'
          ? (parsedBody as Record<string, unknown>)
          : null
      const serverMessage =
        typeof errObj?.message === 'string'
          ? errObj.message
          : typeof errObj?.error === 'string'
            ? errObj.error
            : response.statusText || `HTTP ${response.status}`
      throw new CloudApiError(serverMessage, {
        status: response.status,
        code: typeof errObj?.code === 'string' ? errObj.code : undefined,
        isNetworkError: false,
      })
    }
    return parsedBody as T
  }

  async uploadOrgLogo(orgIdOrSlug: string, blob: Blob, contentType: string): Promise<string> {
    const payload = await this.requestDirectBinary<{ org?: { logo?: string | null } }>(
      'POST',
      `/orgs/${encodeURIComponent(orgIdOrSlug)}/logo`,
      blob,
      contentType,
    )
    const resolved = this.resolveAssetUrl(payload?.org?.logo)
    if (!resolved) {
      throw new CloudApiError('Cloud did not return uploaded org logo', { status: 500 })
    }
    return resolved
  }

  async deleteOrgLogo(orgIdOrSlug: string): Promise<void> {
    await this.requestDirectJson('DELETE', `/orgs/${encodeURIComponent(orgIdOrSlug)}/logo`)
  }

  async uploadTeamLogo(teamId: string, blob: Blob, contentType: string): Promise<string> {
    const payload = await this.requestDirectBinary<{ team?: { logo?: string | null } }>(
      'POST',
      `/teams/${encodeURIComponent(teamId)}/logo`,
      blob,
      contentType,
    )
    const resolved = this.resolveAssetUrl(payload?.team?.logo)
    if (!resolved) {
      throw new CloudApiError('Cloud did not return uploaded team logo', { status: 500 })
    }
    return resolved
  }

  async deleteTeamLogo(teamId: string): Promise<void> {
    await this.requestDirectJson('DELETE', `/teams/${encodeURIComponent(teamId)}/logo`)
  }

  async fetchTeamsAndLists(): Promise<CloudTaskList[]> {
    try {
      const payload = await this.requestDirectJson<{
        teams?: Array<{
          id: string
          name: string
          slug?: string
          key?: string
          logo?: string | null
          org?: { id: string; name: string; slug: string; logo?: string | null } | null
          openCount?: number
        }>
        personalOpenCount?: number
      }>('GET', '/teams')
      const teams = Array.isArray(payload?.teams) ? payload.teams : []
      return [
        {
          id: 'personal',
          key: 'ME',
          name: 'Personal',
          orgSlug: 'me',
          openCount: payload?.personalOpenCount ?? 0,
          kind: 'personal',
          logo: null,
          org: null,
        },
        ...teams.map((team) => ({
          id: team.id,
          key: (team.key || team.name.slice(0, 3)).toUpperCase(),
          name: team.name,
          orgSlug: team.org?.slug || team.slug || team.id,
          openCount: team.openCount ?? 0,
          kind: 'team' as const,
          logo: this.resolveAssetUrl(team.logo),
          org: team.org
            ? {
                id: team.org.id,
                name: team.org.name,
                slug: team.org.slug,
                logo: this.resolveAssetUrl(team.org.logo),
              }
            : null,
        })),
      ]
    } catch (err) {
      if (!(err instanceof CloudApiError) || err.status !== 404) throw err
      const payload = await this.requestJson<unknown>('GET', '/lists')
      return extractArrayPayload<CloudTaskList>(payload, 'lists')
    }
  }

  async fetchMe(): Promise<CloudUserProfile | null> {
    try {
      const payload = await this.requestDirectJson<{
        user?: {
          id?: string
          name?: string
          email?: string | null
          username?: string | null
          image?: string | null
        }
        personalKey?: string | null
      }>('GET', '/me')
      if (!payload?.user?.id) return null
      return {
        id: payload.user.id,
        name: payload.user.name || payload.user.email || payload.user.id,
        email: payload.user.email ?? null,
        username: payload.user.username ?? null,
        image: payload.user.image ?? null,
        personalKey: payload.personalKey ?? null,
      }
    } catch (err) {
      if (err instanceof CloudApiError && (err.status === 404 || err.status === 405)) {
        return null
      }
      throw err
    }
  }

  async fetchActivities(since?: string): Promise<Array<{ id: string; createdAt: string }>> {
    try {
      const payload = await this.requestDirectJson<{
        activities?: Array<{ id?: string; createdAt?: string }>
      }>('GET', '/activities', {
        query: since ? { since } : undefined,
      })
      const rows = Array.isArray(payload?.activities) ? payload.activities : []
      return rows
        .filter((r): r is { id: string; createdAt: string } => typeof r?.id === 'string')
        .map((r) => ({ id: r.id, createdAt: r.createdAt || new Date().toISOString() }))
    } catch (err) {
      if (err instanceof CloudApiError && (err.status === 404 || err.status === 405)) {
        return []
      }
      throw err
    }
  }

  async fetchTasks(listId?: string): Promise<CloudTaskItem[]> {
    return (await this.fetchTasksIfChanged(listId))?.tasks ?? []
  }

  /**
   * A list's tasks with the tag Cloud gives them, or `null` when `knownEtag` (the tag of the
   * ones already held) still fits: nothing was downloaded and nothing changed.
   */
  async fetchTasksIfChanged(
    listId?: string,
    knownEtag?: string | null,
  ): Promise<{ tasks: CloudTaskItem[]; etag: string | null } | null> {
    const teamId = listId && listId !== 'personal' ? listId : null
    try {
      const tagged = { etag: null as string | null, notModified: false }
      const payload = await this.requestDirectJson<unknown>('GET', '/tasks', {
        query: { kind: 'task' },
        teamId,
        ifNoneMatch: knownEtag,
        tagged,
      })
      if (tagged.notModified) return null
      const records = extractArrayPayload<CloudTaskRecord>(payload, 'tasks')
      return { tasks: records.map((rec) => cloudTaskRecordToItem(rec, teamId)), etag: tagged.etag }
    } catch (err) {
      if (!(err instanceof CloudApiError) || err.status !== 404) throw err
      const payload = await this.requestJson<unknown>('GET', '/tasks', {
        query: { listId },
      })
      return { tasks: extractArrayPayload<CloudTaskItem>(payload, 'tasks'), etag: null }
    }
  }

  async fetchDocs(teamId?: string): Promise<CloudDocSummary[]> {
    const scopedTeamId = teamId && teamId !== 'personal' ? teamId : null
    try {
      const payload = await this.requestDirectJson<unknown>('GET', '/tasks', {
        query: { kind: 'doc' },
        teamId: scopedTeamId,
      })
      const records = extractArrayPayload<CloudTaskRecord>(payload, 'tasks')
      return records.map((rec) => ({
        id: rec.id,
        ref: rec.ref,
        title: rec.name,
        listKey: rec.ref?.includes('-') ? rec.ref.split('-')[0] || 'ME' : 'ME',
        teamId: rec.team?.id ?? scopedTeamId,
        tags: Array.isArray(rec.tags) ? rec.tags : [],
        updatedAt: Date.parse(rec.updatedAt) || Date.now(),
        excerpt: rec.description?.slice(0, 200) ?? '',
        publicToken: rec.publicToken ?? null,
      }))
    } catch (err) {
      if (!(err instanceof CloudApiError) || err.status !== 404) throw err
      const payload = await this.requestJson<unknown>('GET', '/docs', {
        query: { teamId },
      })
      return extractArrayPayload<CloudDocSummary>(payload, 'docs')
    }
  }

  async createTask(input: CloudCreateTaskInput): Promise<CloudTaskItem> {
    const rec = await this.requestDirectJson<CloudTaskRecord>('POST', '/tasks', {
      teamId: input.teamId ?? null,
      body: {
        kind: 'task',
        name: input.title,
        description: input.description ?? null,
        status: input.status ?? 'not-started',
        tags: input.tags ?? [],
        startDate: input.startDate ?? null,
        dueDate: input.dueDate ?? null,
        ...(input.assigneeId !== undefined ? { assigneeId: input.assigneeId } : {}),
        ...(input.dueHasTime !== undefined ? { dueHasTime: input.dueHasTime } : {}),
        ...(input.reminderMinutes !== undefined ? { reminderMinutes: input.reminderMinutes } : {}),
        ...(input.recurrence !== undefined ? { recurrence: input.recurrence } : {}),
        ...(input.sourceId ? { sourceId: input.sourceId } : {}),
      },
    })
    return cloudTaskRecordToItem(rec, input.teamId ?? null)
  }

  async updateTask(taskId: string, patch: CloudUpdateTaskInput): Promise<CloudTaskItem> {
    const body = {
      ...(patch.title !== undefined ? { name: patch.title } : {}),
      ...(patch.description !== undefined ? { description: patch.description } : {}),
      ...(patch.status !== undefined ? { status: patch.status } : {}),
      ...(patch.cancelScope !== undefined ? { cancelScope: patch.cancelScope } : {}),
      ...(patch.assigneeId !== undefined ? { assigneeId: patch.assigneeId } : {}),
      ...(patch.tags !== undefined ? { tags: patch.tags } : {}),
      ...(patch.startDate !== undefined ? { startDate: patch.startDate } : {}),
      ...(patch.dueDate !== undefined ? { dueDate: patch.dueDate } : {}),
      ...(patch.dueHasTime !== undefined ? { dueHasTime: patch.dueHasTime } : {}),
      ...(patch.reminderMinutes !== undefined ? { reminderMinutes: patch.reminderMinutes } : {}),
      ...(patch.recurrence !== undefined ? { recurrence: patch.recurrence } : {}),
      ...(patch.moveTo !== undefined ? { moveTo: patch.moveTo } : {}),
    }
    let rec: CloudTaskRecord
    try {
      // Offdesk Cloud app route uses `PUT /api/tasks` with `{ id, ... }`.
      rec = await this.requestDirectJson<CloudTaskRecord>('PUT', '/tasks', {
        teamId: patch.teamId ?? null,
        body: { id: taskId, ...body },
      })
    } catch (err) {
      if (!(err instanceof CloudApiError) || (err.status !== 404 && err.status !== 405)) {
        throw err
      }
      rec = await this.requestDirectJson<CloudTaskRecord>(
        'PATCH',
        `/tasks/${encodeURIComponent(taskId)}`,
        { teamId: patch.teamId ?? null, body },
      )
    }
    return cloudTaskRecordToItem(rec, patch.teamId ?? null)
  }

  async deleteTask(taskId: string, teamId?: string | null): Promise<void> {
    try {
      // Offdesk Cloud app route uses `DELETE /api/tasks?id=<id>`.
      await this.requestDirectJson<void>('DELETE', '/tasks', {
        teamId: teamId ?? null,
        query: { id: taskId },
      })
    } catch (err) {
      if (!(err instanceof CloudApiError) || (err.status !== 404 && err.status !== 405)) {
        throw err
      }
      await this.requestDirectJson<void>('DELETE', `/tasks/${encodeURIComponent(taskId)}`, {
        teamId: teamId ?? null,
      })
    }
  }

  async fetchFullDoc(docId: string): Promise<CloudFullDoc> {
    const rec = await this.requestDirectJson<CloudTaskRecord>(
      'GET',
      `/tasks/${encodeURIComponent(docId)}`,
    )
    return {
      id: rec.id,
      ref: rec.ref,
      title: rec.name,
      content: rec.description ?? '',
      tags: rec.tags ?? [],
      createdAt: Date.parse(rec.createdAt) || Date.now(),
      updatedAt: Date.parse(rec.updatedAt) || Date.now(),
      teamId: rec.team?.id ?? null,
      publicToken: rec.publicToken ?? null,
    }
  }

  async resolveRef(refOrId: string): Promise<ResolvedCloudRef | null> {
    const trimmed = refOrId.trim()
    if (!trimmed) return null
    try {
      const rec = await this.requestDirectJson<CloudTaskRecord>(
        'GET',
        `/tasks/${encodeURIComponent(trimmed)}`,
      )
      if (rec.kind === 'doc') {
        const updatedAt = Date.parse(rec.updatedAt) || Date.now()
        const doc: CloudDocSummary = {
          id: rec.id,
          ref: rec.ref,
          title: rec.name,
          listKey: rec.ref?.includes('-') ? rec.ref.split('-')[0] || 'ME' : 'ME',
          teamId: rec.team?.id ?? null,
          tags: Array.isArray(rec.tags) ? rec.tags : [],
          updatedAt,
          excerpt: rec.description?.slice(0, 200) ?? '',
          publicToken: rec.publicToken ?? null,
        }
        const fullDoc: CloudFullDoc = {
          id: rec.id,
          ref: rec.ref,
          title: rec.name,
          content: rec.description ?? '',
          tags: rec.tags ?? [],
          createdAt: Date.parse(rec.createdAt) || updatedAt,
          updatedAt,
          teamId: rec.team?.id ?? null,
          publicToken: rec.publicToken ?? null,
        }
        return { kind: 'doc', doc, fullDoc }
      }
      const task = cloudTaskRecordToItem(rec, rec.team?.id ?? null)
      return { kind: 'task', task }
    } catch (err) {
      if (err instanceof CloudApiError && (err.status === 404 || err.status === 403)) {
        return null
      }
      throw err
    }
  }

  async createDoc(input: {
    title: string
    content: string
    tags?: string[]
    teamId?: string | null
  }): Promise<CloudFullDoc> {
    const rec = await this.requestDirectJson<CloudTaskRecord>('POST', '/tasks', {
      teamId: input.teamId ?? null,
      body: {
        kind: 'doc',
        name: input.title,
        description: input.content,
        tags: input.tags ?? [],
      },
    })
    return {
      id: rec.id,
      ref: rec.ref,
      title: rec.name,
      content: rec.description ?? '',
      tags: rec.tags ?? [],
      createdAt: Date.parse(rec.createdAt) || Date.now(),
      updatedAt: Date.parse(rec.updatedAt) || Date.now(),
      teamId: rec.team?.id ?? null,
      publicToken: rec.publicToken ?? null,
    }
  }

  async updateDoc(
    docId: string,
    patch: { title?: string; content?: string; tags?: string[]; teamId?: string | null },
  ): Promise<CloudFullDoc> {
    const body = {
      id: docId,
      ...(patch.title !== undefined ? { name: patch.title } : {}),
      ...(patch.content !== undefined ? { description: patch.content } : {}),
      ...(patch.tags !== undefined ? { tags: patch.tags } : {}),
    }
    const rec = await this.requestDirectJson<CloudTaskRecord>('PUT', '/tasks', {
      teamId: patch.teamId ?? null,
      body,
    })
    return {
      id: rec.id,
      ref: rec.ref,
      title: rec.name,
      content: rec.description ?? '',
      tags: rec.tags ?? [],
      createdAt: Date.parse(rec.createdAt) || Date.now(),
      updatedAt: Date.parse(rec.updatedAt) || Date.now(),
      teamId: rec.team?.id ?? null,
      publicToken: rec.publicToken ?? null,
    }
  }

  async deleteDoc(docId: string, teamId?: string | null): Promise<void> {
    await this.deleteTask(docId, teamId)
  }

  async listComments(taskOrDocId: string): Promise<CloudCommentItem[]> {
    const rows = await this.requestDirectJson<
      Array<{
        id: string
        body: string
        via?: string
        createdAt: string
        author?: { name?: string } | null
        attachments?: CloudAttachmentItem[] | null
      }>
    >('GET', `/tasks/${encodeURIComponent(taskOrDocId)}/comments`)
    return (Array.isArray(rows) ? rows : []).map((row) => ({
      id: row.id,
      body: row.body,
      authorName: row.author?.name ?? '',
      via: row.via ?? 'app',
      createdAt: Date.parse(row.createdAt) || Date.now(),
      attachments: Array.isArray(row.attachments) ? row.attachments : [],
    }))
  }

  async addComment(
    taskOrDocId: string,
    body: string,
    attachmentIds: string[] = [],
  ): Promise<CloudCommentItem> {
    const row = await this.requestDirectJson<{
      id: string
      body: string
      via?: string
      createdAt: string
      author?: { name?: string } | null
      attachments?: CloudAttachmentItem[] | null
      bots?: CloudBot[] | null
    }>('POST', `/tasks/${encodeURIComponent(taskOrDocId)}/comments`, {
      // `bots`: Cloud hands the task to the Bots it mentions, and says which
      body: { body, ...(attachmentIds.length > 0 ? { attachmentIds } : {}), bots: true },
    })
    return {
      id: row.id,
      body: row.body,
      authorName: row.author?.name ?? '',
      via: row.via ?? 'app',
      createdAt: Date.parse(row.createdAt) || Date.now(),
      attachments: Array.isArray(row.attachments) ? row.attachments : [],
      ...(Array.isArray(row.bots) ? { handedTo: row.bots } : {}),
    }
  }

  /** The person's own Bots a comment can mention; a Cloud from before this has none to say. */
  async listMyBots(): Promise<CloudBot[]> {
    const rows = await this.requestDirectJson<CloudBot[]>('GET', '/bots').catch(() => [])
    return Array.isArray(rows) ? rows : []
  }

  async deleteComment(taskOrDocId: string, commentId: string): Promise<void> {
    await this.requestDirectJson<void>(
      'DELETE',
      `/tasks/${encodeURIComponent(taskOrDocId)}/comments/${encodeURIComponent(commentId)}`,
    )
  }

  async listAttachments(taskId: string): Promise<CloudAttachmentItem[]> {
    const payload = await this.requestDirectJson<unknown>(
      'GET',
      `/tasks/${encodeURIComponent(taskId)}/attachments`,
    )
    return extractArrayPayload<CloudAttachmentItem>(payload, 'attachments')
  }

  async uploadAttachment(
    taskId: string,
    file: File,
    opts: { draft?: boolean } = {},
  ): Promise<CloudAttachmentItem> {
    const form = new FormData()
    form.append('file', file, file.name)
    if (opts.draft) form.append('draft', '1')
    const url = `${this.baseUrl}/api/tasks/${encodeURIComponent(taskId)}/attachments`
    const headers: Record<string, string> = { Accept: 'application/json' }
    if (this.token) {
      headers.Authorization = `Bearer ${this.token}`
    }
    const response = await this.fetchImpl(url, {
      method: 'POST',
      headers,
      body: form,
    })
    const text = await response.text()
    // A proxy may answer a too-large upload (413) with a page, not JSON
    let parsed: unknown = null
    try {
      parsed = text ? JSON.parse(text) : null
    } catch {
      parsed = null
    }
    if (!response.ok || !parsed) {
      const errObj = parsed && typeof parsed === 'object' ? (parsed as { error?: unknown; message?: unknown }) : null
      const msg =
        typeof errObj?.message === 'string'
          ? errObj.message
          : typeof errObj?.error === 'string'
            ? errObj.error
            : response.statusText || `HTTP ${response.status}`
      throw new CloudApiError(msg, { status: response.ok ? 502 : response.status })
    }
    return parsed as CloudAttachmentItem
  }

  async deleteAttachment(taskId: string, attachmentId: string): Promise<void> {
    await this.requestDirectJson<void>(
      'DELETE',
      `/tasks/${encodeURIComponent(taskId)}/attachments/${encodeURIComponent(attachmentId)}`,
    )
  }

  async fetchAttachmentBlobUrl(urlPath: string): Promise<string> {
    const fullUrl = urlPath.startsWith('http')
      ? urlPath
      : `${this.baseUrl}${urlPath.startsWith('/') ? '' : '/'}${urlPath}`
    const headers: Record<string, string> = {}
    if (this.token) {
      headers.Authorization = `Bearer ${this.token}`
    }
    const response = await this.fetchImpl(fullUrl, { method: 'GET', headers })
    if (!response.ok) {
      throw new CloudApiError(`Failed to fetch attachment (${response.status})`, {
        status: response.status,
      })
    }
    const blob = await response.blob()
    return URL.createObjectURL(blob)
  }

  async listFollowers(taskId: string): Promise<CloudFollowersResult> {
    const res = await this.requestDirectJson<{
      following?: boolean
      followers?: CloudFollowerItem[]
    }>('GET', `/tasks/${encodeURIComponent(taskId)}/followers`)
    return {
      following: Boolean(res?.following),
      followers: Array.isArray(res?.followers) ? res.followers : [],
    }
  }

  async setFollowing(taskId: string, following: boolean): Promise<CloudFollowersResult> {
    const res = await this.requestDirectJson<{
      following?: boolean
      followers?: CloudFollowerItem[]
    }>('PUT', `/tasks/${encodeURIComponent(taskId)}/followers`, {
      body: { following },
    })
    return {
      following: Boolean(res?.following),
      followers: Array.isArray(res?.followers) ? res.followers : [],
    }
  }

  async setTaskPublic(taskOrDocId: string, isPublic: boolean): Promise<CloudPublicShareResult> {
    const rec = await this.requestDirectJson<{ publicToken?: string | null }>(
      'PUT',
      `/tasks/${encodeURIComponent(taskOrDocId)}/public`,
      { body: { public: isPublic } },
    )
    const publicToken = rec?.publicToken ?? null
    return {
      publicToken,
      shareUrl: publicToken ? `${this.baseUrl}/s/${encodeURIComponent(publicToken)}` : null,
    }
  }

  async setCanvasPublic(canvasId: string, isPublic: boolean): Promise<CloudPublicShareResult> {
    const rec = await this.requestDirectJson<{ publicToken?: string | null }>(
      'PUT',
      `/canvases/${encodeURIComponent(canvasId)}/public`,
      { body: { public: isPublic } },
    )
    const publicToken = rec?.publicToken ?? null
    return {
      publicToken,
      shareUrl: publicToken ? `${this.baseUrl}/s/c/${encodeURIComponent(publicToken)}` : null,
    }
  }

  private toSharedPage(page: Partial<CloudSharedPage>): CloudSharedPage {
    const publicToken = page.publicToken ?? ''
    return {
      publicToken,
      title: page.title ?? '',
      url: `${this.baseUrl}/s/p/${encodeURIComponent(publicToken)}`,
      expiresAt: page.expiresAt ?? null,
      updatedAt: page.updatedAt ?? '',
    }
  }

  async fetchSharedPage(draftId: string): Promise<CloudSharedPage | null> {
    const rec = await this.requestDirectJson<{ page?: Partial<CloudSharedPage> | null }>(
      'GET',
      `/shared-pages/${encodeURIComponent(draftId)}`,
    )
    return rec?.page ? this.toSharedPage(rec.page) : null
  }

  async sharePage(draftId: string, input: CloudSharePageInput): Promise<CloudSharedPage> {
    const rec = await this.requestDirectJson<{ page: Partial<CloudSharedPage> }>(
      'PUT',
      `/shared-pages/${encodeURIComponent(draftId)}`,
      // A page with its images inlined can be several MB
      { body: input, timeoutMs: 120_000 },
    )
    return this.toSharedPage(rec.page)
  }

  async unsharePage(draftId: string): Promise<void> {
    await this.requestDirectJson('DELETE', `/shared-pages/${encodeURIComponent(draftId)}`)
  }

  async fetchCanvases(docId?: string): Promise<CloudCanvasSummary[]> {
    try {
      const payload = await this.requestJson<unknown>('GET', '/canvases', {
        query: { docId },
      })
      return extractArrayPayload<CloudCanvasSummary>(payload, 'canvases')
    } catch (err) {
      if (err instanceof CloudApiError && err.status === 404) {
        return []
      }
      throw err
    }
  }

  async fetchCanvas(canvasId: string): Promise<CloudFullCanvas> {
    const payload = await this.requestDirectJson<Record<string, unknown>>(
      'GET',
      `/canvases/${encodeURIComponent(canvasId)}`,
    )
    const raw =
      payload && typeof payload.canvas === 'object' && payload.canvas !== null
        ? (payload.canvas as Record<string, unknown>)
        : payload
    const rawBoards = Array.isArray(raw?.boards)
      ? raw.boards
      : Array.isArray(raw?.artboards)
        ? raw.artboards
        : []
    const boards: CloudCanvasBoard[] = rawBoards
      .filter((b): b is Record<string, unknown> => Boolean(b && typeof b === 'object'))
      .map((b, idx) => ({
        name: typeof b.name === 'string' && b.name ? b.name : `board-${idx + 1}.html`,
        title: typeof b.title === 'string' ? b.title : null,
        x: typeof b.x === 'number' ? b.x : undefined,
        y: typeof b.y === 'number' ? b.y : undefined,
        w: typeof b.w === 'number' ? b.w : typeof b.width === 'number' ? b.width : undefined,
        h: typeof b.h === 'number' ? b.h : typeof b.height === 'number' ? b.height : undefined,
        url: typeof b.url === 'string' ? b.url : null,
        html: typeof b.html === 'string' ? b.html : null,
      }))
    return {
      id: typeof raw?.id === 'string' ? raw.id : canvasId,
      taskId: typeof raw?.taskId === 'string' ? raw.taskId : null,
      title: typeof raw?.title === 'string' && raw.title ? raw.title : 'Wireframe Canvas',
      version: typeof raw?.version === 'number' ? raw.version : undefined,
      publicToken: typeof raw?.publicToken === 'string' ? raw.publicToken : null,
      boards,
    }
  }

  async promoteLocalTask(params: PromoteLocalTaskParams): Promise<PromoteLocalTaskResult> {
    if (!isOdkRef(params.localRef)) {
      throw new CloudApiError(
        `Invalid local task ref "${params.localRef}": expected ODK-<number>`,
        { status: 400, code: 'INVALID_LOCAL_REF' },
      )
    }

    const result = await this.requestJson<Partial<PromoteLocalTaskResult>>(
      'POST',
      '/tasks/promote',
      {
        body: {
          localRef: params.localRef,
          title: params.title,
          targetListId: params.targetListId,
          ...(params.description !== undefined ? { description: params.description } : {}),
        },
      },
    )

    if (
      !result ||
      typeof result.cloudRef !== 'string' ||
      typeof result.taskId !== 'string' ||
      typeof result.listId !== 'string'
    ) {
      throw new CloudApiError('Malformed promoteLocalTask response from Cloud server', {
        status: 502,
        code: 'INVALID_RESPONSE',
      })
    }

    return {
      cloudRef: result.cloudRef,
      taskId: result.taskId,
      listId: result.listId,
    }
  }

  async checkHealth(): Promise<CloudHealthResult> {
    const startedAt = Date.now()
    const url = this.buildUrl('/health')

    try {
      const response = await this.fetchImpl(url, {
        method: 'GET',
        headers: this.buildHeaders(false),
      })
      const latencyMs = Math.max(0, Date.now() - startedAt)

      if (!response.ok) {
        return { ok: false, latencyMs }
      }

      let serverVersion: string | undefined
      try {
        const data = (await response.json()) as Record<string, unknown> | null
        if (data && typeof data.version === 'string') {
          serverVersion = data.version
        } else if (data && typeof data.serverVersion === 'string') {
          serverVersion = data.serverVersion
        }
      } catch {
        // Health endpoint may return empty body
      }

      return serverVersion !== undefined
        ? { ok: true, latencyMs, serverVersion }
        : { ok: true, latencyMs }
    } catch {
      return {
        ok: false,
        latencyMs: Math.max(0, Date.now() - startedAt),
      }
    }
  }
}

export function createCloudClient(config: CloudClientConfig = {}): CloudClient {
  return new CloudClient(config)
}

export interface CloudWorkspaceController {
  getSnapshot(): CloudWorkspaceSnapshot
  subscribe(listener: () => void): () => void
  connect(config: CloudClientConfig, kept?: readonly CloudCacheEntry[] | null): Promise<void>
  disconnect(): void
  refresh(options?: { silent?: boolean }): Promise<void>
  getHandOffAccess(minValidityMs?: number): Promise<CloudHandOffAccess | null>
  fetchTasksForList(listId: string): Promise<CloudTaskItem[]>
  fetchCanvas(canvasId: string): Promise<CloudFullCanvas>
  pollActivities(since?: string): Promise<string | null>
  promoteLocalTask(params: PromoteLocalTaskParams): Promise<PromoteLocalTaskResult>
  createTask(input: CloudCreateTaskInput): Promise<CloudTaskItem>
  updateTask(taskId: string, patch: CloudUpdateTaskInput): Promise<CloudTaskItem>
  deleteTask(taskId: string, teamId?: string | null): Promise<void>
  fetchFullDoc(docId: string): Promise<CloudFullDoc>
  resolveCloudRef(ref: string): Promise<ResolvedCloudRef | null>
  createDoc(input: { title: string; content: string; tags?: string[]; teamId?: string | null }): Promise<CloudFullDoc>
  updateDoc(docId: string, patch: { title?: string; content?: string; tags?: string[]; teamId?: string | null }): Promise<CloudFullDoc>
  deleteDoc(docId: string, teamId?: string | null): Promise<void>
  listComments(taskOrDocId: string): Promise<CloudCommentItem[]>
  addComment(taskOrDocId: string, body: string, attachmentIds?: string[]): Promise<CloudCommentItem>
  listMyBots(): Promise<CloudBot[]>
  deleteComment(taskOrDocId: string, commentId: string): Promise<void>
  listAttachments(taskId: string): Promise<CloudAttachmentItem[]>
  /** `draft`: for a comment being written; posted by naming its id in addComment */
  uploadAttachment(taskId: string, file: File, opts?: { draft?: boolean }): Promise<CloudAttachmentItem>
  deleteAttachment(taskId: string, attachmentId: string): Promise<void>
  fetchAttachmentBlobUrl(urlPath: string): Promise<string>
  listFollowers(taskId: string): Promise<CloudFollowersResult>
  setFollowing(taskId: string, following: boolean): Promise<CloudFollowersResult>
  setTaskPublic(taskOrDocId: string, isPublic: boolean): Promise<CloudPublicShareResult>
  setCanvasPublic(canvasId: string, isPublic: boolean): Promise<CloudPublicShareResult>
  /** The public copy of a draft kept on this Hub, or null when it isn't shared. */
  fetchSharedPage(draftId: string): Promise<CloudSharedPage | null>
  sharePage(draftId: string, input: CloudSharePageInput): Promise<CloudSharedPage>
  unsharePage(draftId: string): Promise<void>
  uploadOrgLogo(orgIdOrSlug: string, blob: Blob, contentType: string): Promise<string>
  deleteOrgLogo(orgIdOrSlug: string): Promise<void>
  uploadTeamLogo(teamId: string, blob: Blob, contentType: string): Promise<string>
  deleteTeamLogo(teamId: string): Promise<void>
}

function buildLoggedOutSnapshot(
  baseUrl: string,
  fallbackToMock: boolean,
): CloudWorkspaceSnapshot {
  const normalizedBaseUrl = normalizeCloudBaseUrl(baseUrl)
  if (fallbackToMock) {
    return {
      status: 'logged-out',
      isPreview: true,
      baseUrl: normalizedBaseUrl,
      isSelfHosted: normalizedBaseUrl !== DEFAULT_CLOUD_BASE_URL,
      me: null,
      lists: MOCK_CLOUD_TASK_LISTS.map((l) => ({ ...l })),
      tasks: MOCK_CLOUD_TASKS.map((t) => ({ ...t })),
      docs: MOCK_CLOUD_DOCS.map((d) => ({ ...d })),
      canvases: MOCK_CLOUD_CANVASES.map((c) => ({ ...c })),
      membersByTeamId: {},
      error: null,
      lastSyncedAt: null,
    }
  }

  return {
    status: 'logged-out',
    isPreview: false,
    baseUrl: normalizedBaseUrl,
    isSelfHosted: normalizedBaseUrl !== DEFAULT_CLOUD_BASE_URL,
    me: null,
    lists: getLocalPersonalLists(),
    tasks: [],
    docs: [],
    canvases: [],
    membersByTeamId: {},
    error: null,
    lastSyncedAt: null,
  }
}

export function createCloudWorkspaceController(
  options: UseCloudWorkspaceOptions = {},
): CloudWorkspaceController {
  const fallbackToMock = Boolean(options.fallbackToMock)
  const storage = options.storage
  const fetchImpl = options.fetchImpl

  const initialPersisted = options.initialConfig ?? loadCloudConfig(storage) ?? undefined
  let activeConfig: PersistedCloudConfig = {
    baseUrl: normalizeCloudBaseUrl(initialPersisted?.baseUrl),
    ...(initialPersisted?.token ? { token: initialPersisted.token } : {}),
    ...(initialPersisted?.refreshToken ? { refreshToken: initialPersisted.refreshToken } : {}),
    ...(typeof initialPersisted?.expiresAt === 'number'
      ? { expiresAt: initialPersisted.expiresAt }
      : {}),
  }

  let refreshInFlight: Promise<void> | null = null

  // The lists whose tasks are held, each with the tag Cloud gave them ('' when it gave none):
  // a refresh names the tag and Cloud answers "the same" for a list that didn't change.
  // `keptKeys`: what is kept on the Hub, to drop a list's copy when the list is gone.
  const heldLists = new Map<string, string>()
  const keptKeys = new Set<string>()
  let keptListsBody = ''
  const forgetHeld = () => {
    heldLists.clear()
    keptKeys.clear()
    keptListsBody = ''
  }

  // One refresh at a time: Cloud rotates refresh tokens, so two at once would spend the
  // same one twice.
  async function ensureFreshToken(minValidityMs = 60_000): Promise<void> {
    if (!activeConfig.refreshToken) return
    const needsRefresh =
      !activeConfig.token ||
      (typeof activeConfig.expiresAt === 'number' &&
        activeConfig.expiresAt - Date.now() < minValidityMs)
    if (!needsRefresh) return
    if (!refreshInFlight) {
      refreshInFlight = (async () => {
        try {
          const refreshed = await refreshCloudAccessToken({
            baseUrl: activeConfig.baseUrl,
            refreshToken: activeConfig.refreshToken as string,
            fetchImpl: fetchImpl as unknown as typeof fetch | undefined,
          })
          activeConfig = saveCloudConfig(
            {
              baseUrl: activeConfig.baseUrl,
              token: refreshed.accessToken,
              refreshToken: refreshed.refreshToken ?? activeConfig.refreshToken,
              expiresAt: refreshed.expiresAt,
            },
            storage,
          )
        } catch {
          // Fall through and let the API call report 401 if token is truly expired
        } finally {
          refreshInFlight = null
        }
      })()
    }
    await refreshInFlight
  }

  /**
   * The Cloud address and a current access token, for the Hub to save one AI draft to
   * Cloud as this person (OFF-191). The token is refreshed first when it would expire
   * within `minValidityMs`, so it outlasts the Hub's retries; a refresh that can't reach
   * Cloud is not waited on for more than a few seconds (then a token still good for a
   * couple of minutes is handed over as it is). Null when signed out or expired.
   */
  async function getHandOffAccess(
    minValidityMs = 10 * 60_000,
  ): Promise<CloudHandOffAccess | null> {
    let timer: ReturnType<typeof setTimeout> | null = null
    await Promise.race([
      ensureFreshToken(minValidityMs),
      new Promise<void>((resolve) => {
        timer = setTimeout(resolve, 6_000)
      }),
    ])
    if (timer !== null) clearTimeout(timer)
    if (!activeConfig.token) return null
    if (
      typeof activeConfig.expiresAt === 'number' &&
      activeConfig.expiresAt - Date.now() < 2 * 60_000
    ) {
      return null
    }
    return { baseUrl: activeConfig.baseUrl, token: activeConfig.token }
  }

  let snapshot: CloudWorkspaceSnapshot = buildLoggedOutSnapshot(
    activeConfig.baseUrl,
    fallbackToMock,
  )
  const listeners = new Set<() => void>()
  let requestEpoch = 0

  function setSnapshot(next: CloudWorkspaceSnapshot): void {
    const prev = snapshot
    const shared: CloudWorkspaceSnapshot = {
      ...next,
      lists: replaceEqualDeep(prev.lists, next.lists),
      tasks: replaceEqualDeep(prev.tasks, next.tasks),
      docs: replaceEqualDeep(prev.docs, next.docs),
      canvases: replaceEqualDeep(prev.canvases, next.canvases),
    }
    const prevTasks = prev.tasks
    snapshot = shared
    if (shared.status === 'connected' && shared.tasks !== prevTasks && shared.lists.length > 0) {
      for (const list of shared.lists) {
        const listTasks = shared.tasks.filter((t) => isInCloudList(t, list))
        const qKey = odkQueryKeys.cloudListTasks(shared.baseUrl, list.id)
        if (listTasks.length > 0 || odkQueryClient.getQueryData(qKey) !== undefined) {
          setSharedQueryData(qKey, listTasks, [])
        }
      }
    }
    for (const listener of listeners) {
      listener()
    }
  }

  function createActiveClient(): CloudClient {
    return new CloudClient({
      baseUrl: activeConfig.baseUrl,
      token: activeConfig.token,
      fetchImpl,
    })
  }

  /**
   * Keeps on the Hub what was just read: the lists, and each list Cloud sent anew, as they
   * now are here. Lists that are gone are dropped. Nothing is written when nothing changed.
   */
  function keepOnHub(
    baseUrl: string,
    me: CloudUserProfile | null,
    lists: readonly CloudTaskList[],
    reread: readonly CloudTaskList[],
  ): void {
    const writer = cloudCacheWriter()
    if (!writer) return
    const entries: CloudCacheEntry[] = []
    // Without their numbers, which change with every task and are counted from the tasks
    const listsBody = cloudCacheListsBody(
      baseUrl,
      me,
      lists.map((list) => ({ ...list, openCount: 0 })),
    )
    if (listsBody !== keptListsBody) {
      entries.push({ key: CLOUD_CACHE_LISTS_KEY, etag: '', body: listsBody })
      keptListsBody = listsBody
    }
    for (const list of reread) {
      const key = cloudCacheTasksKey(list.id)
      keptKeys.add(key)
      entries.push({
        key,
        etag: heldLists.get(list.id) ?? '',
        body: JSON.stringify(snapshot.tasks.filter((task) => isInCloudList(task, list))),
      })
    }
    const live = new Set(lists.map((list) => cloudCacheTasksKey(list.id)))
    const remove = [...keptKeys].filter((key) => !live.has(key))
    for (const key of remove) keptKeys.delete(key)
    if (entries.length > 0 || remove.length > 0) writer.put(entries, remove)
  }

  /** Shows what the Hub kept of the last read, when nothing is showing yet. */
  function showKept(kept: readonly CloudCacheEntry[] | null | undefined): boolean {
    if (!activeConfig.token || snapshot.status === 'connected' || snapshot.tasks.length > 0) {
      return false
    }
    const contents = readCloudCache(kept, normalizeCloudBaseUrl(activeConfig.baseUrl))
    if (!contents) return false
    forgetHeld()
    for (const id of contents.listIds) {
      heldLists.set(id, contents.etags.get(id) ?? '')
      keptKeys.add(cloudCacheTasksKey(id))
    }
    keptListsBody = kept?.find((entry) => entry.key === CLOUD_CACHE_LISTS_KEY)?.body ?? ''
    const tasks = orderTasksByList(contents.tasks, contents.lists)
    setSnapshot({
      ...buildLoggedOutSnapshot(activeConfig.baseUrl, false),
      status: 'connected',
      isPreview: false,
      me: contents.me,
      lists: contents.lists.map((list) =>
        contents.listIds.has(list.id)
          ? {
              ...list,
              openCount: tasks.filter((t) => !isTaskEnded(t.status) && isInCloudList(t, list))
                .length,
            }
          : list,
      ),
      tasks,
    })
    return true
  }

  async function refresh(refreshOptions: { silent?: boolean } = {}): Promise<void> {
    const epoch = ++requestEpoch

    await ensureFreshToken()
    if (!activeConfig.token) {
      setSnapshot(buildLoggedOutSnapshot(activeConfig.baseUrl, fallbackToMock))
      return
    }

    const client = createActiveClient()
    if (!refreshOptions.silent) {
      setSnapshot({
        ...snapshot,
        status: 'loading',
        baseUrl: client.baseUrl,
        isSelfHosted: client.isSelfHosted,
        error: null,
      })
    }

    try {
      const [me, rawLists] = await Promise.all([
        client.fetchMe().catch(() => null),
        client.fetchTeamsAndLists(),
      ])

      const lists = rawLists.map((list) =>
        list.kind === 'personal' && me?.personalKey
          ? { ...list, key: me.personalKey.toUpperCase() }
          : { ...list },
      )
      if (epoch !== requestEpoch) return

      const teamLists = lists.filter((l) => l.kind === 'team')
      const personalKey = me?.personalKey?.toUpperCase() || 'ME'
      const personalListObj: CloudTaskList = lists.find((l) => l.kind === 'personal') ?? {
        id: 'personal',
        key: personalKey,
        name: 'Personal',
        orgSlug: '',
        kind: 'personal',
        openCount: 0,
      }
      // A list whose tasks aren't here yet shows the number Cloud gave with the lists
      const computeEnrichedLists = (currentTasks: CloudTaskItem[]) =>
        lists.map((list) => {
          if (!heldLists.has(list.id)) return list
          const openCount = currentTasks.filter(
            (t) => !isTaskEnded(t.status) && isInCloudList(t, list),
          ).length
          return { ...list, openCount }
        })

      // Someone else signed in: nothing held is theirs
      const otherPerson = Boolean(snapshot.me?.id && me?.id && snapshot.me.id !== me.id)
      if (otherPerson) forgetHeld()
      // A list the person is no longer in takes its tasks with it
      const teamIds = new Set(teamLists.map((team) => team.id))
      for (const id of [...heldLists.keys()]) {
        if (id !== personalListObj.id && !teamIds.has(id)) heldLists.delete(id)
      }

      // The lists Cloud sent anew this time (the others it said were the same), by list id
      const reread = new Map<string, { list: CloudTaskList; tasks: CloudTaskItem[]; etag: string }>()
      let published = false
      // What is showing, with the lists read anew swapped in. The others are taken as they
      // are now, not as they were when this refresh began: a change made meanwhile stays,
      // and a slower list is never wiped while its answer is on the way.
      const tasksNow = (): CloudTaskItem[] => {
        const anew = [...reread.values()]
        const kept = (otherPerson && !published ? [] : snapshot.tasks).filter(
          (task) =>
            !(task.teamId && !teamIds.has(task.teamId)) &&
            !anew.some(({ list }) => isInCloudList(task, list)),
        )
        return orderTasksByList([...kept, ...anew.flatMap(({ tasks }) => tasks)], lists)
      }

      // Stage 0: immediately surface `me` + Space/list bar before tasks finish
      setSnapshot({
        ...snapshot,
        status: snapshot.tasks.length > 0 ? 'connected' : snapshot.status,
        isPreview: false,
        baseUrl: client.baseUrl,
        isSelfHosted: client.isSelfHosted,
        me,
        lists: computeEnrichedLists(otherPerson ? [] : snapshot.tasks),
        error: null,
      })

      // Stage 1 (Fast First Paint): fetch tasks per list in parallel and
      // replace ONLY that list's slice as each response arrives — never
      // clearing other lists that are still loading or already cached.
      // With tasks already showing, the lists are swapped in together once all have answered:
      // one change on screen, not one per list. Either way a list keeps its place among the
      // others, whichever answered first.
      const hadTasks = snapshot.tasks.length > 0 && !otherPerson
      const publishTasks = () => {
        if (epoch !== requestEpoch) return
        // A list's tag is taken with its tasks, never before: a tag held for tasks that
        // didn't make it to the screen would have Cloud say "the same" about them for good
        for (const [id, { etag }] of reread) heldLists.set(id, etag)
        const currentTasks = tasksNow()
        published = true
        setSnapshot({
          ...snapshot,
          status: 'connected',
          isPreview: false,
          baseUrl: client.baseUrl,
          isSelfHosted: client.isSelfHosted,
          me,
          lists: computeEnrichedLists(currentTasks),
          tasks: currentTasks,
          error: null,
          lastSyncedAt: Date.now(),
        })
      }
      const readList = async (list: CloudTaskList, teamId?: string) => {
        const answer = await client.fetchTasksIfChanged(teamId, heldLists.get(list.id) || null)
        if (epoch !== requestEpoch || !answer) return
        reread.set(list.id, {
          list,
          etag: answer.etag ?? '',
          tasks: answer.tasks.map((task) => ({
            ...task,
            listKey: task.listKey || list.key,
            teamId: list.kind === 'personal' ? (task.teamId ?? null) : (task.teamId ?? list.id),
          })),
        })
        if (!hadTasks) publishTasks()
      }

      const readTeamWithRetry = async (team: CloudTaskList) => {
        try {
          await readList(team, team.id)
        } catch {
          await new Promise((r) => setTimeout(r, 400))
          await readList(team, team.id)
        }
      }

      await Promise.all([
        readList(personalListObj).catch(() => {}),
        ...teamLists.map((team) => readTeamWithRetry(team).catch(() => {})),
      ])

      if (epoch !== requestEpoch) return
      publishTasks()
      keepOnHub(client.baseUrl, me, lists, [...reread.values()].map(({ list }) => list))

      // Stage 2 (Background Secondary Hydrate): fetch docs, canvases, and team
      // members after tasks are already visible on screen.
      const [personalDocs, canvases, ...teamMeta] = await Promise.all([
        client.fetchDocs().catch(() => [] as CloudDocSummary[]),
        client.fetchCanvases().catch(() => [] as CloudCanvasSummary[]),
        ...teamLists.map(async (team) => {
          const [tDocs, tMembers] = await Promise.all([
            client.fetchDocs(team.id).catch(() => [] as CloudDocSummary[]),
            client.fetchTeamMembers(team.id).catch(() => [] as CloudTeamMember[]),
          ])
          return { team, tDocs, tMembers }
        }),
      ])

      if (epoch !== requestEpoch) return

      const docMap = new Map<string, CloudDocSummary>()
      for (const doc of personalDocs) {
        docMap.set(doc.id, {
          ...doc,
          listKey: doc.listKey || personalKey,
          teamId: doc.teamId ?? null,
        })
      }
      const membersByTeamId: Record<string, CloudTeamMember[]> = {}
      for (const { team, tDocs, tMembers } of teamMeta) {
        for (const doc of tDocs) {
          docMap.set(doc.id, {
            ...doc,
            listKey: doc.listKey || team.key,
            teamId: doc.teamId ?? team.id,
          })
        }
        membersByTeamId[team.id] = tMembers
      }
      const docs = Array.from(docMap.values())

      setSnapshot({
        ...snapshot,
        status: 'connected',
        isPreview: false,
        baseUrl: client.baseUrl,
        isSelfHosted: client.isSelfHosted,
        me,
        // Tasks and lists were published above; what the person changed since stays
        docs,
        canvases,
        membersByTeamId,
        error: null,
        lastSyncedAt: Date.now(),
      })
    } catch (err) {
      if (epoch !== requestEpoch) return

      const apiErr =
        err instanceof CloudApiError
          ? err
          : new CloudApiError(err instanceof Error ? err.message : 'Unknown error', {
              isNetworkError: true,
              cause: err,
            })

      // Out of reach, or down for the moment (a deploy): `offline`, which retries by itself.
      // Anything else (e.g. a rejected sign-in) is an `error` for the person to sort out.
      const unreachable =
        apiErr.isNetworkError || apiErr.status >= 500 || apiErr.status === 429
      const nextStatus: CloudWorkspaceStatus = unreachable ? 'offline' : 'error'

      if (fallbackToMock && apiErr.isNetworkError) {
        setSnapshot({
          status: nextStatus,
          isPreview: true,
          baseUrl: client.baseUrl,
          isSelfHosted: client.isSelfHosted,
          me: null,
          lists: MOCK_CLOUD_TASK_LISTS.map((l) => ({ ...l })),
          tasks: MOCK_CLOUD_TASKS.map((t) => ({ ...t })),
          docs: MOCK_CLOUD_DOCS.map((d) => ({ ...d })),
          canvases: MOCK_CLOUD_CANVASES.map((c) => ({ ...c })),
          membersByTeamId: {},
          error: apiErr.message,
          lastSyncedAt: snapshot.lastSyncedAt,
        })
        return
      }

      setSnapshot({
        ...snapshot,
        status: nextStatus,
        isPreview: false,
        baseUrl: client.baseUrl,
        isSelfHosted: client.isSelfHosted,
        lists: snapshot.lists.length > 0 ? snapshot.lists : getLocalPersonalLists(),
        error: apiErr.message,
      })
    }
  }

  async function fetchTasksForList(listId: string): Promise<CloudTaskItem[]> {
    await ensureFreshToken()
    if (!activeConfig.token) {
      throw new CloudApiError('Cloud session unavailable', {
        status: 401,
        code: 'UNAUTHENTICATED',
      })
    }
    const client = createActiveClient()
    const targetList = snapshot.lists.find((l) => l.id === listId)
    if (!targetList) {
      throw new CloudApiError('This list is no longer there', {
        status: 404,
        code: 'NOT_FOUND',
      })
    }
    const isPersonal = targetList.kind === 'personal'
    const answer = await client.fetchTasksIfChanged(
      isPersonal ? undefined : targetList.id,
      heldLists.get(targetList.id) || null,
    )
    // The same as what is held: nothing to change
    if (!answer) return snapshot.tasks.filter((task) => isInCloudList(task, targetList))
    heldLists.set(targetList.id, answer.etag ?? '')
    const rawTasks = answer.tasks
    const normalized: CloudTaskItem[] = rawTasks.map((task) => ({
      ...task,
      listKey: task.listKey || targetList.key,
      teamId: isPersonal ? (task.teamId ?? null) : (task.teamId ?? targetList.id),
    }))

    // Merge ONLY this list's slice into snapshot.tasks so other lists stay cached untouched
    const nextTasks = orderTasksByList(
      [
        ...snapshot.tasks.filter((existing) => !isInCloudList(existing, targetList)),
        ...normalized,
      ],
      snapshot.lists,
    )
    const nextLists = snapshot.lists.map((list) => {
      if (list.id !== targetList.id) return list
      return {
        ...list,
        openCount: normalized.filter((t) => !isTaskEnded(t.status)).length,
      }
    })
    setSnapshot({
      ...snapshot,
      lists: nextLists,
      tasks: nextTasks,
      lastSyncedAt: Date.now(),
    })
    keepOnHub(client.baseUrl, snapshot.me, snapshot.lists, [targetList])
    return normalized
  }

  async function fetchCanvas(canvasId: string): Promise<CloudFullCanvas> {
    await ensureFreshToken()
    return createActiveClient().fetchCanvas(canvasId)
  }

  async function pollActivities(since?: string): Promise<string | null> {
    await ensureFreshToken()
    if (!activeConfig.token) return null
    const client = createActiveClient()
    const activities = await client.fetchActivities(since).catch(() => [])
    if (activities.length === 0) return null
    const newest = activities
      .map((a) => a.createdAt)
      .sort()
      .at(-1)
    await refresh({ silent: true })
    return newest ?? new Date().toISOString()
  }

  async function connect(
    config: CloudClientConfig,
    kept?: readonly CloudCacheEntry[] | null,
  ): Promise<void> {
    activeConfig = saveCloudConfig(config, storage)
    // With the kept lists showing, Cloud is asked quietly: nothing goes back to "loading"
    await refresh(showKept(kept) ? { silent: true } : {})
  }

  function disconnect(): void {
    requestEpoch += 1
    clearCloudConfig(storage)
    activeConfig = { baseUrl: activeConfig.baseUrl }
    forgetHeld()
    cloudCacheWriter()?.clear()
    setSnapshot(buildLoggedOutSnapshot(activeConfig.baseUrl, fallbackToMock))
  }

  async function promoteLocalTask(
    params: PromoteLocalTaskParams,
  ): Promise<PromoteLocalTaskResult> {
    await ensureFreshToken()
    if (!activeConfig.token) {
      throw new CloudApiError('Cannot promote local task while logged out of Cloud', {
        status: 401,
        code: 'UNAUTHENTICATED',
      })
    }
    const client = createActiveClient()
    return client.promoteLocalTask(params)
  }

  async function createTask(input: CloudCreateTaskInput): Promise<CloudTaskItem> {
    await ensureFreshToken()
    if (!activeConfig.token) {
      throw new CloudApiError('Cannot create Cloud task while logged out', {
        status: 401,
        code: 'UNAUTHENTICATED',
      })
    }
    const answer = await createActiveClient().createTask(input)
    const created = { ...answer, teamId: answer.teamId ?? input.teamId ?? null }
    setSnapshot({
      ...snapshot,
      tasks: [created, ...snapshot.tasks.filter((t) => t.id !== created.id)],
      lastSyncedAt: Date.now(),
    })
    void refresh({ silent: true })
    return created
  }

  async function updateTask(
    taskId: string,
    patch: CloudUpdateTaskInput,
  ): Promise<CloudTaskItem> {
    const prevTasks = snapshot.tasks
    const existing = prevTasks.find((t) => t.id === taskId)
    if (existing) {
      let optimisticAssigneeName = existing.assigneeName
      if (patch.assigneeId !== undefined) {
        if (patch.assigneeId === null) {
          optimisticAssigneeName = null
        } else {
          const teamMembers = existing.teamId
            ? (snapshot.membersByTeamId[existing.teamId] ?? [])
            : []
          const matchedMember = teamMembers.find(
            (m) => (m.userId || m.id) === patch.assigneeId,
          )
          if (matchedMember) {
            optimisticAssigneeName = matchedMember.name
          } else if (snapshot.me && snapshot.me.id === patch.assigneeId) {
            optimisticAssigneeName = snapshot.me.name
          }
        }
      }
      let optimisticTeamId = existing.teamId
      let optimisticListKey = existing.listKey
      if (patch.moveTo !== undefined) {
        optimisticTeamId = patch.moveTo
        const targetList = patch.moveTo
          ? snapshot.lists.find((l) => l.id === patch.moveTo)
          : snapshot.lists.find((l) => l.kind === 'personal')
        if (targetList?.key) {
          optimisticListKey = targetList.key
        }
      }
      const optimistic: CloudTaskItem = {
        ...existing,
        ...(patch.title !== undefined ? { title: patch.title } : {}),
        ...(patch.description !== undefined ? { description: patch.description } : {}),
        ...(patch.status !== undefined ? { status: patch.status } : {}),
        ...(patch.assigneeId !== undefined
          ? { assigneeId: patch.assigneeId, assigneeName: optimisticAssigneeName }
          : {}),
        ...(patch.moveTo !== undefined
          ? { teamId: optimisticTeamId, listKey: optimisticListKey }
          : {}),
        ...(patch.tags !== undefined ? { tags: patch.tags } : {}),
        ...(patch.startDate !== undefined ? { startDate: patch.startDate } : {}),
        ...(patch.dueDate !== undefined ? { dueDate: patch.dueDate } : {}),
        ...(patch.dueHasTime !== undefined ? { dueHasTime: patch.dueHasTime } : {}),
        ...(patch.recurrence !== undefined ? { recurrence: patch.recurrence } : {}),
        updatedAt: new Date().toISOString(),
      }
      setSnapshot({
        ...snapshot,
        tasks: prevTasks.map((t) => (t.id === taskId ? optimistic : t)),
      })
    }
    try {
      await ensureFreshToken()
      if (!activeConfig.token) {
        throw new CloudApiError('Cannot update Cloud task while logged out', {
          status: 401,
          code: 'UNAUTHENTICATED',
        })
      }
      const updated = await createActiveClient().updateTask(taskId, patch)
      setSnapshot({
        ...snapshot,
        tasks: snapshot.tasks.map((t) =>
          t.id === taskId
            ? {
                ...t,
                ...updated,
                listKey: updated.listKey || t.listKey,
                teamId:
                  patch.moveTo !== undefined
                    ? (updated.teamId ?? patch.moveTo)
                    : (updated.teamId ?? t.teamId),
              }
            : t,
        ),
        lastSyncedAt: Date.now(),
      })
      // Canceling or reopening a repeating task can add or remove its next one
      if (existing?.recurrence && (patch.status === 'canceled' || existing.status === 'canceled')) {
        void refresh({ silent: true })
      }
      return updated
    } catch (err) {
      if (existing) {
        setSnapshot({
          ...snapshot,
          tasks: snapshot.tasks.map((t) => (t.id === taskId ? existing : t)),
        })
      }
      throw err
    }
  }

  async function deleteTask(taskId: string, teamId?: string | null): Promise<void> {
    const prevTasks = snapshot.tasks
    const removed = prevTasks.find((t) => t.id === taskId)
    if (removed) {
      setSnapshot({
        ...snapshot,
        tasks: prevTasks.filter((t) => t.id !== taskId),
      })
    }
    try {
      await ensureFreshToken()
      if (!activeConfig.token) {
        throw new CloudApiError('Cannot delete Cloud task while logged out', {
          status: 401,
          code: 'UNAUTHENTICATED',
        })
      }
      await createActiveClient().deleteTask(taskId, teamId)
      setSnapshot({
        ...snapshot,
        tasks: snapshot.tasks.filter((t) => t.id !== taskId),
        lastSyncedAt: Date.now(),
      })
    } catch (err) {
      if (removed) {
        setSnapshot({
          ...snapshot,
          tasks: prevTasks,
        })
      }
      throw err
    }
  }

  async function fetchFullDoc(docId: string): Promise<CloudFullDoc> {
    await ensureFreshToken()
    return createActiveClient().fetchFullDoc(docId)
  }

  async function resolveCloudRef(ref: string): Promise<ResolvedCloudRef | null> {
    await ensureFreshToken()
    const resolved = await createActiveClient().resolveRef(ref)
    if (!resolved) return null
    if (resolved.kind === 'doc') {
      const { doc } = resolved
      setSnapshot({
        ...snapshot,
        docs: [doc, ...snapshot.docs.filter((d) => d.id !== doc.id)],
      })
    } else {
      const { task } = resolved
      setSnapshot({
        ...snapshot,
        tasks: [task, ...snapshot.tasks.filter((t) => t.id !== task.id)],
      })
    }
    return resolved
  }

  async function createDoc(input: {
    title: string
    content: string
    tags?: string[]
    teamId?: string | null
  }): Promise<CloudFullDoc> {
    await ensureFreshToken()
    const created = await createActiveClient().createDoc(input)
    await refresh()
    return created
  }

  async function updateDoc(
    docId: string,
    patch: { title?: string; content?: string; tags?: string[]; teamId?: string | null },
  ): Promise<CloudFullDoc> {
    await ensureFreshToken()
    const updated = await createActiveClient().updateDoc(docId, patch)
    await refresh()
    return updated
  }

  async function deleteDoc(docId: string, teamId?: string | null): Promise<void> {
    await ensureFreshToken()
    await createActiveClient().deleteDoc(docId, teamId)
    await refresh()
  }

  async function listComments(taskOrDocId: string): Promise<CloudCommentItem[]> {
    await ensureFreshToken()
    return createActiveClient().listComments(taskOrDocId)
  }

  async function addComment(
    taskOrDocId: string,
    body: string,
    attachmentIds: string[] = [],
  ): Promise<CloudCommentItem> {
    await ensureFreshToken()
    return createActiveClient().addComment(taskOrDocId, body, attachmentIds)
  }

  async function listMyBots(): Promise<CloudBot[]> {
    await ensureFreshToken()
    return createActiveClient().listMyBots()
  }

  async function deleteComment(taskOrDocId: string, commentId: string): Promise<void> {
    await ensureFreshToken()
    return createActiveClient().deleteComment(taskOrDocId, commentId)
  }

  async function listAttachments(taskId: string): Promise<CloudAttachmentItem[]> {
    await ensureFreshToken()
    return createActiveClient().listAttachments(taskId)
  }

  async function uploadAttachment(
    taskId: string,
    file: File,
    opts: { draft?: boolean } = {},
  ): Promise<CloudAttachmentItem> {
    await ensureFreshToken()
    const created = await createActiveClient().uploadAttachment(taskId, file, opts)
    // A comment's draft isn't one of the task's own attachments
    if (opts.draft) return created
    setSnapshot({
      ...snapshot,
      tasks: snapshot.tasks.map((t) =>
        t.id === taskId ? { ...t, attachmentCount: (t.attachmentCount ?? 0) + 1 } : t,
      ),
      lastSyncedAt: Date.now(),
    })
    return created
  }

  async function deleteAttachment(taskId: string, attachmentId: string): Promise<void> {
    await ensureFreshToken()
    await createActiveClient().deleteAttachment(taskId, attachmentId)
    setSnapshot({
      ...snapshot,
      tasks: snapshot.tasks.map((t) =>
        t.id === taskId
          ? { ...t, attachmentCount: Math.max(0, (t.attachmentCount ?? 1) - 1) }
          : t,
      ),
      lastSyncedAt: Date.now(),
    })
  }

  async function fetchAttachmentBlobUrl(urlPath: string): Promise<string> {
    await ensureFreshToken()
    return createActiveClient().fetchAttachmentBlobUrl(urlPath)
  }

  async function listFollowers(taskId: string): Promise<CloudFollowersResult> {
    await ensureFreshToken()
    return createActiveClient().listFollowers(taskId)
  }

  async function setFollowing(taskId: string, following: boolean): Promise<CloudFollowersResult> {
    await ensureFreshToken()
    return createActiveClient().setFollowing(taskId, following)
  }

  async function setTaskPublic(
    taskOrDocId: string,
    isPublic: boolean,
  ): Promise<CloudPublicShareResult> {
    await ensureFreshToken()
    const result = await createActiveClient().setTaskPublic(taskOrDocId, isPublic)
    setSnapshot({
      ...snapshot,
      tasks: snapshot.tasks.map((t) =>
        t.id === taskOrDocId ? { ...t, publicToken: result.publicToken } : t,
      ),
      docs: snapshot.docs.map((d) =>
        d.id === taskOrDocId ? { ...d, publicToken: result.publicToken } : d,
      ),
      lastSyncedAt: Date.now(),
    })
    return result
  }

  async function setCanvasPublic(
    canvasId: string,
    isPublic: boolean,
  ): Promise<CloudPublicShareResult> {
    await ensureFreshToken()
    const result = await createActiveClient().setCanvasPublic(canvasId, isPublic)
    setSnapshot({
      ...snapshot,
      canvases: snapshot.canvases.map((c) =>
        c.id === canvasId ? { ...c, publicToken: result.publicToken } : c,
      ),
      lastSyncedAt: Date.now(),
    })
    return result
  }

  async function fetchSharedPage(draftId: string): Promise<CloudSharedPage | null> {
    await ensureFreshToken()
    return createActiveClient().fetchSharedPage(draftId)
  }

  async function sharePage(
    draftId: string,
    input: CloudSharePageInput,
  ): Promise<CloudSharedPage> {
    await ensureFreshToken()
    return createActiveClient().sharePage(draftId, input)
  }

  async function unsharePage(draftId: string): Promise<void> {
    await ensureFreshToken()
    await createActiveClient().unsharePage(draftId)
  }

  async function uploadOrgLogo(
    orgIdOrSlug: string,
    blob: Blob,
    contentType: string,
  ): Promise<string> {
    await ensureFreshToken()
    const logoUrl = await createActiveClient().uploadOrgLogo(orgIdOrSlug, blob, contentType)
    setSnapshot({
      ...snapshot,
      lists: snapshot.lists.map((l) =>
        l.org && (l.org.id === orgIdOrSlug || l.org.slug === orgIdOrSlug)
          ? { ...l, org: { ...l.org, logo: logoUrl } }
          : l,
      ),
      lastSyncedAt: Date.now(),
    })
    return logoUrl
  }

  async function deleteOrgLogo(orgIdOrSlug: string): Promise<void> {
    await ensureFreshToken()
    await createActiveClient().deleteOrgLogo(orgIdOrSlug)
    setSnapshot({
      ...snapshot,
      lists: snapshot.lists.map((l) =>
        l.org && (l.org.id === orgIdOrSlug || l.org.slug === orgIdOrSlug)
          ? { ...l, org: { ...l.org, logo: null } }
          : l,
      ),
      lastSyncedAt: Date.now(),
    })
  }

  async function uploadTeamLogo(
    teamId: string,
    blob: Blob,
    contentType: string,
  ): Promise<string> {
    await ensureFreshToken()
    const logoUrl = await createActiveClient().uploadTeamLogo(teamId, blob, contentType)
    setSnapshot({
      ...snapshot,
      lists: snapshot.lists.map((l) =>
        l.id === teamId ? { ...l, logo: logoUrl } : l,
      ),
      lastSyncedAt: Date.now(),
    })
    return logoUrl
  }

  async function deleteTeamLogo(teamId: string): Promise<void> {
    await ensureFreshToken()
    await createActiveClient().deleteTeamLogo(teamId)
    setSnapshot({
      ...snapshot,
      lists: snapshot.lists.map((l) =>
        l.id === teamId ? { ...l, logo: null } : l,
      ),
      lastSyncedAt: Date.now(),
    })
  }

  return {
    getSnapshot: () => snapshot,
    subscribe(listener: () => void): () => void {
      listeners.add(listener)
      return () => {
        listeners.delete(listener)
      }
    },
    connect,
    disconnect,
    refresh,
    getHandOffAccess,
    fetchTasksForList,
    fetchCanvas,
    pollActivities,
    promoteLocalTask,
    createTask,
    updateTask,
    deleteTask,
    fetchFullDoc,
    resolveCloudRef,
    createDoc,
    updateDoc,
    deleteDoc,
    listComments,
    addComment,
    listMyBots,
    deleteComment,
    listAttachments,
    uploadAttachment,
    deleteAttachment,
    fetchAttachmentBlobUrl,
    listFollowers,
    setFollowing,
    setTaskPublic,
    setCanvasPublic,
    fetchSharedPage,
    sharePage,
    unsharePage,
    uploadOrgLogo,
    deleteOrgLogo,
    uploadTeamLogo,
    deleteTeamLogo,
  }
}

const OFFLINE_RETRY_DELAYS_MS = [3_000, 5_000, 10_000, 20_000, 40_000, 60_000]

/**
 * Keep trying Cloud while it is out of reach: after 3s, then less and less often, up to
 * once a minute, and at once when the network or the app comes back. Nothing is sent
 * while the app is hidden. Returns how to stop.
 */
export function startOfflineRetry(retry: () => Promise<unknown>): () => void {
  let stopped = false
  let inFlight = false
  let attempt = 0
  let timer: ReturnType<typeof setTimeout> | null = null
  const isHidden = () =>
    typeof document !== 'undefined' && document.visibilityState === 'hidden'

  const schedule = () => {
    if (timer !== null) clearTimeout(timer)
    timer = null
    if (stopped || isHidden()) return
    const delay = OFFLINE_RETRY_DELAYS_MS[Math.min(attempt, OFFLINE_RETRY_DELAYS_MS.length - 1)]
    timer = setTimeout(() => void run(), delay)
  }

  const run = async () => {
    if (stopped || inFlight) return
    inFlight = true
    attempt += 1
    try {
      await retry()
    } catch {
      // Still out of reach
    } finally {
      inFlight = false
      schedule()
    }
  }

  const retryNow = () => {
    if (isHidden()) return
    attempt = 0
    void run()
  }

  schedule()
  if (typeof window !== 'undefined') window.addEventListener('online', retryNow)
  if (typeof document !== 'undefined') document.addEventListener('visibilitychange', retryNow)
  return () => {
    stopped = true
    if (timer !== null) clearTimeout(timer)
    if (typeof window !== 'undefined') window.removeEventListener('online', retryNow)
    if (typeof document !== 'undefined') {
      document.removeEventListener('visibilitychange', retryNow)
    }
  }
}

export function useCloudWorkspace(
  options: UseCloudWorkspaceOptions = {},
): CloudWorkspaceState {
  const controllerRef = useRef<CloudWorkspaceController | null>(null)
  if (!controllerRef.current) {
    controllerRef.current = createCloudWorkspaceController(options)
  }
  const controller = controllerRef.current

  const snapshot = useSyncExternalStore(
    controller.subscribe,
    controller.getSnapshot,
    controller.getSnapshot,
  )

  useEffect(() => {
    void controller.refresh()
  }, [controller])

  useEffect(() => {
    if (snapshot.status !== 'offline') return
    return startOfflineRetry(() => controller.refresh({ silent: true }))
  }, [controller, snapshot.status])

  // 5-second visibility-aware Cloud activity polling (mirrors offdesk-cloud web client)
  useEffect(() => {
    if (snapshot.status !== 'connected') return
    if (typeof window === 'undefined') return
    let sinceIso = new Date().toISOString()
    let cancelled = false
    let inFlight = false
    const timer = window.setInterval(() => {
      if (cancelled || inFlight) return
      if (typeof document !== 'undefined' && document.visibilityState === 'hidden') {
        return
      }
      inFlight = true
      void controller
        .pollActivities(sinceIso)
        .then((nextIso) => {
          if (nextIso) sinceIso = nextIso
        })
        .catch(() => {})
        .finally(() => {
          inFlight = false
        })
    }, 5_000)
    return () => {
      cancelled = true
      window.clearInterval(timer)
    }
  }, [controller, snapshot.status])

  const connect = useCallback(
    (config: CloudClientConfig, kept?: readonly CloudCacheEntry[] | null) =>
      controller.connect(config, kept),
    [controller],
  )
  const disconnect = useCallback(() => controller.disconnect(), [controller])
  const refresh = useCallback(
    (refreshOptions?: { silent?: boolean }) => controller.refresh(refreshOptions),
    [controller],
  )
  const getHandOffAccess = useCallback(
    (minValidityMs?: number) => controller.getHandOffAccess(minValidityMs),
    [controller],
  )
  const fetchTasksForList = useCallback(
    (listId: string) => controller.fetchTasksForList(listId),
    [controller],
  )
  const fetchCanvas = useCallback(
    (canvasId: string) => controller.fetchCanvas(canvasId),
    [controller],
  )
  const promoteLocalTask = useCallback(
    (params: PromoteLocalTaskParams) => controller.promoteLocalTask(params),
    [controller],
  )
  const createTask = useCallback(
    (input: CloudCreateTaskInput) => controller.createTask(input),
    [controller],
  )
  const updateTask = useCallback(
    (taskId: string, patch: CloudUpdateTaskInput) => controller.updateTask(taskId, patch),
    [controller],
  )
  const deleteTask = useCallback(
    (taskId: string, teamId?: string | null) => controller.deleteTask(taskId, teamId),
    [controller],
  )
  const fetchFullDoc = useCallback(
    (docId: string) => controller.fetchFullDoc(docId),
    [controller],
  )
  const resolveCloudRef = useCallback(
    (ref: string) => controller.resolveCloudRef(ref),
    [controller],
  )
  const createDoc = useCallback(
    (input: { title: string; content: string; tags?: string[]; teamId?: string | null }) =>
      controller.createDoc(input),
    [controller],
  )
  const updateDoc = useCallback(
    (
      docId: string,
      patch: { title?: string; content?: string; tags?: string[]; teamId?: string | null },
    ) => controller.updateDoc(docId, patch),
    [controller],
  )
  const deleteDoc = useCallback(
    (docId: string, teamId?: string | null) => controller.deleteDoc(docId, teamId),
    [controller],
  )
  const listComments = useCallback(
    (taskOrDocId: string) => controller.listComments(taskOrDocId),
    [controller],
  )
  const addComment = useCallback(
    (taskOrDocId: string, body: string, attachmentIds?: string[]) =>
      controller.addComment(taskOrDocId, body, attachmentIds),
    [controller],
  )
  const listMyBots = useCallback(() => controller.listMyBots(), [controller])
  const deleteComment = useCallback(
    (taskOrDocId: string, commentId: string) => controller.deleteComment(taskOrDocId, commentId),
    [controller],
  )
  const listAttachments = useCallback(
    (taskId: string) => controller.listAttachments(taskId),
    [controller],
  )
  const uploadAttachment = useCallback(
    (taskId: string, file: File, opts?: { draft?: boolean }) =>
      controller.uploadAttachment(taskId, file, opts),
    [controller],
  )
  const deleteAttachment = useCallback(
    (taskId: string, attachmentId: string) => controller.deleteAttachment(taskId, attachmentId),
    [controller],
  )
  const fetchAttachmentBlobUrl = useCallback(
    (urlPath: string) => controller.fetchAttachmentBlobUrl(urlPath),
    [controller],
  )
  const listFollowers = useCallback(
    (taskId: string) => controller.listFollowers(taskId),
    [controller],
  )
  const setFollowing = useCallback(
    (taskId: string, following: boolean) => controller.setFollowing(taskId, following),
    [controller],
  )
  const setTaskPublic = useCallback(
    (taskOrDocId: string, isPublic: boolean) => controller.setTaskPublic(taskOrDocId, isPublic),
    [controller],
  )
  const setCanvasPublic = useCallback(
    (canvasId: string, isPublic: boolean) => controller.setCanvasPublic(canvasId, isPublic),
    [controller],
  )
  const fetchSharedPage = useCallback(
    (draftId: string) => controller.fetchSharedPage(draftId),
    [controller],
  )
  const sharePage = useCallback(
    (draftId: string, input: CloudSharePageInput) => controller.sharePage(draftId, input),
    [controller],
  )
  const unsharePage = useCallback(
    (draftId: string) => controller.unsharePage(draftId),
    [controller],
  )
  const uploadOrgLogo = useCallback(
    (orgIdOrSlug: string, blob: Blob, contentType: string) =>
      controller.uploadOrgLogo(orgIdOrSlug, blob, contentType),
    [controller],
  )
  const deleteOrgLogo = useCallback(
    (orgIdOrSlug: string) => controller.deleteOrgLogo(orgIdOrSlug),
    [controller],
  )
  const uploadTeamLogo = useCallback(
    (teamId: string, blob: Blob, contentType: string) =>
      controller.uploadTeamLogo(teamId, blob, contentType),
    [controller],
  )
  const deleteTeamLogo = useCallback(
    (teamId: string) => controller.deleteTeamLogo(teamId),
    [controller],
  )

  return useMemo(
    () => ({
      ...snapshot,
      connect,
      disconnect,
      refresh,
      getHandOffAccess,
      fetchTasksForList,
      fetchCanvas,
      promoteLocalTask,
      createTask,
      updateTask,
      deleteTask,
      fetchFullDoc,
      resolveCloudRef,
      createDoc,
      updateDoc,
      deleteDoc,
      listComments,
      addComment,
      listMyBots,
      deleteComment,
      listAttachments,
      uploadAttachment,
      deleteAttachment,
      fetchAttachmentBlobUrl,
      listFollowers,
      setFollowing,
      setTaskPublic,
      setCanvasPublic,
      fetchSharedPage,
      sharePage,
      unsharePage,
      uploadOrgLogo,
      deleteOrgLogo,
      uploadTeamLogo,
      deleteTeamLogo,
    }),
    [
      snapshot,
      connect,
      disconnect,
      refresh,
      getHandOffAccess,
      fetchTasksForList,
      fetchCanvas,
      promoteLocalTask,
      createTask,
      updateTask,
      deleteTask,
      fetchFullDoc,
      resolveCloudRef,
      createDoc,
      updateDoc,
      deleteDoc,
      listComments,
      addComment,
      listMyBots,
      deleteComment,
      listAttachments,
      uploadAttachment,
      deleteAttachment,
      fetchAttachmentBlobUrl,
      listFollowers,
      setFollowing,
      setTaskPublic,
      setCanvasPublic,
      fetchSharedPage,
      sharePage,
      unsharePage,
      uploadOrgLogo,
      deleteOrgLogo,
      uploadTeamLogo,
      deleteTeamLogo,
    ],
  )
}
