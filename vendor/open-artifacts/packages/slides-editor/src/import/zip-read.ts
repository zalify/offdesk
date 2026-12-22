/**
 * Lightweight, zero-dependency ZIP archive reader using standard
 * `DecompressionStream('deflate-raw')` (supported in modern browsers and Node 22+).
 */

export interface ZipEntry {
  name: string;
  method: number;
  compressedSize: number;
  uncompressedSize: number;
  localHeaderOffset: number;
  encrypted: boolean;
}

export class ZipReadError extends Error {
  readonly code: 'locked' | 'invalid' | 'too_large';
  constructor(code: 'locked' | 'invalid' | 'too_large', message: string) {
    super(message);
    this.code = code;
  }
}

const MAX_ENTRIES = 4000;
const MAX_TOTAL_BYTES = 180 * 1024 * 1024;
const DECODER = new TextDecoder('utf-8');

function findEocd(bytes: Uint8Array): number {
  const minOffset = Math.max(0, bytes.length - 65557);
  for (let i = bytes.length - 22; i >= minOffset; i--) {
    if (
      bytes[i] === 0x50 &&
      bytes[i + 1] === 0x4b &&
      bytes[i + 2] === 0x05 &&
      bytes[i + 3] === 0x06
    ) {
      return i;
    }
  }
  return -1;
}

async function inflateRaw(compressed: Uint8Array): Promise<Uint8Array> {
  if (typeof DecompressionStream === 'undefined') {
    throw new ZipReadError('invalid', 'Deflate decompression is unavailable in this environment.');
  }
  const stream = new DecompressionStream('deflate-raw');
  const writer = stream.writable.getWriter();
  const copy = new Uint8Array(compressed.byteLength);
  copy.set(compressed);
  const writeDone = writer.write(copy).then(() => writer.close());
  const reader = stream.readable.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  try {
    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      if (value) {
        total += value.byteLength;
        if (total > MAX_TOTAL_BYTES) {
          throw new ZipReadError('too_large', 'Archive entry exceeds size limit.');
        }
        chunks.push(value);
      }
    }
    await writeDone;
  } catch (err) {
    if (err instanceof ZipReadError) throw err;
    throw new ZipReadError('invalid', 'Compressed ZIP entry could not be decoded.');
  }
  const out = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    out.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return out;
}

export class ZipArchive {
  private readonly bytes: Uint8Array;
  private readonly view: DataView;
  readonly entries: Map<string, ZipEntry>;

  constructor(bytes: Uint8Array) {
    this.bytes = bytes;
    this.view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    this.entries = new Map();
    const eocd = findEocd(bytes);
    if (eocd < 0) throw new ZipReadError('invalid', 'Not a valid ZIP archive.');
    const entryCount = this.view.getUint16(eocd + 10, true);
    const cdOffset = this.view.getUint32(eocd + 16, true);
    if (entryCount > MAX_ENTRIES) {
      throw new ZipReadError('too_large', 'ZIP archive has too many entries.');
    }
    let pos = cdOffset;
    let totalUncompressed = 0;
    for (let i = 0; i < entryCount; i++) {
      if (pos + 46 > bytes.length || this.view.getUint32(pos, true) !== 0x02014b50) {
        throw new ZipReadError('invalid', 'Corrupted ZIP central directory.');
      }
      const flags = this.view.getUint16(pos + 8, true);
      const method = this.view.getUint16(pos + 10, true);
      const compressedSize = this.view.getUint32(pos + 20, true);
      const uncompressedSize = this.view.getUint32(pos + 24, true);
      const nameLen = this.view.getUint16(pos + 28, true);
      const extraLen = this.view.getUint16(pos + 30, true);
      const commentLen = this.view.getUint16(pos + 32, true);
      const localHeaderOffset = this.view.getUint32(pos + 42, true);
      const name = DECODER.decode(bytes.subarray(pos + 46, pos + 46 + nameLen));
      totalUncompressed += uncompressedSize;
      if (totalUncompressed > MAX_TOTAL_BYTES) {
        throw new ZipReadError('too_large', 'ZIP archive is too large to unpack safely.');
      }
      this.entries.set(name, {
        name,
        method,
        compressedSize,
        uncompressedSize,
        localHeaderOffset,
        encrypted: (flags & 1) !== 0,
      });
      pos += 46 + nameLen + extraLen + commentLen;
    }
  }

  has(name: string): boolean {
    return this.entries.has(name);
  }

  list(prefix = ''): string[] {
    return [...this.entries.keys()].filter((k) => k.startsWith(prefix));
  }

  async readBytes(name: string): Promise<Uint8Array | null> {
    const entry = this.entries.get(name);
    if (!entry) return null;
    if (entry.encrypted) throw new ZipReadError('locked', 'ZIP entry is encrypted.');
    const off = entry.localHeaderOffset;
    if (off + 30 > this.bytes.length || this.view.getUint32(off, true) !== 0x04034b50) {
      throw new ZipReadError('invalid', 'Corrupted ZIP local file header.');
    }
    const nameLen = this.view.getUint16(off + 26, true);
    const extraLen = this.view.getUint16(off + 28, true);
    const dataStart = off + 30 + nameLen + extraLen;
    const dataEnd = dataStart + entry.compressedSize;
    if (dataEnd > this.bytes.length) {
      throw new ZipReadError('invalid', 'ZIP entry data extends past end of file.');
    }
    const raw = this.bytes.subarray(dataStart, dataEnd);
    if (entry.method === 0) return raw.slice();
    if (entry.method === 8) return inflateRaw(raw);
    throw new ZipReadError('invalid', `Unsupported ZIP compression method ${entry.method}.`);
  }

  async readText(name: string): Promise<string | null> {
    const bytes = await this.readBytes(name);
    return bytes ? DECODER.decode(bytes) : null;
  }
}

/** True when bytes start with the OLE2 compound file signature (encrypted OOXML or legacy .ppt). */
export function isOleCompoundFile(bytes: Uint8Array): boolean {
  return (
    bytes.length >= 8 &&
    bytes[0] === 0xd0 &&
    bytes[1] === 0xcf &&
    bytes[2] === 0x11 &&
    bytes[3] === 0xe0 &&
    bytes[4] === 0xa1 &&
    bytes[5] === 0xb1 &&
    bytes[6] === 0x1a &&
    bytes[7] === 0xe1
  );
}
