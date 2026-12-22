/**
 * The type server protocol: how the daemon starts and drives a local type
 * server (`entry.start`), and the Type API (`/api/open-artifacts.type.*`) the server
 * calls back.
 *
 * Start-up:
 *
 * 1. The daemon runs `entry.start` in the type folder with the
 *    {@link TypeServerEnv} variables.
 * 2. Within {@link READY_TIMEOUT_MS} the server prints one
 *    {@link ReadyLine} to stdout.
 * 3. The daemon probes `GET /__open-artifacts/health` every {@link HEALTH_INTERVAL_MS};
 *    after {@link HEALTH_MISSES} misses the server counts as stopped and is
 *    restarted with back-off, up to {@link MAX_RESTARTS} failures.
 *
 * Every `/__open-artifacts/*` call carries `Authorization: Bearer <OPEN_ARTIFACTS_SECRET>`.
 */

import type { ArtifactRequest, WakeRequestItem, WakeStatus, WakeThread, WakeVia } from './wake.ts';

/** How long a type server has to print its ready line, ms. */
export const READY_TIMEOUT_MS = 15_000;
/** Interval of health probes, ms. */
export const HEALTH_INTERVAL_MS = 30_000;
/** Missed probes after which a server counts as stopped. */
export const HEALTH_MISSES = 3;
/** Failed starts after which the daemon gives up on a type server. */
export const MAX_RESTARTS = 5;

/** Environment variables the daemon passes to a type server. */
export interface TypeServerEnv {
  /** Protocol version, `1`. */
  OPEN_ARTIFACTS_PROTOCOL: string;
  /** Type id. */
  OPEN_ARTIFACTS_TYPE: string;
  /** Absolute path of the type folder. */
  OPEN_ARTIFACTS_TYPE_DIR: string;
  /** Port to listen on (`0`: pick one). */
  OPEN_ARTIFACTS_PORT: string;
  /** Bearer secret of the `/__open-artifacts/*` routes. */
  OPEN_ARTIFACTS_SECRET: string;
  /** Base URL of the daemon. */
  OPEN_ARTIFACTS_DAEMON_URL: string;
  /**
   * The daemon's process id. A server ends itself once that process is gone: on Windows a daemon that is stopped from
   * outside gets no chance to stop its servers. Left out by a daemon older than this variable.
   */
  OPEN_ARTIFACTS_DAEMON_PID?: string;
  /** Bearer token of the Type API. */
  OPEN_ARTIFACTS_TYPE_TOKEN: string;
  /** Folder the server may keep state in. */
  OPEN_ARTIFACTS_STATE_DIR: string;
  /** The scope the type was found in (`TypeScope`). */
  OPEN_ARTIFACTS_TYPE_SCOPE?: string;
  /**
   * `1` for a type whose root is not trusted (installed, or a project not trusted yet), else `0`. frame-host serves a
   * restricted type's page with a Content-Security-Policy that keeps it to its own origin and the manifest's
   * `openArtifacts.network`, and frames it with a `sandbox` (no popups, no top navigation).
   */
  OPEN_ARTIFACTS_TYPE_RESTRICTED?: string;
}

/** The line a type server prints to stdout once it listens. */
export interface ReadyLine {
  openArtifacts: 'ready';
  /** Base URL of the server, e.g. `http://127.0.0.1:4721`. */
  url: string;
  /**
   * The server also answers through the daemon's port, by name (`local-names.ts`): it takes any `*.localhost` Host
   * on any port from this computer, and builds the addresses a browser sees from the request's Host, not its own
   * port. The daemon then hands browsers `http://<label>.type.localhost:<port>` for its pages; a server without it
   * keeps its own port's address.
   */
  localNames?: boolean;
}

/** `/__open-artifacts/*` route paths on a type server. */
export const TYPE_SERVER_ROUTES = {
  health: '/__open-artifacts/health',
  open: '/__open-artifacts/open',
  rename: '/__open-artifacts/rename',
  close: '/__open-artifacts/close',
  share: '/__open-artifacts/share',
  actions: '/__open-artifacts/actions/',
  summary: '/__open-artifacts/summary',
  archive: '/__open-artifacts/archive',
} as const;

/** `GET /__open-artifacts/health`. */
export interface TypeServerHealth {
  openArtifacts: 1;
  type: string;
  version?: string;
  /** Artifacts with an open page. */
  open?: number;
}

/** `POST /__open-artifacts/open`: open (or find) the page of one artifact. */
export interface OpenRequest {
  id: string;
  /**
   * Absolute path of the artifact folder. Left out for a type whose address is not loopback (a remote type, see
   * `entryLocation`): a path on this computer is not sent to another one.
   */
  root?: string;
  /** The local workspace owning this folder, when the embedding host requires it. */
  workspaceDirectory?: import('./workspace-files.ts').WorkspaceDirectoryIdentity;
  /** The artifact's title (also sent to a remote type: its page shows it). */
  title?: string;
  /** Preferred UI language, e.g. `en` or `zh-CN`. */
  lang?: string;
  /** Local servers only. Origins assigned to the editor and (for frame types) its content by the HTTPS listener. */
  ownerOrigins?: { editor: string; content?: string };
  /** Origin of the Shell that will frame the page. */
  shell?: string;
  /**
   * The Shell's own address for this artifact (absolute, on the `shell` origin), e.g. `http://127.0.0.1:4800/a/art_1`.
   * A visit to the framed page as a top-level document (`Sec-Fetch-Dest: document`) is sent there instead of
   * showing the page without its Shell.
   */
  viewer?: string;
}

/** `POST /__open-artifacts/open` answer. */
export interface OpenResult {
  /** The page to frame (absolute, may carry a capability token). */
  url: string;
  /** The page without the Shell, when different. */
  page_url?: string;
}

/** `POST /__open-artifacts/close`. */
export interface CloseRequest {
  id: string;
}

/** `POST /__open-artifacts/share`: change LAN sharing. `GET /__open-artifacts/share?id=` reads it. */
export interface ShareRequest {
  id: string;
  /** Open (`true`) or stop (`false`) sharing on the local network. */
  lan?: boolean;
  /** Turn each role's link on or off. */
  links?: Partial<Record<ShareRole, boolean>>;
  /** Roles whose link gets a new token: the old link stops working and the guests who joined with it are out. */
  reset?: ShareRole[];
  /** Guest id → a new role (its link must be on), or `null` to remove them. */
  guests?: Record<string, ShareRole | null>;
  /** Cloud host: who may open the artifact without being named. */
  access?: GeneralAccess;
  /** Cloud host: {@link CloudMember.id} → a new role, or `null` to remove them. */
  members?: Record<string, ShareRole | null>;
  /** Cloud host: change some of the artifact's sharing settings. */
  settings?: Partial<ShareCloudView['settings']>;
}

/** A role a share link grants. */
export type ShareRole = 'editor' | 'commenter' | 'viewer';

/** A role on an artifact: its owner's, or one sharing grants. */
export type ArtifactRole = 'owner' | ShareRole;

/**
 * Who may open an artifact on a cloud host without being named: only its members (`restricted`), anyone with a share
 * link (`link`), or anyone at all (`public`, as a viewer).
 */
export type GeneralAccess = 'restricted' | 'link' | 'public';

/** Someone an artifact is shared with on a cloud host: a person, an invited address, a domain or a group. */
export interface CloudMember {
  /** `user:<id>`, `email:<address>`, `domain:<name>` or `group:<provider>:<name>`. */
  id: string;
  kind: 'user' | 'email' | 'domain' | 'group';
  /** What the Share panel shows: a name, an address, a domain or a group name. */
  label: string;
  /** For groups, the sign-in provider, so two groups with the same name can be distinguished. */
  provider?: string;
  email?: string;
  /** Picture URL. */
  avatar?: string;
  role: ShareRole;
  /** An invited address nobody has signed in with yet. */
  pending?: boolean;
  /** A manager may remove this entry, but it currently gives no access. */
  inactive?: true;
  /**
   * When it was shared (ISO 8601; a folder owner's: when the folder was made). Lists come in no order: the Share
   * panel shows the oldest first, an entry without it (one just added) last.
   */
  sharedAt?: string;
}

/** {@link ShareView.cloud}: sharing on a cloud host. */
export interface ShareCloudView {
  /** The artifact's address on the host. */
  url: string;
  access: GeneralAccess;
  /** Anyone besides the owner can have access, including through a folder. Absent on older sites. */
  shared?: boolean;
  /** Links require sign-in on this site. */
  signIn?: boolean;
  /**
   * Where the artifact inherits access, nearest folder first. A single entry with no id or name stands for
   * any sources the reader cannot see. No folder invitation is ever an artifact invitation.
   */
  inherited?: Array<{ id?: string; name?: string; members: CloudMember[]; link?: boolean; canManage?: boolean }>;
  owner: { id: string; name: string; email?: string; avatar?: string };
  members: CloudMember[];
  /** The signed-in manager’s own sign-in groups when group sharing is enabled. The id includes the `group:` prefix. */
  groups?: Array<{ id: string; label: string; provider: string }>;
  /** Whether this viewer may change sharing. */
  canManage: boolean;
  settings: {
    /** People who may only view may still download or export it. */
    viewersCanExport: boolean;
    /** Editors may send requests to the owner's agent. */
    editorsCanAskAgent: boolean;
  };
  /**
   * A design system only: whether it is the site's default design system (`on`), whether the viewer may change that
   * (`canSet`: a site admin), and whether it can be (`everyone`: everyone on the site can open it). Left out for other
   * types and by sites without defaults.
   */
  siteDefault?: { on: boolean; canSet: boolean; everyone: boolean };
}

/** Someone who joined through a share link. */
export interface ShareGuest {
  id: string;
  /** The name they typed when they joined. */
  name: string;
  role: ShareRole;
  /** ISO time they joined. */
  joined: string;
  /** ISO time they were last seen. */
  seen?: string;
  /** They have the page open now. */
  online: boolean;
  /** Their link is on (and was not reset): `false` while it is off. */
  active: boolean;
}

/** Sharing state of one artifact. */
export interface ShareView {
  lan: boolean;
  /** Addresses on the local network, when shared (a Tailscale address among them). */
  addresses?: string[];
  /** The port the links are on. */
  port?: number;
  links: Partial<Record<ShareRole, { on: boolean; url?: string }>>;
  /** The people who joined: online or not, their link on or off. */
  guests?: ShareGuest[];
  /** The same links at this computer's Tailscale address (the roles whose link is on), for people on the tailnet. */
  tailnet?: { address: string; links: Partial<Record<ShareRole, string>> };
  /** Set by a cloud host, which has no local network sharing (`lan` is `false` there). */
  cloud?: ShareCloudView;
}

/**
 * `GET /__open-artifacts/archive?id=`: the artifact's whole folder as one
 * `.zip` (`Content-Disposition` names it), streamed; `HEAD` answers the same
 * headers without zipping, or 413 `too_large` for a folder over what a plain
 * zip holds (4 GiB, 65 535 files). The daemon passes it on as the Library
 * API's `artifact.archive`.
 */
export const ARCHIVE_CONTENT_TYPE = 'application/zip';

/** Internal, local-only picture for an MCP App. No file is written. */
export const PREVIEW_ACTION = 'open-artifacts.preview';

/**
 * Reserved action names a server with `actions: true` may implement; the
 * daemon uses them for the ArtifactData and ArtifactComments tools when the
 * server owns those stores. Other names are the type's own (`check`,
 * `upload`…). An unknown name answers 404 `unknown_action`.
 */
export const RESERVED_ACTIONS = ['open-artifacts.db.read', 'open-artifacts.db.write', 'open-artifacts.comments.read', 'open-artifacts.comments.reply', 'open-artifacts.comments.resolve'] as const;

/** A reserved action name. */
export type ReservedAction = (typeof RESERVED_ACTIONS)[number];

/** `POST /__open-artifacts/actions/<name>` body. */
export interface ActionRequest {
  id: string;
  /** Absolute path of the artifact folder; left out for a remote type, as in {@link OpenRequest.root}. */
  root?: string;
  args: Record<string, unknown>;
}

/** `GET /__open-artifacts/summary?id=`: a short text summary of an artifact for agents. */
export interface SummaryResult {
  text: string;
}

// ---- Type API ----------------------------------------------------------------------------------------------------

/** Type API route names, after `/api/open-artifacts.type.`. Bearer `OPEN_ARTIFACTS_TYPE_TOKEN`, loopback only. */
export const TYPE_API_ROUTES = {
  artifact: 'artifact',
  wake: 'wake',
  presence: 'presence',
  events: 'events',
  touch: 'touch',
  task: 'task',
  /** `POST { id, at }`: the owner's view context of the artifact changed (the daemon tells adapters, throttled). */
  context: 'context',
  /**
   * `POST { id }`: the agent's work on the artifact stopped (nothing was written to it for a while). What a session
   * took of the artifact's requests is done then, when the daemon hears no turn ends of that session.
   */
  quiet: 'quiet',
  /**
   * `POST` `TypeApiSampleRequest` (sample.ts, with every `sample` body): a page's `sample` call, streamed. The one Type API route whose answer is a
   * stream: NDJSON (`SAMPLE_STREAM_CONTENT_TYPE`) of `SampleStreamEvent`s, kept open until `done` or
   * `error`; aborting the request cancels the call.
   */
  sample: 'sample',
  /**
   * `POST` `TypeApiMediaRequest` (media.ts): a page's or an editor's media call, streamed as NDJSON `MediaStreamEvent`s
   * until `done` or `error`; aborting the request cancels the call.
   */
  media: 'media',
  /** `GET ?id=` → `MediaOffers`: each kind's source for the artifact and what it can do (no consent asked). */
  mediaLimits: 'media.limits',
  /** `GET ?id=&ref=` → `MediaProvenanceResponse`: how one of the artifact's stored files was made. */
  mediaProvenance: 'media.provenance',
  /** `POST` `TypeApiSampleToolRequest`: one round's tool results for a running `sample` call. */
  sampleTool: 'sample.tool',
  /** `GET ?id=&view=[&images=1]` (`TypeApiSampleLimitsQuery`) → `SampleLimits`. */
  sampleLimits: 'sample.limits',
  /**
   * `GET ?id=` → `{state: 'granted' | 'denied' | 'none'}`: whether the person's grants already cover the artifact's
   * `sample` calls (its own, its type's or every artifact's), so an editor can tell without opening a consent dialog.
   */
  sampleState: 'sample.state',
  /**
   * `GET [?server=]` → `TypeApiMcpToolsResponse` (page-mcp.ts): the daemon's connectors and their tools, for a type's own
   * editor. A type server that has a daemon asks it here instead of starting connectors itself.
   */
  mcpTools: 'mcp.tools',
  /** `POST` `TypeApiMcpCallRequest`: one tool call of a type's own editor on the daemon's connectors → the tool's answer. */
  mcpCall: 'mcp.call',
  /**
   * `POST` `TypeApiMcpPageCallRequest`: a page's `mcp` call (declaration, permission and confirmation checked by the
   * daemon), streamed as NDJSON `McpStreamEvent`s until `done` or `error`; aborting the request cancels the call.
   */
  mcpPageCall: 'mcp.page.call',
  /** `POST` `TypeApiMcpPageToolsRequest` → `PageMcpListResult`. */
  mcpPageTools: 'mcp.page.tools',
  /** `POST` `TypeApiMcpPageDescribeRequest` → `PageMcpToolDescription`. */
  mcpPageDescribe: 'mcp.page.describe',
  /** `GET ?id=&view=` → `FrameMcpState`. */
  mcpPageState: 'mcp.page.state',
  /**
   * `POST` `TypeApiArtifactInfoRequest` → `TypeApiArtifactInfo`: the id, title and type of the artifacts that links on
   * the asking artifact point at (link cards show them; a page's `embed` opens them).
   */
  artifactInfo: 'artifact.info',
  /**
   * `POST` `TypeApiSystemSourceRequest` → `TypeApiSystemSource`: the design system an installed copy's record names (by
   * its address, or the folder an older record names), so the asking design or deck can compare its copy.
   */
  systemSource: 'system.source',
} as const;

/** The most links one `artifact.info` call looks up. */
export const ARTIFACT_INFO_MAX_LINKS = 200;

/** `POST /api/open-artifacts.type.artifact.info`: `id` is the asking artifact, `links` the addresses on it. */
export interface TypeApiArtifactInfoRequest {
  id: string;
  links: string[];
}

/** What is known of a linked artifact. */
export interface LinkedArtifactInfo {
  /** Its id (`art_…`), what a page's `embed` opens it by. Absent in an answer from a daemon from before embeds. */
  id?: string;
  title: string;
  /** Its type's id (`slides`, `docs`, …). */
  type: string;
}

/** The answer to `artifact.info`: by each link exactly as asked; links that name no artifact here are left out. */
export interface TypeApiArtifactInfo {
  artifacts: Record<string, LinkedArtifactInfo>;
}

/** `POST /api/open-artifacts.type.system.source`: `id` is the asking design or deck, `source` a record's `artifact`. */
export interface TypeApiSystemSourceRequest {
  id: string;
  source: string;
}

/** The design system a record names: `found: false` when it is no design system here. */
export type TypeApiSystemSource =
  | { found: false }
  | {
      found: true;
      /** Its address (`open-artifacts://artifact/<id>`). */
      url: string;
      title: string;
      /** Its folder (its files are under `project/`). */
      root: string;
      /** Its page on this computer, for the owner to open. */
      view_url: string;
    };

/** `GET /api/open-artifacts.type.artifact?id=`. */
export interface TypeApiArtifact {
  id: string;
  url: string;
  root: string;
  title: string;
  owner: { label: string; harness: string } | null;
  agentName: string;
  view_url: string;
  /**
   * A newer release of the type wrote the artifact than the one installed here: its pages open it view-only (every
   * role becomes `viewer`) until Open Artifacts is updated. Left out by an older daemon (read as writable).
   */
  read_only?: boolean;
  type_release?: string | null;
  type_version?: string | null;
  /**
   * A page artifact whose first files came from a template the person did not write (`ArtifactRecord.restricted`):
   * its page runs as an installed type's would, reaching only `network`, with no capability beyond `capabilities`.
   * Absent or null: not restricted (a daemon from before templates leaves it out).
   */
  restricted?: { network: string[]; capabilities: string[] } | null;
}

/** `POST /api/open-artifacts.type.wake`. */
export interface TypeApiWakeRequest {
  id: string;
  threads?: WakeThread[];
  requests?: Array<Omit<WakeRequestItem, 'id'> & { id?: string }>;
  /**
   * The requests were sent without the person's click behind them: they wait in the owner's inbox for the session's
   * next turn. No adapter is asked to take them now, and no session is woken for them. Not for `threads`.
   */
  stage?: boolean;
}

/** `POST /api/open-artifacts.type.wake` answer. */
export interface TypeApiWakeResult {
  status: WakeStatus;
  via: WakeVia;
  /**
   * With `status: "delivered"`: the harness put the message in the session's conversation for the person to send
   * there (its adapter answered `drafted`). A page that does not know the field still shows a valid state.
   */
  drafted?: true;
  /** The ids of `requests`, in their order: what the artifact's presence lists them by (`requests`). */
  ids?: string[];
}

/** Whether an agent is there to receive. `GET /api/open-artifacts.type.presence?id=`. */
export interface TypeApiPresence {
  /** `online`: the owner's adapter is connected; `offline`: it is not; `none`: no owner. */
  presence: 'online' | 'offline' | 'none';
  canSend: boolean;
  canSendSession: boolean;
  /**
   * The owner session is connected and runs a turn that works on this artifact (an artifact tool named or made it, the
   * agent opened or wrote it, or the session took a wake for it). Pages hear it as the agent status's `busy`.
   */
  busy: boolean;
  agentName: string;
  /** false: an idle owner session is not woken; what is sent waits for its next turn. Left out: it is woken. */
  wakesIdle?: boolean;
  /**
   * How many of what pages sent about this artifact still wait in the inbox of the session they went to (its owner's,
   * or the inbox of artifacts with no owner). 0 once that session took them. Left out by a host that cannot tell.
   */
  waiting?: number;
  /**
   * Where each request and thread sent from this artifact stands, by id: those not settled and those settled a moment
   * ago, oldest first. `waiting` is how many of them wait. Left out by a host that keeps no such record.
   */
  requests?: ArtifactRequest[];
  /**
   * The owner session as the person knows it in its app: where what they send goes. The daemon on this computer says
   * it; a type server passes it only to the owner's own pages, never to a guest's or on a hosted server.
   */
  session?: AgentSessionInfo;
}

/**
 * The owner session as the person knows it in its app, for the pages that show where what they send goes. Each part is
 * left out when it is not known.
 */
export interface AgentSessionInfo {
  /** The app it runs in (`Antigravity`, `Codex`). */
  app?: string;
  /** Its title in that app. */
  title?: string;
  /** The model it works with now (`Gemini 4 Carbon`). */
  model?: string;
  /** Its reasoning effort now, as the app names it (`High`). */
  effort?: string;
}

/** Events of `GET /api/open-artifacts.type.events?ids=<id,id>` (server-sent, `event:` is the type). */
export type TypeApiEvent =
  | ({ type: 'presence'; id: string } & TypeApiPresence)
  | { type: 'artifact'; id: string; title?: string; removed?: boolean };

/** `POST /api/open-artifacts.type.touch`: the page wrote files. */
export interface TypeApiTouch {
  id: string;
  /** Who wrote: a viewer name or `agent`. */
  author: string;
  paths: string[];
  /** New title, when the write changed it. */
  title?: string;
}

/**
 * `POST /api/open-artifacts.type.task`: progress and end of a long action (one that
 * answered `{task, pending: true}`). With `done`, the daemon hands `result`
 * (or `error`) to the session that called the action, as a message that
 * starts with {@link TASK_HEADER}.
 */
export interface TypeApiTask {
  task: string;
  done?: boolean;
  /** 0 to 1; logged only. */
  progress?: number;
  /** With `done`: what the action returns. */
  result?: unknown;
  /** With `done`: why it failed. */
  error?: string | { code: string; message: string; fix?: string };
}

/** The only invitation offered without an explicit role choice. Addresses never grant access. */
export function viewerInvite(access: GeneralAccess, links: ShareView['links']): string | null {
  const viewer = links.viewer;
  return access === 'link' && viewer?.on && viewer.url ? viewer.url : null;
}
