/**
 * Prepare uploads in memory. Keep media bytes, orientation and timing intact.
 * MP4 sample tables contain absolute offsets, so remove private fields without
 * moving the following bytes. Reject ambiguous metadata so the caller can
 * re-encode a picture or report an unreadable movie.
 */
type Bytes = Uint8Array;
const view = (b: Bytes) => new DataView(b.buffer, b.byteOffset, b.byteLength);
const latin = new TextDecoder('iso-8859-1');
const read = (b: Bytes, pos: number, length: number) => latin.decode(b.subarray(pos, pos + length));
const geographic = (key: string) => /gps|location|latitude|longitude|geotag/i.test(key);
function check(ok: boolean): asserts ok {
  if (!ok) throw new RangeError('Unreadable media metadata');
}

function crc(bytes: Bytes): number {
  let word = -1;
  for (const n of bytes) {
    word ^= n;
    for (let i = 0; i < 8; i++) word = (word >>> 1) ^ (word & 1 ? 0xedb88320 : 0);
  }
  return ~word >>> 0;
}

function redactXmp(bytes: Bytes): boolean {
  const text = latin.decode(bytes);
  if (!geographic(text.replaceAll('\0', ''))) return false;
  if (/\0[gGlL]\0[pPoOaA]/.test(text)) throw new Error('Wide location field');
  let changed = false;
  const fields = /(?:^|[:<\s])(?:gps\w*|latitude|longitude|location\w*|geotag)\s*(?:=\s*(["'])|>)/gi;
  for (const match of text.matchAll(fields)) {
    const start = match.index + match[0].length;
    const until = text.indexOf(match[1] ?? '<', start);
    check(until !== -1);
    bytes.fill(0x20, start, until);
    changed = true;
  }
  return changed;
}

/** A TIFF value is either in its directory entry or at an offset relative to byte zero. */
function cleanExif(payload: Bytes): boolean {
  const b = read(payload, 0, 6) === 'Exif\0\0' ? payload.subarray(6) : payload;
  const data = view(b);
  const little = read(b, 0, 2) === 'II';
  check(little || read(b, 0, 2) === 'MM');
  const short = (at: number) => data.getUint16(at, little);
  const long = (at: number) => data.getUint32(at, little);
  check(short(2) === 42);
  const unit = [0, 1, 1, 2, 4, 8, 1, 1, 2, 4, 8, 4, 8, 4];
  const pending = [long(4)];
  const visited = new Set<number>();
  let changed = false;
  while (pending.length) {
    const pos = pending.pop()!;
    if (!pos || visited.has(pos)) continue;
    visited.add(pos);
    check(visited.size <= 128 && pos >= 8);
    const end = pos + 2 + short(pos) * 12;
    check(end <= b.length);
    if (end + 4 <= b.length) pending.push(long(end));
    for (let at = pos + 2; at < end; at += 12) {
      const tag = short(at);
      if (tag === 0x8769 || tag === 0xa005) pending.push(long(at + 8));
      if (tag !== 0x8825) continue;
      const gps = long(at + 8);
      if (gps) {
        check(gps >= 8 && (gps < pos || gps >= end));
        const limit = gps + 2 + short(gps) * 12;
        check(limit <= b.length);
        for (let entry = gps + 2; entry < limit; entry += 12) {
          const size = unit[short(entry + 2)];
          check(!!size);
          const n = size * long(entry + 4);
          if (n > 4) {
            const loc = long(entry + 8);
            check(loc >= 8 && loc + n <= b.length);
            b.fill(0, loc, loc + n);
          }
        }
        b.fill(0, gps, limit);
      }
      b.fill(0, at, at + 12);
      changed = true;
    }
  }
  return changed;
}

function png(b: Bytes): boolean {
  const data = view(b);
  let changed = false;
  for (let i = 8; i < b.length;) {
    const end = i + 8 + data.getUint32(i);
    check(end + 4 <= b.length);
    const payload = b.subarray(i + 8, end);
    const kind = read(b, i + 4, 4);
    let dirty = false;
    if (kind === 'eXIf') dirty = cleanExif(payload);
    if (['iTXt', 'tEXt', 'zTXt'].includes(kind)) {
      const split = payload.indexOf(0);
      const key = read(payload, 0, split < 0 ? payload.length : split);
      const compressed = kind === 'zTXt' || (kind === 'iTXt' && payload[split + 1] === 1);
      if (geographic(key) || /raw profile type/i.test(key) || (compressed && /exif|xmp/i.test(key))) {
        b.set([0x77, 0x62, 0x50, 0x64], i + 4); // Private padding.
        payload.fill(0);
        dirty = true;
      } else if (!compressed) dirty = redactXmp(payload);
    }
    if (dirty) {
      data.setUint32(end, crc(b.subarray(i + 4, end)));
      changed = true;
    }
    if (kind === 'IEND') break;
    i = end + 4;
  }
  return changed;
}

/** The header of a JPEG segment carrying part of a long XMP packet; a 32-character id and two lengths follow it. */
const XMP_EXTENSION = 'http://ns.adobe.com/xmp/extension/\0';

/** Redacts an XMP packet split over several pieces as one, so a field cut at a piece's end is found too. */
function redactSplitXmp(pieces: readonly Bytes[]): boolean {
  if (pieces.length === 0) return false;
  const whole = new Uint8Array(pieces.reduce((sum, piece) => sum + piece.length, 0));
  let at = 0;
  for (const piece of pieces) {
    whole.set(piece, at);
    at += piece.length;
  }
  if (!redactXmp(whole)) return false;
  at = 0;
  for (const piece of pieces) {
    piece.set(whole.subarray(at, at + piece.length));
    at += piece.length;
  }
  return true;
}

function jpeg(b: Bytes): boolean {
  const data = view(b);
  const extension: Bytes[] = [];
  let changed = false;
  let p = 2;
  while (p < b.length) {
    check(b[p] === 0xff);
    while (b[p] === 0xff) p++;
    const marker = b[p++]!;
    if (marker === 0xda || marker === 0xd9) break;
    if (marker === 1 || (marker >= 0xd0 && marker <= 0xd8)) continue;
    const n = data.getUint16(p);
    check(n >= 2 && n + p <= b.length);
    if (marker === 0xe1 || marker === 0xed) {
      const segment = b.subarray(p + 2, p + n);
      if (read(segment, 0, 6) === 'Exif\0\0') changed = cleanExif(segment) || changed;
      else if (marker === 0xe1 && read(segment, 0, XMP_EXTENSION.length) === XMP_EXTENSION) extension.push(segment.subarray(XMP_EXTENSION.length + 40));
      else changed = redactXmp(segment) || changed;
    }
    p += n;
  }
  changed = redactSplitXmp(extension) || changed;
  // Some phones append a short movie after the photograph.
  const text = latin.decode(b);
  const end = text.indexOf('\xff\xd9', p - 2);
  const movie = end >= 0 ? text.indexOf('ftyp', end + 2) : -1;
  if (movie > 4) changed = movieBoxes(b.subarray(movie - 4)) || changed;
  return changed;
}

function webp(b: Bytes): boolean {
  const data = view(b);
  let changed = false;
  for (let p = 12; p + 8 <= b.length;) {
    const kind = read(b, p, 4);
    const n = data.getUint32(p + 4, true);
    check(p + n + 8 <= b.length);
    const body = b.subarray(p + 8, p + n + 8);
    if (kind === 'EXIF') changed = cleanExif(body) || changed;
    if (kind === 'XMP ') changed = redactXmp(body) || changed;
    p += n + 8 + (n % 2);
  }
  return changed;
}

interface Chunk {
  start: number;
  data: number;
  end: number;
  id: number;
}

function movieBoxes(b: Bytes): boolean {
  const data = view(b);
  const kind = (box: Chunk) => read(b, box.start + 4, 4);
  let budget = 120_000;
  const boxes = (start: number, end: number): Chunk[] => {
    const list: Chunk[] = [];
    for (let p = start; p + 8 <= end;) {
      check(--budget > 0);
      const word = data.getUint32(p);
      const size = word === 0 ? end - p : word === 1 ? Number(data.getBigUint64(p + 8)) : word;
      const header = word === 1 ? 16 : 8;
      check(size >= header && p + size <= end);
      list.push({ start: p, data: p + header, end: p + size, id: data.getUint32(p + 4) });
      p += size;
    }
    return list;
  };
  let changed = false;
  const pad = (box: Chunk): void => {
    b.set([102, 114, 101, 101], box.start + 4);
    b.fill(0, box.data, box.end);
    changed = true;
  };
  const children = new Set(['moov', 'trak', 'udta', 'mdia', 'minf', 'moof', 'traf']);
  const scan = (list: Chunk[], depth: number): void => {
    check(depth < 32);
    const privateFields = new Set<number>();
    for (const box of list) {
      if (kind(box) !== 'keys') continue;
      check(box.data + 8 <= box.end);
      const names = boxes(box.data + 8, box.end);
      check(names.length === data.getUint32(box.data + 4));
      names.forEach((name, i) => {
        if (geographic(read(b, name.data, name.end - name.data))) privateFields.add(i + 1);
      });
    }
    for (const box of list) {
      const type = kind(box);
      if (type === '\u00a9xyz' || type === '@xyz' || type === 'loci') pad(box);
      else if (type === 'meta') {
        const bytes = read(b, box.data + 4, 4) === 'hdlr' ? 0 : 4;
        scan(boxes(box.data + bytes, box.end), depth + 1);
      } else if (type === 'ilst') {
        for (const item of boxes(box.data, box.end)) {
          if (privateFields.has(item.id) || ['\u00a9xyz', '@xyz', 'loci'].includes(kind(item))) pad(item);
          else if (kind(item) === '----') {
            const fields = boxes(item.data, item.end);
            if (fields.some(f => kind(f) === 'name' && geographic(read(b, f.data, f.end - f.data)))) pad(item);
          }
        }
      } else if (children.has(type)) scan(boxes(box.data, box.end), depth + 1);
      else if (type === 'XMP_' || type === 'xml ' || type === 'uuid') {
        const value = b.subarray(box.data + (type === 'uuid' ? 16 : 0), box.end);
        if (geographic(latin.decode(value).replaceAll('\0', ''))) pad(box);
      }
    }
  };
  scan(boxes(0, b.length), 0);
  return changed;
}

/** Read EBML variable-length integers. Only a size drops its leading marker bit. */
function ebmlNumber(b: Bytes, offset: number, size: boolean): [number, number] {
  const first = b[offset]!;
  const width = Math.clz32(first) - 23;
  check(width > 0 && width <= (size ? 8 : 4) && offset + width <= b.length);
  const mask = 0xff >>> width;
  let value = size ? first & mask : first;
  let unknown = size && value === mask;
  for (let i = 1; i < width; i++) {
    value = value * 256 + b[offset + i]!;
    if (b[offset + i] !== 255) unknown = false;
  }
  check(unknown || Number.isSafeInteger(value));
  return [unknown ? -1 : value, offset + width];
}

function webm(b: Bytes): boolean {
  const TAGS = 0x1254c367, TAG = 0x7373, FIELD = 0x67c8, NAME = 0x45a3;
  const SEGMENT = 0x18538067, CLUSTER = 0x1f43b675;
  let budget = 120_000;
  const children = (start: number, end: number): Chunk[] => {
    const list: Chunk[] = [];
    for (let p = start; p < end;) {
      check(--budget > 0);
      const [id, sizeIndex] = ebmlNumber(b, p, false);
      const [length, data] = ebmlNumber(b, sizeIndex, true);
      let limit = length < 0 ? end : data + length;
      if (length < 0 && id === CLUSTER) {
        // Live recordings sometimes leave the cluster open. Walk its blocks
        // until the next segment-level item instead of searching inside frames.
        for (let at = data; at < end;) {
          check(--budget > 0);
          const [key, next] = ebmlNumber(b, at, false);
          if (key === TAGS || key === CLUSTER || key === 0x1c53bb6b) { limit = at; break; }
          const [n, first] = ebmlNumber(b, next, true);
          check(n >= 0 && first + n <= end);
          at = first + n;
        }
      } else check(length >= 0 || id === SEGMENT);
      check(limit <= end);
      list.push({ id, start: p, data, end: limit });
      p = limit;
    }
    return list;
  };
  const visit = (parent: Chunk, depth: number): boolean => {
    check(depth < 32);
    const nodes = children(parent.data, parent.end);
    if (parent.id === FIELD && nodes.some(n => n.id === NAME && geographic(read(b, n.data, n.end - n.data)))) {
      // SimpleTag has a two-byte id. A Void can use one more size byte.
      const width = parent.data - parent.start - 1;
      check(width <= 8);
      let length = parent.end - parent.data;
      b[parent.start] = 0xec;
      for (let i = width; i > 0; i--) {
        b[parent.start + i] = length % 256;
        length = Math.floor(length / 256);
      }
      b[parent.start + 1] = b[parent.start + 1]! | (0x100 >> width);
      b.fill(0, parent.data, parent.end);
      return true;
    }
    let changed = false;
    for (const child of nodes) {
      if ([SEGMENT, TAGS, TAG, FIELD].includes(child.id)) changed = visit(child, depth + 1) || changed;
    }
    if (changed) {
      for (const n of nodes) if (n.id === 0xbf && n.end - n.data === 4) b[n.start] = 0xec;
    }
    return changed;
  };
  return visit({ start: 0, data: 0, end: b.length, id: 0 }, 0);
}

export async function withoutLocation(file: Blob): Promise<Blob> {
  const b = new Uint8Array(await file.arrayBuffer());
  const magic = read(b, 0, 4);
  let changed: boolean;
  if (b[0] === 137 && read(b, 1, 3) === 'PNG') changed = png(b);
  else if (magic.startsWith('\xff\xd8')) changed = jpeg(b);
  else if (magic === 'RIFF' && read(b, 8, 4) === 'WEBP') changed = webp(b);
  else if (magic === '\x1aE\xdf\xa3') changed = webm(b);
  else if (read(b, 4, 4) === 'ftyp' && file.type.startsWith('video/')) changed = movieBoxes(b);
  else if (magic === 'GIF8') changed = redactXmpInGif(b);
  else throw new Error('Unknown upload container');
  return changed ? new Blob([b], { type: file.type }) : file;
}

function redactXmpInGif(b: Bytes): boolean {
  // A GIF application extension is a sequence of sub-blocks ending with a zero.
  let p = 13 + ((b[10]! & 128) ? 6 << (b[10]! & 7) : 0);
  let changed = false;
  while (p < b.length && b[p] !== 0x3b) {
    const tag = b[p++];
    let metadata = false;
    if (tag === 0x21) {
      const app = b[p++];
      metadata = app === 0xff && read(b, p + 1, 11) === 'XMP DataXMP';
    } else if (tag === 0x2c) {
      const packed = b[p + 8]!;
      p += 10 + (packed & 128 ? 6 << (packed & 7) : 0);
    } else throw new Error('Unknown GIF block');
    if (metadata) p += 1 + b[p]!;
    for (;;) {
      const size = b[p++]!;
      check(p + size <= b.length);
      if (!size) break;
      if (metadata) {
        b.fill(0x20, p, p + size);
        changed = true;
      }
      p += size;
    }
  }
  return changed;
}
