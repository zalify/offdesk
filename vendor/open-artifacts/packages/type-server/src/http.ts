/**
 * Small HTTP helpers on top of `node:http`.
 */

import { createReadStream } from 'node:fs';
import { open } from 'node:fs/promises';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { pipeline } from 'node:stream/promises';
import { MEDIA_TYPES, mediaTypeOf, withLegacyEnvelope, type FrameDeniedReason } from '@openartifactsai/protocol';

/** Media types by extension (the protocol's table, which the daemon shares uploads by too). */
export const MIME: Readonly<Record<string, string>> = MEDIA_TYPES;

/** Media type of a path. */
export function mimeOf(path: string, bytes?: Uint8Array): string {
  return mediaTypeOf(path, bytes);
}

/** Extension for a media type (for stored blobs). */
export function extensionOf(contentType: string): string {
  const base = contentType.split(';')[0]!.trim().toLowerCase();
  for (const [ext, type] of Object.entries(MIME)) if (type.split(';')[0] === base) return ext;
  return 'bin';
}

/** Error with an HTTP status and an API error code. */
export class HttpError extends Error {
  readonly status: number;
  readonly code: string;
  /** Extra fields merged into the JSON error body (e.g. conflict `paths`). */
  readonly extra?: Record<string, unknown>;

  constructor(status: number, code: string, message: string, extra?: Record<string, unknown>) {
    super(message);
    this.status = status;
    this.code = code;
    if (extra) this.extra = extra;
  }
}

/** Reads the request body, refusing more than `limit` bytes. */
export async function readBody(req: IncomingMessage, limit = 32 * 1024 * 1024): Promise<Buffer> {
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of req) {
    size += (chunk as Buffer).length;
    if (size > limit) throw new HttpError(413, 'invalid', `Request body over ${Math.round(limit / 1024 / 1024)} MB.`);
    chunks.push(chunk as Buffer);
  }
  return Buffer.concat(chunks);
}

/** Reads a JSON body. */
export async function readJson<T>(req: IncomingMessage, limit?: number): Promise<T> {
  const body = await readBody(req, limit);
  try {
    return JSON.parse(body.toString('utf8') || '{}') as T;
  } catch {
    throw new HttpError(400, 'invalid', 'Body is not valid JSON.');
  }
}

/** Common security headers. */
const BASE_HEADERS = {
  'x-content-type-options': 'nosniff',
  'referrer-policy': 'no-referrer',
  'cache-control': 'no-store',
};

/** Sends JSON. */
export function sendJson(res: ServerResponse, status: number, value: unknown, headers: Record<string, string> = {}): void {
  const body = JSON.stringify(value);
  res.writeHead(status, { ...BASE_HEADERS, 'content-type': MIME.json!, 'content-length': Buffer.byteLength(body), ...headers });
  res.end(body);
}

/** Sends bytes or text. */
export function send(res: ServerResponse, status: number, body: string | Buffer, contentType: string, headers: Record<string, string> = {}): void {
  res.writeHead(status, { ...BASE_HEADERS, 'content-type': contentType, 'content-length': Buffer.byteLength(body), ...headers });
  res.end(body);
}

/** Sends in-memory bytes with HTTP byte-range support so audio and video under project/ can seek. */
export function sendBytes(req: IncomingMessage, res: ServerResponse, bytes: Buffer, contentType: string, headers: Record<string, string> = {}): void {
  const ranged = { ...BASE_HEADERS, ...headers, 'accept-ranges': 'bytes' };
  const span = byteRange(req.headers.range, bytes.length);
  if (span === 'unsatisfiable') {
    res.writeHead(416, { ...ranged, 'content-range': `bytes */${bytes.length}` });
    res.end();
    return;
  }
  const { start, end } = span ?? { start: 0, end: bytes.length - 1 };
  const slice = span ? bytes.subarray(start, end + 1) : bytes;
  res.writeHead(span ? 206 : 200, {
    'content-type': contentType,
    ...ranged,
    'content-length': slice.length,
    ...(span ? { 'content-range': `bytes ${start}-${end}/${bytes.length}` } : {}),
  });
  res.end(req.method === 'HEAD' ? undefined : slice);
}

/**
 * The byte span a `Range` header asks of a body `size` bytes long: `null`
 * when the whole body should go out (no header, a unit other than bytes,
 * several spans, or a malformed one), `'unsatisfiable'` when it starts past
 * the end. Media players need this to seek (Safari will not play a video
 * from a server that ignores it).
 */
export function byteRange(header: string | undefined, size: number): { start: number; end: number } | 'unsatisfiable' | null {
  const match = /^bytes=(\d*)-(\d*)$/.exec(header?.trim() ?? '');
  if (!match || (match[1] === '' && match[2] === '')) return null;
  if (match[1] === '') {
    // `bytes=-N`: the last N bytes.
    const length = Number(match[2]);
    if (length === 0) return 'unsatisfiable';
    return size === 0 ? 'unsatisfiable' : { start: Math.max(0, size - length), end: size - 1 };
  }
  const start = Number(match[1]);
  const end = match[2] === '' ? size - 1 : Math.min(Number(match[2]), size - 1);
  if (start >= size) return 'unsatisfiable';
  return end < start ? null : { start, end };
}

/** Stream only the requested span of an upload, keeping the file open from stat to the last byte. */
export async function sendUpload(req: IncomingMessage, res: ServerResponse, file: string, headers: Record<string, string>): Promise<void> {
  const handle = await open(file, 'r').catch(() => {
    throw new HttpError(404, 'not_found', 'Not found.');
  });
  try {
    const info = await handle.stat();
    if (!info.isFile()) throw new HttpError(404, 'not_found', 'Not found.');
    const ranged = { ...BASE_HEADERS, ...headers, 'accept-ranges': 'bytes' };
    const span = byteRange(req.headers.range, info.size);
    if (span === 'unsatisfiable') {
      res.writeHead(416, { ...ranged, 'content-range': `bytes */${info.size}` });
      res.end();
      return;
    }
    const { start, end } = span ?? { start: 0, end: info.size - 1 };
    res.writeHead(span ? 206 : 200, {
      'content-type': mimeOf(file),
      ...ranged,
      'content-length': end - start + 1,
      ...(span ? { 'content-range': `bytes ${start}-${end}/${info.size}` } : {}),
    });
    if (req.method === 'HEAD' || !info.size) {
      res.end();
      return;
    }
    // A player may abandon a seek partway through. Stop reading when it closes the connection.
    const stream = createReadStream(file, { fd: handle, autoClose: false, start, end });
    await pipeline(stream, res).catch(() => res.destroy());
  } finally {
    await handle.close();
  }
}

/**
 * Headers for a file of an artifact sent from this server's own address. Opened by itself it runs nothing and belongs to
 * no site, whoever stored it; a page that shows, plays or reads it is not affected. A PDF goes without them: a
 * browser's viewer does not open one in a sandbox, and it runs nothing as a page of this server.
 */
export const asInertFile = (contentType: string): Record<string, string> =>
  /^application\/pdf\b/i.test(contentType) ? {} : { 'content-security-policy': 'sandbox' };

/** `cache-control` of a file whose name carries its content's hash: it never changes under that name. */
export const IMMUTABLE = 'public, max-age=31536000, immutable';

/** True for a built file named with its content hash, as Vite names them (`index-Ca_9xNA0.js`). */
export function isHashedName(path: string): boolean {
  return /-[A-Za-z0-9_-]{8}\.[A-Za-z0-9]+$/.test(path.slice(path.lastIndexOf('/') + 1));
}

/** True when the request is a navigation inside a frame (`Sec-Fetch-Dest: iframe` or `frame`). */
export function isFramedNavigation(req: IncomingMessage): boolean {
  const dest = req.headers['sec-fetch-dest'];
  return (req.method === 'GET' || req.method === 'HEAD') && (dest === 'iframe' || dest === 'frame');
}

const escHtml = (text: string): string => text.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);

/**
 * The page a frame gets when it cannot be shown: one line for whoever looks at it, and a script that tells the
 * Shell framing it (`frame_denied`, see `@openartifactsai/protocol`'s `PageToShell`) so the Shell can open it again or
 * say why. The message carries no secret, so it goes to any parent. `ancestors` is who may frame it (a host: its app
 * origin); without it, anyone (no `frame-ancestors`: `*` would leave out an app whose page is `file://`).
 */
export function sendFrameDenied(res: ServerResponse, status: number, reason: FrameDeniedReason, title: string, message: string, ancestors?: string): void {
  // Both envelope keys: a Shell from before the rename (an older daemon showing a remote's page) reads `openArtifact`.
  const script = `parent.postMessage(${JSON.stringify(withLegacyEnvelope({ openArtifacts: 'frame_denied', reason }))}, '*');`;
  const html = `<!doctype html><html><head><meta charset="utf-8"><title>${escHtml(title)}</title></head><body><p>${escHtml(message)}</p><script>${script}</script></body></html>`;
  send(res, status, html, MIME.html!, { 'content-security-policy': `default-src 'none'; script-src 'unsafe-inline'${ancestors ? `; frame-ancestors ${ancestors}` : ''}` });
}

/** Sends an error as `{code, message, …}`. */
export function sendError(res: ServerResponse, error: unknown): void {
  if (res.headersSent) {
    res.end();
    return;
  }
  if (error instanceof HttpError) {
    sendJson(res, error.status, { code: error.code, message: error.message, ...(error.extra ?? {}) });
    return;
  }
  const message = error instanceof Error ? error.message : String(error);
  sendJson(res, 500, { code: 'unavailable', message });
}

/** True when the Host header names this machine (blocks DNS-rebinding pages). */
export function isLocalHost(host: string | undefined): boolean {
  if (!host) return false;
  const name = host.replace(/:\d+$/, '').replace(/^\[|\]$/g, '').toLowerCase();
  return name === 'localhost' || name === '127.0.0.1' || name === '::1' || name.endsWith('.localhost');
}
