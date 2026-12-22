/**
 * The Link API: how a local daemon keeps artifacts in step with a cloud host
 * (`/api/open-artifacts.link.*` on the host's app origin).
 *
 * Signing in (a device flow, as in RFC 8628):
 *
 * 1. The daemon posts {@link LinkDeviceRequest} to `link.device` and shows the
 *    person {@link LinkDeviceStart}'s `verification_uri_complete`.
 * 2. It polls `link.token` with the `device_code` every `interval` seconds; the
 *    host answers {@link LinkTokenError} (`authorization_pending`, `slow_down`)
 *    until the person approves, then {@link LinkToken}.
 * 3. Every other route carries `Authorization: Bearer <access_token>`; before
 *    it runs out the daemon trades the `refresh_token` at `link.token` again.
 *
 * Sync is manifest based: the daemon keeps the etag of every file at its last
 * sync (`ArtifactRecord.remote.base`), reads `link.manifest`, and pushes with
 * `link.files` (`if_match` = the base etag). A refused push (`conflict`) means a
 * person changed the file on the host. `link.events` is a server-sent-event
 * stream: each event's `id:` is {@link LinkEvent}'s `id` and its `data:` the
 * event as JSON; the daemon acknowledges what it handled with `link.ack`, and
 * the host sends unacknowledged events again after `?after=`.
 *
 * In this version Link reaches only the artifacts the signed-in person owns.
 *
 * As the host answers (settled with the first host implementation):
 *
 * - Every route but `device` and `token` takes the Bearer token only (a session cookie does not count). A missing,
 *   expired, revoked or unknown token is 401 with `WWW-Authenticate`; a token without the `link` scope is 403
 *   `not_granted`. Another person's artifact, a trashed one and an unknown id are all 404 `not_found`.
 * - `link.events` sends the unacknowledged events with an id above `?after=` (or the `Last-Event-ID` header when
 *   `after` is left out), then each new one live. Without `after` every unacknowledged event is sent again: that is
 *   the redelivery. Every open stream of the person gets every event (two computers each hear it), and the person's
 *   agent counts as online while at least one stream is open. Frames are `id: <n>` + `data: <json>`; comment lines
 *   (`: hello`, `: ping` about every 25 s) keep the stream open and carry nothing.
 * - On a host whose `hello` says `features.eventSocket`, `link.events` also takes a WebSocket handshake (the same
 *   address, `?after=` and `Authorization` header): every text message is then one event as JSON. The daemon sends
 *   {@link EVENT_SOCKET_PING} every {@link EVENT_SOCKET_PING_MS} and hears {@link EVENT_SOCKET_PONG}; a host may count
 *   a socket it has not heard for three of those as gone. Closed with {@link EVENT_SOCKET_REVOKED}, the token no
 *   longer has the person's events. Such a host can let go of its memory between events, which a stream never allows;
 *   the stream stays for daemons that do not know the socket and networks that do not pass one.
 * - Changes the Link made itself (`link.files` pushes, `link.import`, `link.unpublish`, `db` writes through
 *   `link.call`) are not sent back on `link.events`. So a daemon that forwards a write with `link.call` syncs once
 *   the call is answered, to bring the result home (it is the agent's own change, not a person's edit).
 *
 * Settled when the two halves first met (the integration step):
 *
 * - Which paths a sync carries: {@link linkSynced}. `link.manifest` lists every archive path, but `.artifact.json` (each
 *   folder's own marker, rewritten on import) and `history/` (each server's own version history, written by whichever
 *   server watched the change) never travel: a daemon neither pushes nor pulls them, and `link.files` refuses them.
 * - A `link.files` POST is checked as a whole first: one refused path fails the request with 400 `invalid_argument`
 *   and nothing is written, so a daemon only sends paths {@link linkSynced} allows (and never `doc/` or `sheet/`).
 * - A person's edit is what a `files` event names. Files a sync pulls without such an event (`comments.json` after a
 *   reply, a `db` document after the agent's own `link.call` write) are not counted as a person's edit.
 * - `wake` events carry `requests` the way a page's wake does: a comment a person sends to the agent from a page is a
 *   request whose `selection` holds the thread (the daemon writes the usual request text from it).
 * - What a `link.call` action writes on the host is not sent back as a `files` event (it is the Link's own change), so
 *   a daemon syncs right after a write action to bring it home. A `files` event whose `author` starts with `agent` is
 *   the agent's own change too; any other author is a person.
 * - A `link.files` POST answers the artifact's new `title` when the writes changed the file its type reads the title
 *   from; the daemon takes it over the manifest it read before pushing.
 * - Every Link route takes a body up to `hello.limits.maxBodyBytes` (the host's general body cap does not apply).
 *
 * Live data of a published Data dashboard (added with the snapshot; additive):
 *
 * - Connectors run only on the owner's computer, so a hosted page cannot call one. The owner's linked daemon runs the
 *   dashboard's live queries there and keeps their answers as saved rows (`db/data/live.json` and
 *   `db/data/live/answers/<dataset>.json`), which reach the host the way every other working-copy file does
 *   (`link.files`). Pages on the host replay them: "Data as of <time>, from <owner>'s computer".
 * - The daemon refreshes a published dashboard when it is published, when someone asks ({@link LinkDataRefreshEvent}),
 *   and on a timer while it is linked (`settings.cloud.dataRefresh`, minutes; `0` never). It never refreshes an
 *   unpublished artifact, nor one whose owner has not confirmed that its data is published with it
 *   (`ArtifactRecord.dataPublish`). A failed refresh keeps the last answers and records why in `data/live`.
 * - A page asks for a refresh with `POST _api/data/refresh` on its type server (the owner always; an editor only when
 *   the owner lets editors ask the agent, `editorsCanAskAgent`; never a commenter or viewer). The host does not call a
 *   connector: it adds a `data-refresh` event to the owner's outbox, like a wake, and the daemon honours it once when it
 *   is next online. The event goes through the same outbox on every host.
 *
 * Sharing from the computer (additive; `hello.features.share`):
 *
 * - `link.share` reads and changes the sharing of one of the person's own artifacts, the same view and the same change
 *   the site's own Share panel sends (`ShareView`, `ShareRequest`), so the local Share panel manages a published
 *   artifact without opening the site. It goes through the site's own checks, limits, plugin guards and audit log; the
 *   audit entry and the plugins name the person's linked computer as who made the change.
 * - It needs the {@link LINK_SHARE_SCOPE} scope, which the approval page tells the person about. A token approved
 *   before the site offered it does not have it (refreshing does not add it) and is answered 403 `scope_missing`; it
 *   keeps working for everything else. `hello.scopes` lists the token's scopes, so a client knows before it asks.
 * - The site's MCP tools (their tokens are never Link tokens) still cannot change sharing.
 *
 * Library folders shared from the computer (additive; `hello.features.folders`, routes {@link LINK_FOLDER_ROUTES}):
 *
 * - `link.folders` makes or brings up to date, whole, a folder of the person's own tree on the site that stands for a
 *   folder of the computer's library ({@link LinkFolderPut}): its subfolders, name, description, home page, and where
 *   the person's artifacts in it are. The site knows it by its owner and the computer's folder id (`key`), so sending
 *   it again never makes a second one. It changes only what it made: artifacts and subfolders others put in the folder
 *   there are left as they are.
 * - Who may open it is the site's: `link.folder.share` reads and changes the folder's sharing as `link.share` does an
 *   artifact's (`FolderShareView`, `FolderShareRequest`), and `link.folders.stop` makes it its owner's alone again and
 *   ends the correspondence; the folder and its artifacts stay in the person's library there.
 * - Every one of them needs the {@link LINK_SHARE_SCOPE} scope: putting an artifact into a shared folder changes who may
 *   open it.
 */

import { archiveIncludes } from './archive-paths.ts';
import { ARTIFACT_ID } from './refs.ts';
import type { SiteAccountCaps } from './sites.ts';
import type { FolderGeneralAccess } from './folders.ts';
import type { ArtifactRole, ShareRole } from './type-server.ts';
import type { ArtifactRequest, RequestState, WakeRequestItem, WakeThread } from './wake.ts';

/** What every Link route's path starts with. */
export const LINK_API_PREFIX = '/api/open-artifacts.link.';

/** What the client of an event socket (`link.events`, or the Library's events on a site) sends to keep it open. */
export const EVENT_SOCKET_PING = 'ping';
/** The host's answer to {@link EVENT_SOCKET_PING}. */
export const EVENT_SOCKET_PONG = 'pong';
/** How often the client sends it, ms. */
export const EVENT_SOCKET_PING_MS = 25_000;
/** The close code of an event socket whose token was revoked, or whose person may no longer sign in. */
export const EVENT_SOCKET_REVOKED = 4401;

/** Link API route names, after {@link LINK_API_PREFIX}. */
export const LINK_ROUTES = {
  /** `POST` {@link LinkDeviceRequest} → {@link LinkDeviceStart}. No bearer. */
  device: 'device',
  /** `POST` {@link LinkTokenRequest} → {@link LinkToken}, or 400 with {@link LinkTokenError}. No bearer. */
  token: 'token',
  /** `GET` → {@link LinkHello}. */
  hello: 'hello',
  /**
   * `POST` {@link LinkCapabilitiesRequest} → `{}`: a page artifact's declared runtime capabilities (its
   * `.artifact.json` `capabilities`, which no file push carries), set on the host. Only on a host whose `hello` says
   * `features.pages`; other artifacts are refused with 400 `invalid_argument`.
   */
  capabilities: 'capabilities',
  /**
   * `GET` → {@link LinkArtifactsResult}: the person's own artifacts, without their files (one catalog read however
   * many there are). `GET ?files=1` adds each one's `files` (a manifest per artifact: slow for a long list; prefer
   * `manifest` for the one you need). `?sharing=1` asks for each one's effective sharing in the same catalog
   * read when the site supports it and the token carries the `share` scope.
   */
  artifacts: 'artifacts',
  /**
   * `POST` a zip (`application/zip`) with query `id`, `type`, `title` → 201 {@link LinkArtifact}. `id` must be a valid
   * artifact id not in use on the host (else 409 `conflict`). The type is read from the archive (`type` is not
   * trusted over it). A title in the files normally wins. `manualTitle=1` keeps an explicit library name for a
   * page or custom type without changing its source. `useDefaultFolder=1` requests the owner's saved destination for
   * a first individual publish with the `share` scope. Omit for a folder publish, which supplies its own tree.
   */
  import: 'import',
  /** `GET ?id=` → the artifact's folder as a zip. */
  export: 'export',
  /** `GET ?id=` → {@link LinkManifest}. */
  manifest: 'manifest',
  /** `POST` {@link LinkRenameRequest} → {@link LinkRenameResult}. Only the linked owner may rename. */
  rename: 'rename',
  /**
   * `GET ?id=&path=` → the file's bytes with an `ETag` header (the {@link LinkFile} etag in double quotes, as HTTP
   * writes it); `POST` {@link LinkFilesRequest} → {@link LinkFilesResult}.
   */
  files: 'files',
  /** `GET ?after=<event id>` → a server-sent-event stream of {@link LinkEvent}. */
  events: 'events',
  /** `POST` {@link LinkAckRequest} → `{}`. */
  ack: 'ack',
  /**
   * `POST` {@link LinkRequestsReport} → `{}`: where requests and comment threads the host sent in `wake` events stand
   * on the owner's computer (taken by a session, done, put back…), for the pages on the host to show. Only on a host
   * whose `hello` says `features.requests`. Entries the host did not send, or of artifacts that are not the person's,
   * are left alone.
   */
  requests: 'requests',
  /**
   * `POST` {@link LinkCallRequest} → the action's result. Actions that need the host's own disk or Chrome (`upload`,
   * `snapshot`, `share`, Docs `duplicate` and `import`) are refused with 400 `unsupported`: run them on the working
   * copy. Any other name goes to the type server, which answers an unknown one itself.
   */
  call: 'call',
  /** `POST` {@link LinkUnpublishRequest} → `{}`. */
  unpublish: 'unpublish',
  /**
   * `POST` a type package (`<id>-<version>.zip`, `application/zip`) with query `visibility` (`private`, `site` or
   * `link`; a new type defaults to `private`, a new version keeps the type's) → {@link LinkTypeImportResult}. Only on
   * a host whose `hello` says `features.types`; who may publish is the site's `OA_TYPES_PUBLISH`
   * ({@link LinkHello.typesPublish}). The package is checked as `types install` checks one before anything is kept.
   */
  typesImport: 'types.import',
  /** `GET` → {@link LinkTypesResult}: the site's types this person may see, and their own (unpublished ones too). */
  typesList: 'types.list',
  /** `GET ?id=` → the current version's package (`application/zip`) of a type this person may see. */
  typesArchive: 'types.archive',
  /**
   * `POST` {@link LinkTypeUnpublishRequest} → {@link LinkTypeUnpublishResult}: by its publisher or a site admin. A type
   * artifacts still use is only delisted (they keep opening); one nothing uses is removed.
   */
  typesUnpublish: 'types.unpublish',
  /**
   * The sharing of one of the person's own artifacts, as the site's own Share panel reads and changes it:
   * `GET ?id=` → the `ShareView` (`cloud`, `links`, `guests`); `POST` a `ShareRequest` (`id`, `access`, `members`,
   * `links`, `reset`, `guests`, `settings`) → the new `ShareView`. Only on a host whose `hello` says `features.share`,
   * and only with a token that has the {@link LINK_SHARE_SCOPE} scope (`hello.scopes`): without it, 403
   * `scope_missing` (the computer was connected before the site offered this; connecting it again asks for it). An
   * artifact the person does not own (one merely shared with them included) is 404 `not_found`. A change is checked
   * whole before any of it applies, with the site's own limits (`OA_LINK_MAX_ROLE`: a link above it is 403
   * `not_granted`; `OA_PUBLIC_ACCESS`: `public` is 403 `not_granted` where it is off) and its plugins' `share.change`
   * guard (403 `not_granted` with the plugin's sentence); `lan: true` is 400 `unsupported`.
   */
  share: 'share',
} as const;

/**
 * The Link routes for library folders shared from the computer, after {@link LINK_API_PREFIX}: only on a host whose
 * `hello` says `features.folders`, and only with a token that has the {@link LINK_SHARE_SCOPE} scope (403
 * `scope_missing` without it). A folder that is not the person's own is 404 `not_found`.
 */
export const LINK_FOLDER_ROUTES = {
  /**
   * `POST` {@link LinkFolderPut} → {@link LinkFolderPutResult}: the folder made, or brought up to date whole. Only the
   * person's own artifacts can be its items (another's, one merely shared with them included, is 404 `not_found`). A
   * subfolder sent before and not now goes as the site deletes a folder: what it holds moves up a level.
   */
  folders: 'folders',
  /** `POST` {@link LinkFolderStopRequest} → `{}`: no members, no links, and no longer the computer's folder. */
  foldersStop: 'folders.stop',
  /**
   * A folder's sharing, as {@link LINK_ROUTES.share} is an artifact's: `GET ?id=` → `FolderShareView`; `POST` a
   * `FolderShareRequest` (`id` the folder's on the site) → the new `FolderShareView`. The site's plugins' guards are asked.
   */
  folderShare: 'folder.share',
} as const;

/** One subfolder of a {@link LinkFolderPut}: its key (the computer's folder id), its name, and its parent's key. */
export interface LinkFolderPutSub {
  key: string;
  name: string;
  /** `null`: directly in the folder being put. */
  parent: string | null;
}

/** `POST link.folders`: a folder of the person's tree on the site, made or brought up to date whole. */
export interface LinkFolderPut {
  /** The computer's folder id; the site knows the folder by its owner and this. */
  key: string;
  name: string;
  /** Plain text; absent or empty: none. */
  description?: string;
  /** An artifact id on the site, one of `items` directly in the folder; `null` or absent: the generated listing. */
  home?: string | null;
  /** Its subfolders, at any depth: the whole list. */
  folders: LinkFolderPutSub[];
  /** The person's artifacts on the site in it: each one's id there, and the key of its subfolder (`null`: the folder). */
  items: Array<{ artifact: string; folder: string | null }>;
  /**
   * Artifact ids on the site that the computer filed here in an earlier call and that are in the folder no longer:
   * each one that is still the person's own and still in this folder's tree goes to the top level of their library
   * (so it loses what the folder gave). One that is somewhere else by now, or is not theirs, is left alone.
   */
  remove?: string[];
  /** Used only when the folder is made: its general access, and for `link` the role its link gives. Absent: `restricted`. */
  access?: { general: FolderGeneralAccess; role: ShareRole };
}

/** `POST link.folders`'s answer. */
export interface LinkFolderPutResult {
  /** The folder on the site: its id and its page (`<app origin>/f/<id>`). */
  folder: { id: string; url: string };
  /** Each subfolder's key → its folder id on the site. */
  folders: Record<string, string>;
  /** Whether this call made it. */
  created: boolean;
}

/** `POST link.folders.stop`: the folder put with this `key`. */
export interface LinkFolderStopRequest {
  key: string;
}

/**
 * The scope a Link token carries to read and change the sharing of the person's artifacts ({@link LINK_ROUTES.share}).
 * A device approval grants it beside `link`; a token approved before a site offered it does not have it, and a
 * refresh keeps a token's scopes as they were.
 */
export const LINK_SHARE_SCOPE = 'share';

/** Who may publish types to a site (`OA_TYPES_PUBLISH`): nobody, site admins, or any signed-in member. */
export type TypesPublishPolicy = 'off' | 'admins' | 'members';
export const TYPES_PUBLISH_POLICIES: readonly TypesPublishPolicy[] = Object.freeze(['off', 'admins', 'members']);

/**
 * Who a site-published type is shown to (D2c lists it; opening an artifact of it never depends on this): `private`,
 * its publisher (and site admins); `site`, every member; `link`, anyone who has its address.
 */
export type SiteTypeVisibility = 'private' | 'site' | 'link';
export const SITE_TYPE_VISIBILITIES: readonly SiteTypeVisibility[] = Object.freeze(['private', 'site', 'link']);

/** A type in a site's catalog, as the Link lists it. */
export interface LinkSiteType {
  id: string;
  uid: string;
  name: string;
  version: string;
  description: string;
  visibility: SiteTypeVisibility;
  /** The user who published it (first version), and whether that is the token's user. */
  publisher: { id: string; name: string | null };
  mine: boolean;
  /** Delisted: not listed or creatable, its artifacts still open. */
  unpublished: boolean;
  sha256: string;
  bytes: number;
  /** The capabilities its declaration names, and the https origins its pages may reach. */
  capabilities: string[];
  network: string[];
  createdAt: string;
  updatedAt: string;
}

/**
 * On a type package's download (`link.types.archive`, the app origin's `types.package`): the publisher's account name,
 * percent-encoded, which `types install` names in the consent it shows. Their own words: shown as text, never trusted.
 */
export const TYPE_PUBLISHER_HEADER = 'x-open-artifacts-type-publisher';

/** `GET link.types.list`. */
export interface LinkTypesResult {
  types: LinkSiteType[];
}

/**
 * The site's own type routes on its app origin (`/api/open-artifacts.<route>`, a signed-in browser, never a Bearer
 * token; writes from the app origin only), beside the type page {@link siteTypePagePath}:
 *
 * - `types` (`GET`) → {@link SiteTypesResult}: the types the person may list (`site` ones and their own; a site admin
 *   every one), each as the Link lists it.
 * - `type` (`GET ?id=`) → {@link SiteTypeDetail}: one type the asker may download (listed, or `link`), with its
 *   SKILL.md. An anonymous visitor gets a `link` type only where the site allows public access (`OA_PUBLIC_ACCESS`).
 * - `types.package` (`GET ?id=`) → the current version's package (`application/zip`, an attachment), by the same rule.
 * - `types.update` (`POST {id, visibility}`) and `types.unpublish` (`POST {id}`): its publisher or a site admin.
 *
 * A type the asker may not see is answered as an unknown id: 404 to a signed-in person, 401 to anyone else.
 */
export const SITE_TYPE_ROUTES = {
  list: 'types',
  detail: 'type',
  package: 'types.package',
  update: 'types.update',
  unpublish: 'types.unpublish',
} as const;

/** The path of a type's page on a site: `/t/<id>`. */
export const siteTypePagePath = (id: string): string => `/t/${encodeURIComponent(id)}`;

/** A site type page's address (`https://<site>/t/<id>`, an optional trailing slash): its origin and the type id, or null. */
export function siteTypePageOf(address: string): { origin: string; id: string } | null {
  let url: URL;
  try {
    url = new URL(address);
  } catch {
    return null;
  }
  if ((url.protocol !== 'https:' && url.protocol !== 'http:') || url.username || url.password || url.search || url.hash) return null;
  const match = /^\/t\/([A-Za-z0-9][A-Za-z0-9._-]{0,63})\/?$/.exec(url.pathname);
  // A package's own address (`…/t/trip-planner-1.2.0.oatype`) is a file to fetch, not a type page.
  if (!match || /\.(oatype|zip)$/i.test(match[1]!)) return null;
  return { origin: url.origin, id: match[1]! };
}

/** `GET types` on a site's app origin. */
export interface SiteTypesResult {
  types: LinkSiteType[];
  /** The names and descriptions are their publishers' words. */
  notice: string;
  /** Whether this person may publish types here (`OA_TYPES_PUBLISH`), and why not when they may not. */
  publish: { allowed: boolean; refusal: string | null };
}

/** `GET type?id=` on a site's app origin: what the type page shows. */
export interface SiteTypeDetail extends LinkSiteType {
  /** Its SKILL.md as the publisher wrote it (plain text, never rendered), or null when the site cannot read it. */
  skill: string | null;
  /** Whether the asker may change its visibility and unpublish it (its publisher or a site admin). */
  manages: boolean;
  /** Its page (`https://<site>/t/<id>`), its package's address, and the command that installs it on a computer. */
  pageUrl: string;
  packageUrl: string;
  install: string;
  notice: string;
}

/** `POST types.update` on a site's app origin. */
export interface SiteTypeUpdateRequest {
  id: string;
  visibility: SiteTypeVisibility;
}

/** `POST link.types.import`: the type as kept, and what changed (`new`, `version`, or `unchanged`: the same bytes). */
export interface LinkTypeImportResult {
  type: LinkSiteType;
  change: 'new' | 'version' | 'unchanged';
  /** The version it replaced, for `version`. */
  previous?: string;
}

/** `POST link.types.unpublish`. */
export interface LinkTypeUnpublishRequest {
  id: string;
}

/** `POST link.types.unpublish`: `removed` when nothing used it, else delisted with how many artifacts still do. */
export interface LinkTypeUnpublishResult {
  id: string;
  uid: string;
  removed: boolean;
  artifacts: number;
}

/** A Link route name. */
export type LinkRoute = (typeof LINK_ROUTES)[keyof typeof LINK_ROUTES];

/** The person a Link token acts for. */
export interface LinkUser {
  id: string;
  name: string;
  email?: string;
}

/** `POST link.device`: which client asks to be linked (shown to the person who approves). */
export interface LinkDeviceRequest {
  client: { name: string; harness?: string; version?: string };
}

/** `POST link.device` answer. */
export interface LinkDeviceStart {
  /** Secret the daemon polls `link.token` with. */
  device_code: string;
  /** Short code the person checks on the approval page. */
  user_code: string;
  /** The approval page. */
  verification_uri: string;
  /** The approval page with the code filled in. */
  verification_uri_complete: string;
  /** Seconds until the codes run out. */
  expires_in: number;
  /** Seconds to wait between polls. */
  interval: number;
}

/** `POST link.token`: finish the device flow, or trade a refresh token for a new access token. */
export type LinkTokenRequest = { grant_type: 'device_code'; device_code: string } | { grant_type: 'refresh_token'; refresh_token: string };

/** `POST link.token` answer. */
export interface LinkToken {
  access_token: string;
  /** Trades for a new pair at `link.token`; the old refresh token stops working. */
  refresh_token: string;
  /** Seconds the access token lasts. */
  expires_in: number;
  user: LinkUser;
}

/**
 * `POST link.token` refused (HTTP 400): `authorization_pending` (not approved yet, poll again), `slow_down` (poll
 * less often), `expired_token` (the device code, or the refresh token, is no longer good: sign in again),
 * `access_denied` (the person refused).
 *
 * An unknown or already used device code is `expired_token` too. A request that is not a token request at all (no
 * `grant_type`, a missing code) is the flat `invalid_argument` error, not this. Access tokens last an hour; a refresh
 * token lasts 90 days from its last use, and using a spent refresh token again revokes the whole sign-in.
 */
export interface LinkTokenError {
  error: 'authorization_pending' | 'slow_down' | 'expired_token' | 'access_denied';
  error_description?: string;
}

/** `GET link.hello` answer. */
export interface LinkHello {
  openArtifacts: 1;
  /** The host's version. */
  version: string;
  /**
   * The site as it names itself: the same `name` as its discovery document's `site.name` (at most 80 characters, one
   * line), so a connected computer can name a site that gives no discovery document (plain `http` on a private
   * network); where there is one, its name is used. Absent on a host from before this field; a client cuts it to one
   * line of 80 characters and falls back to the site's address.
   */
  site?: { name: string };
  user: LinkUser;
  limits: {
    /** Largest request body the host takes, bytes. */
    maxBodyBytes: number;
    /** Largest single file the host takes, bytes. */
    maxFileBytes: number;
  };
  /**
   * What the host runs besides the built-in types. `pages: 1`: page artifacts (their import, sync and
   * {@link LINK_ROUTES.capabilities}); absent on a host that runs none (an older one, one whose two origins share one
   * site, Cloudflare for now), where a daemon keeps a page local. `types: 1`: a type catalog
   * ({@link LINK_ROUTES.typesImport} and the other `types.*` routes): artifacts of a type published there run on it.
   * `share: 1`: {@link LINK_ROUTES.share} (reading and changing an artifact's sharing); a token needs the
   * {@link LINK_SHARE_SCOPE} scope too ({@link LinkHello.scopes}).
   * `folders: 1`: {@link LINK_FOLDER_ROUTES} (library folders shared from the computer); how the site takes them is its
   * `live.folders` (`SyncCaps.folders`, in its discovery document or {@link capabilities}).
   * `eventSocket: 1`: {@link LINK_ROUTES.events} also takes a WebSocket handshake (see the module comment).
   */
  features?: { pages?: 1; types?: 1; requests?: 1; share?: 1; folders?: 1; eventSocket?: 1 };
  /** With `features.types`: who may publish a type ({@link TypesPublishPolicy}). */
  typesPublish?: TypesPublishPolicy;
  /**
   * What this host says for the signed-in account where it differs from the site's discovery document (a plan
   * without live sharing, with the page to upgrade on): a key that is here replaces the document's, `live: null`
   * meaning this account does not have live sharing. It only informs the Share panel; the host still enforces what the
   * account may do. Absent: the document stands.
   */
  capabilities?: SiteAccountCaps;
  /**
   * The scopes of the token that asked (`link`, and {@link LINK_SHARE_SCOPE} when the person allowed this computer to
   * change sharing). Absent on a host from before this field: read it as `["link"]`. With `features.share` but no
   * `share` scope, the computer was connected before the site offered it: connecting it again asks the person.
   */
  scopes?: string[];
}

/** `POST link.capabilities`: a page artifact's capabilities as its `.artifact.json` declares them. */
export interface LinkCapabilitiesRequest {
  id: string;
  capabilities: Record<string, unknown>;
}

/** One file as the host has it. */
export interface LinkFile {
  /** SHA-256 of the bytes, hex. */
  etag: string;
  size: number;
}

/** An artifact on the host, with its files. */
export interface LinkArtifact {
  id: string;
  /** Its address on the host (`<host>/a/<id>`). */
  url: string;
  type: string;
  title: string;
  /** Path → file, the same paths the host's `link.manifest` lists. */
  files: Record<string, LinkFile>;
}

/** One artifact in {@link LinkArtifactsResult}: a {@link LinkArtifact} whose `files` come only with `?files=1`. */
export type LinkArtifactSummary = Omit<LinkArtifact, 'files'> & {
  files?: Record<string, LinkFile>;
  /** With `?sharing=1`: others can reach it directly or through a folder. Absent means unknown. */
  shared?: boolean;
};

/** `GET link.artifacts` answer. */
export interface LinkArtifactsResult {
  artifacts: LinkArtifactSummary[];
}

/**
 * `GET link.manifest?id=` answer: every file of the artifact, the same paths an export zip holds (no `_agent/`, no
 * dot files but `.artifact.json` and the few the server keeps).
 */
export interface LinkManifest {
  id: string;
  title: string;
  files: Record<string, LinkFile>;
}

/** A rename on the site, where the published artifact is edited. */
export interface LinkRenameRequest {
  id: string;
  title: string;
  /** The name the person saw. A different one on the site means a conflict. */
  expectedTitle?: string;
}

export interface LinkRenameResult {
  title: string;
}

/** One write in {@link LinkFilesRequest}. */
export interface LinkWrite {
  /** Path in the artifact folder, `/`-separated. Paths under `doc/` and `sheet/` are refused: the server writes them. */
  path: string;
  /** The new bytes as base64, or `null` to delete the file. */
  content: string | null;
  /** The etag the file must still have (`null`: it must not exist); omitted, the write goes through whatever is there. */
  if_match?: string | null;
}

/** What became of one {@link LinkWrite}: written (or deleted, `etag: null`), or refused because the file changed. */
export type LinkWriteResult = { path: string; etag: string | null } | { path: string; conflict: true; etag: string | null };

/** `POST link.files`. */
export interface LinkFilesRequest {
  id: string;
  writes: LinkWrite[];
}

/** `POST link.files` answer, in the order of the writes. */
export interface LinkFilesResult {
  results: LinkWriteResult[];
  /** The artifact's title, when the writes changed it. */
  title?: string;
}

/** `POST link.call`: run an artifact action on the host (Docs and Sheet actions, comments, the db, view context). */
export interface LinkCallRequest {
  id: string;
  action: string;
  /** An object (or left out / null for `{}`); anything else is 400 `invalid_argument`. */
  args: unknown;
}

/** One event on `link.events`. */
export type LinkEvent =
  /** People sent comments or requests to the owner's agent. */
  | {
      id: string;
      type: 'wake';
      artifact: string;
      threads?: WakeThread[];
      requests?: Array<Omit<WakeRequestItem, 'id'> & { id?: string }>;
      from?: { name: string; role: ArtifactRole };
      /** The person prepared the requests for later: they wait for a session to come for them, and wake none. */
      stage?: true;
    }
  /** Files changed on the host by a person through a page (`author` is who changed them; never the Link itself). */
  | { id: string; type: 'files'; artifact: string; author: string; paths: string[]; title?: string }
  /**
   * An artifact was renamed, or removed from the host, or (a page artifact) its owner changed its declared runtime
   * capabilities on the host (`capabilities`, the whole `.artifact.json` block).
   */
  | { id: string; type: 'artifact'; artifact: string; title?: string; removed?: boolean; capabilities?: Record<string, unknown> }
  /** Someone asked for the dashboard's live data to be run again on the owner's computer. */
  | LinkDataRefreshEvent;

/**
 * Someone asked from a page on the host for a published dashboard's live data to be refreshed: the owner's daemon runs
 * the queries (`queries`, the dataset ids; all of them when left out) on the owner's computer and pushes the answers.
 * `from` is who asked when it was not the owner (an editor the owner lets ask the agent). Kept in the outbox until a
 * daemon acknowledges it, like a wake, so a request made while no daemon is online waits for one.
 */
export interface LinkDataRefreshEvent {
  id: string;
  type: 'data-refresh';
  artifact: string;
  queries?: string[];
  from?: { name: string; role: ArtifactRole };
}

/** The outbox kind of a {@link LinkDataRefreshEvent} (a host's own row kind, as `wake` is for wakes). */
export const DATA_REFRESH_EVENT = 'data-refresh';

/**
 * The type server's reserved action a daemon calls to take a dashboard's live-data snapshot on this computer (never
 * offered to an agent, which cannot call `open-artifacts.*` names): `{owner, queries?, clear?}` → {@link DataRefreshResult}.
 */
export const DATA_REFRESH_ACTION = 'open-artifacts.data.refresh';

/** {@link DATA_REFRESH_ACTION}'s answer. */
export interface DataRefreshResult {
  /** When the answers were taken (ISO). */
  at: string;
  /** Dataset ids whose answers were refreshed. */
  refreshed: string[];
  /** Dataset ids that failed, with why (their last answers are kept). */
  failed: Array<{ id: string; reason: string }>;
  /** Dataset ids kept on this computer (`"snapshot": false`) or skipped. */
  skipped?: string[];
  /** `clear`: the snapshot was removed. */
  cleared?: boolean;
}

/** `POST link.ack`: the events the daemon has handled (ids that are not the person's are left alone). */
export interface LinkAckRequest {
  ids: string[];
  /**
   * The daemon goes on to say where the requests of these events stand (`link.requests`). Without it the host knows
   * no more of them once they are acknowledged, and stops saying that they wait.
   */
  follows?: boolean;
}

/** Where one request or comment thread of a `wake` event stands on the owner's computer. */
export interface LinkRequestState {
  artifact: string;
  id: string;
  kind: ArtifactRequest['kind'];
  state: RequestState;
}

/** `POST link.requests`. */
export interface LinkRequestsReport {
  states: LinkRequestState[];
}

/** `POST link.unpublish`: take the artifact off the host. */
export interface LinkUnpublishRequest {
  id: string;
}

/**
 * Whether a Link sync carries a path of an artifact folder: an archive path ({@link archiveIncludes}) but
 * `.artifact.json` and `history/` (see the module comment). Paths under `doc/` and `sheet/` are carried one way only,
 * from the host (`serverWrittenPath`).
 */
export function linkSynced(path: string): boolean {
  return archiveIncludes(path) && path !== '.artifact.json' && path !== 'history' && !path.startsWith('history/');
}

/** A content host's DNS label from an artifact id: `art_abc` → `art-abc` (an id has exactly one `_`). */
export function contentHostLabel(id: string): string {
  if (!ARTIFACT_ID.test(id)) throw new TypeError(`Not an artifact id: ${id}`);
  return id.replace('_', '-');
}

/** The artifact id a content host's DNS label names (`art-abc` → `art_abc`), or `null` when it names none. */
export function artifactIdOfLabel(label: string): string | null {
  const lower = label.toLowerCase();
  if (!lower.startsWith('art-')) return null;
  const id = `art_${lower.slice(4)}`;
  return ARTIFACT_ID.test(id) ? id : null;
}
