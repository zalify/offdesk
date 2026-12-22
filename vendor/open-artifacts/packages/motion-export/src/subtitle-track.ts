/**
 * Add a selectable QuickTime text track to a finished, non-fragmented movie.
 * Keeping media at its original file addresses preserves every chunk index. Only
 * the movie directory and the new text bytes are materialized in memory.
 */
import type { SubtitleSample } from './subtitle-timing.ts';

type Bytes = Uint8Array<ArrayBuffer>;
const utf8 = new TextEncoder();
const tag = (text: string): Bytes => utf8.encode(text);
const zero = (size: number): Bytes => new Uint8Array(size);
const fail = (): never => {
  throw new Error('Cannot add a subtitle track to this movie. Try captions on the picture or save the subtitles separately.');
};
const ints = (...values: number[]): Bytes => {
  const out = zero(values.length * 4);
  const view = new DataView(out.buffer);
  for (const [n, v] of values.entries()) {
    if (!Number.isSafeInteger(v) || v < 0 || v > 0xffffffff) fail();
    view.setUint32(4 * n, v);
  }
  return out;
};
const shorts = (...values: number[]): Bytes => {
  const out = zero(values.length * 2);
  const view = new DataView(out.buffer);
  values.forEach((n, i) => view.setUint16(2 * i, n));
  return out;
};
const join = (parts: readonly Bytes[]): Bytes => {
  const out = zero(parts.reduce((n, part) => n + part.length, 0));
  let at = 0;
  for (const part of parts) {
    out.set(part, at);
    at += part.length;
  }
  return out;
};
const box = (type: string, ...parts: Bytes[]): Bytes => join([ints(8 + parts.reduce((n, p) => n + p.length, 0)), tag(type), ...parts]);
const full = (type: string, ...parts: Bytes[]): Bytes => box(type, ints(0), ...parts);

const languages: Record<string, string> = {
  en: 'eng',
  es: 'spa',
  fr: 'fra',
  de: 'deu',
  it: 'ita',
  pt: 'por',
  ru: 'rus',
  ja: 'jpn',
  ko: 'kor',
  zh: 'zho',
  ar: 'ara',
  fa: 'fas',
  he: 'heb',
  uk: 'ukr',
  tr: 'tur',
  hi: 'hin',
  bn: 'ben',
  th: 'tha',
  id: 'ind',
  ms: 'msa',
  vi: 'vie',
  da: 'dan',
  sv: 'swe',
  no: 'nor',
  nb: 'nob',
  nl: 'nld',
  fi: 'fin',
  pl: 'pol',
  ro: 'ron',
  hu: 'hun',
  cs: 'ces',
  el: 'ell',
  ca: 'cat',
  sk: 'slk',
  ta: 'tam',
  ur: 'urd',
  te: 'tel',
  gu: 'guj',
  mr: 'mar',
  sw: 'swa',
  tl: 'tgl',
  yue: 'yue',
};
export function subtitleLanguage(samples: readonly SubtitleSample[]): string {
  const tags = new Set<string>();
  for (const { text, lang } of samples) {
    if (!text || !lang) continue;
    const code = lang.toLowerCase().split(/[-_]/)[0]!;
    tags.add(languages[code] ?? (/^[a-z]{3}$/.test(code) ? code : 'und'));
  }
  return tags.size === 1 ? [...tags][0]! : 'und';
}
const packLanguage = (language: string): number => Array.from(language).reduce((n, c) => 32 * n + c.charCodeAt(0) - 96, 0);

interface Atom {
  start: number;
  size: number;
  type: string;
}
function atom(bytes: Bytes, start: number, limit: number): Atom {
  if (bytes.length < 8) return fail();
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.length);
  const small = view.getUint32(0);
  const size = small === 1 && bytes.length >= 16 ? Number(view.getBigUint64(8)) : small;
  if (size < 8 || start + size > limit || !Number.isSafeInteger(size)) return fail();
  return { start, size, type: String.fromCharCode(...bytes.subarray(4, 8)) };
}
async function directory(movie: Blob): Promise<Atom> {
  for (let start = 0; start < movie.size; ) {
    const head = new Uint8Array(await movie.slice(start, start + 16).arrayBuffer());
    const part = atom(head, start, movie.size);
    if (part.type === 'moov') return part;
    start += part.size;
  }
  return fail();
}
function find(bytes: Bytes, kind: string): Bytes {
  for (let start = 8; start < bytes.length; ) {
    const { type, size } = atom(bytes.subarray(start), start, bytes.length);
    if (type === kind) return bytes.subarray(start, start + size);
    start += size;
  }
  return fail();
}
function textPacket(text: string): Bytes {
  const bytes = tag(text);
  if (bytes.length > 65535) fail();
  return join([shorts(bytes.length), bytes]);
}
function entry(): Bytes {
  const face = tag('Arial');
  const fonts = box('ftab', shorts(1, 1), Uint8Array.of(face.length), face);
  return box('tx3g', zero(6), shorts(1), ints(0), Uint8Array.of(1, 255, 0, 0, 0, 255), zero(8), shorts(0, 0, 1, 16), ints(0xffffffff), fonts);
}
function makeTrack(samples: readonly SubtitleSample[], packets: Bytes[], id: number, offset: number, scale: number): Bytes {
  const duration = samples.at(-1)!.end;
  const matrix = ints(65536, 0, 0, 0, 65536, 0, 0, 0, 1073741824);
  const header = box('tkhd', ints(3, 0, 0, id, 0, Math.round((duration * scale) / 1000)), zero(8), shorts(0, 3, 0, 0), matrix, zero(8));
  const mediaHeader = full('mdhd', ints(0, 0, 1000, duration), shorts(packLanguage(subtitleLanguage(samples)), 0));
  const handler = full('hdlr', ints(0), tag('sbtl'), zero(12), tag('Subtitles\0'));
  const data = box('dinf', full('dref', ints(1), box('url ', ints(1))));
  const count = samples.length;
  const table = box(
    'stbl',
    full('stsd', ints(1), entry()),
    full('stts', ints(count), join(samples.map((s) => ints(1, s.end - s.start)))),
    full('stsc', ints(1, 1, count, 1)),
    full('stsz', ints(0, count), join(packets.map((bytes) => ints(bytes.length)))),
    full('stco', ints(1, offset)),
  );
  return box('trak', header, box('mdia', mediaHeader, handler, box('minf', full('nmhd'), data, table)));
}
export async function withSubtitles(movie: Blob, samples: readonly SubtitleSample[]): Promise<Blob> {
  if (!samples.some((s) => s.text)) return movie;
  const { start, size } = await directory(movie);
  const index = new Uint8Array(await movie.slice(start, start + size).arrayBuffer());
  const header = find(index, 'mvhd');
  if (header.length < 108 || header[8]! > 1 || (index[3] === 1 && index[0] === 0 && index[1] === 0 && index[2] === 0)) fail();
  const view = new DataView(header.buffer, header.byteOffset, header.length);
  const scale = view.getUint32(header[8] === 0 ? 20 : 28);
  const id = view.getUint32(header.length - 4);
  if (!scale || !id || id === 0xffffffff) fail();
  view.setUint32(header.length - 4, id + 1);
  const packets = samples.map((s) => textPacket(s.text));
  const media = box('mdat', join(packets));
  const track = makeTrack(samples, packets, id, movie.size + 8, scale);
  const revised = box('moov', index.subarray(8), track);
  return new Blob([movie.slice(0, start), ints(size), tag('free'), zero(size - 8), movie.slice(start + size), media, revised], {
    type: movie.type,
  });
}
