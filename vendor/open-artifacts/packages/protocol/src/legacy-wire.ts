/**
 * The names the wire protocols had before Open Artifact became Open Artifacts (0.22 and earlier).
 *
 * The new names are the only ones documented, written or sent first. The older ones stay readable because other
 * programs, on other release cycles, still speak them: harness adapters built on an older `harness-kit`, type servers
 * built on an older `server-sdk`, self-hosted remotes not upgraded yet, host pages that embed the Shell, artifact pages
 * written against `window.openArtifact`, and files and browser storage written by an older version. This module is the
 * one place in `protocol` that spells them; every other package reads them from here (or from its own `legacy` module
 * when it cannot depend on `protocol`).
 *
 * - **Received**: an older name is taken as the new one (a path rewritten, a header copied, a key read).
 * - **Sent to a peer that may be older**: a `postMessage` carries both keys; an HTTP call to another program tries the
 *   new path, then the older one on a 404; anything else says why at the place it is sent.
 *
 * Everything here is platform neutral: no Node or DOM APIs.
 */

// ---- HTTP paths and headers ------------------------------------------------------------------------------------

/** Every HTTP API's path prefix (Library, Harness polling, Type, Link). */
export const API_PATH_PREFIX = '/api/open-artifacts.';
/** {@link API_PATH_PREFIX} before the rename. */
export const LEGACY_API_PATH_PREFIX = '/api/open-artifact.';
/** The type-server routes' and the daemon's own health prefix. */
export const SERVER_PATH_PREFIX = '/__open-artifacts/';
/** {@link SERVER_PATH_PREFIX} before the rename. */
export const LEGACY_SERVER_PATH_PREFIX = '/__open-artifact/';
/** A host's own pages and assets (`/_open-artifacts/…`). */
export const UI_PATH_PREFIX = '/_open-artifacts/';
/** {@link UI_PATH_PREFIX} before the rename. */
export const LEGACY_UI_PATH_PREFIX = '/_open-artifact/';

const PATH_PREFIXES: ReadonlyArray<readonly [legacy: string, current: string]> = [
  [LEGACY_API_PATH_PREFIX, API_PATH_PREFIX],
  [LEGACY_SERVER_PATH_PREFIX, SERVER_PATH_PREFIX],
  [LEGACY_UI_PATH_PREFIX, UI_PATH_PREFIX],
];

/**
 * A request path with an older prefix rewritten to the new one (`/api/open-artifact.x` → `/api/open-artifacts.x`), so
 * one router serves both; any other path comes back unchanged.
 */
export function currentPath(pathname: string): string {
  for (const [legacy, current] of PATH_PREFIXES) {
    if (pathname.startsWith(legacy)) return current + pathname.slice(legacy.length);
  }
  return pathname;
}

/** The older spelling of a path with a new prefix (for the retry after a 404 from a peer that may be older), else `null`. */
export function legacyPath(pathname: string): string | null {
  for (const [legacy, current] of PATH_PREFIXES) {
    if (pathname.startsWith(current)) return legacy + pathname.slice(current.length);
  }
  return null;
}

/** The older spelling of a URL whose path has a new prefix (query and hash kept), else `null`. */
export function legacyUrl(url: string): string | null {
  const match = /^([a-z][a-z0-9+.-]*:\/\/[^/?#]*)?([^?#]*)(.*)$/i.exec(url);
  if (!match) return null;
  const path = legacyPath(match[2] ?? '');
  return path === null ? null : `${match[1] ?? ''}${path}${match[3] ?? ''}`;
}

/**
 * What one peer (a daemon, a type server, a remote host) is known to speak: unknown until an answer tells. Keep one per
 * peer and pass it to every {@link fetchCurrentOrLegacy} for it.
 */
export interface PeerNames {
  /** `true`: the peer answers only the older paths; `false`: it answers the new ones; unset: not known yet. */
  legacy?: boolean;
}

/**
 * Fetches a URL whose path has a new prefix, from a peer that may be from before the rename: while the peer is not
 * known, a 404 is tried once more at the older path ({@link legacyUrl}); the older path answering anything but a 404
 * marks the peer as older (later calls go there at once), and any answer but a 404 at the new path marks it current
 * (later 404s are its own). A 404 from both: the first answer. The request body must be one that can be sent twice
 * (a string or bytes). `rename` spells the older URL (default {@link legacyUrl}).
 */
export async function fetchCurrentOrLegacy(
  fetcher: (url: string, init?: RequestInit) => Promise<Response>,
  url: string,
  init: RequestInit | undefined,
  peer: PeerNames,
  rename: (url: string) => string | null = legacyUrl,
): Promise<Response> {
  const older = rename(url);
  if (older === null) return fetcher(url, init);
  if (peer.legacy === true) return fetcher(older, init);
  const first = await fetcher(url, init);
  if (first.status !== 404 || peer.legacy === false) {
    if (first.status !== 404) peer.legacy = false;
    return first;
  }
  let second: Response;
  try {
    second = await fetcher(older, init);
  } catch {
    return first;
  }
  if (second.status === 404) {
    await second.body?.cancel().catch(() => undefined);
    return first;
  }
  await first.body?.cancel().catch(() => undefined);
  peer.legacy = true;
  return second;
}

/** Request headers' prefix (lower case, as Node gives header names). */
export const HEADER_PREFIX = 'x-open-artifacts-';
/** {@link HEADER_PREFIX} before the rename. */
export const LEGACY_HEADER_PREFIX = 'x-open-artifact-';

/**
 * Copies every `x-open-artifact-*` header of a Node request (lower-case names) to its `x-open-artifacts-*` name when
 * that one is not set, in place, so readers look up the new names only.
 */
export function adoptLegacyHeaders(headers: Record<string, string | string[] | undefined>): void {
  for (const name of Object.keys(headers)) {
    if (!name.startsWith(LEGACY_HEADER_PREFIX)) continue;
    const current = HEADER_PREFIX + name.slice(LEGACY_HEADER_PREFIX.length);
    if (headers[current] === undefined) headers[current] = headers[name];
  }
}

/**
 * Takes a Node request written with the older names as if it used the new ones, in place: its path prefix (`req.url`,
 * query kept) and its `x-open-artifact-*` headers. `true` when its path had an older prefix, so the caller can tell a
 * peer from before the rename.
 */
export function adoptLegacyRequest(req: { url?: string; headers: Record<string, string | string[] | undefined> }): boolean {
  adoptLegacyHeaders(req.headers);
  return adoptLegacyPath(req);
}

/** {@link adoptLegacyRequest} for the path alone (`req.url`, query kept): `true` when it had an older prefix. */
export function adoptLegacyPath(req: { url?: string }): boolean {
  const raw = req.url ?? '/';
  const end = raw.search(/[?#]/);
  const path = end < 0 ? raw : raw.slice(0, end);
  const current = currentPath(path);
  if (current === path) return false;
  req.url = current + (end < 0 ? '' : raw.slice(end));
  return true;
}

/**
 * A fetch `Request` whose path has an older prefix, as one at the new path (query kept); the same request otherwise.
 * Headers are left alone: a host reads no client header by its `x-open-artifacts-*` name, and strips its own internal
 * call headers by their new names, which a copy from an older name must not bring back.
 */
export function adoptLegacyFetchPath(request: Request): Request {
  const url = new URL(request.url);
  const path = currentPath(url.pathname);
  if (path === url.pathname) return request;
  url.pathname = path;
  return new Request(url.href, request);
}

/** A header's older name (`X-Open-Artifacts-Agent` → `X-Open-Artifact-Agent`), else `null`. */
export function legacyHeaderName(name: string): string | null {
  return /^x-open-artifacts-/i.test(name) ? `${name.slice(0, 15)}${name.slice(16)}` : null;
}

/** A header of an answer by its name, else by its older one: a server from before the rename sends only that one. */
export function headerOrLegacy(headers: { get(name: string): string | null }, name: string): string | null {
  const value = headers.get(name);
  if (value !== null) return value;
  const legacy = legacyHeaderName(name);
  return legacy ? headers.get(legacy) : null;
}

/** Headers to send with each `x-open-artifacts-*` one under its older name too: a client from before the rename reads that one. */
export function withLegacyHeaderNames(headers: Readonly<Record<string, string>>): Record<string, string> {
  const out: Record<string, string> = { ...headers };
  for (const [name, value] of Object.entries(headers)) {
    const legacy = legacyHeaderName(name);
    if (legacy && out[legacy] === undefined) out[legacy] = value;
  }
  return out;
}

// ---- Markers and envelopes ---------------------------------------------------------------------------------------

/** The Harness API's WebSocket subprotocol before the rename; the daemon still accepts it. */
export const LEGACY_HARNESS_SUBPROTOCOL = 'open-artifact-harness';

/**
 * The key that marked health answers, a type server's ready line, a Link hello and every `postMessage` envelope before
 * the rename (`openArtifacts` now).
 */
export const LEGACY_MARKER_KEY = 'openArtifact';

/** The marker of a health answer, a ready line or a hello: `openArtifacts`, else an older peer's `openArtifact`. */
export function markerOf(body: unknown): unknown {
  if (!body || typeof body !== 'object') return undefined;
  const record = body as Record<string, unknown>;
  return record.openArtifacts !== undefined ? record.openArtifacts : record[LEGACY_MARKER_KEY];
}

/**
 * A health answer, ready line or hello with its marker under both keys: an older client checks `openArtifact` (a
 * 0.22 `harness-kit` finds a running daemon by `openArtifact === 1`).
 */
export function withLegacyMarker<T extends { openArtifacts: unknown }>(body: T): T & { openArtifact: T['openArtifacts'] } {
  return { ...body, [LEGACY_MARKER_KEY]: body.openArtifacts } as T & { openArtifact: T['openArtifacts'] };
}

/**
 * A received `postMessage` envelope keyed by `openArtifacts`: one from an older peer has only `openArtifact`, and comes
 * back as a copy with `openArtifacts` set. Anything else comes back as it is.
 */
export function adoptLegacyEnvelope<T>(data: T): T {
  if (!data || typeof data !== 'object' || Array.isArray(data)) return data;
  const record = data as Record<string, unknown>;
  if (record.openArtifacts !== undefined || typeof record[LEGACY_MARKER_KEY] !== 'string') return data;
  return { ...record, openArtifacts: record[LEGACY_MARKER_KEY] } as T;
}

/** A `postMessage` envelope to send, with its kind under both keys: an older peer reads `openArtifact`. */
export function withLegacyEnvelope<T extends { openArtifacts: string }>(message: T): T & { openArtifact: string } {
  return { ...message, [LEGACY_MARKER_KEY]: message.openArtifacts } as T & { openArtifact: string };
}

// ---- Type servers ------------------------------------------------------------------------------------------------

/** The prefix of reserved action names (`open-artifacts.db.read`…). */
export const RESERVED_ACTION_PREFIX = 'open-artifacts.';
/** {@link RESERVED_ACTION_PREFIX} before the rename: a type server built on an older SDK implements these names. */
export const LEGACY_RESERVED_ACTION_PREFIX = 'open-artifact.';

/** A reserved action name with the older prefix rewritten (`open-artifact.db.read` → `open-artifacts.db.read`). */
export function currentActionName(name: string): string {
  return name.startsWith(LEGACY_RESERVED_ACTION_PREFIX) ? RESERVED_ACTION_PREFIX + name.slice(LEGACY_RESERVED_ACTION_PREFIX.length) : name;
}

/** The older spelling of a reserved action name, else `null`. */
export function legacyActionName(name: string): string | null {
  return name.startsWith(RESERVED_ACTION_PREFIX) ? LEGACY_RESERVED_ACTION_PREFIX + name.slice(RESERVED_ACTION_PREFIX.length) : null;
}

/**
 * The older spelling of a type server's URL: its `/__open-artifacts/` segment, and a reserved action's name in it
 * (`…/__open-artifacts/actions/open-artifacts.db.read` → `…/__open-artifact/actions/open-artifact.db.read`), else `null`.
 * The segment may follow a base path (a remote type's address `https://example.com/types/poll/`).
 */
export function legacyServerUrl(url: string): string | null {
  const match = /^([a-z][a-z0-9+.-]*:\/\/[^/?#]*)?([^?#]*)(.*)$/i.exec(url);
  const path = match?.[2] ?? '';
  const at = path.indexOf(SERVER_PATH_PREFIX);
  if (!match || at < 0) return null;
  const rest = path.slice(at + SERVER_PATH_PREFIX.length);
  const action = `actions/${RESERVED_ACTION_PREFIX}`;
  const older = rest.startsWith(action) ? `actions/${LEGACY_RESERVED_ACTION_PREFIX}${rest.slice(action.length)}` : rest;
  return `${match[1] ?? ''}${path.slice(0, at)}${LEGACY_SERVER_PATH_PREFIX}${older}${match[3] ?? ''}`;
}

/** True for a reserved name in either spelling (an agent cannot call these). */
export function isReservedActionName(name: string): boolean {
  return name.startsWith(RESERVED_ACTION_PREFIX) || name.startsWith(LEGACY_RESERVED_ACTION_PREFIX);
}

/** The URL parameters the Shell added to a page's address before the rename (`SHELL_PARAMS` now). */
export const LEGACY_SHELL_PARAMS = { shell: 'open_artifact_shell', id: 'open_artifact_id' } as const;

// ---- artifact-type.json ------------------------------------------------------------------------------------------

/**
 * An `artifact-type.json` as written for an older version: its host hints under `openArtifact` and its protocol range
 * under `engines.openArtifact` are copied to the new keys when those are missing. Returns a copy when anything moved,
 * else the same object.
 */
export function adoptLegacyManifest<T>(manifest: T): T {
  if (!manifest || typeof manifest !== 'object' || Array.isArray(manifest)) return manifest;
  const record = manifest as Record<string, unknown>;
  let out: Record<string, unknown> | null = null;
  if (record.openArtifacts === undefined && record[LEGACY_MARKER_KEY] !== undefined) {
    out = { ...record, openArtifacts: record[LEGACY_MARKER_KEY] };
  }
  const engines = record.engines;
  if (engines && typeof engines === 'object' && !Array.isArray(engines)) {
    const e = engines as Record<string, unknown>;
    if (e.openArtifacts === undefined && e[LEGACY_MARKER_KEY] !== undefined) {
      out = { ...(out ?? record), engines: { ...e, openArtifacts: e[LEGACY_MARKER_KEY] } };
    }
  }
  return (out ?? manifest) as T;
}

// ---- Addresses ---------------------------------------------------------------------------------------------------

/** The scheme of artifact and type URLs before the rename (`open-artifact://artifact/<id>`). */
export const LEGACY_URL_SCHEME = 'open-artifact://';

/** An `open-artifact://…` URL rewritten to `open-artifacts://…`; anything else comes back as it is. */
export function currentArtifactsUrl(url: string): string {
  return url.startsWith(LEGACY_URL_SCHEME) ? `open-artifacts://${url.slice(LEGACY_URL_SCHEME.length)}` : url;
}

/** The capability import prefix of artifact pages before the rename (`/_/openartifact:db`; `/_/openartifacts:` now). */
export const LEGACY_CAPABILITY_IMPORT_PREFIX = '/_/openartifact:';

/** MCP app resources before the rename: a host may still hold tool metadata naming them. */
export const LEGACY_MCP_UI_PREFIX = 'ui://open-artifact/';

/** A `ui://open-artifact/…` resource address rewritten to `ui://open-artifacts/…`; anything else as it is. */
export function currentMcpUiUri(uri: string): string {
  return uri.startsWith(LEGACY_MCP_UI_PREFIX) ? `ui://open-artifacts/${uri.slice(LEGACY_MCP_UI_PREFIX.length)}` : uri;
}

// ---- Wakes -------------------------------------------------------------------------------------------------------

/**
 * `WAKE_SOURCE_KIND` before the rename. Adapters on an older `harness-kit` (and older DSH cards) match the kind of a
 * wake's source, so the daemon sends this one to a connection that came in by the older names: the WebSocket
 * subprotocol {@link LEGACY_HARNESS_SUBPROTOCOL} alone, or a poll attached at the older `/api/open-artifact.` path.
 */
export const LEGACY_WAKE_SOURCE_KIND = 'open-artifact.event';

// ---- Environment -------------------------------------------------------------------------------------------------

/** The prefix of every environment variable (`OPEN_ARTIFACTS_PORT`…). */
export const ENV_PREFIX = 'OPEN_ARTIFACTS_';
/** {@link ENV_PREFIX} before the rename: a daemon from before it starts type servers with these, and reads only these. */
export const LEGACY_ENV_PREFIX = 'OPEN_ARTIFACT_';

/**
 * Copies every `OPEN_ARTIFACT_X` of `env` to `OPEN_ARTIFACTS_X` when that one is not set, in place, so readers look up
 * the new names only. Returns `env`.
 */
export function adoptLegacyEnvNames<T extends Record<string, string | undefined>>(env: T): T {
  for (const key of Object.keys(env)) {
    if (!key.startsWith(LEGACY_ENV_PREFIX)) continue;
    const name = `${ENV_PREFIX}${key.slice(LEGACY_ENV_PREFIX.length)}`;
    if (env[name] === undefined && env[key] !== undefined) (env as Record<string, string | undefined>)[name] = env[key];
  }
  return env;
}

/** `vars` (all `OPEN_ARTIFACTS_*`) with each also under its older name: for a child process built on an older SDK. */
export function withLegacyEnvNames(vars: Readonly<Record<string, string>>): Record<string, string> {
  const out: Record<string, string> = { ...vars };
  for (const [key, value] of Object.entries(vars)) {
    if (key.startsWith(ENV_PREFIX)) out[`${LEGACY_ENV_PREFIX}${key.slice(ENV_PREFIX.length)}`] = value;
  }
  return out;
}

// ---- Browser storage ---------------------------------------------------------------------------------------------

/**
 * The key a value had in `localStorage` / `sessionStorage` before the rename: the leading `open-artifacts` became
 * `open-artifact` (`open-artifacts.docs.left-unsaved.x` → `open-artifact.docs.left-unsaved.x`). `null` for any other key.
 */
export function legacyStorageKey(key: string): string | null {
  return key.startsWith('open-artifacts') ? `open-artifact${key.slice('open-artifacts'.length)}` : null;
}

/** The part of the Web Storage API {@link readStorageMigrating} uses. */
export interface StorageLike {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
}

/**
 * Reads `key`; when it is not set and the older key ({@link legacyStorageKey}) is, the value moves to `key` (written
 * there, removed from the older key, so a value cleared later does not come back) and is returned. Storage that throws
 * (blocked, full) reads as empty.
 */
export function readStorageMigrating(storage: StorageLike | null | undefined, key: string): string | null {
  if (!storage) return null;
  try {
    const value = storage.getItem(key);
    if (value !== null) return value;
    const legacy = legacyStorageKey(key);
    if (legacy === null) return null;
    const old = storage.getItem(legacy);
    if (old === null) return null;
    try {
      storage.setItem(key, old);
      storage.removeItem(legacy);
    } catch {
      // Full or blocked: the value is still returned; the move is tried again next time.
    }
    return old;
  } catch {
    return null;
  }
}

/** The part of the Web Storage API {@link adoptLegacyStorage} walks. */
export interface StorageList extends StorageLike {
  readonly length: number;
  key(index: number): string | null;
}

/** The new key of a key from before the rename (`open-artifact.x` → `open-artifacts.x`), else `null`. */
export function currentStorageKey(key: string): string | null {
  return key.startsWith('open-artifact') && !key.startsWith('open-artifacts') ? `open-artifacts${key.slice('open-artifact'.length)}` : null;
}

/**
 * Moves every value kept under a key from before the rename (`open-artifact…`) to its new key, when that one is not
 * set: unsaved-work stashes, drafts, marks and preferences an older version left in this origin's storage. A value
 * whose new key is set already stays where it is (nothing is lost). Storage that throws is left alone.
 */
export function adoptLegacyStorage(storage: StorageList | null | undefined): void {
  if (!storage) return;
  try {
    const older: string[] = [];
    for (let index = 0; index < storage.length; index++) {
      const key = storage.key(index);
      if (key !== null && currentStorageKey(key) !== null) older.push(key);
    }
    for (const key of older) {
      const current = currentStorageKey(key)!;
      if (storage.getItem(current) !== null) continue;
      const value = storage.getItem(key);
      if (value === null) continue;
      storage.setItem(current, value);
      storage.removeItem(key);
    }
  } catch {
    // Blocked or full: the older keys stay, and the next page load tries again.
  }
}

let browserStorageAdopted = false;

/**
 * {@link adoptLegacyStorage} for this page's `localStorage` and `sessionStorage`, once per page load. Pages call it
 * before they read their own keys (an editor's runtime, the Shell, the home page).
 */
export function adoptLegacyBrowserStorage(): void {
  if (browserStorageAdopted) return;
  browserStorageAdopted = true;
  for (const name of ['localStorage', 'sessionStorage'] as const) {
    let storage: StorageList | undefined;
    try {
      storage = (globalThis as Record<string, unknown>)[name] as StorageList | undefined;
    } catch {
      continue;
    }
    adoptLegacyStorage(storage);
  }
}

// ---- Share service -----------------------------------------------------------------------------------------------

/**
 * The official share service's API origins before it moved to `DEFAULT_SHARE_ENDPOINT`. It is the same service: a
 * token kept for one of these is used for the new origin, and the person's account page for a share made there is on
 * the new site. Shares made there keep their endpoint.
 */
export const LEGACY_SHARE_ENDPOINTS: readonly string[] = ['https://openartifact.net', 'https://app.openartifact.net'];
