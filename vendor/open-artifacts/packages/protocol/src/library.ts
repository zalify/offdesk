/**
 * The daemon's records and the Library API (`/api/open-artifacts.*`): what the Shell,
 * the home page and host pages (such as the DSH plugin's Artifacts page)
 * list and change.
 *
 * Reads are `GET`; writes are `POST` with a JSON body, from the daemon's own
 * origin or with `Authorization: Bearer <daemon token>`.
 */

import { OpenArtifactsError } from './errors.ts';
import type { AgentAccess } from './settings.ts';
import type { ResolvedEntry, TypeRuntime, TypeScope } from './manifest.ts';
import type { LinkSiteType, SiteTypeDetail } from './link.ts';
import type { ArtifactWebShare, WebShareProgress } from './share.ts';
import type { ShareTargetSummary, SitePeopleKind } from './sites.ts';
import type { TypeSourceKind } from './type-package.ts';
import type { SessionRef } from './refs.ts';
import type { ArtifactRole, ShareCloudView } from './type-server.ts';
import type { WorkspaceDirectoryIdentity } from './workspace-files.ts';
import type { SiteMediaConfig } from './media-site.ts';
import { SAMPLE_LIBRARY_ROUTES, type SampleLibraryEvent } from './sample.ts';
import { MEDIA_LIBRARY_ROUTES } from './media.ts';
import type { PageMcpLibraryEvent } from './page-mcp.ts';
import type { FolderProgressEvent } from './folder-shares.ts';
import type { ArtifactDesignDefault } from './design-systems.ts';
import type { ArtifactRequest, RequestState } from './wake.ts';
import type { RuntimeUpdatePolicy } from './harness.ts';
import type { ArtifactTemplateRef, StartValues } from './template.ts';
import type { ManifestAuthor, ManifestGallery, ManifestI18n, ManifestInput, ManifestTemplate } from './manifest.ts';

/** The record the daemon keeps for one artifact (`artifacts/<id>.json`). */
export interface ArtifactRecord {
  id: string;
  /** Absolute path of the artifact folder. */
  root: string;
  /** A local embedding host may pin the workspace that contains this artifact. */
  workspaceDirectory?: WorkspaceDirectoryIdentity;
  /**
   * The project a session made or adopted it for (the project's folder, absolute), when the session had a working
   * folder: what makes it one of "this project's artifacts" wherever its own folder is. Only here, never in
   * `.artifact.json`: an archive of the artifact must not carry a path of this computer. Absent: made before this was
   * kept, or without a session; such an artifact is the project's when its folder is in the session's working folder.
   */
  project?: string | null;
  /** Type id. */
  type: string;
  /** Marketplace the type came from, when known. */
  typeSource: string | null;
  /** Type version the artifact was made with. */
  typeRelease: string | null;
  /**
   * The `uid` of the type it was made with (the manifest's), when that type has one; also in `.artifact.json`. The
   * artifact is then opened and written only by a type of the same id and uid (`type_mismatch` otherwise). Absent:
   * made before types had uids, or with a type without one; nothing is checked.
   */
  typeUid?: string | null;
  /**
   * The template it was made with (a type with `base`, `template.ts`), when it was: then {@link type} is the base type
   * (`docs`, `slides`…) and the template only adds its instructions. Also in `.artifact.json`.
   */
  template?: ArtifactTemplateRef | null;
  /**
   * A `page` artifact whose first files came from a template the person did not write (an installed one, or one of a
   * project not trusted yet): its page runs as that template's would, in the restricted frame (`installedTypeCsp`),
   * reaching only `network` (the template's `openArtifacts.network`), with no capability beyond `capabilities` (the
   * template's `openArtifacts.capabilities`). Lifting it (`artifacts.unrestrict`) in an agent session requires full access.
   * Absent: not restricted.
   */
  restricted?: { by: 'template'; network: string[]; capabilities: string[] } | null;
  /** The session that owns it: comments wake this session. */
  owner: SessionRef | null;
  createdBy: Pick<SessionRef, 'harness' | 'session'> | null;
  title: string;
  /** File title seen when the person named a page or custom type. Absent until then, null for a file without a title. */
  manualTitleSource?: string | null;
  createdAt: string;
  updatedAt: string;
  pinnedAt: string | null;
  openedAt?: string | null;
  /** Last time the agent read or wrote, to tell its edits from the person's. */
  agentSeenAt: string | null;
  lastUserEditAt: string | null;
  /**
   * Files people changed from the page, with when (paths as the type server
   * reported them, the newest 200). Artifact read lists those changed since
   * {@link agentSeenAt} as `changed_files`.
   */
  userEdits?: Record<string, string>;
  /** The cloud host this artifact is published to (its working copy syncs there through Link), or none. */
  remote?: ArtifactRemote | null;
  /**
   * Automatic publishing (`settings.cloud.publish: "auto"`): `pending` for an artifact created while it was on and not
   * on its site yet (the daemon publishes it in the background, retrying failures); `off` once the person unpublished
   * it, so it is never published by itself again. Absent for everything else (made before, or published by hand).
   */
  autoPublish?: 'pending' | 'off' | null;
  /**
   * A Data dashboard's live data goes to its host with it: `true` once the person confirmed it (publishing it from the
   * Share panel or the CLI, or "Publish its data" there), `false` once they took it back. Until then the daemon never
   * runs its queries for the host, so an automatic publish carries no rows. Absent for every other type.
   */
  dataPublish?: boolean | null;
  /**
   * A `page` artifact's declared runtime capabilities (`{name: true | config}`), as the agent gave them to `Artifact`
   * publish; also in `.artifact.json`. Absent: none declared (the page has only `artifact` and `permissions`). Absent
   * for every other type.
   */
  capabilities?: Record<string, unknown> | null;
  /**
   * Shared to the web, read-only, for anyone with the link (the share service, `share.ts`), or none. Set once the first
   * revision is committed; an upload that did not finish leaves nothing here.
   */
  share?: ArtifactWebShare | null;
  /**
   * The library folder it is filed in (`folders.ts`), or `null` (absent) at the top level. Only here, never in
   * `.artifact.json`: an archive or a share of the artifact does not carry how this computer's library is organized.
   * A folder that is gone reads as `null`. Kept while the artifact is in the trash: restored, it goes back there if the
   * folder still is. Not where its files are ({@link root}): filing it moves no file.
   */
  folderId?: string | null;
}

/** Where an artifact is published on a cloud host, as {@link ArtifactRecord.remote}. */
export interface ArtifactRemote {
  /** Name of the remote in the daemon's remotes file, e.g. `work`. */
  name: string;
  /** The host's app origin. */
  host: string;
  /** The artifact's address on the host (`<host>/a/<id>`): what tools give as `view_url`. */
  url: string;
  /** Path -> etag (sha256 hex) at the last sync. */
  base: Record<string, string>;
  /** ISO time of the last sync, or `null` before the first. */
  syncedAt: string | null;
  /**
   * A page artifact's declared capabilities as the host and this computer last agreed on them (`link.capabilities`
   * and the `artifact` event carry them: no file push does); absent before the first agreement and for other types.
   */
  capabilities?: Record<string, unknown>;
}

/** Where an artifact is published, as lists show it: {@link ArtifactRemote} without the sync bookkeeping (`base`, `capabilities`). */
export type ArtifactRemoteView = Omit<ArtifactRemote, 'base' | 'capabilities'>;

/**
 * Why a remote or a published artifact's last sync failed, as a stable code beside its English `lastError`: the host
 * could not be reached (`unreachable`), the person must sign in again (`signed_out`), the id is taken there
 * (`conflict`), the artifact is larger than the host takes (`too_large`), the host refused otherwise (`refused`), or
 * anything else (`error`).
 */
export type RemoteErrorCode = 'unreachable' | 'signed_out' | 'conflict' | 'too_large' | 'refused' | 'error';

/** `.artifact.json` in the artifact folder: lets a moved folder be recognized. */
export interface ArtifactMarker {
  type: string;
  id: string;
  release: string | null;
  /** {@link ArtifactRecord.typeUid}. */
  typeUid?: string;
  /**
   * Where the type came from, with {@link typeUid}: `builtin`, `local`, or the address an installed type was installed
   * from. `import` names it when no type of that uid is here (`type_missing`).
   */
  typeSource?: string;
  /** A `page` artifact's declared capabilities ({@link ArtifactRecord.capabilities}): what its frame host grants. */
  capabilities?: Record<string, unknown>;
  /** {@link ArtifactRecord.template}: the template it was made with. */
  template?: ArtifactTemplateRef;
  /**
   * A `page` artifact that is a type's artifact flattened into a page: shared to a service that does not show that
   * type, its type's `index.html` and `artifact-type/` went beside its own files ({@link ArtifactFlattenedFrom}). A
   * copy made from such a share where no type of that uid is installed is a page that keeps this; one made where it is
   * installed is that type's artifact again, without it.
   */
  flattenedFrom?: ArtifactFlattenedFrom;
}

/** {@link ArtifactMarker.flattenedFrom}: the type an artifact was made with before it was flattened into a page. */
export interface ArtifactFlattenedFrom {
  /** The type's id where it was shared. */
  type: string;
  /** Its `uid`, when it has one: a type of this uid makes the copy that type's artifact again. */
  uid: string | null;
  /** Where it came from ({@link ArtifactMarker.typeSource}): `local`, or the address or package file it was installed from. */
  source: string | null;
  /** The type's version the page was made with. */
  release: string | null;
  /** The `https://` origins the type's page may reach (`openArtifacts.network`); the page reaches none of them. */
  network?: string[];
}

/** Live state of the owner session. */
export type OwnerStatus = 'idle' | 'running' | 'offline';

/** One artifact as lists show it (`GET /api/open-artifacts.artifacts`). */
export interface ArtifactView {
  id: string;
  url: string;
  title: string;
  type: string;
  typeTitle: string;
  /** The type is not installed any more. */
  typeMissing: boolean;
  /**
   * Set by the daemon: the template it was made with ({@link ArtifactRecord.template}), with that template's name and
   * whether a template of its uid is here now. A cloud host leaves it out.
   */
  template?: (ArtifactTemplateRef & { name: string | null; installed: boolean }) | null;
  /** Set by the daemon: {@link ArtifactRecord.restricted}. A cloud host leaves it out. */
  restricted?: { by: 'template'; network: string[]; capabilities: string[] } | null;
  root: string;
  /**
   * Set by the daemon: no folder is at `root` any more (it was moved, renamed or deleted outside Open Artifacts). The
   * record is kept; `artifacts.relocate` points it at the folder's new place, `artifacts.delete` forgets it. Opening it
   * meanwhile shows an empty artifact (`ShellBoot.empty`): a host should offer those two instead. A cloud host leaves it
   * out.
   */
  folderMissing?: boolean;
  /**
   * Set by the daemon: the project the artifact was made for, as its folder (the top of the Git checkout the session
   * worked in, the main working tree's for a worktree), wherever the artifact's own folder is. `null` for one made
   * with no session (the home page), or before projects were kept. A cloud host leaves it out.
   */
  project?: string | null;
  /** The Shell page: `<daemon>/a/<id>`. */
  view_url: string;
  /** The page without the Shell. */
  page_url: string;
  /**
   * The owner session and its live state. `live`: an adapter attaches the session, or, with none, its app's hooks say
   * it runs a turn now or saw it lately (an app with hooks and no nudge; `status` then says `running` or `idle`).
   * `wakeMode: 'draft'`: its harness puts what is sent into the conversation for
   * the person to send there, instead of giving it to the agent. `harnessTitle`: the harness's display name from its
   * profile (shipped, the person's, or reported in `hello`), left out when the profile has none. `working`: the
   * session's current turn works on this artifact (it named, made, opened or wrote it, or took a wake for it), so its
   * pages show the agent at work; a turn about something else leaves it `false`. `wakes`: the daemon can wake this
   * session when it is idle (its app's nudge is ready, or its Orca pane is known), so the Shell does not call it offline.
   * `agentName`: what its app calls its agent (`Antigravity`, `Claude`). `sessionTitle`, `model` and `effort`: the
   * session's title in its app, the model it works with and its reasoning effort, as its profile's `sessionInfo` reads
   * them from the app's own records on this computer (`SessionInfo`); each left out when not known. Left out by
   * older daemons.
   */
  owner:
    | (SessionRef & {
        live: boolean;
        status: OwnerStatus;
        wakeMode?: 'draft';
        harnessTitle?: string;
        agentName?: string;
        sessionTitle?: string;
        model?: string;
        effort?: string;
        working?: boolean;
        wakes?: boolean;
      })
    | null;
  pinned: boolean;
  createdAt: string;
  updatedAt: string;
  openedAt: string | null;
  /** Last change of the content files. */
  contentAt: string | null;
  /**
   * Set by the daemon: the library folder it is filed in (`folders.ts`), or `null` at the top level. Not where its files
   * are ({@link root}). A cloud host leaves it out.
   */
  folderId?: string | null;
  /** Thumbnail URL: the picture the person chose, else one captured of the page; `null` when there is neither. */
  thumbnail: string | null;
  /**
   * Set by the daemon: the thumbnail is one the person chose (`artifacts.thumbnail.pick`), so hosts do not take a new
   * picture of the page when its files change. A cloud host leaves it out.
   */
  thumbnailPicked?: boolean;
  /**
   * Set by the daemon: a page names a second picture for the dark scheme (`<link rel="artifact-thumbnail"
   * media="(prefers-color-scheme: dark)">`); the thumbnail address with `scheme=dark` answers with it.
   */
  thumbnailDark?: boolean;
  /** Set by the daemon: what a page says it is (its `<meta name="description">`), which search matches besides the title. */
  description?: string;
  /** On a site: others can reach it directly or through a folder. On this computer: shared on the LAN. */
  shared: boolean;
  /** A type server has the page open. */
  open: boolean;
  /** Set by a cloud host: the viewer's role on this artifact (own artifacts are `owner`). The daemon leaves it out. */
  role?: ArtifactRole;
  /**
   * A design system that is a default now (`design-systems.ts`): the person's own (`you`), the site's (`site`). Left
   * out when it is neither, and by hosts that keep no defaults.
   */
  designDefault?: ArtifactDesignDefault;
  /**
   * Set by the daemon: where the artifact is published (its web address is `remote.url`), or `null` when it is local
   * only. The sync state is `GET remotes`'s. A cloud host leaves it out.
   */
  remote?: ArtifactRemoteView | null;
  /**
   * Set by the daemon: the artifact is shared to the web (the share service: anyone with `url` can see it, read-only),
   * or `null`. `url` is its own link, also when it was shared through a shared folder. Its upload and automatic
   * updates are `webshare.status`'s. A cloud host leaves it out.
   */
  webShare?: Pick<ArtifactWebShare, 'url' | 'endpoint' | 'updated_at' | 'auto' | 'allow_copy'> | null;
  /**
   * Set by the daemon: every site the artifact is shared on now, this computer's network among them (`sites.ts`), in
   * the sites' fixed order; empty when it is shared nowhere. It replaces {@link shared}, {@link remote} and
   * {@link webShare}, which are still set. A cloud host leaves it out.
   */
  shares?: ShareTargetSummary[];
  /**
   * Where the requests and comment threads sent to the agent about this artifact stand, by id: those not settled and
   * those settled in the last minutes, oldest first. Left out when there are none, and by a host that keeps no such
   * record. The same as `request/state` says one at a time.
   */
  requests?: ArtifactRequest[];
  /** Set by a cloud host in the trash list (`artifacts?trashed=1`): when the artifact went to the trash. */
  trashedAt?: string | null;
  /** Set by a cloud host on one artifact (`artifact?id=`): the owner's agent, for the Ask pane. */
  agent?: CloudAgentView;
  /**
   * Set by the daemon: a newer release of the type wrote the artifact (`type_release`) than the one installed here
   * (`type_version`), so it is read-only on this computer until Open Artifacts is updated. Either version is `null`
   * when unknown. A cloud host leaves these out.
   */
  read_only?: boolean;
  type_release?: string | null;
  type_version?: string | null;
}

/**
 * What a cloud host says of the artifact owner's agent: whether what is asked from the page reaches it now.
 *
 * - `online`: a computer the owner linked (`open-artifacts remote add`) is connected now: it gets a request at once.
 * - `offline`: the owner linked a computer, and it is not connected: a request waits until it is.
 * - `mcp`: no computer connected, but an MCP client of the owner's used the site lately: its agent sees a request
 *   the next time it works on the artifact.
 * - `none`: no agent at all: a request waits until the owner connects one.
 */
export interface CloudAgentView {
  state: 'online' | 'offline' | 'mcp' | 'none';
  /** The agent's name as the owner labelled it (a linked computer's, an MCP client's), else a generic one. */
  name: string;
}

/**
 * `POST /api/open-artifacts.artifacts.ask`'s answer from a cloud host: `via: 'link'` (kept in the owner's outbox), and
 * `status` `delivered` when the owner's linked computer is connected (it gets it now), else `inbox` (it waits).
 */
export interface CloudAskAnswer {
  via: 'link';
  status: 'delivered' | 'inbox';
  /** The request's id: what the artifact's `requests` and `request/state` events name it by. */
  id?: string;
}

/** `GET /api/open-artifacts.artifact?id=`: one artifact with its folder size. */
export interface ArtifactDetail extends ArtifactView {
  bytes: number;
  /** A site's current decisions for this visitor, refreshed with the artifact even when Share is closed. */
  permissions?: { ask: boolean; export: boolean };
}

/** State of a type's local server. */
export interface TypeServerStatus {
  state: 'stopped' | 'starting' | 'running' | 'failed';
  url?: string;
  pid?: number;
  error?: string;
  restarts?: number;
}

/** One type as the Types list shows it (`GET /api/open-artifacts.types`). */
export interface TypeView {
  id: string;
  title: string;
  description: string;
  scope: TypeScope;
  /** The type root it was found in. */
  root: string;
  runtime: TypeRuntime;
  entry: ResolvedEntry['kind'] | null;
  server: TypeServerStatus | null;
  runnable: boolean;
  enabled: boolean;
  /** Id of the root whose type of the same id wins over this one. */
  shadowedBy: string | null;
  version: string | null;
  problems: string[];
  /** The type has an icon (`GET /api/open-artifacts.type.icon?id=`). */
  icon: boolean;
  /** Its page and actions are on another computer (a URL entry that is not loopback); `origin` says where. */
  remote?: boolean;
  origin?: string;
  /** The manifest's `uid`, when it has one. */
  uid?: string;
  /** The type's folder. */
  dir?: string;
  /**
   * A project type only: whether its project root is trusted (`trustedProjects`). An untrusted one's static and frame
   * pages are served; a server of its own (`entry.start`) does not start.
   */
  trusted?: boolean;
  /**
   * Where it comes from: one of the built-in types, a folder on this computer (`local`: user, project and extra
   * roots), or a package installed with `types install` (`installed`, with {@link installedFrom}).
   */
  source?: TypeSourceKind;
  /** An installed type: the file or `https://` address it was installed from. */
  installedFrom?: string;
  /** The capability names its page declares (`// artifact.json`), when it declares any. */
  capabilities?: string[];
  /** An installed type: the `https://` origins its page may reach (`openArtifacts.network`); empty: none. */
  network?: string[];
  /** An installed type: the fixed note that its title, description and instructions are the publisher's. */
  notice?: string;
  /** A template: the built-in types its artifacts are (the first the default); absent for a type with its own page. */
  base?: string[];
  /** What the type asks for at its start (`inputs`), and its start prompts (`templates`); absent when it has none. */
  inputs?: ManifestInput[];
  templates?: ManifestTemplate[];
  /** What the gallery shows of it (`gallery`, with the top-level title, summary and category under it). */
  gallery?: ManifestGallery;
  author?: ManifestAuthor;
  summary?: string;
  category?: string;
  /** Its words in other languages for the home page (`templateI18nOf`; `i18nFor` picks the page's): a type not built in. */
  i18n?: ManifestI18n;
}

/** `GET /api/open-artifacts.types`. */
export interface TypesResponse {
  roots: Array<{ scope: TypeScope; dir: string }>;
  types: TypeView[];
  /**
   * The project types of other folders this computer knows (where agent sessions worked, the trusted projects, the
   * home workspace), each with whether its project is trusted: the home page lists them so the person can trust one.
   */
  projects?: TypesProject[];
}

/** One project folder's types, as {@link TypesResponse.projects} lists them. */
export interface TypesProject {
  /** The project folder (what `types.trust` takes). */
  dir: string;
  /** Its type root, e.g. `<dir>/.agents/artifact-types`. */
  root: string;
  trusted: boolean;
  types: TypeView[];
}

/**
 * How a type on a connected site stands on this computer ({@link TypesSitesResponse}), checked in this order:
 * - `published-here`: a type of this computer's own folders (not installed) has its `uid`: the person published it
 *   from here;
 * - `installed`: installed here with its `uid` and the same package (`sha256`);
 * - `update`: installed here with its `uid` and another package (another version, or other bytes);
 * - `clash`: another type here has its id with another `uid` (or none): installing it needs another id (`--as`);
 * - `new`: none of those.
 */
export type SiteTypeStanding = 'new' | 'installed' | 'update' | 'published-here' | 'clash';
export const SITE_TYPE_STANDINGS: readonly SiteTypeStanding[] = Object.freeze(['new', 'installed', 'update', 'published-here', 'clash']);

/** One type a connected site lists, and how it stands on this computer. */
export interface TypesSiteType extends LinkSiteType {
  /** Its page on the site (`<site origin>/t/<id>`), made by the daemon from the remote's address: what `types.preview { url }` takes. */
  page: string;
  standing: SiteTypeStanding;
  /**
   * The type of this computer it was matched with: the one of its `uid` (`installed`, `update`, `published-here`), or
   * the one holding its id (`clash`); null for `new`. `sha256` is the installed package's; `installedFrom` where it was
   * installed from (an installed type only).
   */
  local: { id: string; version: string | null; scope: TypeScope; sha256?: string; installedFrom?: string } | null;
}

/** One connected site in {@link TypesSitesResponse}: its types, or why there are none. */
export interface TypesSite {
  /** The remote's name and its host's app origin. */
  remote: string;
  host: string;
  /** The types it lists to this person, delisted ones left out; empty with an error. */
  types: TypesSiteType[];
  /** Why this site's types could not be read, in plain words; null when they were. */
  error: string | null;
  /**
   * {@link error} as a stable code: the site could not be reached in time (`unreachable`, `timeout`), this computer is
   * not signed in to it (`signed_out`), it keeps no published types (`unsupported`: an older site), or it refused or
   * failed (`refused`, `error`). Null with no error.
   */
  code: 'unreachable' | 'timeout' | 'signed_out' | 'unsupported' | 'refused' | 'error' | null;
}

/**
 * `GET /api/open-artifacts.types.sites` (the home page's Types tab): for each remote this computer is connected to, the
 * types it lists and how each stands here. Each site answers on its own (asked in parallel, each with a time limit): one
 * that fails is its own entry with an error. Names and descriptions are their publishers' words: shown as text,
 * {@link notice} says so to an agent that reads them.
 */
export interface TypesSitesResponse {
  sites: TypesSite[];
  notice: string;
}

/** One connected adapter (`GET /api/open-artifacts.harnesses`). */
export interface HarnessInfo {
  name: string;
  title: string;
  agentName: string;
  connected: boolean;
  sessions: Array<SessionRef & { key: string; status: OwnerStatus; title?: string }>;
}

/** Events on `GET /api/open-artifacts.events` (server-sent events, `data:` is JSON). */
export type LibraryEvent =
  | { type: 'artifacts/changed'; id: string; author?: string; paths?: string[]; removed?: boolean }
  | { type: 'types/changed' }
  | { type: 'harness/changed' }
  | { type: 'wake/state'; artifactId: string; via: string; status?: string }
  /**
   * Where one request or comment thread sent from an artifact's page stands now (`RequestState`): a page follows what
   * it sent by the id its send answered. `wake/state` says the same per artifact, for pages older than this.
   */
  | {
      type: 'request/state';
      artifactId: string;
      id: string;
      kind: 'request' | 'thread';
      state: RequestState;
      at?: string;
      text?: string;
      /** The names of the images attached to it in the Ask pane. */
      images?: string[];
      reply?: string;
      repliedAt?: string;
    }
  /** What the person selected on an artifact's page changed (throttled); read it with the Harness API's `view.context`. */
  | { type: 'view/context'; id: string; at: string }
  /** An upload to the share service is under way or just ended (at most a few a second); the record changes come as `artifacts/changed`. */
  | { type: 'webshare/progress'; id: string; progress: WebShareProgress }
  /** Signing in to the share service or out of it changed what `webshare.account` answers. */
  | { type: 'webshare/account' }
  /** `grant/ask`, `grant/answered`, `sample/used`: a page's use of a model (sample.ts). */
  | SampleLibraryEvent
  /** A media call ended. The artifact's Shell reads its usage summary again. */
  | { type: 'media/used'; artifactId: string }
  /** `mcp/ask`, `mcp/answered`, `mcp/used`: a page's use of a connector (page-mcp.ts). */
  | PageMcpLibraryEvent
  /**
   * A library folder was made, renamed, pinned or unpinned, moved or deleted, or its description, home page, source,
   * suggestions or shares changed: read `folders` again. An artifact filed in another folder comes as
   * `artifacts/changed`.
   */
  | { type: 'folders/changed' }
  /** A send of a folder to a site moved on (`folder-shares.ts`). */
  | FolderProgressEvent;

/** `POST /api/open-artifacts.artifacts.create`. */
export interface CreateArtifactRequest {
  type: string;
  title?: string;
  /** Folder (absolute). Default: `<homeWorkspace>/<artifactsDir>/<slug>`. */
  folder?: string;
  /** Hand the new artifact to an agent with this prompt. */
  prompt?: string;
  /** A template's base to make it as (one its manifest lists); left out, its first. Only for a template. */
  base?: string;
  /**
   * Started from the type's start form (`inputs`): the start prompt chosen (a `templates[].id`; left out, the first)
   * and the values filled in. The daemon renders the first request to the agent from them (`startRequestText`: the
   * publisher's words apart from the person's values) and answers it as `prompt`. Values that do not fit the inputs are
   * refused (`invalid_argument`, nothing made).
   *
   * `files`: the names of the files the person added on the form, which the host writes next with
   * {@link LIBRARY_ROUTES.source}. The request names them in the artifact's `sources/` as the answer's `files` gives
   * them (`startFileNames`: cleaned, a repeated one numbered); the host writes each under that name.
   *
   * The request waits for the first session that takes the artifact, as a request sent from its page would (the
   * artifact has no owner yet): an app's new session started from its page has it as its first words
   * (`artifacts.start`), and a session handed the artifact or adopting it gets it as a message. Its page shows it
   * ({@link ShellBoot.startRequest}) while it waits.
   */
  start?: { prompt?: string; values?: StartValues; files?: string[] };
  /**
   * Start it blank: once made, its page is opened so its type server writes the type's starting files, and the answer
   * comes back not empty (owned by nobody, as without it). A type with marker files (`detect`) whose server writes none
   * is refused (`unsupported`, nothing kept); one without marker files (Page, most types people make) is never empty,
   * and is made as without it. With a template: an artifact of its base made with it, started from the template's
   * starter (none for that base: from the base's own starting files); `prompt` is `null`, as for any blank start. Not
   * with {@link start} (`invalid_argument`, nothing made).
   */
  blank?: boolean;
  /**
   * The library folder to file it in (`folders.ts`); absent for the top level. Not where its files go ({@link folder}).
   * A folder that is not there is refused (`not_found`, nothing made).
   */
  folderId?: string;
}

/** `POST /api/open-artifacts.artifacts.blank`: an empty artifact (made, nothing written) started blank. */
export interface BlankArtifactRequest {
  id: string;
}

/** `POST /api/open-artifacts.artifacts.add`: a folder already on this computer added to the library. */
export interface AddArtifactRequest {
  /** The folder (absolute or `~/...`). Its `.artifact.json` says the type, else a type's marker files. */
  folder: string;
}

/** `POST /api/open-artifacts.artifacts.relocate`: an artifact's folder was moved; where it is now. */
export interface RelocateArtifactRequest {
  id: string;
  /** The folder (absolute or `~/...`). Its `.artifact.json` must name this artifact's id. */
  folder: string;
}

/**
 * `POST /api/open-artifacts.artifacts.assign`: the person hands an artifact no session owns to one of the sessions
 * online now (the Ask pane). The person's call only: from the daemon's own pages or the command line, never from
 * inside an agent's session.
 */
export interface AssignArtifactRequest {
  id: string;
  /**
   * The session's key, as `GET harnesses` lists it: in `sessions[].key`, where it must be online (`live`), or in
   * `recent[].key`, a session the daemon wakes through its app's own command line.
   */
  session: string;
  /**
   * `true`: the artifact may have an owner session, which it leaves for this one (the person picked another session
   * in the Ask pane). Without it an artifact that has an owner is refused (`conflict`).
   */
  move?: boolean;
}

/** `GET /api/open-artifacts.types.servers`: the local type servers that run now. */
export interface TypeServersResponse {
  servers: Array<{ type: string } & TypeServerStatus>;
}

/** `POST /api/open-artifacts.types.restart`: stop this type's local server; the next page that needs it starts it again. */
export interface TypeServerRestartRequest {
  id: string;
}

/** {@link TypeServerRestartRequest}'s answer: whether a server was running (or starting) and was stopped. */
export interface TypeServerRestartResult {
  id: string;
  stopped: boolean;
}

/** {@link AssignArtifactRequest}'s answer: the artifact, and how each message that waited for it went. */
export interface AssignArtifactResult {
  artifact: ArtifactView;
  /** One entry per message handed over: `live` (the session has it now), else `inbox` or `wait`. */
  delivered: Array<{ via: string; status?: string }>;
}

/**
 * `POST /api/open-artifacts.artifacts.start`: the person has a connected app start a new session for an artifact no
 * session owns. The person's call only, as `artifacts.assign`.
 */
export interface StartSessionRequest {
  id: string;
  /**
   * The adapter connection, as `GET harnesses` lists it in `adapters[].id` (its caps must say `sessions.start`), or an
   * app the daemon starts itself, as `starters[].id` lists it.
   */
  adapter: string;
  /** The new session's first message (trimmed, at most `MAX_ASK_BYTES`); left out: the artifact's take-over prompt. */
  text?: string;
  /** The model the session runs on: an id `harnesses.models` listed for the adapter; left out: the app's default. */
  model?: string;
  /** That model's reasoning effort: one of its `efforts`. Only with `model`. */
  effort?: string;
  /** `true`: the artifact may have an owner session, which it leaves for the new one. As `artifacts.assign`'s. */
  move?: boolean;
  /** Images the first message names, as `artifacts.ask`'s `attachments`. */
  attachments?: string[];
}

/** {@link StartSessionRequest}'s answer. `session`: the new session, now the artifact's owner, when the app said its id. */
export interface StartSessionResult {
  artifact: ArtifactView;
  started: boolean;
  session?: string;
}

/**
 * How the home page offers the built-in types for "New", and whether an empty artifact of one can be started blank.
 * `blank`: the person starts it by hand (created with `blank: true`, it opens in its editor). `agent`: an agent
 * builds it (made as before: Design, Data and Motion open empty, on the prompt that hands it to one; a Page has no
 * marker files and opens as its page). The one list the home page and the Shell both read.
 */
export const BUILTIN_START = {
  blank: ['docs', 'sheets', 'whiteboard', 'slides', 'design-system'],
  agent: ['design', 'data', 'motion', 'page'],
} as const satisfies Record<string, readonly string[]>;

/** The group a built-in type's id is in ({@link BUILTIN_START}), or `null` for any other id. */
export function builtinStartOf(typeId: string): keyof typeof BUILTIN_START | null {
  if ((BUILTIN_START.blank as readonly string[]).includes(typeId)) return 'blank';
  if ((BUILTIN_START.agent as readonly string[]).includes(typeId)) return 'agent';
  return null;
}

/** How a list keys the artifacts of no project ({@link ArtifactView.project} unset), where it filters by project. */
export const NO_PROJECT = '';

/** A project's name: its folder's own name. */
export function projectName(project: string): string {
  return project.replace(/[\\/]+$/, '').split(/[\\/]/).pop() || project;
}

/** A project a list has artifacts of ({@link projectChoices}). */
export interface ProjectChoice {
  /** The project's folder; {@link NO_PROJECT} for the artifacts of none. */
  project: string;
  /** What the menu calls it: the folder's name, with the folder it is in when two projects share a name. */
  label: string;
  count: number;
}

/**
 * The projects the list has artifacts of, by name, then the artifacts of none (last, with an empty label for the page
 * to word). Empty when no artifact has a project: there is nothing to choose between.
 */
export function projectChoices(list: readonly { project?: string | null }[], locale: string): ProjectChoice[] {
  const counts = new Map<string, number>();
  for (const a of list) counts.set(a.project || NO_PROJECT, (counts.get(a.project || NO_PROJECT) ?? 0) + 1);
  const projects = [...counts.keys()].filter((project) => project !== NO_PROJECT);
  if (!projects.length) return [];
  const names = new Map<string, number>();
  for (const project of projects) names.set(projectName(project), (names.get(projectName(project)) ?? 0) + 1);
  const parent = (project: string): string => projectName(project.replace(/[\\/]+$/, '').replace(/[\\/][^\\/]*$/, ''));
  const choices = projects
    .map((project) => {
      const name = projectName(project);
      return { project, label: (names.get(name) ?? 0) > 1 ? `${name} (${parent(project)})` : name, count: counts.get(project) ?? 0 };
    })
    .sort((a, b) => a.label.localeCompare(b.label, locale) || a.project.localeCompare(b.project));
  const none = counts.get(NO_PROJECT);
  return none ? [...choices, { project: NO_PROJECT, label: '', count: none }] : choices;
}

/** How far back a list's date filter reaches. */
export type DateRange = 'any' | 'today' | 'yesterday' | 'week' | 'month';
/** The date filter's choices, in menu order. */
export const DATE_RANGES: readonly DateRange[] = ['any', 'today', 'yesterday', 'week', 'month'];
/** Whether a list's sharing filter keeps the shared artifacts, the others, or both. */
export type Sharing = 'any' | 'shared' | 'private';
/** The sharing filter's choices, in menu order. */
export const SHARINGS: readonly Sharing[] = ['any', 'shared', 'private'];

const DAY = 86_400_000;

/** Whether an ISO time falls in a date filter's range, as of `now` (today and yesterday by the local calendar). */
export function inDateRange(iso: string, range: DateRange, now: number): boolean {
  if (range === 'any') return true;
  const then = Date.parse(iso);
  if (!Number.isFinite(then)) return false;
  const day = new Date(now);
  const today = new Date(day.getFullYear(), day.getMonth(), day.getDate()).getTime();
  switch (range) {
    case 'today':
      return then >= today;
    case 'yesterday':
      return then >= new Date(day.getFullYear(), day.getMonth(), day.getDate() - 1).getTime() && then < today;
    case 'week':
      return then >= now - 7 * DAY;
    case 'month':
      return then >= now - 30 * DAY;
  }
}

/** `POST /api/open-artifacts.artifacts.update`. */
export interface UpdateArtifactRequest {
  id: string;
  title?: string;
  pinned?: boolean;
}

/** `POST artifacts.thumbnail.pick`: the thumbnail the person chose, or none. */
export interface ThumbnailPickRequest {
  id: string;
  /** A JPEG as a `data:image/jpeg;base64,` URL (at most 4 MiB of image), or `null` for the captured one again. */
  picture: string | null;
}

/** `POST artifacts.thumbnail.view`: what to take a picture of. */
export interface ThumbnailViewRequest {
  id: string;
  /** The view's size, CSS pixels (320 to 3840 wide, 240 to 2160 high). */
  width: number;
  height: number;
  /** The place the page shows (`#…`, as the Shell's address carries it), or none. */
  hash?: string;
}

/** `POST /api/open-artifacts.artifacts.ask`: the person asks the owner agent from the Shell. */
export interface AskRequest {
  id: string;
  text: string;
  /** For a local hand-over, the person's words before the Shell's take-over prompt (empty for the prompt alone). */
  userText?: string;
  label?: string;
  /** Images to send with it: the ids `artifacts.attach` answered for this artifact (at most `ASK_ATTACHMENT_MAX`). */
  attachments?: string[];
}

/**
 * Longest Ask message, in UTF-8 bytes after trimming: the limit claude.ai's Ask box uses. A UTF-8 byte count is
 * never below the UTF-16 length, so a message within it also fits `MAX_HOST_TEXT` and reaches the host's
 * `comment_summon` whole.
 */
export const MAX_ASK_BYTES = 8000;

const utf8 = new TextEncoder();

/** The UTF-8 size of `text` in bytes, as `MAX_ASK_BYTES` counts it. */
export function utf8Bytes(text: string): number {
  return utf8.encode(text).length;
}

/** The trimmed Ask text, or an `invalid_argument` / `too_large` error before anything is delivered. */
export function askRequestText(value: unknown): string {
  const text = typeof value === 'string' ? value.trim() : '';
  if (!text) throw new OpenArtifactsError('invalid_argument', 'Enter a message to send.');
  if (utf8Bytes(text) > MAX_ASK_BYTES) throw new OpenArtifactsError('too_large', `Shorten the message to ${MAX_ASK_BYTES} bytes (UTF-8) or fewer.`);
  return text;
}

export const OWNER_SIGN_OUT_PATH = '/_open-artifacts/sign-out';

/** Settings → Access. Only the local CLI can change the listener or ask for a sign-in code. */
export interface LibraryAccessStatus {
  agentAccess: AgentAccess;
  /**
   * HTTPS access to this library (`open-artifacts access`): its address while on, whether this browser came through
   * it, and, while off, why the saved listener could not start again.
   */
  remote?: { origin: string | null; signedIn: boolean; problem?: string };
}

/** Library API route names (after `/api/open-artifacts.`). */
export const LIBRARY_ROUTES = {
  artifacts: 'artifacts',
  artifact: 'artifact',
  types: 'types',
  harnesses: 'harnesses',
  /**
   * The Open Artifacts Desktop app's settings this daemon acts on ({@link DesktopSettings}). `GET` reads them; `POST
   * { openInDesktop }` is the person's (the app's settings dialog): refused from another origin and inside an agent's
   * session, as `cloud.settings` is the person's.
   */
  desktopSettings: 'desktop.settings',
  /**
   * `POST` {@link ConfigSetRequest}: sets or removes one plain setting (`open-artifacts config set | unset`), in the
   * person's settings file, a project's own, or the person's entry for a project. Refused from another origin.
   * Agents need full access and cannot set their own permissions.
   */
  configSet: 'config.set',
  /** The settings view reads {@link LibraryAccessStatus} and can only change agentAccess. */
  accessStatus: 'access.status',
  setAgentAccess: 'access.agent.set',
  events: 'events',
  share: 'artifact.share',
  /** `GET`/`HEAD ?id=`: the artifact's folder as a .zip (the type server's `/__open-artifacts/archive`). */
  archive: 'artifact.archive',
  thumbnail: 'artifacts.thumbnail',
  /**
   * `POST` {@link ThumbnailPickRequest}: the thumbnail the person chose, shown and shared in place of the one captured
   * of the page until removed; `picture: null` removes it, back to the captured one. Answers the {@link ArtifactView}.
   */
  thumbnailPick: 'artifacts.thumbnail.pick',
  /**
   * `POST` {@link ThumbnailViewRequest}: a PNG of the artifact's page as the person sees it, at their view's size, taken
   * in headless Chrome (`unsupported` when this computer has none). For "Use current view".
   */
  thumbnailView: 'artifacts.thumbnail.view',
  restore: 'artifacts.restore',
  open: 'artifacts.open',
  /** `GET ?id=`: the finished {@link ShellBoot} of an artifact (waits for its page to open; never `pending`). */
  boot: 'artifacts.boot',
  preview: 'artifacts.preview',
  create: 'artifacts.create',
  /** `POST { id }` ({@link BlankArtifactRequest}): an empty artifact's type server writes its starting files. */
  blank: 'artifacts.blank',
  /**
   * `POST { folder }` ({@link AddArtifactRequest}): a folder on this computer added to the library, owned by nobody.
   * A folder the library has already answers its artifact as it is.
   */
  add: 'artifacts.add',
  /** `POST { id, folder }` ({@link RelocateArtifactRequest}): the artifact's folder is now there. */
  relocate: 'artifacts.relocate',
  /**
   * `POST { id, session }` ({@link AssignArtifactRequest}): an artifact no session owns goes to that online session,
   * which gets what was sent from it meanwhile, or to a session `GET harnesses` lists as `recent`, which is woken for
   * it first. With `move: true` the artifact may have an owner, which it leaves. The person's call only.
   */
  assign: 'artifacts.assign',
  /**
   * `POST { id, adapter, text?, model?, effort? }` ({@link StartSessionRequest}): a connected app whose adapter declares
   * `caps.sessions.start` starts a new session for an artifact no session owns (`session.start`). The person's call only.
   */
  start: 'artifacts.start',
  /**
   * `GET ?adapter=<id>`: the models a new session of that connected app can run on (`SessionModelsResult`, from the
   * adapter's `session.models`). `{ models: [] }` for an adapter whose caps do not declare `sessions.models`, or that
   * did not answer: the person then starts the session on the app's default.
   */
  sessionModels: 'harnesses.models',
  update: 'artifacts.update',
  duplicate: 'artifacts.duplicate',
  /**
   * Library folders (`folders.ts`): how the person organizes the library, apart from where artifacts' files are. `GET
   * folders` answers every folder and the limits ({@link FoldersResponse}); `folders.create` ({@link CreateFolderRequest}),
   * `folders.update` ({@link UpdateFolderRequest}: rename, pin), `folders.delete` ({@link DeleteFolderRequest}) and
   * `folders.move` ({@link MoveToFolderRequest}: an artifact or a folder, into a folder or to the top level) are `POST`s.
   * An agent session may call them all: organizing the library publishes nothing.
   */
  folders: 'folders',
  foldersCreate: 'folders.create',
  foldersUpdate: 'folders.update',
  foldersDelete: 'folders.delete',
  foldersMove: 'folders.move',
  /**
   * The artifacts of a folder's source suggested for it (`folder-shares.ts`): `GET folders.suggestions?id=` →
   * `FolderSuggestionsResponse`; `POST folders.suggestions.dismiss` (`FolderSuggestionsDismissRequest`) passes over
   * some and answers the rest. Moving one in is `folders.move`.
   */
  foldersSuggestions: 'folders.suggestions',
  foldersSuggestionsDismiss: 'folders.suggestions.dismiss',
  /**
   * Sharing a folder of this computer's library to a site (`folder-shares.ts`). `GET folders.share.facts?id=&site=
   * [&sync=]` → `FolderShareFacts`; `GET folders.share.status?id=[&fresh=1]` → `FolderShareStatus` (`fresh=1` reads
   * each of its shares from its site again). These `POST`s answer `FolderShareStatus`: `folders.share`
   * (`FolderShareStartRequest`: shares it, or sends what changed since; an artifact that could not go is left out and
   * said in the progress, the tree goes all the same), `folders.share.settings` (`FolderShareSettingsRequest`),
   * `folders.share.stop` (`FolderShareStopRequest`) and `folders.share.exclude` (`FolderShareExcludeRequest`). A site
   * that does not take folders is refused (`folders_unsupported`). Changing sharing in an agent
   * session requires sharing or full access.
   */
  foldersShareFacts: 'folders.share.facts',
  foldersShareStatus: 'folders.share.status',
  foldersShare: 'folders.share',
  foldersShareSettings: 'folders.share.settings',
  foldersShareStop: 'folders.share.stop',
  foldersShareExclude: 'folders.share.exclude',
  /**
   * A site's library only: `GET ?id=` reads a folder's sharing ({@link FolderShareView}), `POST`
   * ({@link FolderShareRequest}) changes it (its owner only) and answers it as it is then. A folder of this computer's
   * own library is shared to a site with `folders.share` instead.
   */
  folderShare: 'folder.share',
  /**
   * Default design systems (`design-systems.ts`): `GET` answers the person's (and on a site the site's) default
   * ({@link DesignSystemDefaultResponse}); `POST` ({@link DesignSystemDefaultRequest}) makes a design system one or stops
   * it being one. The person's own: refused inside an agent's session. The site's: its admins', on a site.
   */
  designSystemsDefault: 'design-systems.default',
  delete: 'artifacts.delete',
  ask: 'artifacts.ask',
  /**
   * `POST ?id=&name=`, the bytes of an image (`Content-Type: application/octet-stream`): kept for a message of the Ask
   * pane, answered as {@link AskAttachmentResult}. From this daemon's own Shell only (or the CLI's token), never from
   * inside an agent's session. See `ask-attachments.ts`.
   */
  attach: 'artifacts.attach',
  /**
   * `POST ?id=&name=`, the bytes of a file the person added on the type's start form (`Content-Type:
   * application/octet-stream`): written to the artifact's `sources/<name>` (`start-files.ts`; `name` as
   * `artifacts.create` answered it in `files`), answered as `StartFileResult`. A file already there is replaced. From
   * this daemon's own pages only (or the CLI's token), never from inside an agent's session: an agent writes its files
   * itself.
   */
  source: 'artifacts.source',
  adopt: 'artifacts.adopt',
  tools: 'tools',
  /**
   * `GET`: where artifact pages are served from (`EmbedOriginsResult`) and the origins connected adapters embed the
   * Shell from (`hosts`, their `caps.open.origins`): {@link EmbedResponse}.
   */
  embed: 'embed',
  /**
   * The Shell of a top-level view (`host.open`'s `view` ticket): `GET ?view=&id=[&key=]` is its event stream (the
   * host's messages; the first event, `view`, carries the key), `POST { view, key, event }` sends the host a message.
   */
  view: 'view',
  /**
   * Making and managing types (`open-artifacts types …`). Every one but `types.sites` is a `POST` from this computer: from the CLI (token)
   * or the daemon's own Shell, never from a page or another origin. `types.enable` / `types.disable` / `types.trust`
   * are refused inside an agent's session as well: the person decides them. Names start `types.`, not `type.` (that
   * prefix is the Type API's).
   */
  typesNew: 'types.new',
  typesCheck: 'types.check',
  typesFrom: 'types.from',
  typesEnable: 'types.enable',
  typesDisable: 'types.disable',
  typesTrust: 'types.trust',
  /**
   * Type packages (`type-package.ts`). `types.preview`: a package's bytes (`Content-Type: application/octet-stream`,
   * `?name=`) or `{ url }`, read and checked and kept by sha256: {@link TypePackagePreview}. `types.install`:
   * `{ sha256, as? }`, the bytes the preview kept, never fetched again. `types.uninstall`: `{ id }`, or `{ id, scope: 'user' }`
   * for a type of the person's own types folder that a marketplace or a site lists ("Published from this computer"):
   * its folder goes to `<home>/trash/types/`, never deleted. `types.update`:
   * `{ id }` previews the recorded source again; `{ id, sha256 }` installs that preview. Install, uninstall and update
   * are the person's: refused inside an agent's session.
   */
  typesPreview: 'types.preview',
  /**
   * `{ id, workspace? }`: one of the person's own types (their types folder's or a project's; a template or a type
   * with a page) checked for sharing and zipped, answered as the zip itself (`application/zip`, named
   * `<id>-<version>.zip` in `Content-Disposition`, its sha256 in `X-Open-Artifacts-Sha256`); `{ id, scope, project }` for a
   * project's type (`project`: its folder); with `as: "json"`, as
   * {@link TypesPackJson} (the home page's Export, whose host passes JSON). A built-in or installed type is refused
   * (`unsupported`); one that does not pass `types check --for-share` answers `check_failed` (422) with the check in
   * `current`.
   */
  typesPack: 'types.pack',
  typesInstall: 'types.install',
  typesUninstall: 'types.uninstall',
  typesUpdate: 'types.update',
  /**
   * A type of this computer published to a site's catalog, and taken off it ({@link TypesPublishRequest},
   * `{ id, remote? }`). The person's: refused inside an agent's session.
   */
  typesPublish: 'types.publish',
  typesUnpublish: 'types.unpublish',
  /**
   * `GET [?remote=<name>]` → {@link TypesSitesResponse}: the types on each site this computer is connected to (or that
   * one), and how each stands here.
   * The one `types.*` read: the home page's Types tab asks it, from this daemon's own origin or with the token (any other
   * origin is refused, as for the other `types.*` routes). An agent's request is answered too, as `types.preview` is,
   * with the third-party notice; it installs nothing.
   */
  typesSites: 'types.sites',
  /**
   * Local type servers. `types.servers` (`GET`): the ones that run now, with their address, pid and restarts
   * ({@link TypeServersResponse}). `types.restart` (`POST { id }`, {@link TypeServerRestartRequest}): stops that type's
   * server, which the next page that needs it starts again; the person's (a host's "restart" button), so from the
   * command line or this daemon's own page only, and refused inside an agent's session.
   */
  typesServers: 'types.servers',
  typesRestart: 'types.restart',
  /**
   * Marketplaces (`marketplace.ts`). `marketplaces` (`GET`): the ones this computer knows ({@link MarketplacesResponse}).
   * `marketplaces.entries` (`GET ?name=[&refresh=1]`): one marketplace's entries, read from what was fetched last
   * unless `refresh` ({@link MarketplaceEntriesResponse}). `marketplaces.search` (`GET ?q=`): the entries of all of them
   * that match ({@link MarketplaceSearchResponse}). `marketplaces.image` (`GET ?name=&slug=&path=`): one of an entry's
   * pictures (a preview or its icon), fetched by the daemon (https only, no cookies, at most 1 MiB) and kept; the page
   * never asks the marketplace's host itself. `marketplaces.add` (`POST {source, as?}`), `marketplaces.remove`
   * (`POST {name}`) and `marketplaces.update` (`POST {name?}`: read the index again; installed types do not change):
   * the person's, refused inside an agent's session. `marketplaces.add {source, as?, preview: true}` reads it and
   * answers what it would add ({@link MarketplaceAddPreview}), writing nothing; refused inside an agent's session too.
   * A `not_found` from reading a source says which thing was not there as `reason` ({@link MarketplaceErrorReason}).
   * An entry is installed with `types.preview { entry }` then `types.install { sha256 }`, as any package.
   */
  /**
   * `POST { id }`: the person lifts a page artifact's restriction ({@link ArtifactRecord.restricted}: "I have read this
   * page, it is mine"). From the CLI or this daemon's own pages, never inside an agent's session.
   */
  unrestrict: 'artifacts.unrestrict',
  marketplaces: 'marketplaces',
  marketplacesEntries: 'marketplaces.entries',
  marketplacesSearch: 'marketplaces.search',
  marketplacesImage: 'marketplaces.image',
  marketplacesAdd: 'marketplaces.add',
  marketplacesRemove: 'marketplaces.remove',
  marketplacesUpdate: 'marketplaces.update',
  /**
   * `POST` a zip (`Content-Type: application/zip`, `?folder=` optional): an artifact archive made into a local artifact,
   * opened only by a type of the uid its `.artifact.json` names (`type_missing` otherwise), or a Motion film's source
   * ZIP made into a `motion` artifact (the answer's `notes` name the files of it a film does not keep). Or JSON
   * `{ url, folder? }`: a local copy of an artifact shared to the web, from its copy link (`parseWebShareCopyLink`), or
   * of a design canvas, a slide deck, a design system or a page shared on claude.ai, from its link
   * (`https://claude.ai/artifact/<id>`), downloaded, checked and added the same way.
   * From the CLI or the home page, never from a page.
   */
  import: 'artifacts.import',
  /**
   * Local runtime version and updates (`GET runtime.status` → {@link RuntimeStatus}, `POST runtime.check` →
   * {@link RuntimeStatus}, `POST runtime.update` → {@link RuntimeUpdateResult}, `POST runtime.policy` →
   * {@link RuntimeStatus}, `POST runtime.restart` → {@link RuntimeRestartResult}, `GET runtime.changelog` →
   * release notes). Same-origin or CLI only; `runtime.update`, `runtime.policy` and `runtime.restart` are refused
   * inside an agent's session.
   */
  runtimeStatus: 'runtime.status',
  runtimeCheck: 'runtime.check',
  runtimeUpdate: 'runtime.update',
  runtimePolicy: 'runtime.policy',
  runtimeRestart: 'runtime.restart',
  runtimeChangelog: 'runtime.changelog',
  /**
   * Model sources, the permissions to use them, and usage ({@link SAMPLE_LIBRARY_ROUTES}, bodies in sample.ts):
   * `models.list`, `models.set`, `models.remove`, `models.test`, `models.catalog`, `grants.list`, `grants.answer`,
   * `grants.revoke`, `usage.summary`. The person's: writes are refused from another origin and inside an agent's session, and no read
   * answers a key.
   */
  ...SAMPLE_LIBRARY_ROUTES,
  /**
   * Media sources (speech, transcription, image generation; {@link MEDIA_LIBRARY_ROUTES}, bodies in media.ts):
   * `media.list`, `media.set`, `media.remove`, `media.test`, `media.describe`, `media.install`. The person's: every
   * route but the list is refused from another origin and inside an agent's session, and none answers a key.
   */
  ...MEDIA_LIBRARY_ROUTES,
} as const;

/** `POST /api/open-artifacts.runtime.policy` body. */
export interface RuntimePolicyRequest {
  policy: RuntimeUpdatePolicy | 'default';
}

/** `POST /api/open-artifacts.runtime.restart` answer: whether the daemon is switching to a pending newer runtime. */
export interface RuntimeRestartResult {
  restarting: boolean;
  to: string | null;
}

/** `GET`/`POST /api/open-artifacts.desktop.settings`. */
export interface DesktopSettings {
  /**
   * When an agent opens an artifact and its app cannot show it, the page goes to the Open Artifacts Desktop app instead
   * of this computer's browser (the app's adapter when it is connected, else the app started with the artifact's
   * `open-artifacts://` link; the browser when neither works). Off by default. Hosts that show pages themselves are
   * not affected.
   */
  openInDesktop: boolean;
}

/** `GET /api/open-artifacts.embed`. */
export interface EmbedResponse {
  /** Every origin and pattern pages are served from (`EmbedOriginsResult.origins`). */
  origins: string[];
  entries: Array<{ origin?: string; pattern?: string; kind: 'daemon' | 'frame' | 'server' | 'url'; type?: string; remote: boolean }>;
  /** The origins connected adapters said they embed the Shell from; empty when none said. */
  hosts: string[];
}

/**
 * What the daemon injects into the Shell page (`/a/<id>`) as its boot
 * object. The Shell reads it from `window.__OPEN_ARTIFACTS_BOOT__`.
 */
export interface ShellBoot {
  /** The same Shell served by a type server for CLI and LAN visits, without the daemon library. */
  typeServer?: { role: 'owner' | 'editor' | 'commenter' | 'viewer'; invite?: string; sharePath?: string };
  id: string;
  url: string;
  title: string;
  type: string;
  typeTitle: string;
  root: string;
  /** The artifact page's address (absolute), once opened. */
  page: string | null;
  /** The page without the Shell. */
  pageUrl: string | null;
  pageKind: ResolvedEntry['kind'] | null;
  /**
   * The page is still being opened (its type server may be starting): `page`, `pageUrl`, `pageKind` and `problem`
   * are not known yet. The Shell draws itself at once and asks {@link LIBRARY_ROUTES.boot} for the finished boot.
   */
  pending?: boolean;
  /** Why the page could not be opened. */
  problem: string | null;
  /** Made but nothing written yet (none of the type's `detect` files exist). */
  empty: boolean;
  /**
   * For an empty artifact: the prompt that hands it to an agent. For one with a {@link startRequest} waiting (empty or
   * not): the prompt that has an agent adopt it, which hands it that request.
   */
  prompt: string | null;
  /**
   * The first request the person made on the type's start form (`artifacts.create`'s `start`), while it waits for a
   * session to take the artifact (no session owns it yet): the page shows it, with how to hand it to an agent. Absent:
   * none waits (a daemon older than this field, too).
   */
  startRequest?: string;
  owner: { harness: string; key: string | null } | null;
  /** What the Shell calls the agent, e.g. `Agent`. */
  agentName: string;
  /** This computer's account name, shown as the owner in the Share panel. */
  userName: string;
  /** Daemon version. */
  version: string;
  /** Set when a cloud host serves the Shell: who is looking and how to sign in or out. `root` is `''` there. */
  cloud?: ShellCloud;
  /** As {@link ArtifactView.read_only}: the page is opened view-only, and the Shell says how to update. */
  read_only?: boolean;
  type_release?: string | null;
  type_version?: string | null;
  /**
   * The `sandbox` of the Shell's frame, for the page of a restricted static type (installed, or in a project not
   * trusted yet): no popups, no top navigation. Absent: no sandbox.
   */
  sandbox?: string;
  /**
   * The page declares connectors (`capabilities.mcp`) or the artifact has a connector permission: the Shell names its
   * models panel "AI models and connectors". Absent: neither (or a daemon older than this field).
   */
  connectors?: boolean;
  /**
   * The computer that serves this Shell, said to the owner's Shell so it can tell a browser on another device: a file
   * the page's server saves lands in that computer's Downloads folder, out of the person's reach there, so the Shell
   * saves it in the browser instead ({@link ShellComputer}). Absent: a server older than this field, a guest's Shell,
   * or a cloud host (which always saves in the browser).
   */
  computer?: ShellComputer;
  /**
   * The daemon can share artifacts to the web for anyone with the link (`share.ts`, `WEB_SHARE_ROUTES`): its Share panel
   * offers it. Whether sharing is turned on and who is signed in are `webshare.account`'s. Absent: a host or a daemon
   * older than this field, which cannot.
   */
  webShare?: boolean;
  /**
   * The Shell shows a read-only snapshot of the artifact to anyone with a link ({@link ShellSnapshot}): its bar has
   * no artifact menu, Share, History, comments, Ask, peers, save state, account or Close, only the home link, the
   * title (which opens a menu: when the snapshot was updated, then the embedding page's rows), the read-only mark, and
   * the embedding page's own main action (`setSnapshotActions` in the Shell's `snapshot.ts`). Set only by a page that mounts the Shell itself with a
   * capability broker that answers from the snapshot; the Shell then reads the boot as a viewer's with no daemon behind
   * it (`typeServer: { role: 'viewer' }`, whatever `typeServer` says) and leaves out the Ask pane. Absent: the bar as
   * the role and the host give it.
   */
  snapshot?: ShellSnapshot;
}

/** {@link ShellBoot.snapshot}: the static part of a snapshot view's bar. Every string is the embedding page's, already translated. */
export interface ShellSnapshot {
  /**
   * The home link at the bar's left, an icon: a link (same tab) with the embedding page's small image, or a house
   * when `logoUrl` is absent. `href` and `logoUrl`: an `https:`/`http:` URL or a path on this origin (anything else is
   * dropped). `label` is the link's accessible name and its tooltip (no text shows beside the icon). Absent: no link.
   */
  brand?: { label: string; href: string; logoUrl?: string };
  /**
   * When the snapshot was last updated (ISO 8601): "Updated 27 minutes ago" as the first line of the title's menu, the
   * full date and time on hover. Absent: not said.
   */
  updatedAt?: string;
}

/** {@link ShellBoot.computer}: what the Shell needs to know of the computer its server runs on. */
export interface ShellComputer {
  /** Its operating system, as Node names it (`darwin`, `win32`, `linux`, ...). */
  platform: string;
  /** False where it has no screen a browser could be on ({@link hasScreen}): whoever looks at a page is elsewhere. */
  screen: boolean;
  /**
   * `$OPEN_ARTIFACTS_DOWNLOADS`, when it says where exports go whatever the Shell can tell: `browser` (each is the
   * browser's own download) or `folder` (this computer's Downloads folder).
   */
  downloads?: 'browser' | 'folder';
}

/** The variable that says where exports go ({@link ShellComputer.downloads}): `browser` or `folder`. */
export const DOWNLOADS_ENV = 'OPEN_ARTIFACTS_DOWNLOADS';

/**
 * Whether a computer has a screen a browser could be on: always on macOS and Windows; elsewhere only with a display
 * (`DISPLAY` or `WAYLAND_DISPLAY`), which a server reached over SSH or a container does not have.
 */
export function hasScreen(platform: string, env: Record<string, string | undefined>): boolean {
  return platform === 'darwin' || platform === 'win32' || !!env.DISPLAY || !!env.WAYLAND_DISPLAY;
}

/** {@link ShellBoot.computer} of a process on `platform` with the environment `env`. */
export function shellComputer(platform: string, env: Record<string, string | undefined>): ShellComputer {
  const asked = (env[DOWNLOADS_ENV] ?? '').trim().toLowerCase();
  return { platform, screen: hasScreen(platform, env), ...(asked === 'browser' || asked === 'folder' ? { downloads: asked } : {}) };
}

/** {@link ShellBoot.cloud}: the Shell as a cloud host serves it. */
export interface ShellCloud {
  /** The signed-in person; null for a link guest or an anonymous visitor. */
  user: { id: string; name: string; email?: string; avatar?: string } | null;
  /** The viewer's role on this artifact. */
  role: ArtifactRole;
  /** The host's app origin (Shell, home, sign-in, Library API). */
  appOrigin: string;
  /** Where to sign in, coming back to this artifact. */
  signInUrl: string;
  /** Where to sign out. */
  signOutUrl: string;
  /** The artifact's sharing settings, so the Shell can gate Ask and export before the share view loads. */
  settings?: ShareCloudView['settings'];
  /** The owner's agent, for the Ask pane (later changes come as `artifacts/changed` and the artifact's `agent`). */
  agent?: CloudAgentView;
  /** What the host's plugins add to its pages (links, the site's brand); absent when they add nothing. */
  site?: CloudSiteUi;
  /**
   * The site's name in its pages' titles: its plugins' brand name, else `OA_SITE_NAME` (one line, at most 80
   * characters). Only titles use it (the home page's and a type page's, and an untitled artifact's tab); the top bar
   * shows the brand alone. Absent: the pages keep their own titles.
   */
  siteName?: string;
  /**
   * The site also takes `open-artifacts.events` as a WebSocket (each message an event as JSON, `ping` answered `pong`;
   * see `link.ts`). Absent: only the stream.
   */
  eventSocket?: true;
  /**
   * How a page's `sample` (and an editor's) is answered on this site: with the viewer's own API key, which this Shell
   * keeps in the browser and sends only to the endpoint the viewer entered. Absent: `sample` is not available here
   * (`OA_SAMPLE=off`, or a host that predates it).
   */
  sample?: SiteSampleConfig;
  /**
   * How a page's and an editor's `media` is made on this site: with the viewer's own keys (kept in this browser, the
   * vendor called from it), and by the site's own source for the kinds it makes. Absent: media is not made here.
   */
  media?: SiteMediaConfig;
  /**
   * The kinds of people the site lets an artifact be shared with by name (`OA_SHARE_PEOPLE`): the Share panel's "Add
   * people" field takes only these, and a member of another kind is shown as having no access. Empty: nobody by name.
   * Absent: every kind (a host that predates it, or one that allows all three).
   */
  people?: SitePeopleKind[];
  /**
   * The portals the site lets frame this artifact's page (`OA_FRAME_ANCESTORS`): the Shell tells the one that does
   * which artifact it shows (`shell_hello`). Only in the boot of that page; absent when the site lists none.
   */
  portals?: string[];
}

/** {@link ShellCloud.sample}: the site's `OA_SAMPLE` and `OA_SAMPLE_ENDPOINTS`. */
export interface SiteSampleConfig {
  /** The viewer brings their own key. */
  mode: 'viewer-key';
  /** The endpoint origins a viewer may enter (`https://api.openai.com`, …); absent: any `https:` origin. */
  endpoints?: string[];
}

/**
 * A host's own additions to its pages, from its plugins (`ui`): plain text and checked addresses only (an `https:`
 * or `http:` URL, or a path on the host), never HTML.
 */
export interface CloudSiteUi {
  /** Links in the account menu (`account-menu`) or on the home page (`home`). */
  links?: Array<{ label: string; href: string; where: 'account-menu' | 'home' }>;
  /** The site's name and logo, shown in the top bar, the home page's header and the sign-in page. */
  brand?: { name?: string; logoUrl?: string };
}

/**
 * What a cloud host inlines into the home page (`window.__OPEN_ARTIFACTS_HOME__`); the local daemon leaves it `null`.
 * The cloud part is {@link ShellCloud} without an artifact's role or settings.
 */
export interface HomeBoot {
  cloud?: Omit<ShellCloud, 'role' | 'settings' | 'agent'> & {
    /** Days an artifact stays in the trash before the host deletes it for good (`OA_TRASH_DAYS`; 0: until purged). */
    trashDays?: number;
    /** What the host accepts: `importBytes`, the largest archive (zip) an upload may be. */
    limits?: { importBytes: number };
    /** The site keeps published types and serves the catalog API. */
    siteTypes?: boolean;
    /** The built-in editors shown to a site admin in Settings on a one-domain site. */
    builtinTypes?: Pick<TypeView, 'id' | 'title'>[];
    /** Show site administration in Settings. Each request checks the current role again. */
    siteAdmin?: boolean;
  };
  /**
   * The page is a type's page (`/t/<id>`), not the home page: the type as the asker may see it. Every string in it but
   * the addresses is its publisher's, shown as text.
   */
  typePage?: SiteTypeDetail;
  /**
   * The page is a library folder's page on a site (`/f/<id>`): the home page opened in that folder. Only its id: the
   * page reads the folder (`GET folders`) as on the home page; the asker has a role on it.
   */
  folderPage?: { id: string };
}

/** `~/.agents/open-artifacts/daemon.json`: how clients find the running daemon. */
export interface DaemonState {
  /** Base URL, e.g. `http://127.0.0.1:4800`. */
  url: string;
  port: number;
  pid: number;
  /** Bearer token of the Library and Harness APIs. */
  token: string;
  version: string;
  startedAt: string;
}

/** `GET /__open-artifacts/health` on the daemon. */
export interface DaemonHealth {
  openArtifacts: 1;
  version: string;
  /**
   * How the daemon runs its Node.js type servers: child processes, or worker threads in its own process (a daemon that
   * runs inside an Electron process, such as a utility process). `reason`: `env` (`OPEN_ARTIFACTS_NODE_CHILDREN`), `node`
   * (plain Node.js) or `electron` (how Electron runs the daemon). Since 0.14.1: an older daemon leaves it out.
   */
  nodeChildren?: { mode: 'process' | 'threads'; reason: 'env' | 'node' | 'electron'; detail: string };
}
