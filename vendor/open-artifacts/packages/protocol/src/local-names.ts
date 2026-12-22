/**
 * The names a browser reaches a computer's type servers by through the daemon's one port: `<label>.type.localhost` for
 * a type's editor, `<artifact id>.frame.localhost` for an artifact's own page origin. A browser resolves every
 * `*.localhost` name to this computer by itself, so a forwarded daemon port (`ssh -L`) carries them all; the port in
 * the name is the one the browser used, which may differ from the daemon's own when the forward maps it to another.
 *
 * Node only: the label hashes with `node:crypto`.
 */

import { createHash } from 'node:crypto';

/** `<label>.type.localhost`, with the port the browser used, if any. */
const TYPE_HOST = /^([a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)\.type\.localhost(?::(\d{1,5}))?$/;

/** `<artifact id>.frame.localhost`, with the port the browser used, if any. */
const ARTIFACT_HOST = /^(art_[0-9a-z]+)\.frame\.localhost(?::(\d{1,5}))?$/;

/** This computer's own literal names: `127.0.0.1`, `localhost`, `[::1]`, with any port. */
const LOOPBACK_HOST = /^(?:127\.0\.0\.1|localhost|\[::1\])(?::(\d{1,5}))?$/;

/** A type id used as it is in a host name: lower-case letters, digits and inner hyphens, short enough to read. */
const PLAIN_LABEL = /^[a-z0-9](?:[a-z0-9-]{0,38}[a-z0-9])?$/;

/** The labels made from a hash: no type id is used as one of these, so a hash never names another type's server. */
const HASHED_LABEL = /^t-[0-9a-f]{16}$/;

/**
 * The host-name label of a type: its id when that is already a fit label (`sheets`, `design-system`), else `t-` and
 * 16 hex digits of the id's SHA-256. A type id may hold dots, underscores and capitals and run to 64 characters; a
 * label may not (a dot adds a level, case is not kept, 63 is the limit, and a browser does not delegate a permission
 * policy to a host with an underscore).
 */
export function typeHostLabel(typeId: string): string {
  if (PLAIN_LABEL.test(typeId) && !HASHED_LABEL.test(typeId)) return typeId;
  return `t-${createHash('sha256').update(typeId, 'utf8').digest('hex').slice(0, 16)}`;
}

/** `:<port>`, or nothing for the default port (`''`). */
const portSuffix = (port: string): string => (port ? `:${port}` : '');

/** The origin of a type's editor through the daemon's port: `http://<label>.type.localhost:<port>`. */
export function localTypeOrigin(typeId: string, port: string): string {
  return `http://${typeHostLabel(typeId)}.type.localhost${portSuffix(port)}`;
}

/** An artifact's own page origin through the daemon's port: `http://<id>.frame.localhost:<port>`. */
export function localArtifactOrigin(id: string, port: string): string {
  return `http://${id}.frame.localhost${portSuffix(port)}`;
}

/** The label and port of a `<label>.type.localhost[:port]` Host header, or `null`. */
export function typeHostOf(host: string | undefined): { label: string; port: string } | null {
  const match = TYPE_HOST.exec(String(host ?? '').toLowerCase());
  return match ? { label: match[1]!, port: match[2] ?? '' } : null;
}

/** The artifact id and port of an `<id>.frame.localhost[:port]` Host header, or `null`. */
export function artifactHostOf(host: string | undefined): { id: string; port: string } | null {
  const match = ARTIFACT_HOST.exec(String(host ?? '').toLowerCase());
  return match ? { id: match[1]!, port: match[2] ?? '' } : null;
}

/** The port of a Host header that names this computer literally (`127.0.0.1`, `localhost`, `[::1]`), or `null`. */
export function loopbackHostPort(host: string | undefined): string | null {
  const match = LOOPBACK_HOST.exec(String(host ?? '').toLowerCase());
  return match ? (match[1] ?? '') : null;
}

/**
 * Moves an address on one of these names to another port: `http://sheets.type.localhost:4800/x` with `4801` is
 * `http://sheets.type.localhost:4801/x`. Any other address comes back as it is.
 */
export function retargetLocalName(address: string, port: string): string {
  let url: URL;
  try {
    url = new URL(address);
  } catch {
    return address;
  }
  if (url.protocol !== 'http:' || (!typeHostOf(url.host) && !artifactHostOf(url.host))) return address;
  url.port = port;
  return url.href;
}
