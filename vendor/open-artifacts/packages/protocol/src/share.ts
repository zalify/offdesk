/**
 * The share service: sharing an artifact to the web, read-only, for anyone with the link (`docs/spec/share-service.md`).
 *
 * The service is one HTTP API (version 1) at its API origin, `share.endpoint` in the settings
 * ({@link DEFAULT_SHARE_ENDPOINT}). The client (the daemon, for the Shell and the CLI) learns every other address from
 * the API's answers and never builds one itself, except the person's own page on the service
 * ({@link webShareAccountUrl}).
 *
 * - A computer signs in with device approval ({@link WebShareDeviceStart}): the person approves it in the browser; the
 *   daemon keeps the token, per endpoint, in a file of its own (mode 0600). The token is never printed, logged or
 *   returned by any of the daemon's routes.
 * - A share is a read-only snapshot of the artifact folder: a manifest ({@link WebShareManifest}) of every file the
 *   content origin will serve, the files the service does not have yet ({@link WebSharePendingContent.missing}), then a
 *   commit that makes it live. An update is a new revision under the same link; only what changed is uploaded.
 * - What travels: the folder as the export archive carries it, minus `history/`, `comments.json` and `_comments/`, with no
 *   `.artifact.json` and no other dot file; uploads in `_blobs/` are listed at the address the page asks for them,
 *   `_blob/<id>`.
 * - A share whose owner allows copies has a copy link (`<share origin>/a/<id>/copy`, {@link parseWebShareCopyLink}):
 *   anyone can make a local artifact from it, read from its `copy.json` ({@link WebShareCopy}), without signing in.
 *
 * This file holds the wire types of the service, the record the daemon keeps per shared artifact
 * ({@link ArtifactWebShare}) and the shapes of the daemon's own routes for it ({@link WEB_SHARE_ROUTES}).
 */

import { LEGACY_SHARE_ENDPOINTS } from './legacy-wire.ts';
import type { ArtifactFlattenedFrom, ArtifactMarker } from './library.ts';
import { isLoopbackHostName } from './network.ts';
import type { SiteAccountCaps } from './sites.ts';
import type { ArtifactTemplateRef } from './template.ts';

/** The share service's API origin when the settings name none. */
export const DEFAULT_SHARE_ENDPOINT = 'https://open-artifacts.ai';

/** The protocol version this client speaks (`GET /api/v1/meta`'s `protocol`). */
export const WEB_SHARE_PROTOCOL = 1;

/** Where the service's API lives under its origin. */
export const WEB_SHARE_API_PREFIX = '/api/v1';

/** Where the person manages every share of theirs (and their computers) on the service's origin. */
export const WEB_SHARE_ACCOUNT_PATH = '/account';

/**
 * The page where every share made at `endpoint` is managed, or `endpoint` as it is when it is not an address. A share
 * made at the official service's address before it moved (`LEGACY_SHARE_ENDPOINTS`) is managed on its new site.
 */
export function webShareAccountUrl(endpoint: string | undefined): string {
  try {
    const origin = new URL(String(endpoint)).origin;
    return `${LEGACY_SHARE_ENDPOINTS.includes(origin) ? DEFAULT_SHARE_ENDPOINT : origin}${WEB_SHARE_ACCOUNT_PATH}`;
  } catch {
    return endpoint ?? '';
  }
}

/** How many files a client uploads at once, at most. */
export const WEB_SHARE_UPLOADS_AT_ONCE = 6;

/** The largest preview picture the service takes (a PNG or a JPEG). */
export const WEB_SHARE_PREVIEW_MAX_BYTES = 1 << 20;

/**
 * The content type of a preview picture by its bytes: a PNG or a JPEG, the two the service takes, else `null` (the
 * service checks that the bytes are what the `content-type` says, so the type is read from them, never assumed).
 */
export function webSharePreviewType(bytes: Uint8Array): 'image/png' | 'image/jpeg' | null {
  if (bytes.length > 8 && bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47 && bytes[4] === 0x0d && bytes[5] === 0x0a && bytes[6] === 0x1a && bytes[7] === 0x0a) {
    return 'image/png';
  }
  if (bytes.length > 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return 'image/jpeg';
  return null;
}

// ---- errors -----------------------------------------------------------------------------------------------------------

/** The service's error codes (stable; a client maps them to its own words). */
export type WebShareErrorCode =
  /** 401: no token, or a revoked one. The client forgets the token: the person signs in again. */
  | 'unauthorized'
  /** 403: signed in, but not this share's owner. */
  | 'forbidden'
  /** 403: the account was suspended. */
  | 'suspended'
  /** 404: no such share, content or path (also said for another person's share). */
  | 'not_found'
  /** 400: a malformed body; `message` names the field. */
  | 'invalid_request'
  /** 422: a manifest entry was refused; `error.path` names it. */
  | 'invalid_manifest'
  /** 422: the artifact's type cannot be shared yet; `error.types` lists the ones that can. */
  | 'unsupported_type'
  /**
   * 409: no deployed viewer can show this runtime (the service lists none, or this runtime changed what a viewer must
   * read since its newest one); `error.viewers` lists them. Try later.
   */
  | 'viewer_too_new'
  /** 413: a share, a file or the file count is over a limit; `error.limit` and `error.value` say which. */
  | 'too_large'
  /** 403: the account's share count or total bytes would go over; `error.limit`, `error.value`. */
  | 'quota_exceeded'
  /** 429: too many requests or new shares today; the `retry-after` header says when, in seconds. */
  | 'rate_limited'
  /** 422: an uploaded file's bytes do not have the sha256 or size the manifest gave. */
  | 'checksum_mismatch'
  /** 409: a commit before every file was there; `error.missing` lists paths. */
  | 'incomplete'
  /** 409: the share is not in a state that allows this (it was revoked). */
  | 'conflict'
  /** 428: device sign-in not approved yet. */
  | 'authorization_pending'
  /** 410: device sign-in code ran out. */
  | 'expired'
  /** 403: the person refused the device sign-in. */
  | 'denied';

/** Every {@link WebShareErrorCode}. */
export const WEB_SHARE_ERROR_CODES: readonly WebShareErrorCode[] = [
  'unauthorized',
  'forbidden',
  'suspended',
  'not_found',
  'invalid_request',
  'invalid_manifest',
  'unsupported_type',
  'viewer_too_new',
  'too_large',
  'quota_exceeded',
  'rate_limited',
  'checksum_mismatch',
  'incomplete',
  'conflict',
  'authorization_pending',
  'expired',
  'denied',
];

/** A failure as the service answers it, with the fields some codes add. */
export interface WebShareErrorBody {
  error: {
    code: WebShareErrorCode | (string & {});
    /** One English sentence for a person. */
    message: string;
    /** `invalid_manifest`: the refused path. */
    path?: string;
    /** `unsupported_type`: the types that can be shared. */
    types?: string[];
    /** `viewer_too_new`: the deployed viewers. */
    viewers?: string[];
    /** `too_large`, `quota_exceeded`: which limit, and the value that went over it. */
    limit?: string;
    value?: number;
    /** `incomplete`: the paths not uploaded yet. */
    missing?: string[];
  };
}

/**
 * What the daemon passes on beside an error's code and message (in `current`, as `OpenArtifactsError` carries it): the
 * fields of {@link WebShareErrorBody} the service sent, and `retry_after` (seconds) for `rate_limited`.
 */
export interface WebShareErrorDetail {
  status?: number;
  path?: string;
  types?: string[];
  viewers?: string[];
  limit?: string;
  value?: number;
  missing?: string[];
  retry_after?: number;
}

// ---- what a client finds out without signing in -----------------------------------------------------------------

/** `GET /api/v1/meta`. */
export interface WebShareMeta {
  protocol: number;
  /** Runtime versions with a deployed viewer, ascending. */
  viewers: string[];
  /** Artifact type ids that can be shared. */
  types: string[];
  limits: { share_bytes: number; file_bytes: number; files: number };
  /** Where share pages live (`<share_origin>/a/<id>`). */
  share_origin: string;
  terms_url: string;
  privacy_url: string;
}

// ---- signing a computer in ------------------------------------------------------------------------------------------

/** `POST /api/v1/device/start`'s body. */
export interface WebShareDeviceRequest {
  client: { name: string; app: 'desktop' | 'cli'; version: string };
}

/** `POST /api/v1/device/start`'s answer. */
export interface WebShareDeviceStart {
  device_code: string;
  user_code: string;
  verification_uri: string;
  verification_uri_complete: string;
  /** Seconds the code is good for. */
  expires_in: number;
  /** Seconds between polls. */
  interval: number;
}

/** A person of the service. */
export interface WebShareUser {
  id: string;
  name: string;
  avatar?: string;
}

/** A signed-in computer. */
export interface WebShareDevice {
  id: string;
  name: string;
}

/** `POST /api/v1/device/token` once approved. */
export interface WebShareDeviceToken {
  token: string;
  user: WebShareUser;
  device: WebShareDevice;
}

/** An account's limits. */
export interface WebShareAccountLimits {
  shares: number;
  total_bytes: number;
  share_bytes: number;
  file_bytes: number;
  files: number;
  new_shares_per_day: number;
  /** Shared folders an account may have at once ({@link WEB_FOLDER_LIMITS}); absent from a service without folders. */
  folders?: number;
}

/** `GET /api/v1/me`. */
export interface WebShareMe {
  user: WebShareUser;
  device: WebShareDevice | null;
  limits: WebShareAccountLimits;
  /** `folders`: the account's shared folders that are live; absent from a service without folders. */
  usage: { shares: number; bytes: number; folders?: number };
  /** What the service says for this account where it differs from its discovery document (`sites.ts`). */
  capabilities?: SiteAccountCaps;
}

// ---- shares -------------------------------------------------------------------------------------------------------

/**
 * Why a share is shared: on its own (`link`, the default), or through the shared folders it is in (`folder`: a change
 * of a folder that leaves it in no live folder of its owner stops it). Every live share has its own page (`/a/<id>`),
 * whichever it is.
 */
export type WebShareVisibility = 'link' | 'folder';

/** Where a share stands. */
export type WebShareStatus = 'pending' | 'live' | 'revoked' | 'removed';

/** One share, as the service answers it. */
export interface WebShare {
  /** 20 characters of `[a-z0-9]`. */
  id: string;
  /** The share page (`<share_origin>/a/<id>`). */
  url: string;
  /** At most 200 characters. */
  title: string;
  /** The artifact type id. */
  type: string;
  status: WebShareStatus;
  allow_copy: boolean;
  /** Why it is shared ({@link WebShareVisibility}). Absent from a service without folders: `link`. */
  visibility?: WebShareVisibility;
  created_at: string;
  /** When the live content last changed. */
  updated_at: string;
  /** The live revision; `null` while pending and after it is revoked or removed. */
  content: WebShareContent | null;
  /** Why an admin removed it (`status: "removed"` only). */
  removed_reason?: string;
  /**
   * The share moved to a live artifact on the same site: its page redirects there (`<live app origin>/a/<id>`).
   * Absent or `null`: it did not (a service without it never says it).
   */
  live_url?: string | null;
}

/** One uploaded revision of a share. */
export interface WebShareContent {
  id: string;
  /** `https://<id>.<share host>`. */
  origin: string;
  /** The viewer version it is shown with. */
  viewer: string;
  files: number;
  bytes: number;
  /**
   * Whether the revision has a preview picture (`PUT …/contents/<id>/preview`, taken for the live revision too).
   * Absent from an older service: not known.
   */
  preview?: boolean;
}

/** One revision: every file the content origin will serve. */
export interface WebShareManifest {
  /** The artifact type id. */
  type: string;
  /** `.artifact.json`'s `release`, as it is on disk. */
  type_release?: string | null;
  /** This client's runtime version: the service picks the viewer from it ({@link webShareViewerFor}). */
  runtime: string;
  files: WebShareManifestFile[];
}

/** One file of a {@link WebShareManifest}. */
export interface WebShareManifestFile {
  /** The URL path under the content origin, no leading slash: `project/deck.json`, `_blob/<32 hex>`. */
  path: string;
  /** The path in the artifact folder, when it differs from `path` (`_blobs/<32 hex>`). */
  source?: string;
  size: number;
  /** Lowercase hex. */
  sha256: string;
  /** When the extension of `path` does not say it (an upload, `_blob/<id>`). */
  content_type?: string;
}

/** `POST /api/v1/shares`'s body. */
export interface WebShareCreateRequest {
  title: string;
  /** Default true. */
  allow_copy?: boolean;
  /** Absent: `link`, shared on its own. `folder`: shared through the caller's shared folders ({@link WebShareVisibility}). */
  visibility?: WebShareVisibility;
  manifest: WebShareManifest;
}

/** `POST /api/v1/shares/<id>/contents`'s body. */
export interface WebShareContentRequest {
  title?: string;
  manifest: WebShareManifest;
}

/** `PATCH /api/v1/shares/<id>`'s body. */
export interface WebSharePatchRequest {
  title?: string;
  allow_copy?: boolean;
  /** `link`: shared on its own (it stays when it leaves its shared folders); `folder`: through them ({@link WebShareVisibility}). */
  visibility?: WebShareVisibility;
  /**
   * The share moved to a live artifact on the same site (the person turned the snapshot into a live artifact): its
   * page redirects to this address, on the site's live origin. `null`: it no longer does (turned back into a
   * snapshot). A service from before this field answers 400 `invalid_request`; the client then leaves the share as it
   * was and says so.
   */
  live_url?: string | null;
}

/** A revision waiting for its files and its commit. */
export interface WebSharePendingContent {
  id: string;
  origin: string;
  viewer: string;
  /** Paths the client must upload. Files the service could copy from the live content (the same sha256) are not here. */
  missing: string[];
  /** Where to `PUT` a file: `${upload_url}/<path, each step percent-encoded>`. */
  upload_url: string;
  /** An uncommitted revision is deleted after this. */
  expires_at: string;
}

/** `POST /api/v1/shares` and `POST /api/v1/shares/<id>/contents` (201). */
export interface WebShareStarted {
  share: WebShare;
  content: WebSharePendingContent;
}

/** The header that carries an upload's sha256. */
export const WEB_SHARE_SHA256_HEADER = 'x-oa-sha256';

// ---- the copy link --------------------------------------------------------------------------------------------------

/**
 * A copy link's failures, as `copy.json` answers them: `not_found` (404: an unknown share, one not live yet, or one
 * whose sharing stopped), `removed` (410: the service took it down) and `copy_not_allowed` (403: its owner turned
 * copying off).
 */
export type WebShareCopyErrorCode = 'not_found' | 'removed' | 'copy_not_allowed';

/**
 * `GET <share origin>/a/<id>/copy.json`: where the copy of a share comes from. No sign-in; the share must be live with
 * `allow_copy` on.
 */
export interface WebShareCopy {
  /** The share's id. */
  share: string;
  /** The share page (`<share origin>/a/<id>`). */
  url: string;
  title: string;
  /** The artifact type id. */
  type: string;
  /** When the live content last changed. */
  updated_at: string;
  /** The live revision's content origin (`https://<content id>.<share host>`): every file is read from it at its `path`. */
  content: string;
  /** The revision's {@link WebShareStoredManifest}: `<content>/_share/manifest.json`. */
  manifest: string;
}

/** `_share/manifest.json` under a content origin: what the service writes beside a revision's files when it goes live. */
export interface WebShareStoredManifest {
  /** The share's id. */
  share: string;
  title: string;
  /** The artifact type id. */
  type: string;
  /** The type's release the artifact was last written with (`.artifact.json`'s `release`). */
  type_release?: string | null;
  /** The viewer version the revision is shown with. */
  viewer: string;
  updated_at: string;
  allow_copy: boolean;
  /** Every file the content origin serves for the revision ({@link WebShareManifestFile}; `source` is `null` when it is `path`). */
  files: Array<Omit<WebShareManifestFile, 'source' | 'content_type'> & { source?: string | null; content_type?: string | null }>;
}

/** Where a copy link points: the service's share origin, the share's id, and the addresses derived from them. */
export interface WebShareCopyLink {
  /** The share origin (`https://openartifacts.net`). */
  origin: string;
  /** 20 characters of `[a-z0-9]`. */
  id: string;
  /** The share page: `<origin>/a/<id>`. */
  pageUrl: string;
  /** The copy link itself: `<origin>/a/<id>/copy`. */
  copyUrl: string;
  /** What the client reads: `<origin>/a/<id>/copy.json`. */
  copyJsonUrl: string;
}

/** A share id: 20 characters of `[a-z0-9]`. */
const SHARE_ID = /^[a-z0-9]{20}$/;

/**
 * Reads a copy link: `https://<host>/a/<id>/copy`, `…/copy.json` or the share page `https://<host>/a/<id>`, with or
 * without a trailing slash, any query or fragment ignored. Any https host (another deployment of the service); plain
 * http only on a loopback host. `null` for anything else (another scheme or path, a user name or password, a malformed
 * id).
 */
export function parseWebShareCopyLink(link: string): WebShareCopyLink | null {
  let url: URL;
  try {
    url = new URL(String(link).trim());
  } catch {
    return null;
  }
  if (url.username || url.password) return null;
  if (url.protocol !== 'https:' && !(url.protocol === 'http:' && isLoopbackHostName(url.hostname))) return null;
  const match = /^\/a\/([^/]+)(?:\/(copy|copy\.json))?\/?$/.exec(url.pathname);
  const id = match?.[1];
  if (!id || !SHARE_ID.test(id)) return null;
  const pageUrl = `${url.origin}/a/${id}`;
  return { origin: url.origin, id, pageUrl, copyUrl: `${pageUrl}/copy`, copyJsonUrl: `${pageUrl}/copy.json` };
}

// ---- the manifest's path rules ------------------------------------------------------------------------------------

/** Top folders the service keeps for itself: never in a manifest. */
export const WEB_SHARE_RESERVED_DIRS: readonly string[] = ['_oa', '_share'];

/**
 * Why a manifest path is one the service refuses, or `null` when it takes it: 1 to 512 bytes of UTF-8, forward
 * slashes, no empty, `.` or `..` step, no backslash, NUL or control character, no leading or trailing slash, no step
 * that starts with a dot, not under `_oa/` or `_share/`. (Two paths that are equal after {@link webSharePathKey} are
 * refused too; that takes the whole list.)
 */
export function webSharePathProblem(path: string): string | null {
  const bytes = new TextEncoder().encode(path).length;
  if (bytes < 1 || bytes > 512) return 'a path is 1 to 512 bytes';
  if (/[\u0000-\u001f\u007f\\]/.test(path)) return 'a path has no backslash or control character';
  if (path.startsWith('/') || path.endsWith('/')) return 'a path has no leading or trailing slash';
  const steps = path.split('/');
  for (const step of steps) {
    if (!step || step === '.' || step === '..') return 'a path has no empty, . or .. step';
    if (step.startsWith('.')) return 'no step of a path starts with a dot';
  }
  if (WEB_SHARE_RESERVED_DIRS.includes(steps[0]!.toLowerCase())) return `${steps[0]}/ is the service's own`;
  return null;
}

/** The form two paths are compared in: lowercased, Unicode NFC. Two paths with the same key cannot both be shared. */
export function webSharePathKey(path: string): string {
  return path.normalize('NFC').toLowerCase();
}

// ---- what a revision says of where it came from ---------------------------------------------------------------------

/**
 * A file the client adds to a revision beside the artifact's own files when there is something to say of where the
 * artifact came from: the service keeps no field of a manifest but its own, and takes no dot file such as
 * `.artifact.json`. It holds {@link WebShareOrigin}; a copy made from the share reads it and does not keep it as a
 * file. A revision with nothing to say (an artifact of a type the service shows, made with no template, or with the
 * template left out) has none, so its files are the artifact's alone. On this computer a folder's own file of this
 * name is the host's (a top-level `_` path): it is not shared.
 */
export const WEB_SHARE_ORIGIN_PATH = '_artifact.json';

/** The largest {@link WEB_SHARE_ORIGIN_PATH} a copy reads, bytes. */
export const WEB_SHARE_ORIGIN_MAX_BYTES = 64 * 1024;

/**
 * {@link WEB_SHARE_ORIGIN_PATH}: the artifact's `.artifact.json` without its id. `type` and `release` are the
 * revision's (the manifest's `type` and `type_release`). Flattened from a type with a page of its own, `type` is
 * `page`, `capabilities` what that type's page declares and `flattenedFrom` the type; else `typeUid` and `typeSource`
 * are its type's, when it has a uid. `template`: the template it was made with, unless the person left it out.
 */
export type WebShareOrigin = Omit<ArtifactMarker, 'id'>;

const ORIGIN_ID = /^[a-z0-9][a-z0-9._-]{0,63}$/i;
const originText = (value: unknown, max: number): string | null => (typeof value === 'string' && value && value.length <= max && !/[\u0000-\u001f\u007f]/.test(value) ? value : null);
const originObject = (value: unknown): Record<string, unknown> | null => (value && typeof value === 'object' && !Array.isArray(value) ? (value as Record<string, unknown>) : null);

/**
 * Reads a {@link WEB_SHARE_ORIGIN_PATH} someone else wrote, keeping only its well-formed fields (ids, versions and
 * addresses as short strings, `capabilities` a JSON object, `network` `https://` origins); `null` when it is not a
 * JSON object naming a type.
 */
export function readWebShareOrigin(text: string): WebShareOrigin | null {
  let raw: Record<string, unknown> | null;
  try {
    raw = originObject(JSON.parse(text));
  } catch {
    return null;
  }
  const type = originText(raw?.type, 64);
  if (!raw || !type || !ORIGIN_ID.test(type)) return null;
  const out: WebShareOrigin = { type, release: originText(raw.release, 64) };
  const typeUid = originText(raw.typeUid, 128);
  if (typeUid) out.typeUid = typeUid;
  const typeSource = originText(raw.typeSource, 2048);
  if (typeSource) out.typeSource = typeSource;
  const capabilities = originObject(raw.capabilities);
  if (capabilities) out.capabilities = capabilities;
  const from = originObject(raw.flattenedFrom);
  const fromType = originText(from?.type, 64);
  if (from && fromType && ORIGIN_ID.test(fromType)) {
    const flattened: ArtifactFlattenedFrom = { type: fromType, uid: originText(from.uid, 128), source: originText(from.source, 2048), release: originText(from.release, 64) };
    if (Array.isArray(from.network)) {
      flattened.network = from.network
        .map((o) => originText(o, 256))
        .filter((o): o is string => !!o && /^https:\/\/[^/\s]+$/i.test(o))
        .slice(0, 50);
    }
    out.flattenedFrom = flattened;
  }
  const template = originObject(raw.template);
  const slug = originText(template?.slug, 64);
  const source = originText(template?.source, 2048);
  if (template && slug && source) out.template = { slug, uid: originText(template.uid, 128), version: originText(template.version, 64), source };
  return out;
}

// ---- viewers ------------------------------------------------------------------------------------------------------

/** Compares two `x.y.z` versions (a pre-release suffix sorts before its release); `NaN` parts count as 0. */
export function compareRuntimeVersions(a: string, b: string): number {
  const split = (v: string): { parts: number[]; pre: string } => {
    const [main = '', pre = ''] = String(v).trim().replace(/^v/, '').split('-', 2);
    return { parts: main.split('.').map((n) => Number.parseInt(n, 10) || 0), pre };
  };
  const x = split(a);
  const y = split(b);
  for (let i = 0; i < Math.max(x.parts.length, y.parts.length, 3); i++) {
    const d = (x.parts[i] ?? 0) - (y.parts[i] ?? 0);
    if (d) return d < 0 ? -1 : 1;
  }
  if (x.pre === y.pre) return 0;
  if (!x.pre) return 1;
  if (!y.pre) return -1;
  return x.pre < y.pre ? -1 : 1;
}

/**
 * The viewer a revision made by `runtime` is shown with: the lowest of `viewers` that is at least `runtime`; when every
 * one is older (a release the service has no viewer of yet), the newest of them, as a release keeps what an earlier
 * viewer reads. `null` only when the service lists none. The service has the last word: it answers `viewer_too_new`
 * for a runtime it knows its viewers cannot show.
 */
export function webShareViewerFor(runtime: string, viewers: readonly string[]): string | null {
  const sorted = [...viewers].sort(compareRuntimeVersions);
  return sorted.find((v) => compareRuntimeVersions(v, runtime) >= 0) ?? sorted[sorted.length - 1] ?? null;
}

// ---- what the daemon keeps --------------------------------------------------------------------------------------------

/** An artifact shared to the web, as its record keeps it (`ArtifactRecord.share`). */
export interface ArtifactWebShare {
  /** The share's id at the service. */
  id: string;
  /** The share page. */
  url: string;
  /** The service's API origin it was shared to. */
  endpoint: string;
  /** The live revision. */
  content_id: string;
  /** When the live revision was committed (the service's time). */
  updated_at: string;
  allow_copy: boolean;
  /**
   * Updated by itself, 30 s after the folder goes quiet or the artifact's title changes (a new title alone goes up
   * without a new revision). Off unless the person turned it on.
   */
  auto: boolean;
  /**
   * The digest of the files of the live revision (their paths, sha256s and content types, as the daemon lists them):
   * the folder is ahead of the web copy when its digest now differs. Absent: not known (counts as changed once).
   */
  digest?: string;
  /**
   * The title the service was last sent for the share (or, read again from the service, the title it has): the web
   * copy is behind when the artifact's title now differs. Absent: not known (counts as changed once).
   */
  title?: string;
  /**
   * `folder`: shared through the shared folders that take it (`FolderShare.members`): it is taken off when it leaves
   * the last of them. Absent: `link`, shared on its own. `url` is its page either way.
   */
  visibility?: WebShareVisibility;
  /**
   * Whether the live revision has a preview picture: the service's word at the commit when it says, else whether this
   * computer's preview went up; read again when the service says. Absent: not known (a share kept before this was).
   * One without a preview is sent this computer's current picture once it has one (`WebShareHub.sendPreview`).
   */
  preview?: boolean;
  /**
   * The snapshot was turned into a live artifact on the same site: `url` redirects to this address (the record's
   * `remote` is that live artifact). Absent: it did not.
   */
  live_url?: string;
  /**
   * Shared as a `page` with its type's page beside its files ({@link WebShareFacts.flattened}): the id of the type it
   * was flattened from. Every update goes the same way. Absent: shared as its own type.
   */
  flattened?: string;
  /**
   * `false`: the share does not name the template the artifact was made with ({@link WebShareOrigin.template}).
   * Absent: it does, when there is one.
   */
  template?: false;
}

// ---- the daemon's routes for it -------------------------------------------------------------------------------------

/**
 * The daemon's routes for sharing to the web, after `/api/open-artifacts.`. Each one is for this computer's person: from
 * the command line (the daemon token) or the daemon's own Shell and home page, never from an artifact's page or another
 * origin. Signing in, starting, updating, stopping and changing a share are refused to a caller that says it runs
 * inside an agent's session (`X-Open-Artifacts-Agent`), as publishing is. When `share.enabled` is false, signing in,
 * the facts, starting, updating and the settings answer 403 `share_disabled`; stopping, refreshing, the list, the
 * account, the status, signing out and a sign-in's wait and cancel still answer, so a link shared before can always be
 * stopped. Failures carry the service's code ({@link WebShareErrorCode}), with its extra fields in `current`
 * ({@link WebShareErrorDetail}).
 */
export const WEB_SHARE_ROUTES = {
  /** `GET [?endpoint=&fresh=1]` → {@link WebShareAccountView}; `fresh=1` asks the service (`/me`) for the limits and usage. */
  account: 'webshare.account',
  /** `POST { endpoint?, browse?, app? }` → {@link WebShareSignInStart}: starts device approval; the daemon polls. */
  signIn: 'webshare.signin',
  /** `POST { endpoint?, ms? }` → `{ status: "done", user } | { status: "pending" }`; a refusal or a code that ran out is thrown. */
  signInWait: 'webshare.signin.wait',
  /** `POST { endpoint? }` → `{ cancelled }`: stops a sign-in waiting for approval. */
  signInCancel: 'webshare.signin.cancel',
  /** `POST { endpoint? }` → `{ endpoint, signedOut }`: revokes this computer's token there and forgets it. */
  signOut: 'webshare.signout',
  /** `GET ?id=` → {@link WebShareStatusView}: the artifact's share as kept here, its upload under way and its updates. */
  status: 'webshare.status',
  /** `GET ?id=` → {@link WebShareFacts}: what a first share would upload and leave out, and whether it can go. */
  facts: 'webshare.facts',
  /**
   * `POST { id, allow_copy?, title?, template? }` → {@link WebShareStatusView}: shares it (uploads, commits).
   * `template: false`: the share does not name the template it was made with.
   */
  start: 'webshare.start',
  /** `POST { id }` → {@link WebShareStatusView}: a new revision now (only what changed is uploaded). */
  update: 'webshare.update',
  /** `POST { id }` → {@link WebShareStatusView}: stops sharing (the link answers 404 from then on). */
  stop: 'webshare.stop',
  /**
   * `POST { id, auto?, allow_copy?, title?, template? }` → {@link WebShareStatusView}: updates by itself, the copy
   * button, the title, whether it names its template (from its next revision on: until then it is behind).
   */
  settings: 'webshare.settings',
  /** `POST { id }` → {@link WebShareStatusView}: reads the share from the service again (stopped elsewhere, removed…). */
  refresh: 'webshare.refresh',
  /** `GET [?all=1]` → `{ shares: WebShareListed[] }`: the signed-in person's shares at the service. */
  list: 'webshare.list',
} as const;

/** The refusal when `share.enabled` is false. */
export const WEB_SHARE_DISABLED = 'share_disabled';

/** A device approval under way, as the daemon shows it (no device code: that stays in the daemon). */
export interface WebShareSignInStart {
  endpoint: string;
  user_code: string;
  verification_uri: string;
  verification_uri_complete: string;
  expires_in: number;
  /** The approval page was opened in this computer's browser. */
  opened: boolean;
}

/** `webshare.account`. */
export interface WebShareAccountView {
  /** `share.enabled`. */
  enabled: boolean;
  endpoint: string;
  signedIn: boolean;
  user: WebShareUser | null;
  device: WebShareDevice | null;
  /** A sign-in waiting for the person's approval. */
  signIn?: { user_code: string; verification_uri: string; verification_uri_complete: string; expires_at: string };
  /** With `fresh=1`, from the service. */
  limits?: WebShareAccountLimits;
  usage?: { shares: number; bytes: number };
}

/** Where an upload stands. */
export interface WebShareProgress {
  /** `listing` (reading and hashing the folder), `uploading`, `committing`, then `done` or `failed`. */
  phase: 'listing' | 'uploading' | 'committing' | 'done' | 'failed';
  /** What it is: the first share, or a new revision. */
  kind: 'start' | 'update';
  files_done: number;
  files_total: number;
  bytes_done: number;
  bytes_total: number;
  /** Files the service copied from the live revision rather than taking them again. */
  files_kept: number;
  error: string | null;
  code: string | null;
  /** When this phase began (ISO). */
  at: string;
}

/** Automatic updates of one share. */
export interface WebShareAutoView {
  on: boolean;
  /** When the next update runs (ISO), while one waits. */
  next_at: string | null;
  last_error: string | null;
  code: string | null;
}

/** `webshare.status` and the answers of the routes that change a share. */
export interface WebShareStatusView {
  /** The artifact. */
  id: string;
  enabled: boolean;
  share: ArtifactWebShare | null;
  /** The last or current upload since the daemon started, or `null`. */
  progress: WebShareProgress | null;
  auto: WebShareAutoView;
  /**
   * The folder changed since the live revision (its shared files' digest is not {@link ArtifactWebShare.digest}), or
   * the artifact's title is not {@link ArtifactWebShare.title}: the web copy is behind. False when it is not shared.
   */
  behind: boolean;
  /**
   * The share ended without this computer stopping it: stopped elsewhere (`revoked`), taken down by the service
   * (`removed`, with its reason) or gone. The record no longer holds it; the daemon keeps this across restarts
   * (`share-ended.json`) until the artifact is shared again or its sharing stopped. `null` otherwise.
   */
  ended: WebShareEnded | null;
  /** `webshare.refresh`: the share as the service has it. */
  remote?: WebShare | null;
}

/** {@link WebShareStatusView.ended}. */
export interface WebShareEnded {
  status: 'revoked' | 'removed' | 'gone';
  /** The link that no longer opens. */
  url: string;
  /** Why the service took it down (`removed` only). */
  reason?: string;
  /** When this computer found out (ISO). */
  at: string;
}

/** What a first share leaves out of the folder. */
export interface WebShareLeftOut {
  /** Files of the version history (`history/`). */
  history: number;
  /** `comments.json`, or pictures of annotated comments (`_comments/`), are there (comments are not shared). */
  comments: boolean;
  /** The agent channel (`_agent/`) is there. */
  agent: boolean;
  /** Dot files and the other files no export carries. */
  hidden: number;
  /** Paths the web cannot serve (a name the service refuses, or two names that differ only in case), at most 50. */
  unservable: string[];
}

/** `webshare.facts`: what the confirmation before a first share says. */
export interface WebShareFacts {
  id: string;
  type: string;
  title: string;
  endpoint: string;
  signedIn: boolean;
  user: WebShareUser | null;
  files: number;
  bytes: number;
  left_out: WebShareLeftOut;
  /** Whether it can be shared: its type is one the service takes, a viewer fits this runtime, and it is within the limits. */
  can_share: boolean;
  /** Why not, as the error the start would answer. */
  refusal?: { code: string; message: string } & WebShareErrorDetail;
  /** The viewer it would be shown with. */
  viewer: string | null;
  limits: WebShareMeta['limits'];
  terms_url: string;
  privacy_url: string;
  /**
   * The service does not show the artifact's type, a type with a page of its own, but shows pages: the artifact goes
   * as a `page`, its type's `index.html` and `artifact-type/` beside its own files (counted in `files` and `bytes`),
   * read-only as the type is now. Absent: it goes as its own type.
   */
  flattened?: WebShareFlattened;
  /**
   * The template it was made with ({@link ArtifactTemplateRef}): the share names it ({@link WebShareOrigin.template})
   * unless the start says `template: false`. Absent: made with none.
   */
  template?: ArtifactTemplateRef;
}

/** {@link WebShareFacts.flattened}. */
export interface WebShareFlattened {
  /** The type's id and its name. */
  type: string;
  title: string;
  /** The type's files that go with it, and their bytes. */
  files: number;
  bytes: number;
  /** The artifact's own files at the type's paths (`index.html`, `artifact-type/`), which the type's replace. */
  shadowed: number;
  /** The capabilities the type's page declares; on the service a page has only those the service gives every page. */
  capabilities: string[];
  /** The sites the type's page may reach (`openArtifacts.network`), which a page on the service does not reach. */
  network: string[];
}

/** One of the person's shares in `webshare.list`, with the artifact here it belongs to. */
export interface WebShareListed extends WebShare {
  /** The artifact on this computer shared as it, or `null`. */
  artifact: string | null;
}

// ---- shared folders ---------------------------------------------------------------------------------------------------

/**
 * The service's calls for shared folders (a library folder shared as snapshots, `folder-shares.ts`), under its API
 * prefix: `POST /folders` ({@link WebFolderCreate} → `201 { folder }`), `GET /folders[?all=1]` (`{ folders }`, the
 * caller's, newest first), `GET /folders/<id>` (`{ folder }`), `PATCH /folders/<id>` ({@link WebFolderPatch} →
 * `{ folder }`), `PUT /folders/<id>/items` ({@link WebFolderItemsPut}: the whole tree, idempotent →
 * {@link WebFolderChanged}) and `DELETE /folders/<id>` (→ {@link WebFolderChanged}). Only the caller's own live shares
 * can be its items. Refusals: `invalid_request` (a malformed tree, a share or a key twice, an unknown or cyclic
 * parent, a `home` that is not an item directly in the shared folder, a bad title or description), `too_large` with
 * `limit` `folder_items`, `folder_folders` or `folder_depth` ({@link WEB_FOLDER_LIMITS}), `not_found` with `share`
 * (unknown, or another person's), `conflict` with `share` and `status` (the caller's share, not live; or the folder is
 * not live), `quota_exceeded` with `limit: "folders"`.
 *
 * Its pages, on the share origin: `/f/<id>` (the home page artifact, or the generated listing), `/f/<id>/all` (the
 * listing), `/f/<id>/in/<key>` (a subfolder's listing), `/f/<id>/<share id>` (an artifact inside it).
 */
export const WEB_FOLDERS_PATH = '/folders';

/**
 * The service's limits on shared folders: shared folders one account has at once, artifacts in one, subfolders in
 * one, levels of subfolders below the shared folder plus one (the shared folder is level 1, as in `FOLDER_LIMITS`).
 */
export const WEB_FOLDER_LIMITS = { folders: 50, items: 500, subfolders: 200, depth: 8 } as const;

/** One subfolder of a shared folder: its key (its library folder id on the computer that shared it), name and parent. */
export interface WebFolderSub {
  key: string;
  name: string;
  /** The parent's key; `null` (absent when sent): directly in the shared folder. */
  parent: string | null;
}

/** `POST /api/v1/folders`'s body. */
export interface WebFolderCreate {
  /** The folder's name, at most 200 characters. */
  title: string;
  /** Plain text, at most 2000 characters. */
  description?: string;
  /** The share id of an item directly in the shared folder, shown first when its link opens. */
  home?: string;
  /** Its subfolders; a `parent` absent is the shared folder. */
  folders?: Array<Omit<WebFolderSub, 'parent'> & { parent?: string }>;
  /** Its artifacts: each one's share, and the key of the subfolder it is in (absent: the shared folder). */
  items: Array<{ share: string; folder?: string }>;
}

/** `PATCH /api/v1/folders/<id>`'s body: each field only when it changes; `null` clears the description or the home page. */
export interface WebFolderPatch {
  title?: string;
  description?: string | null;
  home?: string | null;
}

/** `PUT /api/v1/folders/<id>/items`'s body: the whole tree, replacing the one there. */
export interface WebFolderItemsPut {
  folders: WebFolderCreate['folders'];
  items: WebFolderCreate['items'];
  /** Set the home page in the same call (an item of this tree); `null` clears it. Absent: unchanged while it is still an item directly in the shared folder, else cleared. */
  home?: string | null;
}

/** One artifact of a {@link WebFolder}, as the service lists it. */
export interface WebFolderItem {
  /** The share's id. */
  share: string;
  title: string;
  type: string;
  /** The key of the subfolder it is in; `null`: the shared folder. */
  folder: string | null;
  /** Its address inside the folder (`<share origin>/f/<folder id>/<share id>`). */
  url: string;
  updated_at: string;
  /** The snapshot was turned into a live artifact on the same site: `url` redirects to this address. Absent: it was not. */
  live_url?: string;
}

/** A shared folder at the share service. */
export interface WebFolder {
  id: string;
  /** `<share origin>/f/<id>`. */
  url: string;
  title: string;
  description: string | null;
  /** The share id of its home page artifact, or `null` for the generated listing. */
  home: string | null;
  status: 'live' | 'revoked' | 'removed';
  folders: WebFolderSub[];
  /** Only the items whose share is live. */
  items: WebFolderItem[];
  created_at: string;
  /** When the folder itself last changed (its title, description, home page or tree). */
  updated_at: string;
  /** Why the service took it down (`removed` only). */
  removed_reason?: string;
}

/** `PUT /api/v1/folders/<id>/items`'s and `DELETE /api/v1/folders/<id>`'s answer. */
export interface WebFolderChanged {
  folder: WebFolder;
  /** Shares the call ended: items shared through folders (`visibility: 'folder'`) that are in no other live folder. */
  revoked: string[];
}
