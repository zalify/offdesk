/** Read QuickTime/ISO movie tags and Matroska SimpleTags, without decoding video. */
import type { Metadata } from './media-privacy.ts';

interface Part { at: number; body: number; end: number }
interface Atom extends Part { name: string }
interface ElementTag extends Part { id: number }
const positionKey = /(?:^|[. :_-])(?:location|gps|geotag)/i;

function* boxes(m: Metadata, start: number, limit: number): Generator<Atom> {
  for (let at = start; at + 8 <= limit;) {
    const short = m.view.getUint32(at);
    const name = m.text(at + 4, 4);
    const body = at + (short === 1 ? 16 : 8);
    const length = short === 1 ? Number(m.view.getBigUint64(at + 8)) : short;
    const end = length === 0 ? limit : at + length;
    m.check(end >= body && end <= limit);
    yield { at, body, end, name };
    at = end;
  }
}

function clearAtom(m: Metadata, item: Atom): void {
  // Reclaim the space without shifting the media offsets referenced by sample tables.
  m.bytes.set([0x66, 0x72, 0x65, 0x65], item.at + 4);
  m.erase(item.body, item.end);
}

function quickTime(m: Metadata, start: number, limit: number, depth: number): void {
  m.check(depth < 16);
  const lists: Atom[] = [];
  const positions = new Set<number>();
  for (const item of boxes(m, start, limit)) {
    const { name, body, end } = item;
    switch (name) {
      case 'moov': case 'udta': case 'trak': case 'mdia': case 'minf': case 'meco':
        quickTime(m, body, end, depth + 1);
        break;
      case 'meta': {
        // The ISO variant prefixes the child boxes with version and flags.
        const full = m.view.getUint32(body) <= 7;
        quickTime(m, body + (full ? 4 : 0), end, depth + 1);
        break;
      }
      case 'keys': {
        m.check(body + 8 <= end);
        let index = 0;
        for (const key of boxes(m, body + 8, end)) {
          index++;
          if (positionKey.test(m.text(key.body, key.end - key.body))) positions.add(index);
        }
        m.check(index === m.view.getUint32(body + 4));
        break;
      }
      case 'ilst': lists.push(item); break;
      case '\u00a9xyz': case '@xyz': case 'loci': clearAtom(m, item); break;
      case 'xml ': case 'XMP_': m.xml(body, end); break;
      case 'uuid':
        if (end - body >= 16 && m.view.getUint32(body) === 0xbe7acfcb && m.view.getUint32(body + 4) === 0x97a942e8 && m.view.getUint32(body + 8) === 0x9c719994 && m.view.getUint32(body + 12) === 0x91e3afac) m.xml(body + 16, end);
        break;
      case 'ftyp':
        m.check(!/^(?:avif|avis|hei.|mif.|msf.)/i.test(m.text(body, 4)));
        break;
    }
  }
  for (const list of lists) {
    for (const entry of boxes(m, list.body, list.end)) {
      if (positions.has(m.view.getUint32(entry.at + 4)) || ['\u00a9xyz', '@xyz', 'loci'].includes(entry.name)) clearAtom(m, entry);
      else if (entry.name === '----') {
        for (const value of boxes(m, entry.body, entry.end)) {
          if (value.name === 'name' && positionKey.test(m.text(value.body + 4, value.end - value.body - 4))) {
            clearAtom(m, entry);
            break;
          }
        }
      }
    }
  }
}

/** EBML variable-length numbers include the marker in element IDs but exclude it in sizes. */
function* tags(m: Metadata, start: number, limit: number): Generator<ElementTag> {
  let pos = start;
  const number = (id: boolean): number => {
    const first = m.bytes[pos++]!;
    const size = Math.clz32(first) - 23;
    m.check(first && size <= (id ? 4 : 8) && pos + size - 1 <= limit);
    let n = id ? first : first & (255 >> size);
    for (let i = 1; i < size; i++) n = n * 256 + m.bytes[pos++]!;
    return n === 2 ** (size * 7) - 1 && !id ? -1 : n;
  };
  while (pos < limit) {
    const at = pos;
    const id = number(true);
    const n = number(false);
    const end = n === -1 ? limit : pos + n;
    m.check(end <= limit && (n >= 0 || id === 0x18538067 || id === 0x1f43b675));
    yield { id, at, body: pos, end };
    pos = end;
  }
}

function matroska(m: Metadata, start: number, limit: number, depth: number, privateTag = false): boolean {
  m.check(depth <= 16);
  const children = [...tags(m, start, limit)];
  const here = privateTag || children.some(el => el.id === 0x45a3 && positionKey.test(m.text(el.body, el.end - el.body)));
  let dirty = false;
  for (const child of children) {
    const { id, body, end } = child;
    if (id === 0x18538067 || id === 0x1254c367 || id === 0x7373 || id === 0x67c8) {
      if (matroska(m, body, end, depth + 1, here)) dirty = true;
    } else if (here && (id === 0x4487 || id === 0x4485)) {
      m.erase(body, end, id === 0x4487 ? 32 : 0);
      dirty = true;
    }
  }
  const crc = children[0];
  if (dirty && crc?.id === 0xbf && crc.end - crc.body === 4) m.checksum(crc.end, limit, crc.body, true);
  return dirty;
}

export function cleanMovie(m: Metadata): void {
  if (m.view.getUint32(0) === 0x1a45dfa3) matroska(m, 0, m.bytes.length, 0);
  else quickTime(m, 0, m.bytes.length, 0);
}
