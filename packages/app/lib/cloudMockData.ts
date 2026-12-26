import type {
  CloudCanvasSummary,
  CloudConnectionState,
  CloudDocSummary,
  CloudTaskItem,
  CloudTaskList,
} from '@offdesk/shared'

export const MOCK_CLOUD_TASK_LISTS: CloudTaskList[] = [
  {
    id: 'list-odk-personal',
    orgSlug: 'local',
    key: 'ODK',
    name: 'Personal Local',
    kind: 'personal',
    openCount: 3,
  },
  {
    id: 'list-off-team',
    orgSlug: 'zalify',
    key: 'OFF',
    name: 'OffDesk Core',
    kind: 'team',
    openCount: 4,
  },
  {
    id: 'list-zal-team',
    orgSlug: 'zalify',
    key: 'ZAL',
    name: 'Zalify Platform',
    kind: 'team',
    openCount: 3,
  },
  {
    id: 'list-mkt-team',
    orgSlug: 'zalify',
    key: 'MKT',
    name: 'Growth & Launch',
    kind: 'team',
    openCount: 2,
  },
]

export const MOCK_CLOUD_TASKS: CloudTaskItem[] = [
  // ── ODK (Personal / Local-only sessions) ──
  {
    id: 'task-odk-1',
    ref: 'ODK-1',
    listKey: 'ODK',
    title: 'Benchmark xterm.js canvas vs WebGL renderer on high-throughput logs',
    status: 'in-progress',
    agentName: 'Claude Code',
    machineName: 'mac-studio-m3',
    isLocalOnly: true,
  },
  {
    id: 'task-odk-2',
    ref: 'ODK-2',
    listKey: 'ODK',
    title: 'Draft local git worktree cleanup helper for idle bot sessions',
    status: 'in-review',
    agentName: 'Codex',
    machineName: 'macbook-pro-16',
    hasDoc: true,
    isLocalOnly: true,
  },
  {
    id: 'task-odk-3',
    ref: 'ODK-3',
    listKey: 'ODK',
    title: 'Profile SQLite WAL checkpoint latency under 20 concurrent terminals',
    status: 'not-started',
    machineName: 'mac-studio-m3',
    isLocalOnly: true,
  },
  {
    id: 'task-odk-4',
    ref: 'ODK-4',
    listKey: 'ODK',
    title: 'Verify macOS Keychain fallback when headless SSH agent is locked',
    status: 'done',
    agentName: 'Claude Code',
    machineName: 'macbook-pro-16',
    isLocalOnly: true,
  },

  // ── OFF (OffDesk Core team list) ──
  {
    id: 'task-off-159',
    ref: 'OFF-159',
    listKey: 'OFF',
    teamId: 'list-off-team',
    title: 'OffDesk workspace shell redesign & unified multi-list task rail',
    status: 'in-progress',
    agentName: 'Claude Code',
    machineName: 'mac-studio-m3',
    prLabel: 'PR #412',
    hasDoc: true,
    hasCanvas: true,
  },
  {
    id: 'task-off-161',
    ref: 'OFF-161',
    listKey: 'OFF',
    teamId: 'list-off-team',
    title: 'Define shared OffDesk contracts for themes, locales, and cloud lists',
    status: 'in-review',
    agentName: 'Antigravity',
    machineName: 'mac-studio-m3',
    prLabel: 'PR #415',
    hasDoc: true,
  },
  {
    id: 'task-off-162',
    ref: 'OFF-162',
    listKey: 'OFF',
    teamId: 'list-off-team',
    title: 'Auto-assign sequential ODK-* refs and support promote-to-cloud binding',
    status: 'in-progress',
    agentName: 'Codex',
    machineName: 'linux-dev-01',
    prLabel: 'PR #416',
  },
  {
    id: 'task-off-165',
    ref: 'OFF-165',
    listKey: 'OFF',
    teamId: 'list-off-team',
    title: 'Add keyboard chord palette for jumping across task lists and machines',
    status: 'not-started',
    hasCanvas: true,
  },
  {
    id: 'task-off-154',
    ref: 'OFF-154',
    listKey: 'OFF',
    teamId: 'list-off-team',
    title: 'Harden WebSocket reconnect backoff during laptop sleep/wake cycles',
    status: 'done',
    agentName: 'Claude Code',
    machineName: 'macbook-pro-16',
    prLabel: 'PR #404',
  },

  // ── ZAL (Zalify Platform team list) ──
  {
    id: 'task-zal-88',
    ref: 'ZAL-88',
    listKey: 'ZAL',
    teamId: 'list-zal-team',
    title: 'Migrate Reach broadcast scheduler to idempotent queue workers',
    status: 'in-progress',
    agentName: 'Claude Code',
    machineName: 'linux-dev-01',
    prLabel: 'PR #1289',
    hasDoc: true,
  },
  {
    id: 'task-zal-91',
    ref: 'ZAL-91',
    listKey: 'ZAL',
    teamId: 'list-zal-team',
    title: 'Expose attribution conversion path breakdowns in GraphQL API',
    status: 'in-review',
    agentName: 'Codex',
    machineName: 'linux-dev-02',
    prLabel: 'PR #1294',
  },
  {
    id: 'task-zal-94',
    ref: 'ZAL-94',
    listKey: 'ZAL',
    teamId: 'list-zal-team',
    title: 'Add workspace-scoped API token rotation webhook notifications',
    status: 'not-started',
    hasDoc: true,
  },
  {
    id: 'task-zal-82',
    ref: 'ZAL-82',
    listKey: 'ZAL',
    teamId: 'list-zal-team',
    title: 'Fix Safari cookie SameSite handling on embedded checkout previews',
    status: 'done',
    agentName: 'Claude Code',
    machineName: 'mac-studio-m3',
    prLabel: 'PR #1271',
  },

  // ── MKT (Growth & Launch team list) ──
  {
    id: 'task-mkt-24',
    ref: 'MKT-24',
    listKey: 'MKT',
    teamId: 'list-mkt-team',
    title: 'Prepare OffDesk v2 interactive landing page & product walkthrough video',
    status: 'in-progress',
    agentName: 'Antigravity',
    machineName: 'macbook-pro-16',
    hasDoc: true,
    hasCanvas: true,
  },
  {
    id: 'task-mkt-27',
    ref: 'MKT-27',
    listKey: 'MKT',
    teamId: 'list-mkt-team',
    title: 'Draft self-hosted vs Cloud comparison guide for developer teams',
    status: 'not-started',
    hasDoc: true,
  },
  {
    id: 'task-mkt-19',
    ref: 'MKT-19',
    listKey: 'MKT',
    teamId: 'list-mkt-team',
    title: 'Publish changelog digest for October agent-browser handoff release',
    status: 'done',
    hasDoc: true,
  },
]

const BASE_TS = 1_765_300_000_000

export const MOCK_CLOUD_DOCS: CloudDocSummary[] = [
  {
    id: 'doc-off-159-spec',
    title: 'OFF-159 Shell Redesign & Multi-List Architecture',
    listKey: 'OFF',
    taskRef: 'OFF-159',
    updatedAt: BASE_TS - 1_200_000,
    authorName: 'Renyuan',
    excerpt: 'Unified workspace rail combining local ODK-* sessions with team Cloud task lists.',
  },
  {
    id: 'doc-off-161-contracts',
    title: 'Theme & Locale Contract Specification',
    listKey: 'OFF',
    taskRef: 'OFF-161',
    updatedAt: BASE_TS - 3_600_000,
    authorName: 'Antigravity',
    excerpt: 'Defines AccentThemeId, AppearanceMode, LocalePreference, and LocalTaskRef types.',
  },
  {
    id: 'doc-zal-88-rfc',
    title: 'Idempotent Broadcast Worker RFC',
    listKey: 'ZAL',
    taskRef: 'ZAL-88',
    updatedAt: BASE_TS - 14_400_000,
    authorName: 'Alex',
    excerpt: 'Deduplication keys and lease renewal strategy for Reach scheduled sends.',
  },
  {
    id: 'doc-mkt-24-brief',
    title: 'OffDesk v2 Launch Narrative & Demo Script',
    listKey: 'MKT',
    taskRef: 'MKT-24',
    updatedAt: BASE_TS - 28_800_000,
    authorName: 'Maya',
    excerpt: 'Key messaging pillars: local-first speed, zero-friction Cloud promotion, multi-agent control.',
  },
]

export const MOCK_CLOUD_CANVASES: CloudCanvasSummary[] = [
  {
    id: 'canvas-off-159-wireframes',
    title: 'OffDesk v2 Workspace Shell Wireframes',
    listKey: 'OFF',
    taskRef: 'OFF-159',
    updatedAt: BASE_TS - 900_000,
    nodeCount: 28,
  },
  {
    id: 'canvas-off-165-shortcuts',
    title: 'Command Palette & Keyboard Chord Map',
    listKey: 'OFF',
    taskRef: 'OFF-165',
    updatedAt: BASE_TS - 7_200_000,
    nodeCount: 14,
  },
  {
    id: 'canvas-mkt-24-storyboard',
    title: 'Launch Film Storyboard Frames',
    listKey: 'MKT',
    taskRef: 'MKT-24',
    updatedAt: BASE_TS - 21_600_000,
    nodeCount: 19,
  },
]

export const MOCK_CLOUD_CONNECTION_CONNECTED: CloudConnectionState = {
  loggedIn: true,
  serverUrl: 'https://cloud.offdesk.dev',
  selfHosted: false,
  lists: MOCK_CLOUD_TASK_LISTS,
}

export const MOCK_CLOUD_CONNECTION_LOCAL_ONLY: CloudConnectionState = {
  loggedIn: false,
  serverUrl: null,
  selfHosted: false,
  lists: MOCK_CLOUD_TASK_LISTS.filter((list) => list.kind === 'personal'),
}

export function getMockListByKey(listKey: string): CloudTaskList | undefined {
  return MOCK_CLOUD_TASK_LISTS.find((list) => list.key === listKey)
}

export function getMockTasksByListKey(listKey: string): CloudTaskItem[] {
  return MOCK_CLOUD_TASKS.filter((task) => task.listKey === listKey)
}
