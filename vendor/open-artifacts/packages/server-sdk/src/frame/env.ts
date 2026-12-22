/**
 * What the frame core takes from where it runs ({@link FrameEnv}). The core
 * (core.ts) serves one artifact folder to any number of viewers; everything it
 * needs from its surroundings comes through this interface, so the same core
 * runs as frame-host on this computer (local.ts, {@link localFrameEnv}) and,
 * later, inside a hosted site (a Node server, or a Cloudflare Durable Object
 * whose `node:fs` is a virtual file system).
 *
 * Types and constants only, and no Node-only module: a site imports this file
 * and core.ts, never local.ts.
 */

import type { MediaOffers, MediaProvenanceResponse, RequestState, SampleLimits, TypeApiMediaRequest, TypeApiSampleLimitsQuery, TypeApiSampleRequest, TypeApiSampleToolRequest } from '@openartifactsai/protocol';
import type { FrameMcpService } from './mcp-relay.ts';
import type { AgentHook } from '../serve.ts';
import type { TypeApi } from '../daemon.ts';
import type { Declaration } from './declaration.ts';
import type { PathGuard } from './files.ts';
import type { FrameLevel } from './page-values.ts';

export type { FrameLevel } from './page-values.ts';

export type { PathGuard } from './files.ts';

/** The levels in order, lowest first. */
export const FRAME_LEVELS: readonly FrameLevel[] = ['view', 'interact', 'admin', 'owner'];

/** Who one request (or one event connection) comes from. */
export interface FrameViewer {
  /** A stable id: `local` on this computer, the site's user id on a site. */
  id: string;
  name: string;
  email: string | null;
  avatarUrl: string | null;
  color: string;
  level: FrameLevel;
  /** A visitor without an account (a site's public link). */
  guest: boolean;
  /** Whether this viewer may comment: its own input, not derived from {@link level}. */
  canComment: boolean;
  /** Current sharing decisions for this person on a site. A non-owner needs an explicit grant. */
  canAskAgent?: boolean;
  canExport?: boolean;
  /**
   * A request that came with the page's read-only token (see {@link FrameEnv.reader}): it may GET this artifact's
   * files and the type's, nothing else. The core refuses it on every route of the inner shell's origin.
   */
  readOnly?: boolean;
}

/** Someone who can reach this artifact, as `user.profiles` / `user.search` may answer about them. */
export interface FramePerson {
  id: string;
  name: string;
  email: string | null;
  avatarUrl: string | null;
  color?: string;
  level: FrameLevel;
}

/**
 * One request as plain data: what a Durable Object or a Node server can both hand over. Header names are lowercase.
 */
export interface FrameRequest {
  method: string;
  /** The path and query: below `Site.page` for the inner shell's requests, as sent for the page's origin. */
  url: string;
  headers: Readonly<Record<string, string | undefined>>;
  /**
   * The body, read when the core asks for it (never before its checks pass). Rejects with a `FrameError`
   * `too_large` (413) past `limit` bytes.
   */
  body(limit: number): Promise<Uint8Array>;
  /** What the environment needs to place the request (local: the `IncomingMessage`); opaque to the core. */
  peer?: unknown;
}

/** A body the core answers with: bytes, or a file of the artifact's storage (read with `node:fs`, or streamed). */
export type FrameBody = Uint8Array | { path: string } | null;

/** One answer as plain data. */
export interface FrameReply {
  status: number;
  headers: Record<string, string | number>;
  /** null: no body (HEAD, 304, a redirect). */
  body: FrameBody;
}

/** The inner shell asked for its event stream: the adapter opens it and calls `FrameCore.connect`. */
export interface FrameEventsAsk {
  events: true;
}

/** A file the core serves: its size, its time (null: no ETag, as for a script built on the fly) and its bytes. */
export interface FrameFile {
  size: number;
  mtimeMs: number | null;
  body: Uint8Array | { path: string };
}

/** Where the inner shell and the page run. */
export interface FrameOrigins {
  /** The inner shell's origin (the capability API's): what the page talks to. */
  shell: string;
  /** Every origin the inner shell may be loaded from (the shell's first). */
  shellOrigins: readonly string[];
  /** The page's own origin. It must differ from every shell origin when the page is restricted (see the mount check). */
  content: string;
  /** The shell page's CSP `connect-src` sources besides `'self'`. */
  connectSrc: readonly string[];
  /** The shell page's CSP `frame-src`: the page origin(s). */
  frameSrc: string;
  /**
   * The outer Shells (origins) the inner shell may speak the chrome protocol with besides a loopback one, when the
   * `open_artifacts_shell` parameter names one of them (a site: its app origin). Absent: loopback only.
   */
  outer?: readonly string[];
}

/** The type the artifact is of: its files, read the way the environment keeps them. */
export interface FrameTypeSource {
  /** For messages: where the type is (local: its folder). */
  label: string;
  /** What the type serves now (index.html and artifact-type/), as a short hash: a change rewires open pages. */
  fingerprint(): string;
  /** The declaration in the type's index.html, or null; throws when its block is not literal data. */
  declaration(): Declaration | null;
  /** `artifact-type.json` (the manifest), or `{}`. */
  manifest(): Record<string, unknown>;
  /** The type's index.html, or null. */
  indexHtml(): string | null;
  /** A static file under `artifact-type/` (`rel` starts with it, already cleaned), or null. */
  file(rel: string): FrameFile | null;
}

/** The browser files the core serves itself (`runtime.js`, `sample.js`, `imports.js`, `shell.js`, `shell.html`, `shell.css`, `comments.js`, `comments.css`). */
export interface FrameClientFiles {
  /** The file, or null when there is none; throws when a script cannot be made (the message is logged). */
  file(name: string): FrameFile | null;
}

/** What a change watcher reports, as paths relative to the artifact folder or the type folder (`/`-separated). */
export interface FrameWatchHandlers {
  artifact(rel: string): void;
  type(rel: string | null): void;
}

/** The daemon's side, on this computer: the change log and the agent's presence. */
export type FrameDaemon = Pick<TypeApi, 'available' | 'touch' | 'presence'>;

/**
 * The model calls of the `sample` capability, as the daemon's Type API serves them (`sample`, `sample.tool`,
 * `sample.limits`). The core checks every request first (grant, declaration, view) and only then hands it on.
 */
export interface FrameSampleService {
  /**
   * Starts one call. Resolves once the daemon answered (HTTP 200) with the NDJSON stream of `SampleStreamEvent`s,
   * as raw bytes; rejects when it could not be started. Aborting `signal` cancels the call.
   */
  start(body: TypeApiSampleRequest, signal: AbortSignal): Promise<AsyncIterable<Uint8Array>>;
  /** Hands back one round's tool results (`{ok: true}`, or `{error}`). */
  tool(body: TypeApiSampleToolRequest): Promise<unknown>;
  /** The view's limits. */
  limits(query: TypeApiSampleLimitsQuery): Promise<SampleLimits>;
  /**
   * Whether the person's permissions already cover the artifact's calls (the daemon's `sample.state`), never asking;
   * absent: `permissions.state("sample")` answers `prompt`.
   */
  state?(id: string): Promise<{ state: 'granted' | 'denied' | 'none' }>;
  /** The Shell page of the artifact, where the person can allow it when no Shell shows it; absent or null: none. */
  shellUrl?(id: string): Promise<string | null>;
}

/**
 * A page's media calls (`media`: speech, transcripts, pictures, music, sound effects, video), as the daemon's Type API
 * serves them (`media`,
 * `media.limits`, `media.provenance`). The core checks every request first (grant, declaration, view).
 */
export interface FrameMediaService {
  /**
   * Starts one call. Resolves once the daemon answered (HTTP 200) with the NDJSON stream of `MediaStreamEvent`s, as raw
   * bytes; rejects when it could not be started. Aborting `signal` cancels the call.
   */
  start(body: TypeApiMediaRequest, signal: AbortSignal): Promise<AsyncIterable<Uint8Array>>;
  /** Each kind's source for the artifact and what it can do. */
  limits(id: string): Promise<MediaOffers>;
  /** How one of the artifact's stored files was made. */
  provenance(id: string, ref: string): Promise<MediaProvenanceResponse>;
}

/** An artifact another one's link names, as `embed` shows it. */
export interface FrameEmbedTarget {
  /** Its id (`art_…`). */
  id: string;
  /** Its type's id (`slides`, `page`, …). */
  type: string;
  title: string;
}

/**
 * The `embed` capability's lookups: which artifact a link on this page names, so the page can show it live in one of
 * its elements. Local: the daemon's Type API (`artifact.info`), over every artifact on this computer. A site: its
 * catalog, as the viewer may open the artifact now (one they have no access to names nothing, as one that is not
 * there).
 */
export interface FrameEmbeds {
  /**
   * The artifact `link` names (its `open-artifacts://artifact/` address, its page on this computer or its Shell on the
   * site, its address on a remote host or its folder; never with a `#…` part), or null when it names none here. `req`
   * is the capability call's request, whose viewer a site looks the artifact up for (placed on `peer`); this computer,
   * where one person is every viewer, does not read it. Absent (a call made some other way), a site names nothing.
   */
  resolve(link: string, req?: FrameRequest): Promise<FrameEmbedTarget | null>;
}

/**
 * The answer to `POST /api/frame/sample` once its checks passed: a stream of NDJSON lines (`SampleStreamEvent`s),
 * ended after `done` or `error`. Answered by {@link FrameCore.sampleStream}; an adapter that cannot stream answers
 * through `FrameCore.request`, which says so in one `error` line.
 */
export interface FrameSampleStream {
  status: 200;
  headers: Record<string, string | number>;
  stream: AsyncIterable<Uint8Array>;
}

/** Everything {@link FrameCore} takes from where it runs. */
export interface FrameEnv {
  /** Artifact id. */
  id: string;
  /** Artifact title, as the host knows it (may be empty). */
  title: string;
  log(line: string): void;
  origins: FrameOrigins;
  /** The viewer of this request (one of the inner shell's origin). Local: the owner, for every request. */
  viewer(req: FrameRequest): FrameViewer;
  /**
   * The viewer of a request to the page's origin (`/_f/<ver>/…`, `/_blob/<id>`, `/_runtime/…`, `/`), resolved from
   * the page's own read-only token, never the viewer's page token; the core treats it as read-only whatever it says.
   * null: refused (403). Local: the owner (the page's address carries no token on this computer).
   */
  reader(req: FrameRequest): FrameViewer | null;
  /**
   * The page's origin for one viewer (`scheme://host[:port]`, no path), what the inner shell frames and posts to
   * (`session.contentOrigin`). A site carries the read-only token in it, as a host label (`rt-<token>.pages.…`), and
   * resolves {@link reader} from the `Host`: the page's own addresses are root-relative (`/_runtime/…`, `/_blob/<id>`,
   * the `/` redirect), so a token in a path would be lost on them. Never the viewer's page token. It must not be an
   * origin the inner shell runs on (the session refuses one, as the mount does), and `origins.frameSrc` must cover it.
   * Local: `origins.content`.
   */
  pageOrigin(viewer: FrameViewer): string;
  /**
   * The origins of a request that came by another name than {@link origins}' (local: through the daemon's port,
   * `<label>.type.localhost:<port>` and `<id>.frame.localhost:<port>`), or `null` for the fixed ones. Such a request
   * is answered with this pair alone: its inner shell is the only shell the page trusts, its page origin the one
   * framed, and the CSP and the page's preamble name them. Absent: every request has the fixed origins.
   */
  originsFor?(req: FrameRequest): FrameOrigins | null;
  /**
   * People on this artifact whom the viewer may see in `user.profiles`, `user.search` and `user.access`.
   * The core includes the viewer separately. Local: the owner alone.
   */
  people(viewer: FrameViewer): readonly FramePerson[] | Promise<readonly FramePerson[]>;
  /**
   * Whether the declaration's `user` scopes withhold identity from the page (a site: true, as the contract says): a
   * name and avatar only under `profile`, an email only under `email`, a room sender's id only when `user` is
   * declared, `user.search` over {@link people}, and an event's `from` only for a connection of the viewer's own.
   * Local: false, as before: one person on their own computer, whose page is told its name and never an email,
   * whose search finds no one, and whose client ids are taken as given.
   */
  withholdIdentity: boolean;
  /**
   * Whether a request may come in at all. Local: from this computer (loopback). A site: a token it already
   * verified. The core then checks the inner shell's own origin itself.
   */
  admit(req: FrameRequest): boolean;
  type: FrameTypeSource;
  client: FrameClientFiles;
  /**
   * Starts watching for writes that did not go through the core (local: `fs.watch` on both folders, for the agent's
   * edits). null: no watcher (a site): every write goes through the core, which sends the events itself, and a write
   * the host makes on its own is handed in with `FrameCore.noteChanges`.
   */
  watch: ((on: FrameWatchHandlers) => { close(): void }) | null;
  /** Whether the type's page is restricted (CSP + `sandbox`). A site always says yes. */
  restricted: boolean;
  /**
   * Whether the shell opens what the page hands it after the person's click: a link to another site in a new tab, an
   * email or phone link in its app. False for a type somebody else wrote (installed, a project not trusted yet, a type
   * published to a site): its page reaches the sites its manifest lists and nothing else, so the shell does not go
   * anywhere else for it. Absent: true.
   */
  outsideLinks?: boolean;
  /** Sent on every response of the page's origin; null: none. */
  contentSecurityPolicy: string | null;
  /** External origins the host granted to this type. Omitting the grant exposes an empty list to the page. */
  allowedNetworkOrigins?: readonly string[];
  /**
   * Page mode: the capabilities the page may have at most, whatever `.artifact.json` declares (a page made with a
   * template the person did not write, until they lift its restriction: the template's own list). Absent: no limit.
   */
  capabilityLimit?: readonly string[] | null;
  /** Page mode: the page is the artifact's own index.html, its capabilities the ones `.artifact.json` declares. */
  page: boolean;
  /** How the stores keep inside the artifact folder: local follows links; a virtual file system has none. */
  guard: PathGuard;
  /**
   * Where files named by absolute path (an `ArtifactData` write's `file_path`) may be read from: in a
   * workspace-confined daemon, the artifact's workspace; checks a path and returns it (or throws). None: anywhere.
   */
  imports?: { resolve(path: string): string } | undefined;
  /** Whether pages relay their console errors (`OPEN_ARTIFACTS_FRAME_DEBUG` locally). */
  debug(): boolean;
  /** The daemon (this computer), or null. */
  daemon: FrameDaemon | null;
  /**
   * The `sample` capability's model calls. Absent: a declared `sample` answers only `tools_unavailable`, as a
   * capability nothing here serves (every host but this computer's frame-host, for now).
   */
  sample?: FrameSampleService | undefined;
  /**
   * `shell`: the outer Shell answers a declared `sample` itself, in the browser, with the viewer's own key (a site with
   * `OA_SAMPLE=viewer-key`): the inner shell hands the page's calls to it (`sample_call`), and nothing here serves them.
   * Without an outer Shell a call answers `capability_disabled`.
   */
  sampleBy?: 'shell' | undefined;
  /**
   * A page's media calls (`media`, through the daemon's media gateway). Absent: a declared `media` is not granted
   * (`use("media")` gives the page null), as on a site.
   */
  media?: FrameMediaService | undefined;
  /**
   * `shell`: on a site that makes media (`OA_MEDIA`), the outer Shell makes a page's media in the viewer's browser (the
   * viewer's own key, or the site's own source) and the inner shell stores what it made here, as uploads
   * (`FRAME_SITE_MEDIA_ROUTES`), for a viewer who edits the artifact. Every viewer is granted a declared `media`; a
   * call from one who cannot edit is refused `not_granted` (`SITE_MEDIA_EDITORS_ONLY`). Nothing here calls a vendor.
   */
  mediaBy?: 'shell' | undefined;
  /**
   * A page's connector calls (`mcp`, through the daemon). Absent: a declared `mcp` answers only `server_not_connected`.
   */
  mcp?: FrameMcpService | undefined;
  /**
   * What a page's `embed` shows: other artifacts, looked up by the links the page names them by. Page mode only, and
   * granted to every page without a declaration where it is present: this computer (with its daemon), and a site,
   * which looks each link up for the viewer who asks. Absent: the page is not granted `embed`, and `use("embed")` gives
   * it null.
   */
  embeds?: FrameEmbeds | undefined;
  /** Wakes the owner's session. */
  agentHook: AgentHook;
  /** A site's record of the last wake of each of these comment threads. */
  threadReceipts?(ids: string[]): Promise<Map<string, { operation: string | null; state: RequestState; at: string }>>;
  agentName?: string;
  agentWakesIdle?: boolean;
}
