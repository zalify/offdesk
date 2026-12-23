/**
 * The page side of the Shell's capability broker.
 *
 * Inside the Open Artifacts Shell, `window.openartifacts` does not call its
 * backend itself: every call goes to the Shell by `postMessage`, the Shell
 * runs it and answers, and it lets
 * the Shell see and mediate what a page does: an agent turn needs a click,
 * one event connection serves the page, and a page whose broker was
 * rewired learns which calls may not have run.
 *
 * The messages are `cap_*` in `@openartifactsai/protocol`'s `shell.ts`:
 *
 *   page → Shell  cap_want {cap, protocol, base}         once per capability
 *   Shell → page  cap_grant {cap, ok, gen, config?}
 *   page → Shell  cap {id, cap, method, args, gen}       every call
 *   Shell → page  cap_r {id, result | error}  ·  cap_ack {id}  ·  cap_ev {cap, event, data}  ·  cap_rewired {gen, caps?}
 *
 * A Shell that answers none of the initial requests (an older daemon, or a
 * page framed by something else under the Shell's frame name) leaves the
 * page on its fallback provider, the local type server.
 */

import {
  CAP_NAME,
  CAP_PROTOCOL,
  REWIRED_MESSAGE,
  adoptLegacyEnvelope,
  withLegacyEnvelope,
  type CapError,
  type CapToPage,
  type CapToShell,
  type PageToShell,
  type SamplePermissionState,
} from '@openartifactsai/protocol';
import {
  ArtifactError,
  type AgentCapability,
  type ArtifactCapability,
  type LinkedArtifact,
  type SystemCopyStatus,
  type ArtifactErrorCode,
  type AssetsCapability,
  type CapabilityMap,
  type CapabilityName,
  type CommentsCapability,
  type ConflictPath,
  type DbCapability,
  type DocCapability,
  type DownloadsCapability,
  type HistoryCapability,
  MCP_CALL_TIMEOUT,
  type McpCapability,
  type RoomCapability,
  type SheetCapability,
  type UserCapability,
  validByteLimit,
  type Viewer,
} from './capabilities.ts';
import type { CapabilityProvider } from './client.ts';
import { createLocalProvider } from './local-provider.ts';
import { MEDIA_TRANSPORT_METHODS, createMediaCapability, type MediaEndEvent, type MediaTransport } from './media.ts';
import { SAMPLE_TRANSPORT_METHODS, createSampleFunction, type SampleEndEvent, type SampleGrantState, type SampleTransport } from './sample.ts';
import { PendingCalls } from '@openartifactsai/protocol/pending';
import { SAMPLE_ACKED_WAIT_MS } from '@openartifactsai/protocol/sample';
import { matchesShellOrigin, shellOrigin, shellPostOrigin } from './shell.ts';

/**
 * The methods the broker carries, per capability. The Shell runs nothing
 * else: a name outside this table is refused before it reaches a backend.
 * Listener methods (`onChange`, `onStatus`, `onPeers`) are not calls; they
 * listen to `cap_ev`.
 */
export const BROKERED_METHODS: { readonly [K in CapabilityName]: readonly string[] } = {
  artifact: ['title', 'list', 'readText', 'readBytes', 'publish', 'info', 'systemCopy'],
  assets: ['upload'],
  user: ['me'],
  agent: ['send', 'status'],
  room: ['self', 'presence', 'peers', 'participants', 'emit'],
  downloads: ['save', 'check'],
  db: ['get', 'list', 'listing', 'write'],
  comments: ['list', 'create', 'reply', 'edit', 'react', 'setResolved', 'move', 'remove', 'sendToAgent', 'asset'],
  history: ['list', 'files', 'read', 'readBytes', 'diff', 'restore', 'dismissNotice', 'note'],
  doc: ['session', 'read', 'call', 'history', 'version', 'restore', 'importFile', 'exportFile'],
  mcp: ['callTool', 'listTools'],
  sheet: ['read', 'send', 'widget', 'importFile'],
  // The transport under the page's `sample` function (sample.ts): the function itself runs in the page.
  sample: SAMPLE_TRANSPORT_METHODS,
  // The transport under the editor's `media` (media.ts): the capability itself runs in the page.
  media: MEDIA_TRANSPORT_METHODS,
};

/**
 * The `cap_ev` event each listener method follows, per capability
 * (`room.onPeers` → `peers`). The Shell subscribes to every listener method
 * named here once per granted capability and forwards its events.
 */
export const BROKERED_EVENTS = {
  artifact: { onChange: 'files' },
  agent: { onStatus: 'status' },
  downloads: { onPermission: 'permission' },
  room: { onPeers: 'peers', onMessage: 'message' },
  db: { onChange: 'change' },
  comments: { onChange: 'threads' },
  history: { onChange: 'change' },
  sheet: { onFrame: 'frame', onWalkthrough: 'walkthrough' },
  doc: { onFrame: 'frame' },
  sample: { onEvent: 'event' },
  media: { onEvent: 'event' },
} as const satisfies Partial<Record<CapabilityName, Readonly<Record<string, string>>>>;

const CALL_TIMEOUT: Partial<Record<CapabilityName, number>> = { downloads: 150_000, assets: 272_000, user: 20_000 };
const DEFAULT_CALL_TIMEOUT = 130_000;
/** After `cap_ack` (a consent prompt, a queue): the long deadline. */
const ACKED_TIMEOUT = 900_000;
/** How long `sample.request()` waits for the person to answer the Shell's dialog before it reads the state instead. */
const SAMPLE_REQUEST_TIMEOUT = 900_000;
/** How long a brokered media call may wait for its answer: the person's answer to the dialog, then the longest run. */
const MEDIA_CALL_WAIT_MS = 1_800_000 /* the protocol's MEDIA_VIDEO_RUN_TIMEOUT_MS, the longest run */ + SAMPLE_ACKED_WAIT_MS + 60_000;
/** Capabilities whose calls resolve `null` instead of rejecting when cut or timed out. */
const RESOLVES_NULL = new Set<string>(['user']);

/** Options of {@link createShellProvider}. */
export interface ShellProviderOptions {
  /** The Shell's origin; defaults to {@link shellOrigin}. */
  origin?: string;
  /** The window the Shell is in; defaults to `window.parent`. */
  target?: Window;
  /** The page's API base sent with `cap_want`; defaults to the page's directory. */
  base?: string;
  /** Used when the Shell does not broker capabilities. Default: {@link createLocalProvider}. */
  fallback?: CapabilityProvider;
  /** Milliseconds to wait for the first `cap_grant` before falling back. Default 1500. */
  wantTimeoutMs?: number;
}

/** What a call waiting for the Shell's answer carries: what it was sent to, and under which generation. */
interface CallMeta {
  cap: string;
  gen: number;
}

/** Rebuilds the error a Shell sent. */
function toArtifactError(error: CapError | undefined): ArtifactError {
  const code = (error?.code ?? 'unavailable') as ArtifactErrorCode;
  const retryable = (error as { retryable?: unknown } | undefined)?.retryable === true;
  return new ArtifactError(code, error?.message ?? 'The Shell refused the call.', error?.paths as ConflictPath[] | undefined, retryable);
}

/** A per-load prefix plus a counter, like the frame runtime's call ids. */
function idMaker(): () => string {
  const prefix = Math.random().toString(36).slice(2, 10);
  let seq = 0;
  return () => `${prefix}${(++seq).toString(36)}`;
}

/**
 * A provider that brokers every capability through the Shell, falling back
 * to `options.fallback` when the Shell never grants.
 */
export function createShellProvider(options: ShellProviderOptions = {}): CapabilityProvider {
  const origin = options.origin ?? shellOrigin();
  const fallback = options.fallback ?? createLocalProvider();
  if (!origin || typeof window === 'undefined') return fallback;
  const target = options.target ?? window.parent;
  const base = new URL(options.base ?? './', location.href).toString();
  const wantTimeoutMs = options.wantTimeoutMs ?? 1500;
  const nextId = idMaker();

  /** `true` once a grant arrived, `false` once the first want timed out. */
  let brokered: boolean | null = null;
  let gen = 0;
  const pending = new PendingCalls<string, unknown, CallMeta>();
  const grants = new Map<string, Array<(grant: Extract<CapToPage, { openArtifacts: 'cap_grant' }> | null) => void>>();
  const listeners = new Map<string, Set<(data: unknown) => void>>();

  const targetOrigin = shellPostOrigin(origin);
  const post = (message: CapToShell, gesture = false): void => {
    // `includeUserActivation` lets the Shell see a click behind the call
    // (Chromium); other browsers ignore the option.
    // Both envelope keys: a Shell from before the rename reads `openArtifact`.
    target.postMessage(withLegacyEnvelope(message), gesture ? ({ targetOrigin, includeUserActivation: true } as WindowPostMessageOptions) : { targetOrigin });
  };

  /** Ends a call that will get no answer. */
  const cut = (id: string, cap: string, message: string): void => {
    if (RESOLVES_NULL.has(cap)) pending.resolve(id, null);
    else pending.reject(id, new ArtifactError('unavailable', message));
  };

  /** `sample.request()` asks waiting on the Shell's `sample_permission_r`, by id. */
  const permissionAsks = new Map<string, (state: SamplePermissionState | null) => void>();
  /**
   * The person is asked with the consent dialog a call would open, without a model call: the Shell's
   * `sample_permission` (`op: 'request'`), as a page's `permissions.request("sample")` is. `null`: it cannot ask.
   */
  const askSamplePermission = (): Promise<SampleGrantState | null> =>
    new Promise((resolve) => {
      const id = nextId();
      const timer = setTimeout(() => done(null), SAMPLE_REQUEST_TIMEOUT);
      const done = (state: SamplePermissionState | null): void => {
        clearTimeout(timer);
        permissionAsks.delete(id);
        resolve(state === 'granted' || state === 'denied' ? state : state === 'prompt' ? 'none' : null);
      };
      permissionAsks.set(id, done);
      const message: PageToShell = { openArtifacts: 'sample_permission', id, op: 'request' };
      target.postMessage(withLegacyEnvelope(message), { targetOrigin, includeUserActivation: true } as WindowPostMessageOptions);
    });

  const onMessage = (event: MessageEvent): void => {
    if (event.source !== target || !matchesShellOrigin(event.origin, origin)) return;
    const data = adoptLegacyEnvelope(event.data) as CapToPage | null;
    const answer = data as { openArtifacts?: unknown; id?: unknown; state?: unknown } | null;
    if (answer?.openArtifacts === 'sample_permission_r' && typeof answer.id === 'string') {
      const state = answer.state;
      permissionAsks.get(answer.id)?.(state === 'granted' || state === 'prompt' || state === 'denied' ? state : null);
      return;
    }
    if (!data || typeof data !== 'object' || typeof data.openArtifacts !== 'string' || !data.openArtifacts.startsWith('cap_')) return;
    switch (data.openArtifacts) {
      case 'cap_grant': {
        brokered = true;
        if (typeof data.gen === 'number' && Number.isInteger(data.gen) && data.gen >= 0) gen = data.gen;
        const waiting = grants.get(data.cap);
        grants.delete(data.cap);
        for (const done of waiting ?? []) done(data);
        break;
      }
      case 'cap_r': {
        if (!pending.has(data.id)) return;
        if (data.error) pending.reject(data.id, toArtifactError(data.error));
        else pending.resolve(data.id, data.result);
        break;
      }
      case 'cap_ack': {
        // Consent or slow work: the call gets the long deadline.
        pending.extend(data.id, ACKED_TIMEOUT);
        break;
      }
      case 'cap_ev':
        for (const listener of listeners.get(`${data.cap}:${data.event}`) ?? []) {
          try {
            listener(data.data);
          } catch (error) {
            queueMicrotask(() => {
              throw error;
            });
          }
        }
        break;
      case 'cap_rewired': {
        // As the frame runtime's modules do: a new generation cuts every call sent
        // under another one, and `caps` (when given) lists what the broker
        // still serves, so calls to anything else are cut too.
        if (typeof data.gen !== 'number' || !Number.isInteger(data.gen) || data.gen < 0) return;
        const caps = Array.isArray(data.caps) ? new Set(data.caps) : null;
        for (const [id, meta] of pending.entries()) {
          if (meta && (meta.gen !== data.gen || (caps && !caps.has(meta.cap)))) cut(id, meta.cap, REWIRED_MESSAGE);
        }
        gen = data.gen;
        break;
      }
      default:
        break;
    }
  };
  window.addEventListener('message', onMessage);

  const want = (cap: CapabilityName): Promise<Extract<CapToPage, { openArtifacts: 'cap_grant' }> | null> =>
    new Promise((resolve) => {
      const timer = setTimeout(() => {
        // Any grant or refusal confirms the Shell. Each remaining capability then has until its use() deadline.
        if (brokered === true) return;
        const waiting = grants.get(cap);
        if (!waiting?.includes(done)) return;
        waiting.splice(waiting.indexOf(done), 1);
        if (!waiting.length) grants.delete(cap);
        if (brokered === null) brokered = false;
        resolve(null);
      }, wantTimeoutMs);
      const done = (grant: Extract<CapToPage, { openArtifacts: 'cap_grant' }> | null): void => {
        clearTimeout(timer);
        resolve(grant);
      };
      const list = grants.get(cap) ?? [];
      list.push(done);
      grants.set(cap, list);
      post({ openArtifacts: 'cap_want', cap, protocol: CAP_PROTOCOL, base });
    });

  const call = (cap: CapabilityName, method: string, args: unknown[], gesture = false, timeoutMs?: number, signal?: AbortSignal): Promise<unknown> => {
    const id = nextId();
    const deadline = timeoutMs ?? CALL_TIMEOUT[cap] ?? DEFAULT_CALL_TIMEOUT;
    const answer = pending.wait(id, {
      meta: { cap, gen },
      // A deadline that is not a positive, finite number cuts the call at once, as a timer of that length would.
      timeoutMs: deadline > 0 && Number.isFinite(deadline) ? deadline : 1,
      onTimeout: () => cut(id, cap, 'The Shell did not answer in time.'),
      // A signal cannot cross postMessage: the call is dropped here and its answer ignored.
      ...(signal ? { signal } : {}),
    });
    // A call aborted already is not sent.
    if (!pending.has(id)) return answer;
    try {
      post({ openArtifacts: 'cap', id, cap, method, args, gen }, gesture);
    } catch (error) {
      // Arguments the structured clone refuses: the call fails with that error.
      pending.reject(id, error);
    }
    return answer;
  };

  const listen = (cap: CapabilityName, event: string, listener: (data: never) => void): (() => void) => {
    const key = `${cap}:${event}`;
    const set = listeners.get(key) ?? new Set();
    set.add(listener as (data: unknown) => void);
    listeners.set(key, set);
    return () => void set.delete(listener as (data: unknown) => void);
  };

  /** Builds the page's namespace for a granted capability. */
  const build = (cap: CapabilityName, config: Record<string, unknown>): CapabilityMap[CapabilityName] | null => {
    const c = <T>(method: string, args: unknown[] = [], gesture = false) => call(cap, method, args, gesture) as Promise<T>;
    switch (cap) {
      case 'artifact': {
        const ns: ArtifactCapability = {
          id: String(config.id ?? ''),
          title: () => c('title'),
          list: () => c('list'),
          readText: (path) => c('readText', [path]),
          readBytes: (path) => c('readBytes', [path]),
          publish: (batch) => c('publish', [batch]),
          onChange: (listener) => listen('artifact', BROKERED_EVENTS.artifact.onChange, listener),
          ...(config.info === true ? { info: (links: readonly string[]) => c<Record<string, LinkedArtifact>>('info', [links]) } : {}),
          ...(config.systemCopy === true ? { systemCopy: (namespace: string, action: 'status' | 'sync') => c<SystemCopyStatus>('systemCopy', [namespace, action]) } : {}),
        };
        return ns;
      }
      case 'assets': {
        const ns: AssetsCapability = { upload: (data, opts) => c('upload', opts ? [data, opts] : [data]), ...(validByteLimit(config.maxBytes) ? { maxBytes: config.maxBytes } : {}) };
        return ns;
      }
      case 'user': {
        // Answered from the grant, like the frame runtime's `user.config`.
        const viewer = config.me as Viewer | undefined;
        const ns: UserCapability = { me: () => (viewer ? Promise.resolve({ ...viewer }) : c('me')) };
        return ns;
      }
      case 'agent': {
        const ns: AgentCapability = {
          send: (request, opts) => c('send', opts ? [request, opts] : [request], true),
          status: () => c('status'),
          onStatus: (listener) => listen('agent', BROKERED_EVENTS.agent.onStatus, listener),
        };
        return ns;
      }
      case 'room': {
        let self: Promise<string> | null = null;
        const ns: RoomCapability = {
          self: () => {
            if (!self) {
              const request = c<string>('self');
              self = request;
              void request.catch(() => {
                if (self === request) self = null;
              });
            }
            return self;
          },
          presence: (patch) => c('presence', [patch]),
          peers: () => c('peers'),
          participants: () => c('participants'),
          onPeers: (listener) => listen('room', BROKERED_EVENTS.room.onPeers, listener),
          emit: (topic, data) => c('emit', [topic, data]),
          onMessage: (listener) => listen('room', BROKERED_EVENTS.room.onMessage, listener),
        };
        return ns;
      }
      case 'db': {
        const ns: DbCapability = {
          get: (path) => c('get', [path]),
          list: (collection) => c('list', [collection]),
          listing: (collection) => c('listing', [collection]),
          write: (writes) => c('write', [writes]),
          onChange: (listener) => listen('db', BROKERED_EVENTS.db.onChange, listener),
        };
        return ns;
      }
      case 'comments': {
        const ns: CommentsCapability = {
          list: () => c('list'),
          create: (input) => c('create', [input]),
          reply: (threadId, text, options) => c('reply', options ? [threadId, text, options] : [threadId, text]),
          edit: (threadId, messageId, text, options) => c('edit', options ? [threadId, messageId, text, options] : [threadId, messageId, text]),
          react: (threadId, messageId, emoji, on) => c('react', [threadId, messageId, emoji, on]),
          setResolved: (threadId, resolved) => c('setResolved', [threadId, resolved]),
          move: (threadId, anchor, location, options) =>
            c('move', options?.from !== undefined ? [threadId, anchor, location, { from: options.from }] : location ? [threadId, anchor, location] : [threadId, anchor]),
          remove: (threadId, messageId) => c('remove', messageId ? [threadId, messageId] : [threadId]),
          // A host hears only threads people send: one the page would send unasked is not handed over there. The
          // person's words and selection go along (the type server checks the words against the thread).
          sendToAgent: (threadId, options) => {
            if (options?.unasked) return Promise.reject(new Error('This host takes only threads that ask the agent.'));
            const parts = { ...(options?.userText ? { userText: options.userText } : {}), ...(options?.selectionSnapshot ? { selectionSnapshot: options.selectionSnapshot } : {}) };
            return c('sendToAgent', Object.keys(parts).length ? [threadId, parts] : [threadId], true);
          },
          asset: (threadId, messageId, file) => c('asset', [threadId, messageId, file]),
          onChange: (listener) => listen('comments', BROKERED_EVENTS.comments.onChange, listener),
        };
        return ns;
      }
      case 'sheet': {
        const ns: SheetCapability = {
          read: (request) => c('read', [request]),
          send: (request) => c('send', [request]),
          widget: (request) => c('widget', [request]),
          importFile: (file, name) => c('importFile', [file, name], true),
          onFrame: (listener) => listen('sheet', BROKERED_EVENTS.sheet.onFrame, listener),
          onWalkthrough: (listener) => listen('sheet', BROKERED_EVENTS.sheet.onWalkthrough, listener),
        };
        return ns;
      }
      case 'history': {
        const ns: HistoryCapability = {
          list: () => c('list'),
          files: (n) => c('files', [n]),
          read: (n, path) => c('read', [n, path]),
          readBytes: (n, path) => c('readBytes', [n, path]),
          diff: (n, path) => c('diff', [n, path]),
          restore: (n, paths) => c('restore', paths ? [n, paths] : [n]),
          dismissNotice: (id) => c('dismissNotice', [id]),
          note: (n, text) => c('note', [n, text]),
          onChange: (listener) => listen('history', BROKERED_EVENTS.history.onChange, listener),
        };
        return ns;
      }
      case 'doc': {
        const ns: DocCapability = {
          session: () => c('session'),
          read: (tab) => c('read', [tab]),
          call: (request) => c('call', [request]),
          history: (tab) => c('history', [tab]),
          version: (tab, rev) => c('version', [tab, rev]),
          restore: (request) => c('restore', [request]),
          importFile: (name, bytes, tabName) => c('importFile', tabName === undefined ? [name, bytes] : [name, bytes, tabName], true),
          exportFile: (query) => c('exportFile', [query], true),
          onFrame: (listener) => listen('doc', BROKERED_EVENTS.doc.onFrame, listener),
        };
        return ns;
      }
      case 'downloads': {
        // The Shell says when its host saves in this browser (a cloud host): the page then sends every role's files.
        const ns: DownloadsCapability = { save: (file) => c('save', [file], true), ...(config.browser === true ? { browser: true, check: () => c('check') } : {}) };
        if (typeof config.allowed === 'boolean') {
          let allowed = config.allowed;
          listen('downloads', BROKERED_EVENTS.downloads.onPermission, (value: boolean) => { allowed = value === true; });
          return {
            ...ns,
            get allowed() { return allowed; },
            onPermission: (listener: (allowed: boolean) => void) => listen('downloads', BROKERED_EVENTS.downloads.onPermission, listener),
          } satisfies DownloadsCapability;
        }
        return ns;
      }
      case 'mcp': {
        const ns: McpCapability = {
          callTool: (server, tool, args, opts) => {
            const timeoutMs = opts?.timeoutMs;
            const wire = timeoutMs === undefined ? [server, tool, args] : [server, tool, args, { timeoutMs }];
            // The page waits a little longer than the host does, so the host's own timeout error arrives.
            const budget = Math.min(timeoutMs ?? MCP_CALL_TIMEOUT.defaultMs, MCP_CALL_TIMEOUT.maxMs) + 15_000;
            return call('mcp', 'callTool', wire, false, budget, opts?.signal) as ReturnType<McpCapability['callTool']>;
          },
          listTools: (server) => c('listTools', server === undefined ? [] : [server]),
        };
        return ns;
      }
      case 'sample': {
        // The Shell runs the HTTP transport; the checks, the tools and the timers stay here, in the page.
        const transport: SampleTransport = {
          start: (id, input, modelTier, options) =>
            // No `cap_ack` comes (a consent dialog may be up): the page's own timers end a call that hangs.
            (call('sample', 'start', [id, input, modelTier, options], true, SAMPLE_ACKED_WAIT_MS + 60_000) as Promise<SampleEndEvent>).catch(
              (error: unknown): SampleEndEvent => ({ t: 'error', code: 'upstream_error', message: error instanceof Error ? error.message : String(error) }),
            ),
          toolResults: (id, results) => c<boolean>('toolResults', [id, results]),
          cancel: (id) => c('cancel', [id]),
          readLimits: () => c('readLimits'),
          readState: () => c('readState'),
          onEvent: (listener) => listen('sample', BROKERED_EVENTS.sample.onEvent, listener),
        };
        return createSampleFunction(transport, { ask: askSamplePermission });
      }
      case 'media': {
        // The Shell runs the HTTP transport; the capability (kinds, options, errors) stays here, in the page.
        const transport: MediaTransport = {
          start: (id, request) =>
            // No `cap_ack` comes (a consent dialog may be up, a call may run ten minutes): the call has its own deadline.
            (call('media', 'start', [id, request], true, MEDIA_CALL_WAIT_MS) as Promise<MediaEndEvent>).catch(
              (error: unknown): MediaEndEvent => ({ t: 'error', code: 'upstream_error', message: error instanceof Error ? error.message : String(error) }),
            ),
          cancel: (id) => c('cancel', [id]),
          readLimits: () => c('readLimits'),
          readProvenance: (ref) => c('readProvenance', [ref]),
          onEvent: (listener) => listen('media', BROKERED_EVENTS.media.onEvent, listener),
        };
        return createMediaCapability(transport);
      }
      default:
        return null;
    }
  };

  return {
    async get(name) {
      if (!CAP_NAME.test(name) || !(name in BROKERED_METHODS)) return null;
      if (brokered === false) return fallback.get(name);
      const grant = await want(name);
      if (!grant) return brokered ? null : fallback.get(name);
      if (!grant.ok) return null;
      return build(name, grant.config ?? {}) as CapabilityMap[typeof name] | null;
    },
  };
}

/**
 * The provider a page should use: brokered through the Shell when it is in
 * one, otherwise the local type server.
 */
export function createPageProvider(options: { base?: string } = {}): CapabilityProvider {
  const fallback = createLocalProvider(options);
  return shellOrigin() ? createShellProvider({ ...options, fallback }) : fallback;
}
