import { QueryClient, replaceEqualDeep } from "@tanstack/react-query";

/**
 * Shared TanStack Query client for ODK server-state caching.
 * - Defaults to instant cache hits (`staleTime: 15s`, `gcTime: 10m`)
 * - Structural sharing (`replaceEqualDeep`) preserves JS references for unchanged
 *   records across live Hub WebSocket / refetch snapshots
 * - Automatically revalidates from the network on window focus & reconnect
 */
export const odkQueryClient = new QueryClient({
  defaultOptions: {
    queries: {
      staleTime: 15_000,
      gcTime: 10 * 60_000,
      refetchOnWindowFocus: true,
      refetchOnReconnect: true,
      retry: false,
    },
  },
});

export const odkQueryKeys = {
  transcript: (machineId: string, terminalId: string) =>
    ["odk", "transcript", machineId, terminalId] as const,
  hubBootstrap: () => ["odk", "hub", "bootstrap"] as const,
  /** GET /api/version: the hub's version and `capabilities`. */
  hubVersion: () => ["offdesk", "hub-version"] as const,
  hubTodos: () => ["odk", "hub", "todos"] as const,
  hubDrafts: () => ["odk", "hub", "drafts"] as const,
  hubBots: () => ["odk", "hub", "bots"] as const,
  hubArchivedBots: () => ["odk", "hub", "archived-bots"] as const,
  hubBotGroups: (spaceId: string | null) =>
    ["odk", "hub", "bot-groups", spaceId ?? "__all__"] as const,
  hubBotGroup: (groupId: string, threadId?: string | null) =>
    threadId
      ? (["odk", "hub", "bot-group", groupId, threadId] as const)
      : (["odk", "hub", "bot-group", groupId] as const),
  /** Slides, designs, boards and sheets of a Space (null: of all). */
  openArtifacts: (spaceId: string | null) => ["odk", "hub", "open-artifacts", spaceId ?? "__all__"] as const,
  hubSpaces: () => ["odk", "hub", "spaces"] as const,
  /** Portraits picked for Agents (the `agent.avatars` Hub setting). */
  hubAgentAvatars: () => ["odk", "hub", "agent-avatars"] as const,
  /** Which set of portraits is in use, and who is who in it (the `agent.avatarSet` Hub setting). */
  hubAgentAvatarSet: () => ["odk", "hub", "agent-avatar-set"] as const,
  hubBotAsks: () => ["odk", "hub", "bot-asks"] as const,
  /** A thread card's latest reply on an Agent's page, per last activity. */
  threadPreview: (machineId: string, terminalId: string, updatedAt: number) =>
    ["odk", "hub", "thread-preview", machineId, terminalId, updatedAt] as const,
  /** Every Bot work item (closed included), for the task stage's list. */
  hubWorkItems: () => ["odk", "hub", "work-items"] as const,
  /** One work item with its activity log. */
  hubWorkItem: (id: string) => ["odk", "hub", "work-item", id] as const,
  cloudInvitations: () => ["odk", "cloud", "my-invitations"] as const,
  /** Who the phone's own account sign-in is (accountSession.ts), per Cloud address. */
  accountMe: (baseUrl: string) => ["odk", "cloud", "account-me", baseUrl] as const,
  /** What the phone's own account sign-in reads of its projects; also the prefix of what's under it. */
  account: (baseUrl: string) => ["odk", "cloud", "account", baseUrl] as const,
  accountTeams: (baseUrl: string) => ["odk", "cloud", "account", baseUrl, "teams"] as const,
  accountTeamTasks: (baseUrl: string, teamId: string) =>
    ["odk", "cloud", "account", baseUrl, "team", teamId, "tasks"] as const,
  accountTeamDocs: (baseUrl: string, teamId: string) =>
    ["odk", "cloud", "account", baseUrl, "team", teamId, "docs"] as const,
  accountTeamMembers: (baseUrl: string, teamId: string) =>
    ["odk", "cloud", "account", baseUrl, "team", teamId, "members"] as const,
  accountItem: (baseUrl: string, id: string) => ["odk", "cloud", "account", baseUrl, "item", id] as const,
  accountItemComments: (baseUrl: string, id: string) =>
    ["odk", "cloud", "account", baseUrl, "item", id, "comments"] as const,
  /** 同步到 IM: the group a Space posts to; also the prefix of what's under it. */
  spaceChats: (origin: string) => ["odk", "cloud", "space-chat", origin] as const,
  spaceChat: (origin: string, teamId: string) => ["odk", "cloud", "space-chat", origin, teamId] as const,
  spaceChatGroups: (origin: string, teamId: string) =>
    ["odk", "cloud", "space-chat-groups", origin, teamId] as const,
  spaceChatPeople: (origin: string, teamId: string) =>
    ["odk", "cloud", "space-chat-people", origin, teamId] as const,
  /** The org's Feishu app and this person's role in the org. */
  orgFeishu: (origin: string, org: string) => ["odk", "cloud", "org-feishu", origin, org] as const,
  taskAiSettings: () => ["odk", "hub", "task-ai-settings"] as const,
  workspaceLogos: () => ["odk", "hub", "workspace-logos"] as const,
  /** One file of an artifact as it was when it had this hash, so it never goes stale. */
  openArtifactFile: (id: string, path: string, hash: string) =>
    ["odk", "open-artifact-file", id, path, hash] as const,
  /** A slides artifact's file list, then the slides themselves for that state of the files. */
  slideDeckFiles: (id: string) => ["odk", "slide-deck-files", id] as const,
  slideDeck: (id: string, filesKey: string) => ["odk", "slide-deck", id, filesKey] as const,
  designCanvasFiles: (id: string) => ["odk", "design-canvas-files", id] as const,
  designCanvas: (id: string, filesKey: string) => ["odk", "design-canvas", id, filesKey] as const,
  /** The Vault's secrets as the Hub lists them: names and masked tails, never values. */
  vaultSecrets: () => ["odk", "hub", "vault-secrets"] as const,
  threadForks: () => ["odk", "hub", "thread-forks"] as const,
  computerSections: () => ["odk", "hub", "computer-sections"] as const,
  agentDossier: (agentId: string) => ["odk", "hub", "agent-dossier", agentId] as const,
  botLearning: (botId: string) => ["odk", "hub", "bot-learning", botId] as const,
  botImprovements: (
    spaceId: string | null,
    botId: string | null,
    status: string,
  ) =>
    [
      "odk",
      "hub",
      "bot-improvements",
      spaceId ?? "__all__",
      botId ?? "__all__",
      status,
    ] as const,
  botRoutines: (botId: string) => ["odk", "hub", "bot-routines", botId] as const,
  terminalDossier: (agentId: string, terminalId: string) =>
    ["odk", "hub", "agent-dossier", agentId, "terminal", terminalId] as const,
  /** Every share; the start of each `botShares` key, so refreshing it refreshes those too. */
  allBotShares: () => ["odk", "hub", "bot-shares"] as const,
  botShares: (botId: string) => ["odk", "hub", "bot-shares", botId] as const,
  botSkills: (botId: string) => ["odk", "hub", "bot-skills", botId] as const,
  machineSkills: (machineId: string) => ["odk", "hub", "machine-skills", machineId] as const,
  mcpServers: (machineId: string) => ["odk", "hub", "mcp-servers", machineId] as const,
  /** A checked snapshot (`?check=1`): each server's health, for a chat's MCP error card. */
  mcpServersHealth: (machineId: string) => ["odk", "hub", "mcp-health", machineId] as const,
  mcpCardDismissals: () => ["odk", "hub", "mcp-card-dismissals"] as const,
  /** Conversations made with New Terminal (they open as their terminal). */
  terminalThreads: () => ["odk", "hub", "terminal-threads"] as const,
  preferredName: () => ["odk", "hub", "preferred-name"] as const,
  /** Whether the 问题反馈 hint was shown (OFF-176, a Hub setting). */
  feedbackHint: () => ["odk", "hub", "feedback-hint"] as const,
  /** The app shell's own version (Tauri getVersion). */
  appVersion: () => ["odk", "app-version"] as const,
  /** What this desktop app is, Hub or Client (asked of its shell). */
  desktopRole: () => ["odk", "desktop-role"] as const,
  /** Remote access to this computer's Hub through Offdesk's relay, for the signed-in account. */
  remoteAccess: (userId: string) => ["odk", "remote-access", userId] as const,
  machines: () => ["odk", "hub", "machines"] as const,
  /** Recent agent sessions on a machine that Offdesk didn't start. */
  machineSessions: (machineId: string) => ["odk", "hub", "machine-sessions", machineId] as const,
  onboarding: () => ["odk", "hub", "onboarding"] as const,
  remoteFilesDir: (machineId: string, path: string, showHidden: boolean) =>
    ["odk", "hub", "remote-files-dir", machineId, path, showHidden] as const,
  /** A machine file read for a chat thumbnail / preview, as a `blob:` URL. */
  remoteFileBlob: (machineId: string, path: string) =>
    ["odk", "hub", "remote-file-blob", machineId, path] as const,
  cloudListTasks: (baseUrl: string, listId: string) =>
    ["odk", "cloud-list-tasks", baseUrl, listId] as const,
  cloudCanvas: (baseUrl: string, canvasId: string) =>
    ["odk", "cloud-canvas", baseUrl, canvasId] as const,
  cloudSharedPage: (baseUrl: string, draftId: string) =>
    ["odk", "cloud-shared-page", baseUrl, draftId] as const,
  canvasBoardHtml: (url: string) => ["odk", "canvas-board-html", url] as const,
  spaceTeamRules: (spaceId: string | null) =>
    ["odk", "hub", "space-team-rules", spaceId ?? "__global__"] as const,
  embedOpsOverview: (spaceId: string | null, days: number) =>
    ["odk", "hub", "embed-ops-overview", spaceId ?? "__all__", days] as const,
  embedOpsGaps: (spaceId: string | null, tenant?: string) =>
    ["odk", "hub", "embed-ops-gaps", spaceId ?? "__all__", tenant ?? ""] as const,
  embedOpsSessions: (
    spaceId: string | null,
    member?: string,
    customer?: string,
  ) =>
    [
      "odk",
      "hub",
      "embed-ops-sessions",
      spaceId ?? "__all__",
      member ?? "",
      customer ?? "",
    ] as const,
  embedOpsTranscript: (sessionId: string) =>
    ["odk", "hub", "embed-ops-transcript", sessionId] as const,
  embedConsultWhitelist: (spaceId: string | null) =>
    ["odk", "hub", "embed-consult-whitelist", spaceId ?? "__all__"] as const,
  embedOpsDebugCustomers: (
    spaceId: string | null,
    botId: string | null,
    q: string,
  ) =>
    [
      "odk",
      "hub",
      "embed-ops-debug-customers",
      spaceId ?? "__all__",
      botId ?? "__any__",
      q,
    ] as const,
} as const;

/**
 * Write or update a server-state cache entry in `odkQueryClient` while guaranteeing
 * deep structural sharing (`replaceEqualDeep`) so unchanged objects/arrays retain
 * their exact JS identity (`===`) and never trigger unnecessary React re-renders.
 */
export function setSharedQueryData<T>(
  queryKey: readonly unknown[],
  nextOrUpdater: T | ((prev: T) => T),
  fallback: T,
): T {
  const prev = odkQueryClient.getQueryData<T>(queryKey);
  const base = prev !== undefined ? prev : fallback;
  const candidate =
    typeof nextOrUpdater === "function"
      ? (nextOrUpdater as (curr: T) => T)(base)
      : nextOrUpdater;
  const shared =
    prev !== undefined ? (replaceEqualDeep(prev, candidate) as T) : candidate;
  if (prev !== undefined && Object.is(shared, prev)) {
    return prev;
  }
  odkQueryClient.setQueryData<T>(queryKey, shared);
  return shared;
}
