/**
 * The Harness API: how a harness adapter (a plugin inside an agent harness)
 * talks to the daemon.
 *
 * Transport: JSON-RPC 2.0 over a WebSocket at `<daemon>/__harness`, with the
 * subprotocol {@link HARNESS_SUBPROTOCOL}. Both sides call: the adapter calls
 * the daemon ({@link AdapterToDaemon}) and the daemon calls the adapter
 * ({@link DaemonToAdapter}). The first call must be `hello` with the daemon
 * token from `daemon.json`. In it the adapter may say the protocol versions it
 * speaks (`protocols`, between {@link PROTOCOL_MIN} and {@link PROTOCOL_MAX}
 * on this side); the answer names the version chosen and the daemon's
 * `features`, which adapters check before using anything newer.
 *
 * Adapters that cannot hold a socket use the HTTP polling API instead
 * ({@link POLL_ROUTES}): the same methods as `POST /api/open-artifacts.session.*`, and
 * `session.wait` long-polls for wakes.
 */

import type { OpenArtifactsErrorBody } from './errors.ts';
import type { HarnessInfo, LibraryEvent, OwnerStatus } from './library.ts';
import type { SessionRef } from './refs.ts';
import type { AdapterSampleCaps, HarnessSampleCancel, HarnessSampleCreateParams, HarnessSampleCreateResult, HarnessSampleDelta, ModelEffort } from './sample.ts';
import type { AdapterMediaCaps, HarnessMediaCancel, HarnessMediaCreateParams, HarnessMediaCreateResult, HarnessMediaProgress, MediaKind } from './media.ts';
import type { HarnessMcpCallToolParams, HarnessMcpCancel, HarnessMcpListToolsParams, HarnessMcpListToolsResult, PageMcpToolResult } from './page-mcp.ts';
import type { HostToShell, ShellToHost } from './shell.ts';
import type { ToolCallResult, ToolDefinition, ToolName } from './tools.ts';
import type { WakeDeliverStatus, WakePayload } from './wake.ts';

/** WebSocket path of the Harness API. */
export const HARNESS_PATH = '/__harness';

/** WebSocket subprotocol of the Harness API. */
export const HARNESS_SUBPROTOCOL = 'open-artifacts-harness';

/**
 * The Harness API versions this daemon speaks. An adapter says the versions it speaks in `hello` (`protocols`); the
 * daemon answers with the highest one both speak. Within one version methods, optional fields and events are only
 * ever added, so both bounds stay 1 until something has to change meaning.
 */
export const PROTOCOL_MIN = 1;
export const PROTOCOL_MAX = 1;

/**
 * What a daemon can do beyond protocol 1 as first shipped, answered in `hello` (`features`). Adapters check a feature
 * by name before using it instead of comparing versions; a daemon lists only what it implements.
 *
 * - `hello.profile`: the daemon keeps the profile an adapter reports in `hello` (`harnesses/<name>.json`).
 * - `skill.get`, `commands.list`: the skill body and the per-type commands, rendered for the harness.
 * - `embed.origins`, `shell.command`, `shell.event`: the origins a host lets in, and the Shell channel of a top-level view.
 * - `view.context`: what the person has selected on an open page.
 * - `session.may`: `session.attach`'s `may` and `role` are enforced.
 * - `wake.drafted`, `wake.session`, `wake.from`: `wake.deliver` takes `drafted` and a handing-over `session`, and
 *   its `source` says why and from whom.
 * - `tools.actions`: `tools.list` carries each tool's action kinds.
 * - `quickstart.steps`: `quickstart` answers `steps`, `existing`, `rules` and `replaces`, and takes `type`.
 * - `types.remote`: types are described with `remote` (and `origin`) wherever they are listed, `tools.list` carries
 *   each tool's `remoteActions`, and `host.open` carries `remote` for an artifact of a remote type.
 * - `hello.runtime`: the daemon records `hello`'s `runtime` (`runtimes.json`) and starts the newest compatible one.
 * - `runtime.update`: `runtime.status` and `runtime.update` answer, and subscribed adapters get `runtime/update`.
 * - `types.source`: types are described with `source` (`builtin`, `local`, `installed`) and, for installed ones,
 *   `installed_from` and `third_party_notice`, wherever they are listed (`quickstart`, `list scope: "types"`,
 *   `read {type_url}`) and in `read {url}`; `publish` (create) and `adopt` put `third_party_notice` next to
 *   `instructions`.
 * - `view.open`: `view.open` hands the adapter a view of one of this daemon's artifacts, with no tool call and no
 *   session (a host's own window for an artifact the person picked).
 * - `inbox.return`: `inbox.return` puts messages an adapter took (with `session.attach`'s `inbox`) but could not hand
 *   to its agent back in the session's inbox, ahead of what came since, so its next tool call, wait or attach has them.
 * - `wake.request.parts`: a wake's `source.requests[]` carry `userText` (the person's own words) and
 *   `selectionSnapshot` (what was selected when they sent it) when the page gave them.
 * - `sample.create`: the daemon calls `sample.create` on an adapter whose caps declare `sample` (a page's model call
 *   answered by the app's own model, one round at a time), takes `sample.delta` and sends `sample.cancel`.
 * - `mcp.proxy`: a page's call of `host:<name>` goes to an adapter whose caps declare `mcp` and whose `mcp.listTools`
 *   lists `<name>` (the artifact owner's app first): the daemon calls `mcp.listTools` and `mcp.callTool`, and sends
 *   `mcp.cancel`.
 * - `wake.held`: `wake.deliver` takes `held`: the message stays in the session's inbox, as for `failed`, but the daemon
 *   does not nudge the session (the adapter starts its turn itself, as an app plugin that types into the agent's
 *   terminal does). A daemon without it takes `held` as an unknown answer, so the kit sends `failed` there.
 * - `session.start`: the daemon calls `session.start` on an adapter whose caps declare `sessions.start`, when the
 *   person picks its app for an artifact no session owns (`artifacts.start`): the app starts a new session whose first
 *   turn gets the message.
 * - `session.models`: the daemon calls `session.models` on an adapter whose caps declare `sessions.models`, and
 *   `session.start` then carries the `model` and `effort` the person picked from its answer.
 * - `wake.comment.marks`: a wake's `source.threads[]`, and the `source.requests[]` that hand over a comment, carry the
 *   thread's stable number `n`, its `target` and `space`, and the newest message's `annotation` (the marks the person
 *   drew) and `picture` (a PNG on this computer with the marks on it, to show or attach) when the comment has them.
 * - `wake.request.attachments`: a wake's `source.requests[]` carry `attachments` (`name`, `type`, `path`: images the
 *   person attached in the Ask pane, files on this computer) when the request has them.
 * - `media.create`: the daemon calls `media.create` on an adapter whose caps declare `media` (speech, a transcript or
 *   pictures made with the app's own models, for an artifact), takes `media.progress` and sends `media.cancel`; the
 *   files go by path, or by one-time addresses of the daemon (`/__media/<token>/<name>`).
 */
export type HarnessFeature =
  | 'hello.profile'
  | 'skill.get'
  | 'commands.list'
  | 'embed.origins'
  | 'shell.command'
  | 'shell.event'
  | 'view.context'
  | 'session.may'
  | 'wake.drafted'
  | 'wake.session'
  | 'wake.from'
  | 'tools.actions'
  | 'quickstart.steps'
  | 'types.remote'
  | 'hello.runtime'
  | 'runtime.update'
  | 'types.source'
  | 'view.open'
  | 'inbox.return'
  | 'wake.request.parts'
  | 'sample.create'
  | 'mcp.proxy'
  | 'wake.held'
  | 'session.start'
  | 'session.models'
  | 'wake.comment.marks'
  | 'wake.request.attachments'
  | 'media.create';

/**
 * The features this release's daemon implements, the `features` its `hello` answers. Kept here, not in the daemon, so
 * the kit's fake daemon (`@openartifactsai/harness-kit/testing`) answers the same list. A name goes in when the code
 * that answers it lands, never before, so an adapter can trust every name it reads.
 */
export const HARNESS_FEATURES: readonly HarnessFeature[] = Object.freeze(['hello.profile', 'embed.origins', 'shell.command', 'shell.event', 'view.context', 'wake.from', 'wake.drafted', 'wake.session', 'skill.get', 'commands.list', 'session.may', 'tools.actions', 'quickstart.steps', 'types.remote', 'hello.runtime', 'runtime.update', 'types.source', 'view.open', 'inbox.return', 'wake.request.parts', 'sample.create', 'mcp.proxy', 'wake.held', 'session.start', 'session.models', 'wake.comment.marks', 'wake.request.attachments', 'media.create'] as const);

/** How a harness shows pages in its own UI: in a frame of its page, or in a top-level view (a webview). */
export interface AdapterOpenCaps {
  embed: 'frame' | 'view';
  /** The origins the host embeds the Shell from (`app://myagent`); the Shell answers `host_hello` only from these. */
  origins: string[];
  /**
   * How the host treats the page of a remote type (one on another computer, `host.open`'s `remote`): shows it
   * (`allow`), asks the person until they say yes for its origin (`ask`, the kit's default), or does not show it (`deny`:
   * `host.open` answers not opened and the daemon falls back to the browser or the link). Said so the daemon and
   * `doctor` can tell; it changes nothing the daemon allows a remote type.
   */
  remote?: RemotePagePolicy;
}

/** How a host treats the pages of remote types ({@link AdapterOpenCaps.remote}). */
export type RemotePagePolicy = 'allow' | 'ask' | 'deny';

/**
 * What an adapter can do, said in `hello`. Each field is one dimension of an integration, and a harness says how far
 * it goes in each: tools (`cli`, `mcp`, `native`), commands, opening pages, wakes, and the library.
 */
export interface AdapterCaps {
  /**
   * The adapter takes `wake.deliver`. `resume`: it can resume a session with no live agent. `mode: 'draft'`: what it
   * takes goes into the session's draft for the person to send, and it answers `drafted`.
   */
  wake?: { resume?: boolean; mode?: 'auto' | 'draft' };
  /** The adapter takes `host.open` (shows an artifact in the harness's own UI); the object says how it embeds it. */
  open?: boolean | AdapterOpenCaps;
  /** What the harness calls its agent, e.g. `Agent`. */
  agentName?: string;
  /** How the agent reaches the tools: the command line, MCP, or tools the adapter registers itself (`tools.list`). */
  tools?: 'cli' | 'mcp' | 'native';
  /** The harness's command names (`artifact` for `/artifact`); `menu`: it lists one entry per type (`commands.list`). */
  commands?: { names: string[]; menu?: boolean };
  /**
   * Where the person finds artifacts in the harness: the embedded home page, cards under messages, or its own library.
   * A declaration only: the daemon records it and shows it (its log, `GET /api/open-artifacts.harnesses`, `doctor`), and
   * nothing the daemon or the Shell does depends on it. Leave it out when the harness has no place that lists
   * artifacts (there is no value for that); artifact events and the home page work the same either way.
   */
  library?: 'home' | 'cards' | 'own';
  /**
   * The adapter answers `sample.create`: one model round of a page's `sample` call, on the app's own model and quota.
   * Not the session's agent: the round has no conversation history and no session tools.
   */
  sample?: AdapterSampleCaps;
  /**
   * The adapter answers `media.create` for the kinds it lists (feature `media.create`): speech, transcripts, pictures, music, sound effects or video
   * made with the app's own models and quota. The person can choose the app as a media source; it answers an artifact
   * its own sessions own when the person chose none for the kind. Only WebSocket adapters are called.
   */
  media?: AdapterMediaCaps;
  /**
   * The adapter lends its app's MCP servers to pages (feature `mcp.proxy`): it answers `mcp.listTools` and
   * `mcp.callTool`. A page reaches them as `host:<server>`, only after the person allowed it in the Shell.
   */
  mcp?: boolean;
  /**
   * `start`: the adapter takes `session.start`: its app can start a new session whose first turn gets a message
   * (feature `session.start`). The person is then offered the app for an artifact no session owns, also while none of
   * its sessions is attached. `models`: it also answers `session.models` (feature `session.models`): the models a new
   * session can run on and the reasoning efforts each offers, for the person to pick before the session starts.
   */
  sessions?: { start?: boolean; models?: boolean };
}

/** The Harness API versions an adapter speaks, said in `hello`. */
export interface ProtocolRange {
  min: number;
  max: number;
}

/**
 * The Open Artifacts runtime a harness carries (the `@openartifactsai/cli` folder), said in `hello`: the daemon picks the
 * newest compatible one it knows when it starts. `update`: how the runtime updates itself for this harness.
 */
export interface HarnessRuntime {
  dir: string;
  version: string;
  update?: RuntimeUpdatePolicy;
}

/**
 * How the runtime updates itself: `prompt` (the default: check at most once a day and tell subscribed adapters,
 * download nothing until the person or the host says so), `auto` (download in the background, switch when the daemon
 * is idle) or `bundled` (never check; use the runtimes on this computer).
 */
export type RuntimeUpdatePolicy = 'auto' | 'prompt' | 'bundled';

/** One runtime that could start the daemon (`runtime.status`). */
export interface RuntimeSource {
  /** The caller's own, one an adapter registered (`hello.runtime`), or one in `<home>/runtime/<version>/`. */
  source: 'own' | 'registered' | 'shared';
  dir: string | null;
  version: string;
  /** The Harness API versions it speaks. */
  protocols: ProtocolRange;
  /** The harness that registered it. */
  harness?: string;
}

/** `runtime.status` result (also `open-artifacts runtime status --json`). */
export interface RuntimeStatus {
  /** The version of the daemon that answers, or `null` when none runs. */
  running: string | null;
  /** What starting the daemon now would run. */
  selected: RuntimeSource | null;
  runtimes: RuntimeSource[];
  /** Registered runtimes whose folder is gone (an uninstalled host): skipped. */
  missing: Array<{ dir: string; version: string; harness?: string }>;
  /** The update policy in effect and where it comes from; `off`: switched off for the whole computer. */
  policy: { update: RuntimeUpdatePolicy | 'off'; source: 'machine' | 'settings' | 'adapter' | 'default' };
  /** The person's pin (`open-artifacts runtime pin`), or `null`. */
  pin: string | null;
  /** The npm registry updates come from. */
  registry: string;
  /** The last check of the registry. */
  check: RuntimeCheck | null;
  /** A newer runtime on this computer the daemon switches to once it is idle, or `null`. */
  pending: string | null;
}

/** What the last registry check found. */
export interface RuntimeCheck {
  /** When (ISO). */
  at: string;
  /** The newest compatible version on the registry newer than every runtime here, or `null`. */
  available: string | null;
  /** Why the check failed, when it did. */
  error?: string;
  /**
   * Whether the registry lists a provenance attestation for `available`. The runtime does not verify it (that needs
   * Sigstore); the tarball is verified against the registry's integrity digest.
   */
  attestation?: { present: boolean; verified: false; predicateType?: string; url?: string };
}

/** `runtime.update` result. */
export interface RuntimeUpdateResult {
  /** The version now installed in the shared folder, or `null` when there was nothing newer. */
  installed: string | null;
  /** The daemon switches to it once idle (`true`), or it runs already / starts next time (`false`). */
  pending: boolean;
  /** One line for the person. */
  message: string;
}

/**
 * Sent to subscribed adapters when a compatible update exists (policy `prompt`: nothing is downloaded until the
 * person or the host calls `runtime.update`) or was installed (`auto`: the daemon switches once idle).
 */
export interface RuntimeUpdateEvent {
  type: 'runtime/update';
  current: string;
  available: string;
  installed: boolean;
}

/** What a session may do. A field left out is allowed. Read-only actions are always allowed. */
export interface SessionMay {
  create?: boolean;
  modify?: boolean;
  remove?: boolean;
  reply?: boolean;
}

/**
 * What one tool action does, for the harness's own approval check: reads (`read`), writes the artifact's own folder
 * (`write`), changes what the person sees (`ui`), removes or changes owners (`remove`), or only reports what a person
 * does (`person`).
 */
export type ActionKind = 'read' | 'write' | 'ui' | 'remove' | 'person';

/** The parts of a harness's own rules that are data: the daemon writes its instructions by them, or refuses calls. */
export interface HarnessPolicy {
  /** `asked` (the default): make artifacts only when asked; `allowed`: offer them for the types the person allowed. */
  offer?: 'asked' | 'allowed';
  /** How far `quickstart` looks for an existing artifact to reuse: the project (`workspace`, the default), the session, or nowhere. */
  reuse?: 'workspace' | 'session' | 'none';
  /**
   * Where the harness's sessions put new artifacts when neither the call nor the person's or the project's settings
   * say (`settings.json` `artifactsLocation`): `workspace` for an app whose agent cannot write outside its working
   * folder without asking; left out: `home`.
   */
  artifacts?: 'home' | 'workspace';
  /** What a session of each role may do, by role name (`session.attach`'s `role`). */
  roles?: Record<string, SessionMay>;
  /** The kinds of action the harness asks the person to confirm each time. */
  confirm?: ActionKind[];
}

/**
 * A hook format: which of the daemon's events each of the harness's hook events is, and which field of the answer
 * carries the text.
 */
export interface HookDialect {
  events: Record<string, 'SessionStart' | 'UserPromptSubmit' | 'Stop'>;
  answer: Record<string, { field: string; wrap?: Record<string, unknown> }>;
  /** The names the session id may have in the hook's input. */
  session?: string[];
  /** The names the workspace may have in the hook's input. */
  workspace?: string[];
}

/** The hook formats the daemon knows by name. */
export type HookDialectName = 'claude-code' | 'cursor' | 'copilot' | 'antigravity' | 'grok' | 'kimi';

/**
 * How the daemon finds the folder a session works in when neither the call nor a hook said it (a profile's
 * `sessionWorkspace`), by name. `codex-rollout`: the `cwd` of the session's rollout file under `$CODEX_HOME/sessions`.
 */
export type SessionWorkspaceName = 'codex-rollout';

/**
 * How the daemon reads what the person knows a session by in its app (a profile's `sessionInfo`), by name. It reads the
 * app's own records on this computer: `antigravity` the conversation's title from the running app and its model from
 * the conversation's log under `~/.gemini/antigravity/brain`; `codex` the thread's name from `session_index.jsonl` and
 * its model and effort from its rollout file under `$CODEX_HOME`; `claude-code` the session's title, model and effort
 * from its transcript under `~/.claude/projects`.
 */
export type SessionInfoName = 'antigravity' | 'codex' | 'claude-code';

/** What the person knows a session by in its app ({@link SessionInfoName}); each part left out when it is not known. */
export interface SessionInfo {
  /** The session's title in its app. */
  title?: string;
  /** The model it works with now, as the app names it (`Gemini 4 Carbon`), else its id (`gpt-6.2-sol`). */
  model?: string;
  /** Its reasoning effort (thinking level) now, as the app names it (`High`, `XHigh`). */
  effort?: string;
}

/**
 * How the daemon starts a turn in an idle session of a harness (a profile's `nudge`): a program run with an argument
 * list, never through a shell. Only read from a profile file on disk that is shipped or the person's own.
 */
export interface HarnessNudge {
  /**
   * The program, or programs to try in order: the first that is found runs. Each is a path (`~/` is the home folder),
   * a name looked up on `PATH`, or `${env:NAME}` (that variable's value; skipped when it is unset). A list in the list
   * is a program with the arguments that go before `args`.
   */
  command: string | Array<string | string[]>;
  /** The arguments; `${session}` (the session id) and `${text}` (the message) are filled in, each as one argument. */
  args: string[];
  /**
   * Variables to add to the program's environment. `${file.<field>}` is a field of the {@link envFile}; `${env:NAME}`
   * a variable of the daemon's.
   */
  env?: Record<string, string>;
  /**
   * A JSON file the harness's running app writes, which the nudge needs (its address, a token): the first file in
   * `dir` whose name matches `pattern` and that has every field {@link env} names, whose process (`pid`, the name of
   * the field with its process id) is alive. None: the app is not running, and nothing is run.
   */
  envFile?: { dir: string; pattern: string; pid?: string };
}

/**
 * How the daemon starts a new session of a harness that has no adapter to ask (a profile's `start`): the app's own
 * command line, run with an argument list, never through a shell, because the person picked the app for an artifact no
 * session owns (`artifacts.start`). Only read from a profile file on disk that is shipped or the person's own. The app
 * is offered while the program is found and, with an {@link HarnessStart.envFile}, while the app runs.
 */
export interface HarnessStart {
  /** The program, as a {@link HarnessNudge}'s. */
  command: HarnessNudge['command'];
  /**
   * The arguments. `${text}` (the session's first message) is filled in as one argument, and exactly one argument is
   * it alone. A list is a group that is left out when a value it names is not there: `${model}` (the model the person
   * picked, an id of {@link HarnessStart.models}) and `${title}` (the artifact's title).
   */
  args: Array<string | string[]>;
  /** As a {@link HarnessNudge}'s. */
  env?: Record<string, string>;
  /** As a {@link HarnessNudge}'s: none live, the app is not running and is not offered. */
  envFile?: { dir: string; pattern: string; pid?: string };
  /**
   * Where the new session's id is in the JSON the command prints: a path of field names joined by `.`. With it the
   * daemon makes that session the artifact's owner at once; without it, or when it is not found, the session takes
   * the artifact over itself, as its first message says.
   */
  session?: string;
  /**
   * The models the person can pick from (ids `${model}` takes); left out: the session runs on the app's default. With
   * {@link modelsFrom}, what is shown when the running app does not answer with its own list.
   */
  models?: Array<{ id: string; label: string }>;
  /** Where the running app lists the models it offers now, which are shown in place of {@link models}. */
  modelsFrom?: HarnessStartModelsFrom;
}

/**
 * Where a {@link HarnessStart} reads the models its app offers now (`modelsFrom`): a POST of a JSON body to the running
 * app on this computer, whose JSON answer names the models. `url` and the `headers` values may name fields of the
 * start's `envFile` (`${file.<field>}`); the URL is `http:` or `https:` on a loopback host (`127.0.0.1`, `localhost`,
 * `[::1]`), before and after they are filled in.
 */
export interface HarnessStartModelsFrom {
  url: string;
  headers?: Record<string, string>;
  /** The JSON body (default `{}`). */
  body?: Record<string, unknown>;
  /**
   * Where the model ids are in the answer: field names joined by `.`; `*` stands for every item of a list (or every
   * value of an object). Ids that are not plain words a command line takes are skipped.
   */
  ids: string;
  /** Where a model's label is, as `ids`, where a field `${id}` is that model's id; none found: the id itself. */
  label?: string;
}

/** How long a {@link HarnessStartModelsFrom} call may take, ms. */
export const PROFILE_MODELS_TIMEOUT_MS = 5_000;

/** The most models a {@link HarnessStartModelsFrom} answer gives: the ones after are dropped. */
export const PROFILE_MODELS_FROM_MAX = 100;

/** How long the daemon keeps a {@link HarnessStartModelsFrom} answer before asking the app again, ms. */
export const PROFILE_MODELS_TTL_MS = 60_000;

/** How long a {@link HarnessStart} command may run, ms. */
export const PROFILE_START_TIMEOUT_MS = 30_000;

/** What `artifacts.start` and `harnesses.models` take as `adapter` for an app started by its profile's `start`. */
export const PROFILE_STARTER_PREFIX = 'profile:';

/**
 * What `artifacts.start` and `harnesses.models` take as `adapter` for an agent that an app hosting several agents
 * starts (`host:<host>:<agent>`, such as `host:paseo:claude`): the daemon asks that app's own command line, Paseo's
 * `paseo` or Orca's `orca`, for the agents it can start and their models, and to start one.
 */
export const HOST_STARTER_PREFIX = 'host:';

/** The apps hosting several agents that the daemon can start a session in ({@link HOST_STARTER_PREFIX}). */
export const SESSION_HOSTS = ['paseo', 'orca'] as const;
export type SessionHost = (typeof SESSION_HOSTS)[number];

/** How long the daemon keeps what a {@link SessionHost} said (its agents, an agent's models) before asking again, ms. */
export const HOST_STARTERS_TTL_MS = 60_000;

/** How long `GET harnesses` waits for the hosts' agents when it has none kept yet, ms: later ones show next time. */
export const HOST_STARTERS_WAIT_MS = 1_500;

/**
 * An app the daemon can start a session of: by its profile's `start` ({@link PROFILE_STARTER_PREFIX}), or one agent of
 * an app that hosts several ({@link HOST_STARTER_PREFIX}), as `GET harnesses` lists it.
 */
export interface SessionStarterInfo {
  /**
   * What `artifacts.start` and `harnesses.models` take as `adapter`: {@link PROFILE_STARTER_PREFIX} and the harness,
   * or {@link HOST_STARTER_PREFIX}, the host and its agent.
   */
  id: string;
  /** The harness, or `<host>:<agent>` for an agent of a host: what the person's last model choice is kept under. */
  harness: string;
  /** The app's name; for an agent of a host, the host's and the agent's (`Paseo · Claude`). */
  title: string;
  /** It lists models to pick from (`harnesses.models`). */
  models: boolean;
}

/**
 * The built-in readers of a {@link HarnessGenerate} command's output: plain text, or one CLI's event stream (Claude
 * Code's `stream-json`, Cursor's `stream-json`, Copilot's `--output-format json`, Codex's `exec --json`).
 */
export type HarnessGenerateOutput = 'text' | 'claude-stream-json' | 'cursor-stream-json' | 'copilot-jsonl' | 'codex-jsonl';

/**
 * What a {@link HarnessGenerate} command can still do while it writes. `no-tools`: its arguments take every tool away.
 * `read-only`: they cannot, but they make it read-only (it can still read files on this computer, and the person is
 * told so before choosing it).
 */
export type HarnessGenerateIsolation = 'no-tools' | 'read-only';

/**
 * How the output of a {@link HarnessModelList} command is read: `lines`, one model per line (`id`, or `id - Label`);
 * `cursor-models`, Cursor's `--list-models`; `copilot-help-config`, the `model` section of `copilot help config`;
 * `codex-models`, the catalog `codex debug models` prints (models it hides are left out).
 */
export type HarnessModelListOutput = 'lines' | 'cursor-models' | 'copilot-help-config' | 'codex-models';

/**
 * How Settings → Models lists the models a {@link HarnessGenerate} command takes: the same program, run with these
 * arguments (no placeholders, no prompt) in an empty temporary folder with the same small environment.
 */
export interface HarnessModelList {
  args: string[];
  output: HarnessModelListOutput;
}

/**
 * How the daemon has a harness's own command line write text for a page's `sample` call (a profile's `generate`): the
 * person's installed and signed-in app answers, on their own plan. Like {@link HarnessNudge}, a program run with an
 * argument list, never through a shell, in an empty temporary folder; only read from a profile file on disk that is
 * shipped or the person's own, never from one an adapter reports.
 */
export interface HarnessGenerate {
  /** The program, or programs to try in order, as {@link HarnessNudge.command}. */
  command: string | Array<string | string[]>;
  /**
   * The arguments. `${system}` (the platform's instructions), `${prompt}` (the conversation as one text), `${model}`
   * (the tier's model, from {@link models}) and `${effort}` (`low`, `medium` or `high`) are filled in, each into the
   * argument it is in, once (`${effort}`: one of {@link efforts}). A list in the list is an optional group: it is passed whole when every placeholder in it
   * has a value and left out whole otherwise (`["--model", "${model}"]`); `${model}` and `${effort}` may only be in a
   * group. A group with `${image}` is passed once per image of the call (the image's file in the temporary folder),
   * and left out when there is none.
   */
  args: Array<string | string[]>;
  /** Where the prompt goes: the program's standard input, or the argument with `${prompt}` (then required in `args`). */
  input: 'stdin' | 'arg';
  /** How its standard output is read. */
  output: HarnessGenerateOutput;
  /** Each tier's model name as the command line takes it. A tier left out passes no `${model}` group: the CLI's own default answers. */
  models?: { quick?: string; default?: string; complex?: string };
  isolation: HarnessGenerateIsolation;
  /** Variables to add to the program's environment; `${env:NAME}` is a variable of the daemon's. */
  env?: Record<string, string>;
  /** It takes images (through a `${image}` group). */
  images?: boolean;
  /**
   * The levels `${effort}` takes, as the command line names them (`["low", "medium", "high", "xhigh", "max"]`): what
   * Settings → Models offers. Absent: `low`, `medium` and `high`. Only with an `${effort}` group.
   */
  efforts?: ModelEffort[];
  /** How Settings → Models lists the models it takes; without it the person types a name ({@link knownModels} help). */
  listModels?: HarnessModelList;
  /** Model names it takes that Settings → Models suggests (aliases such as `sonnet`), besides a listed or typed one. */
  knownModels?: string[];
}

/** Where a profile came from: shipped with the daemon, reported by an adapter in `hello`, or the person's own file. */
export type HarnessProfileSource = 'shipped' | 'adapter' | 'user';

/** Longest {@link HarnessProfile.rules}, in characters. */
export const PROFILE_RULES_MAX = 4000;

/** Agent state of an attached session. */
export type SessionStatus = 'idle' | 'running';

/** `hello` params. Everything but `harness` and `token` is optional; a `hello` without `protocols` is protocol 1. */
export interface HelloParams {
  harness: string;
  caps?: AdapterCaps;
  token: string;
  /** The Harness API versions the adapter speaks. */
  protocols?: ProtocolRange;
  /** The SDK the adapter is built on, e.g. `{ name: '@openartifactsai/harness-kit', version: '0.16.1' }`. */
  kit?: { name: string; version: string };
  /**
   * The harness's profile, so the daemon knows it while no adapter is connected. The daemon keeps it as
   * `harnesses/<name>.json` (`source: "adapter"`) and never takes `nudge` or `generate` (or anything else that runs a
   * command) from it.
   */
  profile?: Omit<Partial<HarnessProfile>, 'nudge' | 'generate'>;
  /** The runtime the harness carries. */
  runtime?: HarnessRuntime;
}

/** `hello` result. */
export interface HelloResult {
  /** The Harness API version this connection speaks: the highest both sides speak. */
  protocol: number;
  daemon: string;
  connection: string;
  /** What the daemon can do beyond the base protocol ({@link HarnessFeature}); unknown names are ignored. */
  features: string[];
}

/** Names a session of the calling harness. */
export interface SessionParams {
  session?: string | null;
  workspace?: string | null;
}

/** `session.attach` params. */
export interface AttachParams extends SessionParams {
  title?: string;
  status?: SessionStatus;
  /** Process id of the agent, so MCP calls from its children map to this session. */
  pid?: number;
  /** What this session may do. Left out: everything (or what the profile's `policy.roles` gives `role`). */
  may?: SessionMay;
  /** What the harness calls this kind of session (`subagent`, `routine`), for the sentence a refusal says. */
  role?: string;
}

/** One message that waited in a session's inbox. */
export interface InboxMessage extends Partial<WakePayload> {
  kind: 'wake' | (string & {});
  text: string;
  /** When it was queued (ISO). */
  at: string;
}

/** The most messages one `inbox.return` takes. */
export const INBOX_RETURN_MAX = 500;

/** A caller override for `tools.call` and friends. */
export interface CallerParams {
  caller?: SessionParams;
}

/** Methods the adapter calls on the daemon: params and result of each. */
export interface AdapterToDaemon {
  hello: { params: HelloParams; result: HelloResult };
  'session.attach': { params: AttachParams; result: { key: string; inbox: InboxMessage[] } };
  'session.status': { params: SessionParams & { status: SessionStatus }; result: { ok: true } };
  'session.detach': { params: SessionParams; result: { ok: true } };
  'session.rename': { params: SessionParams & { title: string }; result: { ok: true } };
  'tools.list': { params: Record<string, never>; result: { tools: ToolDefinition[] } };
  'tools.call': { params: { name: ToolName | (string & {}); arguments: Record<string, unknown> } & CallerParams; result: ToolCallResult };
  /** The agent wrote these files (absolute paths) with its own tools. */
  'agent.wrote': { params: { paths: string[] } & CallerParams & SessionParams; result: { ok: true; artifacts?: string[] } };
  'artifact.open': { params: { url: string } & CallerParams & SessionParams; result: { opened: boolean; view_url?: string } };
  'inbox.take': { params: SessionParams & CallerParams; result: { messages: InboxMessage[] } };
  'inbox.wait': { params: SessionParams & CallerParams & { timeoutMs?: number }; result: { messages: InboxMessage[] } };
  /**
   * Puts back messages this adapter took from the session's inbox and could not hand to its agent (feature
   * `inbox.return`): they wait again, ahead of what came since, and an open wait takes them at once. At most
   * {@link INBOX_RETURN_MAX} messages; `returned` says how many were kept.
   */
  'inbox.return': { params: SessionParams & CallerParams & { messages: InboxMessage[] }; result: { ok: true; returned: number } };
  /** Turns {@link HarnessEvent}s on or off. */
  subscribe: { params: { on: boolean }; result: { ok: true } };
  /** The skill body, rendered for this harness (feature `skill.get`). */
  'skill.get': { params: SkillParams; result: SkillResult };
  /** One command entry per installed type, for the harness's command menu (feature `commands.list`). */
  'commands.list': { params: { command?: string; locale?: string }; result: { commands: CommandEntry[] } };
  /** The origins an embedding host must let in: the daemon's and the type servers' (feature `embed.origins`). */
  'embed.origins': { params: Record<string, never>; result: EmbedOriginsResult };
  /** A message for the Shell in a top-level view this adapter opened (feature `shell.command`). */
  'shell.command': { params: { view: string; command: HostToShell }; result: { ok: true } };
  /** What the person has selected on the artifact's page (feature `view.context`). */
  'view.context': { params: { url: string; session?: string; workspace?: string }; result: ViewContextResult };
  /** The runtimes on this computer, the update policy and the last check (feature `runtime.update`). */
  'runtime.status': { params: Record<string, never>; result: RuntimeStatus };
  /**
   * The host says yes to an update: download the newest compatible runtime (or `version`) into the shared folder; the
   * daemon switches once idle (feature `runtime.update`). Refused when updates are off for the whole computer.
   */
  'runtime.update': { params: { version?: string }; result: RuntimeUpdateResult };
  /**
   * A view of one of this daemon's artifacts, for the host to show on its own: no tool call, no session (feature
   * `view.open`). `url`: `open-artifacts://artifact/<id>` or the daemon's own `/a/<id>` address; any other address is
   * refused. The result is what `host.open` carries, with `session: null`.
   */
  'view.open': { params: { url: string }; result: ViewOpenResult };
}

/**
 * `view.open` result: the fields of {@link HostOpenParams} but `session`. `view` and the ticket on `embed_url` come
 * only to an adapter whose `caps.open.embed` is `'view'`; a frame host gets `embed_url` as `view_url`.
 */
export type ViewOpenResult = Omit<HostOpenParams, 'session'>;

/** `skill.get` params. */
export interface SkillParams {
  /** `entry`: the short entry that defers to `quickstart`; `full` (the default): the whole body, as the skill file has it. */
  form?: 'entry' | 'full';
  /** The command name (default `open-artifacts`); the body's `/open-artifacts` becomes `/<command>`. */
  command?: string;
  /** What the body calls the agent. */
  agentName?: string;
  /** Which way of calling the tools the body describes. */
  tools?: 'native' | 'mcp' | 'cli';
  /** The names the harness gave the tools. */
  toolNames?: Partial<Record<ToolName, string>>;
  /**
   * How the "show it to the person" step reads: the harness opens it, the agent's browser, the system browser, a link.
   * Left out: `host` when the harness's caps have `open`, else a general step (a built-in browser, else the computer's).
   */
  opens?: 'host' | 'agent-browser' | 'system' | 'link';
  locale?: string;
}

/** `skill.get` result. */
export interface SkillResult {
  /** Equals the command. */
  name: string;
  description: string;
  /** E.g. `<type> <what to make>`. */
  argumentHint: string;
  /** The rendered body, ending with the installed types. */
  body: string;
  /** The runtime's version. */
  version: string;
  /** Changes whenever the body or the list of types does. */
  etag: string;
  /**
   * The always-on prompt (`AGENT_PROMPT` with the installed types and the harness's tool names), for a harness that
   * adds it to its system prompt. Its offers are left out when the harness's `policy.offer` is `asked`.
   */
  prompt?: string;
}

/** One `commands.list` entry: a type the person can start from the command menu. */
export interface CommandEntry {
  /** What goes into the input box, e.g. `/artifact slides `. */
  text: string;
  /** The type id. */
  type: string;
  title: string;
  description: string;
  /** The type's starting prompts. */
  templates?: Array<{ id: string; name: string; prompt: string }>;
  /** The type's page is on another computer (feature `types.remote`); `origin` says where. */
  remote?: boolean;
  origin?: string;
}

/**
 * One place an artifact page may be served from, as `embed.origins` lists it: the daemon itself (the Shell), the
 * per-artifact origins of static types (one `pattern`, `http://*.frame.localhost:<port>`), a local type server, or a
 * URL-entry type's address (which may be anywhere on the web: `remote`).
 */
export interface EmbedOriginEntry {
  /** An exact origin (`http://127.0.0.1:4123`, `https://slides.example.com`). */
  origin?: string;
  /** A wildcard origin, CSP style (`http://*.frame.localhost:4123`), for origins made per artifact. */
  pattern?: string;
  kind: 'daemon' | 'frame' | 'server' | 'url';
  /** The type it serves, for `server`, `url`, and the `frame` pattern of a local type server. */
  type?: string;
  /** Not a loopback address: a host that only lets local pages in by default decides (or asks) before allowing it. */
  remote: boolean;
}

/** `embed.origins` result (also `GET /api/open-artifacts.embed`). */
export interface EmbedOriginsResult {
  /** Every origin and pattern of {@link entries}, for a host's allow list as it is. */
  origins: string[];
  entries: EmbedOriginEntry[];
}

/** Sent to subscribed adapters when the result of `embed.origins` changes (a type server started or stopped, types changed). */
export interface EmbedOriginsEvent extends EmbedOriginsResult {
  type: 'embed/origins';
}

/** `view.context` result: the same context the type's `context` action returns. */
export interface ViewContextResult {
  /** When the page reported it (ISO), or `null` when it never did. */
  at: string | null;
  context: unknown | null;
  /** The person changed the artifact on the page since this session last read it. */
  changed: boolean;
}

/** `wake.deliver` params: the payload plus the target session. */
export interface WakeDeliverParams extends WakePayload {
  session: string | null;
  workspace: string | null;
}

/** `host.open` params. */
export interface HostOpenParams {
  session: string | null;
  url: string;
  view_url: string;
  title?: string;
  /** A one-time view ticket, for a host that shows the page in a top-level view (`caps.open.embed: 'view'`). */
  view?: string;
  /** `view_url` with the ticket on it: what a top-level view loads. */
  embed_url?: string;
  /**
   * The artifact's type is remote (feature `types.remote`): its page comes from these origins, on another computer.
   * The Shell itself stays local; a host that lets the page in adds these to its allow list for this view only.
   */
  remote?: { type: string; origins: string[] };
}

/**
 * `wake.deliver` result. `session`: the session that actually took it, when another one did (a thread that ended
 * handed it to its coordinator); the daemon then makes that session the artifact's owner (feature `wake.session`).
 */
export interface WakeDeliverResult {
  status: WakeDeliverStatus;
  session?: string;
}

/** How long the daemon waits for an adapter's answer to `session.start`, ms. */
export const SESSION_START_TIMEOUT_MS = 30_000;

/** `session.start` params: a new session of the app, started by the person for an artifact no session owns. */
export interface SessionStartParams {
  /** What the new session's first turn gets: what the person asked for, then how to take the artifact over. */
  text: string;
  /** The artifact the session is started for. */
  artifact: { id: string; url: string; title: string; type: string; root: string };
  /**
   * The model the person picked: an id of `session.models`, never anything else. Only sent to an adapter whose caps
   * declare `sessions.models`; left out, the session runs on the app's own default.
   */
  model?: string;
  /** The reasoning effort the person picked: one of that model's `efforts`. Only ever sent with `model`. */
  effort?: string;
}

/** How long the daemon waits for an adapter's answer to `session.models`, ms. */
export const SESSION_MODELS_TIMEOUT_MS = 10_000;

/** One reasoning effort a model offers. */
export interface SessionModelEffort {
  /** The adapter's own id for it: what `session.start` gets back as `effort`. */
  id: string;
  /** Its name, as the app shows it. */
  label: string;
}

/** A model a new session can run on. */
export interface SessionModelChoice {
  /** The adapter's own id for it (at most 200 characters): what `session.start` gets back as `model`. */
  id: string;
  /** Its name, as the app shows it. */
  label: string;
  /** A heading to list it under (its provider), when the app has more than one. */
  group?: string;
  /** The reasoning efforts it offers; left out or empty: none to pick. */
  efforts?: SessionModelEffort[];
  /** The effort it uses when none is picked: one of `efforts`. */
  defaultEffort?: string;
}

/**
 * `session.models` result: the models a new session of the app can run on now. `default`: what a new session runs on
 * when the person picks nothing, which the picker starts on. Left out, the picker starts on "Default model" instead,
 * which sends no model: the session runs on whatever the app itself would use.
 */
export interface SessionModelsResult {
  models: SessionModelChoice[];
  default?: { model: string; effort?: string };
}

/**
 * `session.start` result. `session`: the new session's id, when the app knows it at once; the daemon then makes it
 * the artifact's owner. `workspace`: the folder that session works in, when the app knows it.
 */
export interface SessionStartResult {
  started: boolean;
  session?: string;
  workspace?: string;
}

/** `shell.event` params: what the Shell in a top-level view said, as it would have said it to a parent frame. */
export interface ShellEventParams {
  view: string;
  session: string | null;
  event: ShellToHost;
}

/** Methods the daemon calls on the adapter. */
export interface DaemonToAdapter {
  'wake.deliver': { params: WakeDeliverParams; result: WakeDeliverResult };
  'host.open': { params: HostOpenParams; result: { opened: boolean } };
  /** The Shell in a top-level view this adapter opened said something (feature `shell.event`). */
  'shell.event': { params: ShellEventParams; result: { ok: true } };
  /**
   * One model round of a page's `sample` call, for an adapter whose caps declare `sample` (feature `sample.create`).
   * Answered within `SAMPLE_ROUND_TIMEOUT_MS`; never answered after `sample.cancel` names its `id`. A refusal is a
   * JSON-RPC error whose `data.code` is `rate_limited`, `unavailable` or `not_granted`; any other is a failed round.
   */
  'sample.create': { params: HarnessSampleCreateParams; result: HarnessSampleCreateResult };
  /** The MCP servers the app lends pages, for an adapter whose caps declare `mcp` (feature `mcp.proxy`). */
  'mcp.listTools': { params: HarnessMcpListToolsParams; result: HarnessMcpListToolsResult };
  /**
   * One tool call of a page, already allowed by the person (feature `mcp.proxy`). Answered within
   * `HARNESS_MCP_CALL_TIMEOUT_MS`, never after `mcp.cancel` names its `id`. A tool that ran and failed is a result
   * with `isError`; a refusal is a JSON-RPC error whose `data.code` is `rate_limited` (with `data.retryAfterMs`),
   * `needs_reauth` or `server_unavailable`.
   */
  'mcp.callTool': { params: HarnessMcpCallToolParams; result: PageMcpToolResult };
  /**
   * Start a new session of the app, for an adapter whose caps declare `sessions.start` (feature `session.start`). Only
   * ever sent because the person picked the app in an artifact's page (`artifacts.start`), never by an agent. Answered
   * within {@link SESSION_START_TIMEOUT_MS}; `started: false`, or an error, is a session that was not started.
   */
  'session.start': { params: SessionStartParams; result: SessionStartResult };
  /**
   * The models a new session can run on, for an adapter whose caps declare `sessions.models` (feature
   * `session.models`). Asked when the person is about to pick the app for an artifact; answered within
   * {@link SESSION_MODELS_TIMEOUT_MS}. An error, or no models, leaves the person with the app's default.
   */
  'session.models': { params: Record<string, never>; result: SessionModelsResult };
  /**
   * One media call of an artifact, for an adapter whose caps declare its kind (feature `media.create`). Answered within
   * `MEDIA_RUN_TIMEOUT_MS`; never answered after `media.cancel` names its `id`. A refusal is a JSON-RPC error whose
   * `data.code` is one of `MEDIA_REFUSAL_CODES`; any other is a failed call.
   */
  'media.create': { params: HarnessMediaCreateParams; result: HarnessMediaCreateResult };
}

/** Notifications the daemon sends an adapter (JSON-RPC requests without `id`): name → params. */
export interface DaemonToAdapterNotifications {
  /** A {@link HarnessEvent}, while the adapter is subscribed. */
  event: HarnessEvent;
  /** Stop round `id` of `sample.create`: abort it and send no answer (feature `sample.create`). */
  'sample.cancel': HarnessSampleCancel;
  /** Stop call `id` of `mcp.callTool` and send no answer (feature `mcp.proxy`). */
  'mcp.cancel': HarnessMcpCancel;
  /** Stop call `id` of `media.create` and send no answer (feature `media.create`). */
  'media.cancel': HarnessMediaCancel;
}

/** Notifications an adapter sends the daemon: name → params. */
export interface AdapterToDaemonNotifications {
  /** More text of round `id` of `sample.create`, while it runs; only from an adapter whose `caps.sample.stream` is true. */
  'sample.delta': HarnessSampleDelta;
  /** How far call `id` of `media.create` is, while it runs (feature `media.create`). */
  'media.progress': HarnessMediaProgress;
}

/**
 * Sent to subscribed adapters (throttled) when the owner's view context of an artifact changed: call `view.context`
 * to read it. Best effort: only local type servers report the change; for a URL-entry type (served elsewhere) it may
 * never come, so read `view.context` when you need it.
 */
export interface ViewContextEvent {
  type: 'view/context';
  url: string;
  id: string;
  /** When the page reported it (ISO). */
  at: string;
}

/** Events pushed to subscribed adapters as the `event` notification. */
export type HarnessEvent = LibraryEvent | EmbedOriginsEvent | ViewContextEvent | RuntimeUpdateEvent;

/** Handlers an adapter registers for the daemon's calls. */
export type DaemonCallHandlers = {
  [M in keyof DaemonToAdapter]?: (params: DaemonToAdapter[M]['params']) => Promise<DaemonToAdapter[M]['result']> | DaemonToAdapter[M]['result'];
};

/** A JSON-RPC request or notification. */
export interface RpcRequest<P = unknown> {
  jsonrpc: '2.0';
  id?: string | number;
  method: string;
  params?: P;
}

/** A JSON-RPC response. */
export interface RpcResponse<R = unknown> {
  jsonrpc: '2.0';
  id: string | number;
  result?: R;
  error?: { code: number; message: string; data?: Partial<OpenArtifactsErrorBody> };
}

/** JSON-RPC error codes the daemon and adapters use. */
export const RPC_ERRORS = {
  parse: -32700,
  methodNotFound: -32601,
  invalidParams: -32602,
  server: -32000,
} as const;

/**
 * The JSON-RPC `error.code` for an Open Artifacts error code, the same on every transport (the WebSocket and the stdio
 * bridge): `parse_error`, `method_not_found` and `invalid_argument` have JSON-RPC's own numbers, anything else is
 * {@link RPC_ERRORS.server}. Clients switch on `error.data.code`; the number is for generic JSON-RPC tooling.
 */
export function rpcErrorCode(code: string | undefined): number {
  return code === 'parse_error' ? RPC_ERRORS.parse : code === 'method_not_found' ? RPC_ERRORS.methodNotFound : code === 'invalid_argument' ? RPC_ERRORS.invalidParams : RPC_ERRORS.server;
}

/**
 * HTTP polling adapter routes (`POST`, `Authorization: Bearer <token>`,
 * header `X-Open-Artifacts-Harness: <name>`).
 */
export const POLL_ROUTES = {
  attach: '/api/open-artifacts.session.attach',
  /** Long-poll: answers with the next wakes for the session, or `[]` after the timeout. */
  wait: '/api/open-artifacts.session.wait',
  status: '/api/open-artifacts.session.status',
  detach: '/api/open-artifacts.session.detach',
  tools: '/api/open-artifacts.tools',
  toolsCall: '/api/open-artifacts.tools.call',
} as const;

/**
 * A harness profile (`harnesses/<name>.json` in the daemon): what the daemon
 * knows about a harness before its adapter connects.
 */
export interface HarnessProfile {
  name: string;
  title: string;
  /** What the harness calls its agent. */
  agentName: string;
  /** Integration level: L1 MCP only, L2 MCP + hooks, L3 a full adapter. */
  level: 'L1' | 'L2' | 'L3';
  /**
   * How the harness reaches the daemon: its adapter over the Harness API, an MCP server, a mod of the app, or the
   * command line its agent runs (`cli`: a skill whose launcher runs `open-artifacts`, as in an app whose plugins can
   * carry only skills).
   */
  entry: 'harness-api' | 'mcp' | 'mod' | 'cli';
  /** Package name of the harness plugin, when there is one. */
  plugin?: string;
  /** How to start the MCP bridge, for MCP-entry harnesses. */
  mcp?: { command: string; args: string[] };
  /** Environment variable that holds the session id in a tool's process. */
  sessionEnv?: string;
  /** Where the harness looks for skills. */
  skillsDir?: string;
  /** Wake routes the harness supports, in order. */
  wake: Array<'live' | 'inbox'>;
  /**
   * false: the daemon cannot start a turn in an idle session (no adapter, monitor or command for it), so what the
   * person sends waits for the session's next turn, which they start. Left out: it can.
   */
  wakesIdle?: boolean;
  /**
   * Where the daemon shows a page the agent opens (`Artifact open`, or `open: "after_first_write"`) when no adapter
   * of the harness can (`host.open`): `browser`, the browser of this computer. Left out: nowhere; the agent gives
   * the person the link.
   */
  open?: 'browser';
  /** Environment variables the harness sets in its agent's commands, so a command knows which harness runs it. */
  markers?: string[];
  /** The harness's hook format: one the daemon knows by name, or a mapping. */
  hookDialect?: HookDialectName | HookDialect;
  /**
   * The command that starts a turn in an idle session; `${session}` and `${text}` in `args` are filled in. Only read
   * from a profile file on disk, never from one an adapter reports.
   */
  nudge?: HarnessNudge;
  /**
   * The command that starts a new session of the app for an artifact the person hands to it. Only read from a profile
   * file on disk, never from one an adapter reports.
   */
  start?: HarnessStart;
  /**
   * The command that writes text for a page's `sample` call with the harness's own command line. Only read from a
   * profile file on disk, never from one an adapter reports.
   */
  generate?: HarnessGenerate;
  /**
   * How to find a session's folder when nothing said it (it reads files on this computer): only read from a profile
   * file on disk, never from one an adapter reports.
   */
  sessionWorkspace?: SessionWorkspaceName;
  /**
   * How to read a session's title, model and reasoning effort (it reads files on this computer and may ask the running
   * app): only read from a profile file on disk, never from one an adapter reports.
   */
  sessionInfo?: SessionInfoName;
  /**
   * The media kinds (`speech`, `transcript`, `image`) the harness's agent makes with tools of its own, built into the
   * app and included in it (no API billed per call): the status section of every type's instructions then tells the
   * agent to make those with its own tool first and `upload` the file, and to call `media` only for what that tool
   * cannot do, unless the person pinned their source (`models.json` `media.prefer`). Text only: it changes no
   * permission, and the daemon cannot call these tools (that is `caps.media`, an adapter's `media.create`).
   */
  agentMedia?: MediaKind[];
  /** How far the harness goes in each dimension (supersedes `level`, which stays as a short name). */
  caps?: AdapterCaps;
  /** The harness's rules that are data. */
  policy?: HarnessPolicy;
  /**
   * The harness's rules that are only text (at most {@link PROFILE_RULES_MAX} characters): the daemon puts them where
   * the agent reads them first and says they win over the instructions that follow. They change no permission.
   */
  rules?: string;
  /** The harness's command names, e.g. `["artifact"]`. */
  commands?: string[];
  /** The names the harness gave the tools. */
  toolNames?: Partial<Record<ToolName, string>>;
  /** Where this profile came from. */
  source?: HarnessProfileSource;
}

/** One adapter connection, as `GET /api/open-artifacts.harnesses` lists it. */
export interface AdapterInfo {
  /** Connection id. */
  id: string;
  harness: string;
  caps: AdapterCaps;
  /** Keys of the sessions attached through it. */
  sessions: string[];
  /** An HTTP polling adapter rather than a WebSocket. */
  polling: boolean;
}

/** `GET /api/open-artifacts.harnesses`: the harnesses, their adapters and the sessions the daemon knows. */
export interface HarnessesResponse {
  harnesses: HarnessInfo[];
  adapters: AdapterInfo[];
  sessions: Array<SessionRef & { key: string; status: OwnerStatus; live: boolean; title?: string }>;
  /**
   * The apps with no adapter that starts sessions, which the daemon can start a session of itself now (their
   * profile's `start`: the program is there and the app runs). Left out by a daemon that knows none.
   */
  starters?: SessionStarterInfo[];
  /**
   * The sessions that are not attached now but that the daemon can still start a turn in: ones it saw lately
   * ({@link RECENT_SESSION_WINDOW_MS}) of an app whose profile has a `nudge` that can run now (the program is there
   * and the app runs). The most recently seen first, at most {@link RECENT_SESSIONS_MAX} an app. The person can hand
   * an artifact no session owns to one of them (`artifacts.assign`). Left out by a daemon that knows none.
   */
  recent?: RecentSessionInfo[];
}

/** How long ago a session may have been seen to be listed in {@link HarnessesResponse.recent}, ms. */
export const RECENT_SESSION_WINDOW_MS = 24 * 60 * 60_000;
/** How many sessions of one app {@link HarnessesResponse.recent} lists. */
export const RECENT_SESSIONS_MAX = 5;

/** A session in {@link HarnessesResponse.recent}. */
export interface RecentSessionInfo {
  /** Its key: what `artifacts.assign` takes as `session`. */
  key: string;
  harness: string;
  /** The app's display name, when its profile gives one. */
  harnessTitle?: string;
  session: string;
  /** The folder it works in, when the daemon knows it. */
  workspace: string | null;
  /** Its title, when the app said one. */
  title?: string;
  /** When the daemon last heard from it (a hook, a tool call), ISO. */
  seenAt: string;
}
