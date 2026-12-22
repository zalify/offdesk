/**
 * Errors on the wire.
 *
 * Every API answers a failure as `{ code, message, fix? }` (HTTP bodies, tool
 * results under `error`, JSON-RPC errors under `error.data`). A conflict may
 * add `current`: what the thing is now, for the caller to merge with.
 */

/**
 * Error codes used across the protocol: every code the daemon, the Harness API, the stdio bridge, the kit and the
 * cloud host answer with. Types may add their own (their servers' codes pass through as they are).
 */
export type OpenArtifactsErrorCode =
  | 'invalid_argument'
  | 'not_found'
  | 'unauthorized'
  | 'not_granted'
  /**
   * A Link token without a scope the route needs (`link.share` without `share`): the computer was connected before
   * the site offered it, and connecting it again asks the person for it.
   */
  | 'scope_missing'
  | 'conflict'
  | 'duplicate'
  | 'too_large'
  | 'bad_path'
  | 'rate_limited'
  | 'unsupported'
  /** A media call (`Artifact call media`) of a kind no source answers: the `fix` says where the person sets one up. */
  | 'no_source'
  | 'unknown_action'
  | 'unknown_tool'
  | 'method_not_found'
  /** A call the daemon made was stopped before it was answered (a page's model round it cancelled). */
  | 'cancelled'
  | 'parse_error'
  | 'unsupported_protocol'
  | 'unknown_session'
  | 'type_missing'
  /** The artifact was made with another type of the same id (its `typeUid` differs from the type's `uid`). */
  | 'type_mismatch'
  | 'type_not_runnable'
  /**
   * Sharing a type: Export (`types.pack`) of one that does not pass `types check --for-share` (`current` is
   * `{ check }`, what it lacks), and `types install` of a GitHub folder that is a marketplace, not one template
   * (`current` is `{ marketplace }`, the source to add instead).
   */
  | 'check_failed'
  | 'is_marketplace'
  | 'server_failed'
  | 'unavailable'
  /** An agent app's refusal of a lent MCP server's call (`mcp.callTool`): the server is down, or wants signing in again. */
  | 'server_unavailable'
  | 'needs_reauth'
  /** An artifact was last written by a newer Open Artifacts than this one (a write is refused, a read is noted). */
  | 'newer_release'
  /** A cloud host answered with a redirect: nothing is sent anywhere else. */
  | 'redirected'
  /** Runtime updates: the download failed, its sha512 did not match, or the package was not a sound archive. */
  | 'download_failed'
  | 'integrity_failed'
  | 'bad_archive'
  /**
   * Sharing to the web (`share.ts`): sharing is turned off (`share.enabled` false), the service does not take the type
   * or has no viewer for this runtime yet, the sign-in was refused or ran out, or the service refused the request. The
   * service's own codes (`forbidden`, `quota_exceeded`, …) pass through as they are.
   */
  | 'share_disabled'
  | 'unsupported_type'
  | 'viewer_too_new'
  | 'denied'
  | 'expired'
  | 'invalid_request'
  /**
   * A copy of an artifact shared to the web (`Artifact import`, `open-artifacts import <copy link>`): the service took
   * the share down, its owner does not allow copies, or a file did not have the size or sha256 its manifest lists.
   */
  | 'removed'
  | 'copy_not_allowed'
  | 'checksum_mismatch'
  /**
   * A site offers what was asked on another plan of the person's account there (`SiteCaps.upgrade`): sharing live on
   * a site whose plan for this account has no live artifacts. `current` is `{ url }`, the site's page to upgrade on;
   * nothing was sent.
   */
  | 'upgrade_required'
  /**
   * Library folders (`folders.ts`, `FOLDER_ERRORS`): a name that cannot be a folder's, too many folders in all, in one
   * folder or in depth, a folder moved into itself, a target that does not take it, deleting a folder that holds
   * something, an `etag` or a `from` that is not the folder's or the item's now.
   */
  | 'folder_name_invalid'
  | 'folder_limit'
  | 'folder_full'
  | 'folder_depth_limit'
  | 'folder_cycle'
  | 'folder_closed'
  | 'folder_not_empty'
  | 'folder_stale'
  | 'moved_elsewhere'
  | 'move_preview_required'
  | 'move_preview_stale'
  /**
   * A folder's home page that is not an artifact directly in it, a description that cannot be one; deleting a folder
   * that is shared to a site (or holds one that is); a site that does not take folders; and more uploads than the
   * account's share limit has room for (the share service's own code, said before anything is sent).
   */
  | 'folder_home_invalid'
  | 'folder_description_invalid'
  | 'folder_shared'
  | 'folders_unsupported'
  | 'quota_exceeded'
  | 'no_daemon'
  | 'daemon_failed'
  | 'connect_failed'
  | 'disconnected'
  | 'timeout'
  | 'error'
  | (string & {});

/** A failure as it travels. */
export interface OpenArtifactsErrorBody {
  code: OpenArtifactsErrorCode;
  message: string;
  /** What the caller can do about it, for agents. */
  fix?: string;
  /** For a conflict: what the conflicting thing is now. */
  current?: unknown;
}

/** A thrown error that carries a protocol code. */
export class OpenArtifactsError extends Error {
  readonly code: OpenArtifactsErrorCode;
  readonly fix?: string;
  /** HTTP status to answer with, when thrown inside an HTTP handler. */
  readonly status?: number;
  /** For a conflict: what the conflicting thing is now. */
  readonly current?: unknown;

  constructor(code: OpenArtifactsErrorCode, message: string, options: { fix?: string; status?: number; current?: unknown } = {}) {
    super(message);
    this.name = 'OpenArtifactsError';
    this.code = code;
    if (options.fix !== undefined) this.fix = options.fix;
    if (options.status !== undefined) this.status = options.status;
    if (options.current !== undefined) this.current = options.current;
  }

  /** The wire form. */
  toJSON(): OpenArtifactsErrorBody {
    return { code: this.code, message: this.message, ...(this.fix ? { fix: this.fix } : {}), ...(this.current !== undefined ? { current: this.current } : {}) };
  }
}

/** Any thrown value → its wire form. */
export function errorBody(error: unknown): OpenArtifactsErrorBody {
  if (error instanceof OpenArtifactsError) return error.toJSON();
  // `extra` is where server-sdk's FrameError keeps its fix and current.
  const e = error as { code?: unknown; message?: unknown; fix?: unknown; current?: unknown; extra?: { fix?: unknown; current?: unknown } } | null;
  const fix = e?.fix ?? e?.extra?.fix;
  const current = e?.current ?? e?.extra?.current;
  return {
    code: typeof e?.code === 'string' ? e.code : 'error',
    message: typeof e?.message === 'string' ? e.message : String(error),
    ...(typeof fix === 'string' ? { fix } : {}),
    ...(current !== undefined ? { current } : {}),
  };
}
