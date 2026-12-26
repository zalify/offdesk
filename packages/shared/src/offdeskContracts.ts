// ── OffDesk Redesign Contracts (OFF-161 / OFF-162) ──

export type AccentThemeId =
  | 'monochrome'
  | 'indigo'
  | 'blue'
  | 'ultramarine'
  | 'sky'
  | 'teal'
  | 'emerald'
  | 'amber'
  | 'orange'
  | 'crimson'
  | 'violet'

export type AppearanceMode = 'system' | 'light' | 'dark'

export type LocalePreference = 'system' | 'zh-CN' | 'en-US'

export type ResolvedLocale = 'zh-CN' | 'en-US'

/** Sequential local task reference for local-only Agent/Bot sessions (e.g. `ODK-1`). */
export type LocalTaskRef = `ODK-${number}`

/** `canceled`: over like `done`, but nobody did it */
export type CloudTaskStatus = 'not-started' | 'in-progress' | 'in-review' | 'done' | 'canceled'

export type LocalAgentTaskStatus = CloudTaskStatus

export interface CloudTaskBinding {
  listKey: string
  cloudRef: string
  taskId: string
}

export interface LocalAgentTaskRecord {
  id: string
  ref: LocalTaskRef
  title: string
  cwd: string
  machineId: string
  agentKind: string
  status: LocalAgentTaskStatus
  createdAt: number
  updatedAt: number
  spaceId?: string | null
  groupId?: string | null
  cloudBinding?: CloudTaskBinding
}

export type CloudTaskListKind = 'personal' | 'team'

export interface CloudOrgRef {
  id: string
  name: string
  slug: string
  logo?: string | null
}

export interface CloudTaskList {
  id: string
  orgSlug: string
  key: string
  name: string
  kind: CloudTaskListKind
  openCount: number
  logo?: string | null
  /** Parent Offdesk Cloud Org (`orgs` table) that owns this Better Auth organization/team. */
  org?: CloudOrgRef | null
}

export interface CloudUserProfile {
  id: string
  name: string
  email?: string | null
  username?: string | null
  image?: string | null
  personalKey?: string | null
}

export interface CloudTaskItem {
  id: string
  ref: string
  /** The start of its number, to show. It can be renamed: match lists by `listId`. */
  listKey: string
  /** The list it's in, by id. */
  listId?: string
  teamId?: string | null
  title: string
  description?: string | null
  status: CloudTaskStatus
  tags?: string[]
  startDate?: string | null
  dueDate?: string | null
  dueHasTime?: boolean
  recurrence?: string | null
  assigneeId?: string | null
  assigneeName?: string | null
  commentCount?: number
  attachmentCount?: number
  publicToken?: string | null
  version?: number
  createdAt?: string | null
  updatedAt?: string | null
  agentName?: string
  /** The Bot on this computer's Hub that has it. */
  agentId?: string
  /** What that Bot keeps about it on the Hub: its log is the task's progress. */
  itemId?: string
  /** Who works on it, as Cloud names them: a Bot, or an agent and its computer. */
  workedOnBy?: string | null
  machineName?: string
  prLabel?: string
  hasDoc?: boolean
  hasCanvas?: boolean
  isLocalOnly?: boolean
}

export interface CloudDocSummary {
  id: string
  ref?: string
  title: string
  listKey?: string
  teamId?: string | null
  tags?: string[]
  taskRef?: string
  updatedAt: number
  authorName?: string
  excerpt?: string
  publicToken?: string | null
}

export interface CloudCanvasSummary {
  id: string
  title: string
  listKey?: string
  taskRef?: string
  updatedAt: number
  nodeCount?: number
  publicToken?: string | null
}

export interface CloudConnectionState {
  loggedIn: boolean
  serverUrl: string | null
  selfHosted: boolean
  lists: CloudTaskList[]
}

const ODK_REF_PATTERN = /^ODK-([1-9]\d*)$/

/** Format a positive integer sequence number as a local `ODK-<number>` ref. */
export function formatOdkRef(n: number): LocalTaskRef {
  if (!Number.isSafeInteger(n) || n < 1) {
    throw new RangeError(`ODK ref number must be a positive safe integer, got: ${n}`)
  }
  return `ODK-${n}` as LocalTaskRef
}

/** Check whether a string is a valid local `ODK-<number>` reference (1-based, no leading zeros). */
export function isOdkRef(ref: string): ref is LocalTaskRef {
  const match = ODK_REF_PATTERN.exec(ref)
  if (!match) return false
  const parsed = Number(match[1])
  return Number.isSafeInteger(parsed) && parsed >= 1
}

/** Parse the positive integer sequence number from an `ODK-<number>` ref, or `null` if invalid. */
export function parseOdkRefNumber(ref: string): number | null {
  const match = ODK_REF_PATTERN.exec(ref)
  if (!match) return null
  const parsed = Number(match[1])
  return Number.isSafeInteger(parsed) && parsed >= 1 ? parsed : null
}
