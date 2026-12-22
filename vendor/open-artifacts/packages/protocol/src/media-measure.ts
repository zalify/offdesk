/**
 * Measuring media from its bytes: an audio file's seconds (WAV from its header, MP3 from its frames), a picture's
 * pixels (PNG, JPEG, GIF, WebP) and a video's pixels, seconds and whether it has sound (MP4 and QuickTime, from their
 * `moov` box). What the daemon says of a media call's files and what `upload` says of an upload, so neither has to
 * believe what a source reported. Pure: no Node or DOM APIs, a few reads of the bytes.
 */

/** Seconds rounded up to a hundredth. */
const hundredths = (seconds: number): number => Math.ceil(seconds * 100 - 1e-9) / 100;

const view = (bytes: Uint8Array): DataView => new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
const ascii = (bytes: Uint8Array, at: number, length: number): string => {
  let out = '';
  for (let i = at; i < at + length && i < bytes.length; i++) out += String.fromCharCode(bytes[i]!);
  return out;
};

const MEDIA_EXTENSIONS: Readonly<Record<string, string>> = {
  'audio/wav': 'wav',
  'audio/x-wav': 'wav',
  'audio/wave': 'wav',
  'audio/mpeg': 'mp3',
  'audio/mp3': 'mp3',
  'audio/mp4': 'm4a',
  'audio/x-m4a': 'm4a',
  'audio/aac': 'aac',
  'audio/webm': 'webm',
  'audio/ogg': 'ogg',
  'audio/flac': 'flac',
  'audio/x-flac': 'flac',
  'video/mp4': 'mp4',
  'video/webm': 'webm',
  'video/quicktime': 'mov',
  'image/png': 'png',
  'image/jpeg': 'jpg',
  'image/webp': 'webp',
  'image/gif': 'gif',
};

/** The file extension for an input or output of a media call. */
export function mediaExtension(mime: string, fallback = 'bin'): string {
  const type = mime.split(';')[0]!.trim().toLowerCase();
  return Object.hasOwn(MEDIA_EXTENSIONS, type) ? MEDIA_EXTENSIONS[type]! : fallback;
}

/** The type of a picture from its first bytes (PNG, JPEG, WebP, GIF), or null. */
export function sniffImage(bytes: Uint8Array): string | null {
  if (bytes.length >= 8 && bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47) return 'image/png';
  if (bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return 'image/jpeg';
  if (bytes.length >= 12 && ascii(bytes, 0, 4) === 'RIFF' && ascii(bytes, 8, 4) === 'WEBP') return 'image/webp';
  if (bytes.length >= 6 && ascii(bytes, 0, 3) === 'GIF') return 'image/gif';
  return null;
}

/** The type of a sound from its first bytes (MP3 with an ID3 tag or a frame sync, WAV), or null. */
export function sniffAudio(bytes: Uint8Array): string | null {
  if (bytes.length >= 3 && ascii(bytes, 0, 3) === 'ID3') return 'audio/mpeg';
  // A frame sync (11 bits set) with a layer (AAC's ADTS has none).
  if (bytes.length >= 2 && bytes[0] === 0xff && (bytes[1]! & 0xe0) === 0xe0 && (bytes[1]! & 0x06) !== 0) return 'audio/mpeg';
  if (bytes.length >= 12 && ascii(bytes, 0, 4) === 'RIFF' && ascii(bytes, 8, 4) === 'WAVE') return 'audio/wav';
  return null;
}

/** The type of a video from its first bytes (MP4, QuickTime, WebM), or null. */
export function sniffVideo(bytes: Uint8Array): string | null {
  if (bytes.length >= 12 && ascii(bytes, 4, 4) === 'ftyp') return ascii(bytes, 8, 4) === 'qt  ' ? 'video/quicktime' : 'video/mp4';
  if (bytes.length >= 4 && bytes[0] === 0x1a && bytes[1] === 0x45 && bytes[2] === 0xdf && bytes[3] === 0xa3) return 'video/webm';
  return null;
}

/** Prefer a recognizable file header. MP4 and WebM can also contain audio alone, so keep the declared family. */
export function mediaContentType(bytes: Uint8Array, fallback: string): string {
  const type = fallback.split(';')[0]!.trim().toLowerCase();
  return sniffImage(bytes) ?? sniffAudio(bytes) ?? (type.startsWith('video/') ? sniffVideo(bytes) : null) ?? type;
}

/** A WAV's seconds: its `data` chunk over its byte rate. Null when it is not a WAV or says no rate. */
export function wavSeconds(bytes: Uint8Array): number | null {
  if (bytes.length < 12 || ascii(bytes, 0, 4) !== 'RIFF' || ascii(bytes, 8, 4) !== 'WAVE') return null;
  const data = view(bytes);
  let byteRate = 0;
  let at = 12;
  while (at + 8 <= bytes.length) {
    const id = ascii(bytes, at, 4);
    const size = data.getUint32(at + 4, true);
    if (id === 'fmt ' && at + 20 <= bytes.length) byteRate = data.getUint32(at + 16, true);
    if (id === 'data') {
      if (!byteRate) return null;
      // A streamed WAV may say 0 or more than it holds: what is there counts.
      const held = Math.min(size === 0 || size === 0xffffffff ? Number.POSITIVE_INFINITY : size, bytes.length - at - 8);
      return hundredths(held / byteRate);
    }
    at += 8 + size + (size % 2);
  }
  return null;
}

const MP3_BITRATES: Record<string, number[]> = {
  // [version][layer]: kbit/s by index 1..14 (MPEG-1, MPEG-2/2.5)
  '1-1': [32, 64, 96, 128, 160, 192, 224, 256, 288, 320, 352, 384, 416, 448],
  '1-2': [32, 48, 56, 64, 80, 96, 112, 128, 160, 192, 224, 256, 320, 384],
  '1-3': [32, 40, 48, 56, 64, 80, 96, 112, 128, 160, 192, 224, 256, 320],
  '2-1': [32, 48, 56, 64, 80, 96, 112, 128, 144, 160, 176, 192, 224, 256],
  '2-2': [8, 16, 24, 32, 40, 48, 56, 64, 80, 96, 112, 128, 144, 160],
  '2-3': [8, 16, 24, 32, 40, 48, 56, 64, 80, 96, 112, 128, 144, 160],
};
const MP3_RATES: Record<number, number[]> = { 3: [44100, 48000, 32000], 2: [22050, 24000, 16000], 0: [11025, 12000, 8000] };

interface Mp3Frame {
  length: number;
  samples: number;
  rate: number;
  /** MPEG-1 (else 2 or 2.5). */
  v1: boolean;
  mono: boolean;
}

/** The MPEG audio frame whose header starts at `at`, or null. */
function mp3Frame(bytes: Uint8Array, at: number): Mp3Frame | null {
  if (at + 4 > bytes.length || bytes[at] !== 0xff || (bytes[at + 1]! & 0xe0) !== 0xe0) return null;
  const versionBits = (bytes[at + 1]! >> 3) & 3; // 0: 2.5, 2: 2, 3: 1
  const layerBits = (bytes[at + 1]! >> 1) & 3; // 1: III, 2: II, 3: I
  if (versionBits === 1 || layerBits === 0) return null;
  const bitrateIndex = bytes[at + 2]! >> 4;
  const rateIndex = (bytes[at + 2]! >> 2) & 3;
  if (bitrateIndex === 0 || bitrateIndex === 15 || rateIndex === 3) return null;
  const padding = (bytes[at + 2]! >> 1) & 1;
  const v1 = versionBits === 3;
  const layer = 4 - layerBits;
  const kbps = MP3_BITRATES[`${v1 ? 1 : 2}-${layer}`]![bitrateIndex - 1]!;
  const rate = MP3_RATES[versionBits]![rateIndex]!;
  const samples = layer === 1 ? 384 : layer === 2 ? 1152 : v1 ? 1152 : 576;
  const length = layer === 1 ? (Math.floor((12 * kbps * 1000) / rate) + padding) * 4 : Math.floor(((samples / 8) * kbps * 1000) / rate) + padding;
  if (length < 4) return null;
  return { length, samples, rate, v1, mono: bytes[at + 3]! >> 6 === 3 };
}

/** Where the audio of an MP3 starts: after an ID3v2 tag. */
function id3End(bytes: Uint8Array): number {
  if (bytes.length < 10 || ascii(bytes, 0, 3) !== 'ID3') return 0;
  const size = ((bytes[6]! & 0x7f) << 21) | ((bytes[7]! & 0x7f) << 14) | ((bytes[8]! & 0x7f) << 7) | (bytes[9]! & 0x7f);
  return 10 + size + (bytes[5]! & 0x10 ? 10 : 0);
}

/** An MP3's seconds: from its Xing/Info or VBRI header when it has one, else by walking its frames. Null when it is not one. */
export function mp3Seconds(bytes: Uint8Array): number | null {
  let at = id3End(bytes);
  // The first frame: the next header followed by another where its length says (so a stray 0xFF in a tag is passed over).
  let first: Mp3Frame | null = null;
  for (let scan = 0; at + 4 <= bytes.length && scan < 64 * 1024; at++, scan++) {
    const frame = mp3Frame(bytes, at);
    if (frame && (at + frame.length + 4 > bytes.length || mp3Frame(bytes, at + frame.length))) {
      first = frame;
      break;
    }
  }
  if (!first) return null;
  const data = view(bytes);
  // Xing / Info: after the side information.
  const side = first.v1 ? (first.mono ? 17 : 32) : first.mono ? 9 : 17;
  const xing = at + 4 + side;
  const tag = ascii(bytes, xing, 4);
  const end = Math.min(at + first.length, bytes.length);
  if ((tag === 'Xing' || tag === 'Info') && xing + 12 <= end) {
    const flags = data.getUint32(xing + 4);
    const frames = flags & 1 ? data.getUint32(xing + 8) : 0;
    if (frames > 0) {
      const samples = frames * first.samples;
      // The optional byte count, seek table and quality field precede the encoder tag.
      const encoder = xing + 12 + (flags & 2 ? 4 : 0) + (flags & 4 ? 100 : 0) + (flags & 8 ? 4 : 0);
      if (encoder + 24 <= end && ['LAME', 'Lavf', 'Lavc'].includes(ascii(bytes, encoder, 4))) {
        // Two 12-bit sample counts describe the delay at the start and padding at the end.
        const packed = (data.getUint16(encoder + 21) << 8) | bytes[encoder + 23]!;
        const skip = (packed >> 12) + (packed & 0xfff);
        if (skip < samples) return hundredths((samples - skip) / first.rate);
      }
      return hundredths(samples / first.rate);
    }
  }
  // VBRI: 32 bytes after the header.
  if (ascii(bytes, at + 36, 4) === 'VBRI' && at + 36 + 18 <= bytes.length) {
    const frames = data.getUint32(at + 36 + 14);
    if (frames > 0) return hundredths((frames * first.samples) / first.rate);
  }
  let seconds = 0;
  let count = 0;
  while (at + 4 <= bytes.length) {
    const frame = mp3Frame(bytes, at);
    if (!frame) break;
    seconds += frame.samples / frame.rate;
    count++;
    at += frame.length;
  }
  return count ? hundredths(seconds) : null;
}

/** An audio file's seconds (WAV or MP3), or null when it cannot be measured. */
export function audioSeconds(bytes: Uint8Array, mime?: string): number | null {
  const type = (mime ?? '').split(';')[0]!.trim().toLowerCase();
  if (type === 'audio/mpeg' || type === 'audio/mp3') return mp3Seconds(bytes) ?? wavSeconds(bytes);
  return wavSeconds(bytes) ?? mp3Seconds(bytes);
}

/** A picture's pixels and media type. */
export interface ImageSize {
  w: number;
  h: number;
  mime: 'image/png' | 'image/jpeg' | 'image/gif' | 'image/webp';
}

/** A picture's pixels (PNG, JPEG, GIF, WebP), or null when it is none of these or its header is cut short. */
export function imageSize(bytes: Uint8Array): ImageSize | null {
  if (bytes.length < 12) return null;
  const data = view(bytes);
  // PNG: the IHDR chunk first.
  if (bytes[0] === 0x89 && ascii(bytes, 1, 3) === 'PNG' && bytes.length >= 24 && ascii(bytes, 12, 4) === 'IHDR') {
    return { w: data.getUint32(16), h: data.getUint32(20), mime: 'image/png' };
  }
  // GIF: the logical screen.
  if (ascii(bytes, 0, 4) === 'GIF8') return { w: data.getUint16(6, true), h: data.getUint16(8, true), mime: 'image/gif' };
  // WebP: VP8 (lossy), VP8L (lossless) or VP8X (extended).
  if (ascii(bytes, 0, 4) === 'RIFF' && ascii(bytes, 8, 4) === 'WEBP' && bytes.length >= 30) {
    const chunk = ascii(bytes, 12, 4);
    if (chunk === 'VP8 ') return { w: data.getUint16(26, true) & 0x3fff, h: data.getUint16(28, true) & 0x3fff, mime: 'image/webp' };
    if (chunk === 'VP8L') {
      const b = (i: number): number => bytes[21 + i]!;
      return { w: 1 + (((b(1) & 0x3f) << 8) | b(0)), h: 1 + (((b(3) & 0xf) << 10) | (b(2) << 2) | ((b(1) & 0xc0) >> 6)), mime: 'image/webp' };
    }
    if (chunk === 'VP8X') {
      const u24 = (i: number): number => bytes[i]! | (bytes[i + 1]! << 8) | (bytes[i + 2]! << 16);
      return { w: 1 + u24(24), h: 1 + u24(27), mime: 'image/webp' };
    }
    return null;
  }
  // JPEG: the first start-of-frame marker.
  if (bytes[0] === 0xff && bytes[1] === 0xd8) {
    let at = 2;
    while (at + 4 <= bytes.length) {
      if (bytes[at] !== 0xff) return null;
      const marker = bytes[at + 1]!;
      if (marker === 0xff) {
        at++;
        continue;
      }
      if (marker === 0xd8 || marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)) {
        at += 2;
        continue;
      }
      const length = data.getUint16(at + 2);
      const sof = marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc;
      if (sof && at + 9 <= bytes.length) return { w: data.getUint16(at + 7), h: data.getUint16(at + 5), mime: 'image/jpeg' };
      if (length < 2) return null;
      at += 2 + length;
    }
  }
  return null;
}

/** A video's pixels (its picture track's, as shown), seconds, and whether it has a sound track. */
export interface VideoInfo {
  w: number;
  h: number;
  dur: number;
  audio: boolean;
}

/** The boxes inside `[from, to)` of an MP4: each one's type and where its body is. */
function* boxes(bytes: Uint8Array, data: DataView, from: number, to: number): Generator<{ type: string; body: number; end: number }> {
  let at = from;
  while (at + 8 <= to) {
    let size = data.getUint32(at);
    const type = ascii(bytes, at + 4, 4);
    let body = at + 8;
    if (size === 1) {
      if (at + 16 > to) return;
      const large = data.getUint32(at + 8) * 2 ** 32 + data.getUint32(at + 12);
      size = large;
      body = at + 16;
    } else if (size === 0) size = to - at;
    if (size < body - at || at + size > to) return;
    yield { type, body, end: at + size };
    at += size;
  }
}

/** The first box of `type` inside `[from, to)`, or null. */
function boxIn(bytes: Uint8Array, data: DataView, from: number, to: number, type: string): { body: number; end: number } | null {
  for (const box of boxes(bytes, data, from, to)) if (box.type === type) return box;
  return null;
}

/**
 * An MP4's (or a QuickTime movie's) pixels, seconds and sound, from its `moov` box (wherever it is in the file); null
 * when it is not one, or says no picture track.
 */
export function videoInfo(bytes: Uint8Array): VideoInfo | null {
  if (bytes.length < 16) return null;
  const data = view(bytes);
  const moov = boxIn(bytes, data, 0, bytes.length, 'moov');
  if (!moov) return null;
  const mvhd = boxIn(bytes, data, moov.body, moov.end, 'mvhd');
  if (!mvhd) return null;
  const v1 = bytes[mvhd.body] === 1;
  const timescale = data.getUint32(mvhd.body + (v1 ? 20 : 12));
  const duration = v1 ? data.getUint32(mvhd.body + 24) * 2 ** 32 + data.getUint32(mvhd.body + 28) : data.getUint32(mvhd.body + 16);
  if (!timescale) return null;
  let w = 0;
  let h = 0;
  let audio = false;
  for (const trak of boxes(bytes, data, moov.body, moov.end)) {
    if (trak.type !== 'trak') continue;
    const mdia = boxIn(bytes, data, trak.body, trak.end, 'mdia');
    const hdlr = mdia ? boxIn(bytes, data, mdia.body, mdia.end, 'hdlr') : null;
    const handler = hdlr && hdlr.body + 12 <= hdlr.end ? ascii(bytes, hdlr.body + 8, 4) : '';
    if (handler === 'soun') audio = true;
    if (handler !== 'vide' || w) continue;
    const tkhd = boxIn(bytes, data, trak.body, trak.end, 'tkhd');
    if (!tkhd) continue;
    // After version, flags, the times, the track id and the duration: reserved, layer, group, volume, the matrix, the size.
    const matrix = tkhd.body + (bytes[tkhd.body] === 1 ? 52 : 40);
    if (matrix + 44 > tkhd.end) continue;
    const width = data.getUint32(matrix + 36) / 65536;
    const height = data.getUint32(matrix + 40) / 65536;
    // A quarter turn (the matrix's first entry 0) shows it on its side.
    const turned = data.getInt32(matrix) === 0 && data.getInt32(matrix + 4) !== 0;
    w = Math.round(turned ? height : width);
    h = Math.round(turned ? width : height);
  }
  if (!w || !h) return null;
  return { w, h, dur: hundredths(duration / timescale), audio };
}

/** What `upload` and a media call say of a file: an audio file's `dur`, a picture's `w` and `h`, a video's all three; nothing for anything else. */
export function mediaMetadata(bytes: Uint8Array, mime: string): { dur?: number; w?: number; h?: number } {
  const type = mime.split(';')[0]!.trim().toLowerCase();
  if (type.startsWith('video/')) {
    const info = videoInfo(bytes);
    return info ? { dur: info.dur, w: info.w, h: info.h } : {};
  }
  if (type.startsWith('audio/')) {
    const dur = audioSeconds(bytes, type);
    return dur === null ? {} : { dur };
  }
  if (type.startsWith('image/')) {
    const size = imageSize(bytes);
    return size ? { w: size.w, h: size.h } : {};
  }
  return {};
}
