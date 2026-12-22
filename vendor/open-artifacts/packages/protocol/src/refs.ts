/**
 * Identifiers: artifact and type URLs, artifact ids and Session Refs.
 *
 * These helpers are pure (no Node or DOM APIs) so the daemon, harness
 * adapters, the Shell and pages can all share them.
 */

import { currentArtifactsUrl } from './legacy-wire.ts';

/** Protocol version spoken by daemons, adapters and type servers. */
export const OPEN_ARTIFACTS_PROTOCOL = 1;

/** An artifact id: `art_` + base36 time + random hex. */
export const ARTIFACT_ID = /^art_[0-9a-z]{10,40}$/;

/** A type id: the type folder's name. */
export const TYPE_ID = /^[a-z0-9][a-z0-9._-]{0,63}$/i;

/** A harness name, as an adapter says it in `hello`. */
export const HARNESS_NAME = /^[a-z0-9][a-z0-9._-]{0,40}$/i;

/** `open-artifacts://artifact/<id>`: how agents and tools name an artifact. */
export type ArtifactUrl = `open-artifacts://artifact/${string}`;

/** `open-artifacts://type/<id>`: how agents and tools name a type. */
export type TypeUrl = `open-artifacts://type/${string}`;

/** The URL of an artifact id. */
export function artifactUrl(id: string): ArtifactUrl {
  return `open-artifacts://artifact/${id}`;
}

/** The URL of a type id. */
export function typeUrl(id: string): TypeUrl {
  return `open-artifacts://type/${id}`;
}

/**
 * `open-artifacts://artifact/<id>` or a bare id → the id, or `null` when it is neither. An older
 * `open-artifact://artifact/<id>` (written before the rename, in notes, prompts and links) names the same artifact.
 */
export function artifactIdOf(urlOrId: unknown): string | null {
  if (typeof urlOrId !== 'string') return null;
  const match = /^open-artifacts:\/\/artifact\/([^/?#]+)/.exec(currentArtifactsUrl(urlOrId.trim()));
  const id = match ? match[1]! : urlOrId.trim();
  return ARTIFACT_ID.test(id) ? id : null;
}

/**
 * A template's marketplace entry where a type is named: `<slug>@<marketplace>` (`parseEntryKey`), as a prompt copied
 * from a template's card gives it (`open-artifacts://type/translate@open-artifacts`). The daemon finds the type
 * installed from that entry, whatever its id here.
 */
export const TYPE_ENTRY_REF = /^[a-z0-9][a-z0-9._-]{0,63}@[a-z0-9][a-z0-9-]{0,39}$/i;

/**
 * `open-artifacts://type/<id>` (or an older `open-artifact://type/<id>`) or a bare id → the id, or `null` when it is
 * neither. A marketplace entry (`<slug>@<marketplace>`, {@link TYPE_ENTRY_REF}) is answered as it is given, in either form.
 */
export function typeIdOf(url: unknown): string | null {
  if (typeof url !== 'string') return null;
  const match = /^open-artifacts:\/\/type\/([^/?#]+)/.exec(currentArtifactsUrl(url.trim()));
  if (match) return match[1]!;
  return TYPE_ID.test(url.trim()) || TYPE_ENTRY_REF.test(url.trim()) ? url.trim() : null;
}

/**
 * A Session Ref: which agent session made or owns an artifact.
 *
 * `session` is the harness's own session id; `workspace` is the session's
 * working folder. At least one of them is set for a usable ref.
 */
export interface SessionRef {
  /** The harness name (`dsh`, `codex`, `mcp`…). */
  harness: string;
  /** The harness's session id, when known. */
  session: string | null;
  /** The session's working folder (absolute), when known. */
  workspace: string | null;
}

/**
 * The string form of a {@link SessionRef}, as inbox file names and the
 * daemon's session map use it:
 *
 * - `<harness>:<session>` when the session id is known;
 * - `<harness>:ws:<hash>` when only the workspace is known, where `hash` is
 *   the first 12 hex digits of the SHA-1 of the resolved workspace path.
 *
 * Hashing needs a platform API, so the caller passes it in.
 */
export function sessionKey(
  ref: Partial<SessionRef> | null | undefined,
  hashWorkspace: (workspace: string) => string,
): string | null {
  if (!ref) return null;
  if (ref.session) return `${ref.harness ?? 'unknown'}:${ref.session}`;
  if (ref.workspace) return `${ref.harness ?? 'unknown'}:ws:${hashWorkspace(ref.workspace)}`;
  return null;
}

/**
 * A path the agent gave for a type's reference file (`Artifact {action: "read", type_url, path}`), as
 * `reference/<...>` with forward slashes; null for anything else (another folder of the type, a path that climbs out,
 * an absolute path). A type's instructions name these files for the work each is for.
 */
export function typeReferencePath(path: unknown): string | null {
  if (typeof path !== 'string') return null;
  const parts = path.trim().replace(/\\/g, '/').replace(/^\.\//, '').split('/');
  if (parts.length < 2 || parts[0] !== 'reference') return null;
  if (parts.some((part) => !part || part === '.' || part === '..' || part.includes('\0'))) return null;
  return parts.join('/');
}
