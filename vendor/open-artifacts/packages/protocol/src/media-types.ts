/**
 * Media types by file extension, and how an artifact folder's uploads (`_blobs/`) are named: the one table and rule the
 * type server serves files and uploads by, and the daemon shares them to the web by. Pure, so both use it.
 */

/** Media types by extension (lowercase, no dot). */
export const MEDIA_TYPES: Readonly<Record<string, string>> = {
  html: 'text/html; charset=utf-8',
  htm: 'text/html; charset=utf-8',
  js: 'text/javascript; charset=utf-8',
  mjs: 'text/javascript; charset=utf-8',
  css: 'text/css; charset=utf-8',
  json: 'application/json; charset=utf-8',
  md: 'text/markdown; charset=utf-8',
  mdx: 'text/markdown; charset=utf-8',
  txt: 'text/plain; charset=utf-8',
  csv: 'text/csv; charset=utf-8',
  tsv: 'text/tab-separated-values; charset=utf-8',
  xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  xls: 'application/vnd.ms-excel',
  ts: 'text/plain; charset=utf-8',
  svg: 'image/svg+xml',
  png: 'image/png',
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  gif: 'image/gif',
  webp: 'image/webp',
  avif: 'image/avif',
  ico: 'image/x-icon',
  mp4: 'video/mp4',
  webm: 'video/webm',
  mp3: 'audio/mpeg',
  wav: 'audio/wav',
  pdf: 'application/pdf',
  woff2: 'font/woff2',
  woff: 'font/woff',
  ttf: 'font/ttf',
  otf: 'font/otf',
  ttc: 'font/collection',
  wasm: 'application/wasm',
  msg: 'application/vnd.ms-outlook',
  glb: 'model/gltf-binary',
  fbx: 'model/x-fbx',
  stl: 'model/stl',
  usdz: 'model/vnd.usdz+zip',
  '3mf': 'model/3mf',
};

/** A saved message is a compound document whose root has the mail message class ID. */
export function isSavedMessage(bytes: Uint8Array): boolean {
  if (bytes.length < 512) return false;
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (view.getBigUint64(0) !== 0xd0cf11e0a1b11ae1n || view.getUint16(28, true) !== 0xfffe) return false;
  const version = view.getUint16(26, true);
  const shift = view.getUint16(30, true);
  if (version === 3 ? shift !== 9 : version !== 4 || shift !== 12) return false;
  const root = (1 + view.getUint32(48, true)) * 2 ** shift;
  return root + 128 <= bytes.length && view.getUint8(root + 66) === 5 &&
    view.getBigUint64(root + 80, true) === 0x00020d0bn && view.getBigUint64(root + 88) === 0xc000000000000046n;
}

/** Keep known extensions authoritative. A saved message may arrive without one. */
export function mediaTypeOf(path: string, bytes?: Uint8Array): string {
  const dot = path.lastIndexOf('.');
  const ext = dot > path.lastIndexOf('/') ? path.slice(dot + 1).toLowerCase() : '';
  if (Object.hasOwn(MEDIA_TYPES, ext)) return MEDIA_TYPES[ext]!;
  return bytes && (!ext || ext === 'bin' || ext === 'dat') && isSavedMessage(bytes) ? MEDIA_TYPES.msg! : 'application/octet-stream';
}

/**
 * The media types a bare upload's record (`_blobs/<id>.json`, `{contentType}`) may give it: the media a whiteboard
 * accepts. Any other record, or one that cannot be read, serves the bytes as `application/octet-stream`.
 */
export const BLOB_RECORD_MEDIA_TYPES: ReadonlySet<string> = new Set(['image/png', 'image/jpeg', 'image/webp', 'image/gif', 'video/mp4', 'video/webm', 'video/quicktime']);

/**
 * Which file of the `_blobs/` folder holds each upload, from the names of the folder's files (in the order the folder
 * lists them): upload id -> file name. An upload is `<id>.<ext>`, unless both a bare `<id>` and its record
 * `<id>.json` are there: then the bare file is the upload. A bare `<id>` with no `<id>.<ext>` beside it is not an
 * upload. Two `<id>.<ext>` files of one id: the last listed wins.
 */
export function blobFileNames(names: Iterable<string>): Map<string, string> {
  const all = new Set(names);
  const files = new Map<string, string>();
  for (const name of all) {
    const match = /^([a-f0-9]{32})\.([a-z0-9]+)$/.exec(name);
    if (!match) continue;
    const id = match[1]!;
    files.set(id, all.has(id) && all.has(id + '.json') ? id : name);
  }
  return files;
}
