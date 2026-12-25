import { resolveCloudWebApiOrigin } from "./runtimeMode";
import type { CloudBot } from "./cloudClient";
import type { TaskCancelScope } from "./taskStatus";

export type CloudSocialProvider = "google" | "github";

export interface CloudAuthConfig {
  providers: CloudSocialProvider[];
  email: boolean;
}

export interface CloudWebUser {
  id: string;
  name: string;
  email: string;
  image?: string | null;
  username?: string | null;
}

export interface CloudWebMe {
  user: CloudWebUser;
  account?: { id: string; enabled: boolean } | null;
  accountId?: string | null;
  methods?: string[];
  personalKey?: string | null;
}

export interface CloudWebTeam {
  id: string;
  name: string;
  slug: string;
  handle?: string | null;
  key?: string | null;
  role?: string;
  org?: { id: string; name: string; slug: string } | null;
}

export type CloudRole = "owner" | "admin" | "member";

export interface CloudInviteSlot {
  slot: number;
  id?: string | null;
  state: "available" | "pending" | "joined" | "expired";
  expiresAt?: string | null;
  recipientName?: string | null;
}

export interface CloudInvitesResponse {
  limit: number;
  slots: CloudInviteSlot[];
}

export interface CloudCreatedInvite {
  id: string;
  slot: number;
  code?: string;
  shareText: string;
  expiresAt: string;
}

export interface CloudNotificationSettings {
  notifyAssigned?: boolean;
  notifyComments?: boolean;
  notifyMentions?: boolean;
  notifyDue?: boolean;
  notifyReports?: boolean;
  notifyAgents?: boolean;
  timeZone?: string | null;
  locale?: string | null;
}

export interface CloudApiKey {
  id: string;
  name: string;
  prefix: string;
  createdAt: string;
  lastUsedAt?: string | null;
  revokedAt?: string | null;
}

export interface CloudOrgRef {
  id: string;
  name: string;
  slug: string;
  role?: CloudRole;
  members?: number;
}

export interface CloudOrgTeam {
  id: string;
  name: string;
  handle: string;
  slug: string;
  members: number;
  role: CloudRole | null;
  requested: boolean;
}

export interface CloudOrgDetail {
  org: CloudOrgRef & { role: CloudRole; members: number };
  teams: CloudOrgTeam[];
}

export interface CloudOrgMember {
  userId: string;
  name: string;
  username?: string | null;
  email: string;
  image?: string | null;
  role: CloudRole;
  teams: Array<{ id: string; name: string; handle: string }>;
}

export interface CloudTeamMember {
  userId: string;
  name: string;
  username?: string | null;
  email: string;
  image?: string | null;
  role: string;
}

export interface CloudJoinRequest {
  userId: string;
  name: string;
  username?: string | null;
  email: string;
  createdAt: string;
}

export interface CloudPendingInvitation {
  id: string;
  email: string;
  role: string;
  status: string;
  expiresAt: string;
}

/** Feishu (feishu.cn) or its international edition, Lark (larksuite.com). */
export type CloudFeishuDomain = "feishu" | "lark";

/** An org's Feishu app. Its secrets are never sent back. */
export interface CloudFeishuApp {
  provider: "feishu";
  appId: string;
  domain: CloudFeishuDomain;
  botName: string | null;
  connectedAt: string;
  /** Where Feishu sends the groups' messages, and whether Offdesk takes them. */
  events?: { url: string; on: boolean; encrypted: boolean };
}

/** The group a Space posts its tasks' activity to. */
export interface CloudChatChannel {
  provider: "feishu";
  id: string;
  name: string;
  includeComments: boolean;
  includePm: boolean;
  /** Feishu refused the group (bot removed, secret revoked): `error` says why. */
  disconnected: boolean;
  error: string | null;
}

export interface CloudTeamChat {
  connection: { provider: "feishu"; botName: string | null } | null;
  channel: CloudChatChannel | null;
}

export interface CloudChatGroup {
  id: string;
  name: string;
}

/** Who the people in a Space's group are on Offdesk (`manual`: linked by hand, not by email). */
export interface CloudChatPeople {
  people: Array<{ id: string; name: string; userId: string | null; manual: boolean }>;
  members: Array<{ id: string; name: string }>;
}

export interface CloudConnectRequest {
  code: string;
  hubIdentity: string;
  expiresAt: string;
}

export interface CloudComment {
  id: string;
  body: string;
  createdAt: string;
  author: { id: string; name: string; username?: string | null; image?: string | null };
  via?: "app" | "mcp" | "ai";
  agent?: { id: string; name: string; machine: string } | null;
  /** On the comment just posted: the person's own Bots it handed the task to. */
  bots?: CloudBot[];
}

export interface CloudTopic {
  id: string;
  name: string;
  overview: string | null;
  org: { id: string; name: string; slug: string };
  visibility: "org" | "selected";
  progress: { tasks: number; done: number; docs: number };
  canManage: boolean;
  path: string;
  archivedAt: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface CloudTopicItem {
  id: string;
  ref?: string | null;
  name?: string;
  title?: string;
  kind?: "task" | "doc" | string;
  status: string;
  path?: string;
  addedAt?: string;
}

export interface CloudTopicPage {
  topic: CloudTopic;
  items: CloudTopicItem[];
  hidden?: Array<{ team: { id: string; name: string }; count: number; requested: boolean }>;
}

export interface CloudReport {
  id: string;
  period: "day" | "week";
  title: string;
  day: string;
  body: string | null;
  doc: { id: string; ref: string } | null;
  counts: { done?: number; review?: number; overdue?: number; archived?: number };
  createdAt: string;
}

export interface CloudTagCount {
  name: string;
  count: number;
}

export interface CloudArchivedTask {
  id: string;
  ref?: string | null;
  name?: string;
  title?: string;
  status: string;
  doneAt?: string | null;
  canceledAt?: string | null;
  archivedAt?: string | null;
  weeklyReport?: { id: string; ref: string } | null;
}

export interface CloudActivity {
  id: string;
  kind: string;
  via: "app" | "mcp" | "system";
  createdAt: string;
  taskId: string | null;
  team: string | null;
  actor: { id: string; name: string } | null;
  agent: { name: string } | null;
  data: {
    ref?: string | null;
    name?: string;
    from?: string | null;
    to?: string | null;
    fields?: string[];
    outcome?: string;
  };
}

export interface CloudDesignSystemSummary {
  id: string;
  name: string;
  description: string | null;
  version: number;
  default: boolean;
  palette?: string[];
  counts: {
    colors?: number;
    textStyles?: number;
    components?: number;
    assets?: number;
  };
  createdAt?: string;
  updatedAt?: string;
}

export interface CloudDesignSystemDetail extends CloudDesignSystemSummary {
  readme: string;
  tokens: {
    themes?: Array<{ id: string; name: string }>;
    colors?: Array<{ name: string; value: Record<string, string>; usage?: string }>;
  } | null;
  components: Array<{ name: string; summary: string | null; group: string | null; preview: string | null; height?: number }>;
  notes?: string[];
}

export interface CloudHubRun {
  id: string;
  bridgeId?: string;
  agent?: string;
  label?: string | null;
  cwd?: string;
  status: string;
  machine?: { id: string; name: string };
  task?: { id: string; ref?: string | null; name: string } | null;
  progress?: { current?: string | null; done: number; total: number } | null;
  endedAt?: string | null;
  updatedAt?: string;
}

export interface CloudWebTask {
  id: string;
  ref?: string | null;
  title: string;
  description?: string | null;
  text?: string | null;
  kind?: "task" | "doc" | string;
  status: string;
  teamId?: string | null;
  dueDate?: string | null;
  /** The rule of a repeating task. */
  recurrence?: string | null;
  updatedAt?: string;
  createdAt?: string;
}

export interface CloudNeedsYouOption {
  id?: string;
  label: string;
  description?: string | null;
}

export type CloudNeedsYouSource =
  | "agent-question"
  | "agent-review"
  | "agent-blocked"
  | "hub"
  | "review-task";

export interface CloudNeedsYouItem {
  id: string;
  source?: CloudNeedsYouSource;
  runId?: string;
  requestId?: string;
  requestKind?: string;
  taskId?: string | null;
  taskRef?: string | null;
  taskTitle?: string | null;
  teamName?: string | null;
  agent?: string | null;
  computer?: string | null;
  kind?: string;
  question?: string | null;
  prompt?: string | null;
  summary?: string | null;
  links?: string[];
  options?: (string | CloudNeedsYouOption)[];
  createdAt?: string;
}

export interface CloudBridgeDevice {
  id: string;
  name?: string | null;
  hostname?: string | null;
  online?: boolean;
  connected?: boolean;
  lastSeenAt?: string | null;
  machines?: Array<{ id: string; name: string; os?: string | null; online?: boolean }>;
}

export interface CloudOAuthPublicClient {
  client_name?: string;
  client_uri?: string;
  logo_uri?: string;
}

export interface CloudTeamInvitation {
  id?: string;
  organizationId: string;
  organizationName: string;
  inviterEmail: string;
  email: string;
}

export interface CloudPublicDoc {
  title: string;
  text: string | null;
  updatedAt: string;
  images: Array<{ url: string; width: number; height: number }>;
}

export interface CloudPublicCanvasBoard {
  id: string;
  title?: string;
  name?: string;
  w?: number;
  h?: number;
  width?: number;
  height?: number;
  url?: string;
  src?: string;
  html?: string;
}

export interface CloudPublicCanvas {
  id: string;
  title: string;
  updatedAt?: string;
  boards?: CloudPublicCanvasBoard[];
  artboards?: CloudPublicCanvasBoard[];
}

/** A draft someone shared from their own computer: a page at a signed address on another origin. */
export interface CloudPublicPage {
  title: string;
  updatedAt: string;
  url: string | null;
}

export interface CloudReleaseAsset {
  name: string;
  size: number | null;
  url: string;
}

export interface CloudUnifiedAppRelease {
  version: string | null;
  tag: string | null;
  releasedAt: string | null;
  releaseUrl: string;
  iosTestFlightUrl: string;
  fallback: boolean;
  files: {
    mac?: CloudReleaseAsset;
    windows?: CloudReleaseAsset;
    windowsMsi?: CloudReleaseAsset;
    linuxAppImage?: CloudReleaseAsset;
    linuxDeb?: CloudReleaseAsset;
    linuxRpm?: CloudReleaseAsset;
    androidArm64?: CloudReleaseAsset;
    androidUniversal?: CloudReleaseAsset;
  };
}

export class CloudWebApiError extends Error {
  readonly status: number;
  readonly code?: string;
  constructor(message: string, status: number, code?: string) {
    super(message);
    this.name = "CloudWebApiError";
    this.status = status;
    this.code = code;
  }
}

export interface CloudWebClientOptions {
  apiOrigin?: string;
  fetchImpl?: typeof fetch;
  /**
   * The app's Cloud token (OAuth access token or `odk_…` key). With it, requests carry
   * `Authorization: Bearer` instead of the website's cookie session, so the native app
   * can show the same account, org and member pages.
   */
  getToken?: () => string | null | undefined;
  /**
   * The page's query string, where an MCP client's OAuth flow carries its signed request
   * (`/sign-in?…&sig=…`, `/oauth/consent?…`). Defaults to `window.location.search`.
   */
  getPageSearch?: () => string;
}

function normalizeTask(raw: Record<string, unknown>): CloudWebTask {
  const title =
    (typeof raw.title === "string" && raw.title) ||
    (typeof raw.name === "string" && raw.name) ||
    (typeof raw.ref === "string" && raw.ref) ||
    "";
  const description = typeof raw.description === "string" ? raw.description : null;
  const text = typeof raw.text === "string" ? raw.text : description;
  const teamObj = raw.team && typeof raw.team === "object" ? (raw.team as { id?: string }) : null;
  return {
    ...(raw as unknown as CloudWebTask),
    id: String(raw.id ?? ""),
    ref: typeof raw.ref === "string" ? raw.ref : null,
    title,
    description,
    text,
    kind: typeof raw.kind === "string" ? raw.kind : undefined,
    status: typeof raw.status === "string" ? raw.status : "not-started",
    teamId: typeof raw.teamId === "string" ? raw.teamId : teamObj?.id ?? null,
  };
}

function normalizeNeedsYouEntry(raw: Record<string, unknown>): CloudNeedsYouItem {
  // Real offdesk-cloud nested NeedsYouItem: { kind: "question"|"review"|"blocked", at, task: {...}, run: {...} }
  const nestedTask = raw.task && typeof raw.task === "object" ? (raw.task as Record<string, unknown>) : null;
  const nestedRun = raw.run && typeof raw.run === "object" ? (raw.run as Record<string, unknown>) : null;

  if (nestedTask && nestedRun) {
    const runAgent = nestedRun.agent && typeof nestedRun.agent === "object" ? (nestedRun.agent as Record<string, unknown>) : null;
    const runReq = nestedRun.request && typeof nestedRun.request === "object" ? (nestedRun.request as Record<string, unknown>) : null;
    const taskTeam = nestedTask.team && typeof nestedTask.team === "object" ? (nestedTask.team as Record<string, unknown>) : null;
    const kind = typeof raw.kind === "string" ? raw.kind : "question";
    const source: CloudNeedsYouSource =
      kind === "review" ? "agent-review" : kind === "blocked" ? "agent-blocked" : "agent-question";
    const runId = String(nestedRun.id ?? "");
    const reqId = runReq?.id ? String(runReq.id) : undefined;
    const prompt = typeof runReq?.prompt === "string" ? runReq.prompt : null;
    const summary = typeof nestedRun.summary === "string" ? nestedRun.summary : null;
    const options = Array.isArray(runReq?.options) ? (runReq.options as CloudNeedsYouOption[]) : undefined;
    const links = Array.isArray(nestedRun.links) ? (nestedRun.links as string[]) : undefined;

    return {
      id: `${kind}:${runId}:${reqId ?? ""}`,
      source,
      runId,
      requestId: reqId,
      requestKind: typeof runReq?.kind === "string" ? runReq.kind : undefined,
      taskId: nestedTask.id ? String(nestedTask.id) : null,
      taskRef: typeof nestedTask.ref === "string" ? nestedTask.ref : null,
      taskTitle: typeof nestedTask.name === "string" ? nestedTask.name : null,
      teamName: typeof taskTeam?.name === "string" ? taskTeam.name : null,
      agent: typeof runAgent?.name === "string" ? runAgent.name : null,
      computer: typeof runAgent?.machine === "string" ? runAgent.machine : null,
      kind,
      question: prompt ?? summary,
      prompt: prompt ?? summary,
      summary,
      links,
      options,
      createdAt: typeof raw.at === "string" ? raw.at : undefined,
    };
  }

  // Fallback for already-flat items (tests or alternate backends)
  return raw as unknown as CloudNeedsYouItem;
}

function normalizeHubWaitingRun(raw: Record<string, unknown>): CloudNeedsYouItem | null {
  const req = raw.request && typeof raw.request === "object" ? (raw.request as Record<string, unknown>) : null;
  if (!req || req.answer_sent_at_ms) return null;
  const machine = raw.machine && typeof raw.machine === "object" ? (raw.machine as Record<string, unknown>) : null;
  const task = raw.task && typeof raw.task === "object" ? (raw.task as Record<string, unknown>) : null;
  const taskTeam = task?.team && typeof task.team === "object" ? (task.team as Record<string, unknown>) : null;
  const progress = raw.progress && typeof raw.progress === "object" ? (raw.progress as Record<string, unknown>) : null;
  const runId = String(raw.id ?? "");
  const reqId = req.id ? String(req.id) : undefined;
  const createdMs = typeof req.created_at_ms === "number" ? req.created_at_ms : null;

  return {
    id: `hub:${runId}:${reqId ?? ""}`,
    source: "hub",
    runId,
    requestId: reqId,
    requestKind: typeof req.kind === "string" ? req.kind : "approval",
    taskId: task?.id ? String(task.id) : null,
    taskRef: typeof task?.ref === "string" ? task.ref : null,
    taskTitle:
      (typeof task?.name === "string" && task.name) ||
      (typeof raw.label === "string" && raw.label) ||
      (typeof machine?.name === "string" && machine.name) ||
      null,
    teamName: typeof taskTeam?.name === "string" ? taskTeam.name : null,
    agent: typeof raw.agent === "string" ? raw.agent : null,
    computer: typeof machine?.name === "string" ? machine.name : null,
    kind: "hub",
    question:
      (typeof req.prompt === "string" && req.prompt) ||
      (typeof progress?.current === "string" && progress.current) ||
      null,
    prompt: typeof req.prompt === "string" ? req.prompt : null,
    options: Array.isArray(req.options) ? (req.options as CloudNeedsYouOption[]) : undefined,
    createdAt: createdMs ? new Date(createdMs).toISOString() : typeof raw.updatedAt === "string" ? raw.updatedAt : undefined,
  };
}

function normalizeReviewTask(raw: Record<string, unknown>): CloudNeedsYouItem | null {
  const task = raw.task && typeof raw.task === "object" ? (raw.task as Record<string, unknown>) : null;
  if (!task?.id) return null;
  const taskTeam = task.team && typeof task.team === "object" ? (task.team as Record<string, unknown>) : null;
  return {
    id: `review-task:${String(task.id)}`,
    source: "review-task",
    taskId: String(task.id),
    taskRef: typeof task.ref === "string" ? task.ref : null,
    taskTitle: typeof task.name === "string" ? task.name : null,
    teamName: typeof taskTeam?.name === "string" ? taskTeam.name : null,
    kind: "review",
    createdAt: typeof raw.at === "string" ? raw.at : undefined,
  };
}

/**
 * The signed OAuth authorization request in a page's query, as better-auth's
 * `oauthProviderClient` sends it back: `sig`, the `ba_param` list and the parameters it
 * names. Sign-in, sign-up and consent must carry it, or the server can't resume the MCP
 * client's authorization ("missing oauth query" → invalid_request).
 */
export function signedOAuthQuery(search: string): string | undefined {
  const params = new URLSearchParams(search.startsWith("?") ? search.slice(1) : search);
  if (!params.has("sig")) return undefined;
  const names = new Set(params.getAll("ba_param"));
  if (!names.size) return undefined;
  const signed = new URLSearchParams();
  for (const [key, value] of params) {
    if (key === "sig" || key === "ba_param" || names.has(key)) signed.append(key, value);
  }
  return signed.toString();
}

export function createCloudWebClient(options: CloudWebClientOptions = {}) {
  const apiOrigin = (options.apiOrigin ?? resolveCloudWebApiOrigin()).replace(/\/+$/, "");
  const fetcher = options.fetchImpl ?? globalThis.fetch.bind(globalThis);
  const pageSearch = () => options.getPageSearch?.() ?? (typeof window !== "undefined" ? window.location?.search ?? "" : "");
  /** Adds the page's signed OAuth request, when there is one, to a better-auth call. */
  const withOAuthQuery = <B extends Record<string, unknown>>(body: B): B & { oauth_query?: string } => {
    const oauthQuery = signedOAuthQuery(pageSearch());
    return oauthQuery ? { ...body, oauth_query: oauthQuery } : body;
  };

  const buildUrl = (path: string) => {
    const clean = path.startsWith("/") ? path : `/${path}`;
    if (!apiOrigin) return clean;
    // Same-origin relative calls avoid unnecessary preflight when running directly on offdesk.so
    if (typeof window !== "undefined" && window.location?.origin === apiOrigin) {
      return clean;
    }
    return `${apiOrigin}${clean}`;
  };

  async function request<T>(method: "GET" | "POST" | "PUT" | "PATCH" | "DELETE", path: string, body?: unknown): Promise<T> {
    const hasBody = body !== undefined;
    const token = options.getToken?.()?.trim();
    const res = await fetcher(buildUrl(path), {
      method,
      credentials: token ? "omit" : "include",
      headers: {
        Accept: "application/json",
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
        ...(hasBody ? { "Content-Type": "application/json" } : {}),
      },
      ...(hasBody ? { body: JSON.stringify(body) } : {}),
    });

    const text = await res.text();
    let parsed: Record<string, unknown> | null = null;
    try {
      parsed = text ? (JSON.parse(text) as Record<string, unknown>) : null;
    } catch {
      parsed = null;
    }

    if (!res.ok) {
      const code =
        typeof parsed?.code === "string"
          ? parsed.code
          : typeof parsed?.error === "string"
            ? parsed.error
            : undefined;
      const message =
        typeof parsed?.message === "string"
          ? parsed.message
          : code ?? `Request failed (${res.status})`;
      throw new CloudWebApiError(message, res.status, code);
    }

    return (parsed ?? {}) as T;
  }

  return {
    apiOrigin,

    getAuthConfig: () => request<CloudAuthConfig>("GET", "/api/auth-config"),

    async getMe(): Promise<CloudWebMe | null> {
      try {
        return await request<CloudWebMe>("GET", "/api/me");
      } catch (err) {
        if (err instanceof CloudWebApiError && err.status === 401) return null;
        throw err;
      }
    },

    signInEmail: (input: { email: string; password: string; callbackURL?: string }) =>
      request<{ redirect?: boolean; url?: string; user?: CloudWebUser }>("POST", "/api/auth/sign-in/email", withOAuthQuery({
        email: input.email,
        password: input.password,
        ...(input.callbackURL ? { callbackURL: input.callbackURL } : {}),
      })),

    signUpEmail: (input: { name: string; email: string; password: string; callbackURL?: string }) =>
      request<{ redirect?: boolean; url?: string; user?: CloudWebUser }>("POST", "/api/auth/sign-up/email", withOAuthQuery({
        name: input.name,
        email: input.email,
        password: input.password,
        ...(input.callbackURL ? { callbackURL: input.callbackURL } : {}),
      })),

    signInSocial: (input: { provider: CloudSocialProvider; callbackURL: string; errorCallbackURL: string }) =>
      request<{ url?: string; redirect?: boolean }>("POST", "/api/auth/sign-in/social", withOAuthQuery({ ...input })),

    signOut: () => request<Record<string, unknown>>("POST", "/api/auth/sign-out", {}),

    requestPasswordReset: (input: { email: string; redirectTo?: string }) =>
      request<Record<string, unknown>>("POST", "/api/auth/request-password-reset", {
        email: input.email,
        redirectTo: input.redirectTo ?? "/reset-password",
      }),

    resetPassword: (input: { newPassword: string; token: string }) =>
      request<Record<string, unknown>>("POST", "/api/auth/reset-password", input),

    getOAuthPublicClient: (clientId: string) =>
      request<CloudOAuthPublicClient>("GET", `/api/auth/oauth2/public-client?client_id=${encodeURIComponent(clientId)}`),

    respondOAuthConsent: (accept: boolean) =>
      request<{ redirect?: boolean; url?: string; redirectURI?: string }>("POST", "/api/auth/oauth2/consent", withOAuthQuery({ accept })),

    getTeamInvitation: (id: string) =>
      request<CloudTeamInvitation>("GET", `/api/auth/organization/get-invitation?id=${encodeURIComponent(id)}`),

    acceptTeamInvitation: (invitationId: string) =>
      request<Record<string, unknown>>("POST", "/api/auth/organization/accept-invitation", { invitationId }),

    rejectTeamInvitation: (invitationId: string) =>
      request<Record<string, unknown>>("POST", "/api/auth/organization/reject-invitation", { invitationId }),

    getPublicDoc: (token: string) =>
      request<CloudPublicDoc>("GET", `/api/public/docs/${encodeURIComponent(token)}`),

    getPublicCanvas: (token: string) =>
      request<CloudPublicCanvas>("GET", `/api/public/canvases/${encodeURIComponent(token)}`),

    getPublicPage: (token: string) =>
      request<CloudPublicPage>("GET", `/api/public/pages/${encodeURIComponent(token)}`),

    getUnifiedAppRelease: () =>
      request<CloudUnifiedAppRelease>("GET", "/api/app-release"),

    redeemInvitation: (invitation: string) =>
      request<{ account: { id: string; enabled: boolean } }>("POST", "/api/access", { invitation }),

    submitWaitlist: (input: { email: string; lang: "zh" | "en" }) =>
      request<{ ok: boolean; already?: boolean }>("POST", "/api/waitlist", input),

    listTeams: async (): Promise<CloudWebTeam[]> => {
      const res = await request<{ teams?: CloudWebTeam[] }>("GET", "/api/teams");
      return Array.isArray(res.teams) ? res.teams : [];
    },

    setActiveTeam: (teamId: string | null) =>
      request<Record<string, unknown>>("POST", "/api/auth/organization/set-active", {
        organizationId: teamId,
      }),

    listTasks: async (teamId?: string | null): Promise<CloudWebTask[]> => {
      const qs = teamId ? `?team=${encodeURIComponent(teamId)}` : "";
      const res = await request<Record<string, unknown>[] | { tasks?: Record<string, unknown>[] }>("GET", `/api/tasks${qs}`);
      const list = Array.isArray(res) ? res : Array.isArray(res.tasks) ? res.tasks : [];
      return list.map(normalizeTask);
    },

    listDocs: async (teamId?: string | null): Promise<CloudWebTask[]> => {
      const params = new URLSearchParams({ kind: "doc" });
      if (teamId) params.set("team", teamId);
      const res = await request<Record<string, unknown>[] | { tasks?: Record<string, unknown>[]; docs?: Record<string, unknown>[] }>(
        "GET",
        `/api/tasks?${params.toString()}`,
      );
      const list = Array.isArray(res)
        ? res
        : Array.isArray(res.docs)
          ? res.docs
          : Array.isArray(res.tasks)
            ? res.tasks
            : [];
      return list.map(normalizeTask);
    },

    createTask: async (input: {
      title: string;
      description?: string;
      teamId?: string | null;
      status?: string;
      kind?: "task" | "doc";
    }): Promise<CloudWebTask> => {
      const res = await request<Record<string, unknown>>("POST", "/api/tasks", {
        name: input.title,
        title: input.title,
        ...(input.kind ? { kind: input.kind } : {}),
        ...(input.description ? { description: input.description } : {}),
        ...(input.teamId ? { teamId: input.teamId } : {}),
        ...(input.status ? { status: input.status } : {}),
      });
      return normalizeTask(res);
    },

    updateTask: async (input: {
      id: string;
      status?: string;
      /** With `canceled` on a repeating task: only this one, or all of them (default). */
      cancelScope?: TaskCancelScope;
      title?: string;
      name?: string;
      description?: string;
      text?: string;
    }): Promise<CloudWebTask> => {
      const res = await request<Record<string, unknown>>("PUT", "/api/tasks", {
        id: input.id,
        ...(input.status ? { status: input.status } : {}),
        ...(input.cancelScope ? { cancelScope: input.cancelScope } : {}),
        ...(input.name || input.title ? { name: input.name ?? input.title } : {}),
        ...(input.description !== undefined || input.text !== undefined
          ? { description: input.description ?? input.text }
          : {}),
      });
      return normalizeTask(res);
    },

    listNeedsYou: async (): Promise<CloudNeedsYouItem[]> => {
      const [agentRes, hubRes, reviewTasksRes] = await Promise.all([
        request<Record<string, unknown>[] | { items?: Record<string, unknown>[] }>("GET", "/api/needs-you").catch(() => []),
        request<Record<string, unknown>[] | { runs?: Record<string, unknown>[] }>("GET", "/api/hub-runs?waiting=1").catch(() => []),
        request<Record<string, unknown>[]>("GET", "/api/needs-you/tasks").catch(() => []),
      ]);
      const agentRaw = Array.isArray(agentRes) ? agentRes : Array.isArray(agentRes.items) ? agentRes.items : [];
      const hubRaw = Array.isArray(hubRes) ? hubRes : Array.isArray(hubRes.runs) ? hubRes.runs : [];
      const reviewRaw = Array.isArray(reviewTasksRes) ? reviewTasksRes : [];

      const items: CloudNeedsYouItem[] = [
        ...agentRaw.map(normalizeNeedsYouEntry),
        ...hubRaw.map(normalizeHubWaitingRun).filter((x): x is CloudNeedsYouItem => x !== null),
        ...reviewRaw.map(normalizeReviewTask).filter((x): x is CloudNeedsYouItem => x !== null),
      ];
      return items.sort((a, b) => (b.createdAt ?? "").localeCompare(a.createdAt ?? ""));
    },

    answerRequest: (requestId: string, body: { optionId?: string; option?: string; text?: string; approve?: boolean }) =>
      request<Record<string, unknown>>("POST", `/api/agent-requests/${encodeURIComponent(requestId)}/answer`, {
        ...(body.optionId ? { optionId: body.optionId } : {}),
        ...(body.text ? { text: body.text } : {}),
      }),

    reviewRun: (runId: string, body: { approve: true } | { note: string }) =>
      request<Record<string, unknown>>("POST", `/api/agent-runs/${encodeURIComponent(runId)}/review`, body),

    answerHubRun: (runId: string, body: { approve: boolean } | { optionId: string } | { text: string }) =>
      request<Record<string, unknown>>("POST", `/api/hub-runs/${encodeURIComponent(runId)}/answer`, body),

    listBridges: async (): Promise<CloudBridgeDevice[]> => {
      const res = await request<Record<string, unknown>[] | { bridges?: Record<string, unknown>[] }>("GET", "/api/bridges");
      const list = Array.isArray(res) ? res : Array.isArray(res.bridges) ? res.bridges : [];
      return list.map((raw) => {
        const machines = Array.isArray(raw.machines)
          ? (raw.machines as Array<{ id: string; name: string; os?: string | null; online?: boolean }>)
          : [];
        const online =
          typeof raw.online === "boolean"
            ? raw.online
            : typeof raw.connected === "boolean"
              ? raw.connected
              : machines.some((m) => m.online);
        return {
          id: String(raw.id ?? ""),
          name:
            (typeof raw.name === "string" && raw.name) ||
            machines[0]?.name ||
            (typeof raw.hostname === "string" && raw.hostname) ||
            String(raw.id ?? ""),
          hostname: typeof raw.hostname === "string" ? raw.hostname : machines[0]?.os ?? null,
          online,
          connected: typeof raw.connected === "boolean" ? raw.connected : online,
          lastSeenAt: typeof raw.lastSeenAt === "string" ? raw.lastSeenAt : null,
          machines,
        };
      });
    },

    linkSocial: (input: { provider: CloudSocialProvider; callbackURL: string; errorCallbackURL: string }) =>
      request<{ url?: string; redirect?: boolean }>("POST", "/api/auth/link-social", input),

    renameMyKey: (key: string) =>
      request<{ key: string }>("PATCH", "/api/me/key", { key }),

    listInvites: () => request<CloudInvitesResponse>("GET", "/api/invites"),

    createInvite: (slot: number) =>
      request<CloudCreatedInvite>("POST", "/api/invites", { slot }),

    revokeInvite: (inviteId: string) =>
      request<Record<string, unknown>>("DELETE", `/api/invites/${encodeURIComponent(inviteId)}`),

    getNotificationSettings: () =>
      request<CloudNotificationSettings>("GET", "/api/settings/notifications"),

    async saveNotificationSettings(
      patch: Partial<CloudNotificationSettings> & { timeZoneConfirmed?: boolean },
    ): Promise<CloudNotificationSettings> {
      try {
        return await request<CloudNotificationSettings>("PATCH", "/api/settings/notifications", patch);
      } catch (err) {
        if (err instanceof CloudWebApiError && err.status === 405) {
          return request<CloudNotificationSettings>("PUT", "/api/settings/notifications", patch);
        }
        throw err;
      }
    },

    listApiKeys: async (): Promise<CloudApiKey[]> => {
      const res = await request<{ keys?: CloudApiKey[] }>("GET", "/api/settings/api-keys");
      return Array.isArray(res.keys) ? res.keys : [];
    },

    createApiKey: (name: string) =>
      request<CloudApiKey & { key: string }>("POST", "/api/settings/api-keys", { name }),

    revokeApiKey: (keyId: string) =>
      request<CloudApiKey>("DELETE", `/api/settings/api-keys/${encodeURIComponent(keyId)}`),

    listOrgs: async (): Promise<CloudOrgRef[]> => {
      const res = await request<{ orgs?: CloudOrgRef[] }>("GET", "/api/orgs");
      return Array.isArray(res.orgs) ? res.orgs : [];
    },

    getOrg: (org: string) =>
      request<CloudOrgDetail>("GET", `/api/orgs/${encodeURIComponent(org)}`),

    renameOrg: (org: string, data: { name?: string; slug?: string }) =>
      request<{ org: CloudOrgRef }>("PATCH", `/api/orgs/${encodeURIComponent(org)}`, data),

    listOrgMembers: async (org: string): Promise<CloudOrgMember[]> => {
      const res = await request<{ members?: CloudOrgMember[] }>("GET", `/api/orgs/${encodeURIComponent(org)}/members`);
      return Array.isArray(res.members) ? res.members : [];
    },

    setOrgRole: (org: string, userId: string, role: CloudRole) =>
      request<Record<string, unknown>>("PATCH", `/api/orgs/${encodeURIComponent(org)}/members/${encodeURIComponent(userId)}`, { role }),

    removeOrgMember: (org: string, userId: string) =>
      request<Record<string, unknown>>("DELETE", `/api/orgs/${encodeURIComponent(org)}/members/${encodeURIComponent(userId)}`),

    listTeamMembers: async (teamId: string): Promise<CloudTeamMember[]> => {
      const res = await request<{ members?: CloudTeamMember[] }>("GET", `/api/teams/${encodeURIComponent(teamId)}/members`);
      return Array.isArray(res.members) ? res.members : [];
    },

    addTeamMember: (teamId: string, user: string, role: "member" | "admin" = "member") =>
      request<Record<string, unknown>>("POST", `/api/teams/${encodeURIComponent(teamId)}/members`, { user, role }),

    setTeamRole: (teamId: string, userId: string, role: CloudRole) =>
      request<Record<string, unknown>>("PATCH", `/api/teams/${encodeURIComponent(teamId)}/members/${encodeURIComponent(userId)}`, { role }),

    removeTeamMember: (teamId: string, userId: string) =>
      request<Record<string, unknown>>("DELETE", `/api/teams/${encodeURIComponent(teamId)}/members/${encodeURIComponent(userId)}`),

    listJoinRequests: async (teamId: string): Promise<CloudJoinRequest[]> => {
      const res = await request<{ requests?: CloudJoinRequest[] }>("GET", `/api/teams/${encodeURIComponent(teamId)}/join-requests`);
      return Array.isArray(res.requests) ? res.requests : [];
    },

    approveJoinRequest: (teamId: string, userId: string) =>
      request<Record<string, unknown>>("POST", `/api/teams/${encodeURIComponent(teamId)}/join-requests/${encodeURIComponent(userId)}`),

    declineJoinRequest: (teamId: string, userId: string) =>
      request<Record<string, unknown>>("DELETE", `/api/teams/${encodeURIComponent(teamId)}/join-requests/${encodeURIComponent(userId)}`),

    listTeamInvitations: async (teamId: string): Promise<CloudPendingInvitation[]> => {
      const res = await request<{ invitations?: CloudPendingInvitation[] }>("GET", `/api/teams/${encodeURIComponent(teamId)}/invitations`);
      return Array.isArray(res.invitations) ? res.invitations : [];
    },

    inviteToTeam: (teamId: string, email: string, role: "member" | "admin") =>
      request<{ invitation: CloudPendingInvitation }>("POST", `/api/teams/${encodeURIComponent(teamId)}/invitations`, { email, role }),

    cancelTeamInvitation: (teamId: string, invitationId: string) =>
      request<Record<string, unknown>>("DELETE", `/api/teams/${encodeURIComponent(teamId)}/invitations/${encodeURIComponent(invitationId)}`),

    renameTeam: (teamId: string, data: { name?: string; key?: string; handle?: string }) =>
      request<{ team: { id: string; name: string; key: string } }>("PATCH", `/api/teams/${encodeURIComponent(teamId)}`, data),

    leaveTeam: (teamId: string) =>
      request<Record<string, unknown>>("POST", `/api/teams/${encodeURIComponent(teamId)}/leave`),

    deleteTeam: (teamId: string, name: string) =>
      request<Record<string, unknown>>("DELETE", `/api/teams/${encodeURIComponent(teamId)}`, { name }),

    // 同步到 IM: the org's Feishu app (its owners and admins), and the group a Space posts to
    async getOrgFeishu(org: string): Promise<CloudFeishuApp | null> {
      const res = await request<{ feishu?: CloudFeishuApp | null }>("GET", `/api/orgs/${encodeURIComponent(org)}/chat`);
      return res.feishu ?? null;
    },

    async connectOrgFeishu(
      org: string,
      data: { appId: string; appSecret: string; domain: CloudFeishuDomain },
    ): Promise<CloudFeishuApp> {
      return (await request<{ feishu: CloudFeishuApp }>("PUT", `/api/orgs/${encodeURIComponent(org)}/chat/feishu`, data)).feishu;
    },

    /** An empty token stops taking messages from Feishu. */
    async setOrgFeishuEvents(
      org: string,
      data: { verificationToken: string; encryptKey: string },
    ): Promise<CloudFeishuApp> {
      return (await request<{ feishu: CloudFeishuApp }>("PUT", `/api/orgs/${encodeURIComponent(org)}/chat/feishu/events`, data)).feishu;
    },

    disconnectOrgFeishu: (org: string) =>
      request<Record<string, unknown>>("DELETE", `/api/orgs/${encodeURIComponent(org)}/chat/feishu`),

    getTeamChat: (teamId: string) =>
      request<CloudTeamChat>("GET", `/api/teams/${encodeURIComponent(teamId)}/chat`),

    async listTeamChatGroups(teamId: string): Promise<CloudChatGroup[]> {
      const res = await request<{ groups?: CloudChatGroup[] }>("GET", `/api/teams/${encodeURIComponent(teamId)}/chat/groups`);
      return res.groups ?? [];
    },

    /** What's left out keeps its value; without `chatId` the group stays. */
    async connectTeamChat(
      teamId: string,
      data: { chatId?: string; includeComments?: boolean; includePm?: boolean },
    ): Promise<CloudChatChannel> {
      return (await request<{ channel: CloudChatChannel }>("PUT", `/api/teams/${encodeURIComponent(teamId)}/chat`, data)).channel;
    },

    disconnectTeamChat: (teamId: string) =>
      request<Record<string, unknown>>("DELETE", `/api/teams/${encodeURIComponent(teamId)}/chat`),

    listTeamChatPeople: (teamId: string) =>
      request<CloudChatPeople>("GET", `/api/teams/${encodeURIComponent(teamId)}/chat/people`),

    /** `userId` null unlinks. */
    linkTeamChatPerson: (teamId: string, personId: string, userId: string | null) =>
      request<CloudChatPeople>(
        "PUT",
        `/api/teams/${encodeURIComponent(teamId)}/chat/people/${encodeURIComponent(personId)}`,
        { userId },
      ),

    getConnectRequest: (code: string) =>
      request<CloudConnectRequest>("GET", `/api/connect/${encodeURIComponent(code)}`),

    approveConnect: (code: string) =>
      request<{ hub: { id: string; hostname: string } }>("POST", "/api/connect", { code }),

    getTask: async (idOrRef: string, team?: string | null) => {
      const raw = await request<Record<string, unknown>>(
        "GET",
        `/api/tasks/${encodeURIComponent(idOrRef)}${team ? `?team=${encodeURIComponent(team)}` : ""}`,
      );
      return normalizeTask(raw) as CloudWebTask & { name?: string; publicToken?: string | null; tags?: string[] };
    },

    shareDoc: (taskId: string, shared: boolean) =>
      request<CloudWebTask & { publicToken?: string | null }>(
        "PUT",
        `/api/tasks/${encodeURIComponent(taskId)}/public`,
        { public: shared },
      ),

    listComments: async (taskId: string): Promise<CloudComment[]> => {
      const res = await request<CloudComment[] | { comments?: CloudComment[] }>(
        "GET",
        `/api/tasks/${encodeURIComponent(taskId)}/comments`,
      );
      if (Array.isArray(res)) return res;
      return Array.isArray(res.comments) ? res.comments : [];
    },

    /** The person's own Bots a comment can mention; none from an older Cloud. */
    listMyBots: async (): Promise<CloudBot[]> => {
      const rows = await request<CloudBot[]>("GET", "/api/bots").catch(() => []);
      return Array.isArray(rows) ? rows : [];
    },

    addComment: (taskId: string, body: string) =>
      request<CloudComment>("POST", `/api/tasks/${encodeURIComponent(taskId)}/comments`, {
        body,
        attachmentIds: [],
        bots: true,
      }),

    listTopics: async (org: string, archived = false): Promise<CloudTopic[]> => {
      const params = new URLSearchParams({ org, ...(archived ? { archived: "1" } : {}) });
      const res = await request<{ topics?: CloudTopic[] }>("GET", `/api/topics?${params.toString()}`);
      return Array.isArray(res.topics) ? res.topics : [];
    },

    getTopic: (topicId: string) =>
      request<CloudTopicPage>("GET", `/api/topics/${encodeURIComponent(topicId)}`),

    createTopic: async (org: string, fields: { name: string; overview?: string | null; visibility?: "org" | "selected" }) => {
      const res = await request<{ topic: CloudTopic }>("POST", "/api/topics", { org, ...fields });
      return res.topic;
    },

    updateTopic: async (topicId: string, fields: { name?: string; overview?: string | null; archived?: boolean }) => {
      const res = await request<{ topic: CloudTopic }>("PATCH", `/api/topics/${encodeURIComponent(topicId)}`, fields);
      return res.topic;
    },

    listReports: (scope: string, before?: string) =>
      request<{ reports: CloudReport[]; next: string | null }>(
        "GET",
        `/api/reports?team=${encodeURIComponent(scope)}${before ? `&before=${encodeURIComponent(before)}` : ""}`,
      ),

    listTags: async (scope: string): Promise<CloudTagCount[]> => {
      const res = await request<{ tags?: CloudTagCount[] }>("GET", `/api/tags?team=${encodeURIComponent(scope)}`);
      return Array.isArray(res.tags) ? res.tags : [];
    },

    createTag: async (scope: string, name: string): Promise<CloudTagCount[]> => {
      const res = await request<{ tags?: CloudTagCount[] }>("POST", `/api/tags?team=${encodeURIComponent(scope)}`, { name });
      return Array.isArray(res.tags) ? res.tags : [];
    },

    renameTag: async (scope: string, from: string, to: string): Promise<CloudTagCount[]> => {
      const res = await request<{ tags?: CloudTagCount[] }>("PUT", `/api/tags?team=${encodeURIComponent(scope)}`, { from, to });
      return Array.isArray(res.tags) ? res.tags : [];
    },

    deleteTag: async (scope: string, name: string): Promise<CloudTagCount[]> => {
      const params = new URLSearchParams({ team: scope, name });
      const res = await request<{ tags?: CloudTagCount[] }>("DELETE", `/api/tags?${params.toString()}`);
      return Array.isArray(res.tags) ? res.tags : [];
    },

    listArchived: (scope: string, params: { search?: string; before?: string } = {}) => {
      const qs = new URLSearchParams({ archived: "only", team: scope });
      if (params.search) qs.set("search", params.search);
      if (params.before) qs.set("before", params.before);
      return request<{ tasks: CloudArchivedTask[]; next: string | null; total?: number }>("GET", `/api/tasks?${qs.toString()}`);
    },

    unarchiveTask: (taskId: string) =>
      request<CloudWebTask>("POST", `/api/tasks/${encodeURIComponent(taskId)}/unarchive`),

    listActivityLog: (params: { before?: string; team?: string; via?: "app" | "mcp" } = {}) => {
      const qs = new URLSearchParams();
      if (params.before) qs.set("before", params.before);
      if (params.team) qs.set("team", params.team);
      if (params.via) qs.set("via", params.via);
      const suffix = qs.toString() ? `?${qs.toString()}` : "";
      return request<{ activities: CloudActivity[]; more: boolean }>("GET", `/api/activity-log${suffix}`);
    },

    listDesignSystems: async (teamId: string): Promise<CloudDesignSystemSummary[]> => {
      const res = await request<{ designSystems?: CloudDesignSystemSummary[] }>(
        "GET",
        `/api/teams/${encodeURIComponent(teamId)}/design-systems`,
      );
      return Array.isArray(res.designSystems) ? res.designSystems : [];
    },

    getDesignSystem: (systemId: string) =>
      request<CloudDesignSystemDetail>("GET", `/api/design-systems/${encodeURIComponent(systemId)}`),

    async importDesignSystem(
      teamId: string,
      file: Blob,
      options: { name?: string; makeDefault?: boolean } = {},
    ): Promise<CloudDesignSystemDetail> {
      const qs = new URLSearchParams();
      if (options.name) qs.set("name", options.name);
      if (options.makeDefault) qs.set("default", "1");
      const suffix = qs.toString() ? `?${qs.toString()}` : "";
      const res = await fetcher(buildUrl(`/api/teams/${encodeURIComponent(teamId)}/design-systems${suffix}`), {
        method: "POST",
        credentials: "include",
        headers: { Accept: "application/json", "Content-Type": "application/zip" },
        body: file,
      });
      const text = await res.text();
      const parsed = text ? (JSON.parse(text) as Record<string, unknown>) : {};
      if (!res.ok) {
        throw new CloudWebApiError(
          typeof parsed.message === "string" ? parsed.message : `Upload failed (${res.status})`,
          res.status,
          typeof parsed.code === "string" ? parsed.code : undefined,
        );
      }
      return parsed as unknown as CloudDesignSystemDetail;
    },

    updateDesignSystem: (systemId: string, patch: { name?: string; description?: string | null; default?: boolean }) =>
      request<CloudDesignSystemDetail>("PATCH", `/api/design-systems/${encodeURIComponent(systemId)}`, patch),

    deleteDesignSystem: (systemId: string) =>
      request<{ deleted: boolean }>("DELETE", `/api/design-systems/${encodeURIComponent(systemId)}`),

    listHubRuns: async (waiting = false): Promise<CloudHubRun[]> => {
      const suffix = waiting ? "?waiting=1" : "";
      const res = await request<CloudHubRun[] | { runs?: CloudHubRun[] }>("GET", `/api/hub-runs${suffix}`);
      if (Array.isArray(res)) return res;
      return Array.isArray(res.runs) ? res.runs : [];
    },
  };
}

export type CloudWebClient = ReturnType<typeof createCloudWebClient>;
