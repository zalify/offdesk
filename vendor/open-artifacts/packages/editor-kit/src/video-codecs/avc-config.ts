/**
 * Corrections to the H.264 decoder config (`avcC`) an encoder hands out with its first chunk, so that the file it ends
 * up in says what the stream really is.
 */

const SPS = 7;
const PPS = 8;

const bytesOf = (data: AllowSharedBufferSource): Uint8Array =>
  ArrayBuffer.isView(data) ? new Uint8Array(data.buffer, data.byteOffset, data.byteLength) : new Uint8Array(data);

interface AvcEntry {
  type: number;
  nal: Uint8Array;
}

interface AvcRecord {
  head: Uint8Array;
  entries: AvcEntry[];
  rest: Uint8Array;
}

/** The parameter sets of an `avcC` record and what follows them; null when it isn't one. */
function readRecord(avcC: Uint8Array): AvcRecord | null {
  if (avcC.length < 7 || avcC[0] !== 1) return null;
  const entries: AvcEntry[] = [];
  let at = 5;
  for (const [type, countMask] of [
    [SPS, 0x1f],
    [PPS, 0xff],
  ] as const) {
    if (at >= avcC.length) return null;
    const count = avcC[at]! & countMask;
    at += 1;
    for (let index = 0; index < count; index++) {
      if (at + 2 > avcC.length) return null;
      const length = (avcC[at]! << 8) | avcC[at + 1]!;
      const nal = avcC.subarray(at + 2, at + 2 + length);
      if (nal.length !== length) return null;
      entries.push({ type, nal });
      at += 2 + length;
    }
  }
  return { head: avcC.subarray(0, 5), entries, rest: avcC.subarray(at) };
}

function writeRecord(head: Uint8Array, entries: AvcEntry[], rest: Uint8Array): Uint8Array {
  const out: number[] = [head[0]!, head[1]!, head[2]!, head[3]!, head[4]! | 0xfc];
  for (const [type, reserved] of [
    [SPS, 0xe0],
    [PPS, 0],
  ] as const) {
    const ofType = entries.filter((entry) => entry.type === type);
    out.push(ofType.length | reserved);
    for (const { nal } of ofType) out.push(nal.length >> 8, nal.length & 0xff, ...nal);
  }
  return new Uint8Array([...out, ...rest]);
}

const isHeaderOf = (byte: number | undefined, type: number): boolean => byte !== undefined && (byte & 0x9f) === type;

/**
 * Some encoders write each parameter set with its NAL header twice. When every set in the record does, the record is
 * written again with one header each (and its reserved bits set); otherwise it is left as it is.
 */
export function undoubleAvcHeaders(avcC: Uint8Array): Uint8Array | null {
  const record = readRecord(avcC);
  if (record === null || !record.entries.some((entry) => entry.type === SPS) || !record.entries.some((entry) => entry.type === PPS)) return null;
  const doubled = record.entries.every(({ type, nal }) => nal.length >= 2 && nal[0] === (0x60 | type) && isHeaderOf(nal[1], type));
  if (!doubled) return null;
  return writeRecord(
    record.head,
    record.entries.map(({ type, nal }) => ({ type, nal: nal.subarray(1) })),
    record.rest,
  );
}

/** Reads bits from a NAL payload that has had its emulation prevention bytes taken out. */
class BitReader {
  position = 0;
  readonly bytes: Uint8Array;
  constructor(bytes: Uint8Array) {
    this.bytes = bytes;
  }

  bit(): number {
    const byte = this.bytes[this.position >> 3];
    if (byte === undefined) throw new RangeError('the parameter set ends early');
    const value = (byte >> (7 - (this.position & 7))) & 1;
    this.position += 1;
    return value;
  }

  bits(count: number): number {
    let value = 0;
    for (let index = 0; index < count; index++) value = value * 2 + this.bit();
    return value;
  }

  flag(): boolean {
    return this.bit() === 1;
  }

  /** Exp-Golomb, unsigned. */
  ue(): number {
    let zeros = 0;
    while (this.bit() === 0) {
      zeros += 1;
      if (zeros > 31) throw new RangeError('a number in the parameter set is too long');
    }
    return 2 ** zeros - 1 + this.bits(zeros);
  }

  /** Exp-Golomb, signed. */
  se(): number {
    const code = this.ue();
    return code % 2 === 1 ? (code + 1) / 2 : -code / 2;
  }
}

/** The payload with every emulation prevention byte (00 00 03) taken out. */
export function unescapeNal(payload: Uint8Array): Uint8Array {
  const out: number[] = [];
  let zeros = 0;
  for (const byte of payload) {
    if (zeros >= 2 && byte === 3) {
      zeros = 0;
      continue;
    }
    out.push(byte);
    zeros = byte === 0 ? zeros + 1 : 0;
  }
  return new Uint8Array(out);
}

/** The payload with emulation prevention bytes put back wherever two zeros run into a byte of 3 or less. */
export function escapeNal(payload: Uint8Array): Uint8Array {
  const out: number[] = [];
  let zeros = 0;
  for (const byte of payload) {
    if (zeros >= 2 && byte <= 3) {
      out.push(3);
      zeros = 0;
    }
    out.push(byte);
    zeros = byte === 0 ? zeros + 1 : 0;
  }
  return new Uint8Array(out);
}

const CHROMA_PROFILES = new Set([100, 110, 122, 244, 44, 83, 86, 118, 128, 138, 139, 134, 135]);

function skipScalingList(reader: BitReader, size: number): void {
  let last = 8;
  let next = 8;
  for (let index = 0; index < size; index++) {
    if (next !== 0) next = (last + reader.se() + 256) % 256;
    if (next !== 0) last = next;
  }
}

/** What the sequence parameter set says about colour. */
export interface SpsColour {
  fullRange: boolean;
  /** The payload without emulation bytes, when its colour description is there but says "unspecified" throughout. */
  payload?: Uint8Array;
  /** Bit offset of that description (primaries, transfer, matrix: a byte each) in `payload`. */
  unspecifiedAt?: number;
}

/** Reads the colour part of an SPS NAL unit (header byte included); null when it can't be read. */
export function readSpsColour(nal: Uint8Array): SpsColour | null {
  if (nal.length < 4 || (nal[0]! & 0x1f) !== SPS) return null;
  const payload = unescapeNal(nal.subarray(1));
  const reader = new BitReader(payload);
  try {
    const profile = reader.bits(8);
    reader.bits(16);
    reader.ue();
    if (CHROMA_PROFILES.has(profile)) {
      const chroma = reader.ue();
      if (chroma === 3) reader.bit();
      reader.ue();
      reader.ue();
      reader.bit();
      if (reader.flag()) {
        const lists = chroma === 3 ? 12 : 8;
        for (let index = 0; index < lists; index++) if (reader.flag()) skipScalingList(reader, index < 6 ? 16 : 64);
      }
    }
    reader.ue();
    const order = reader.ue();
    if (order === 0) reader.ue();
    else if (order === 1) {
      reader.bit();
      reader.se();
      reader.se();
      const cycle = reader.ue();
      for (let index = 0; index < cycle; index++) reader.se();
    }
    reader.ue();
    reader.bit();
    reader.ue();
    reader.ue();
    if (!reader.flag()) reader.bit();
    reader.bit();
    if (reader.flag()) for (let index = 0; index < 4; index++) reader.ue();
    if (!reader.flag()) return { fullRange: false };
    if (reader.flag() && reader.bits(8) === 255) reader.bits(32);
    if (reader.flag()) reader.bit();
    if (!reader.flag()) return { fullRange: false };
    reader.bits(3);
    const fullRange = reader.flag();
    if (!reader.flag()) return { fullRange };
    const at = reader.position;
    const unspecified = reader.bits(8) === 2 && reader.bits(8) === 2 && reader.bits(8) === 2;
    return unspecified ? { fullRange, payload, unspecifiedAt: at } : { fullRange };
  } catch {
    return null;
  }
}

/** The SPS payload with its colour description set to BT.709 primaries and matrix and the `transfer` code. */
export function withColourDescription(payload: Uint8Array, at: number, transfer: number): Uint8Array {
  const out = payload.slice();
  const values = [1, transfer, 1];
  for (let index = 0; index < 24; index++) {
    const bit = (values[Math.floor(index / 8)]! >> (7 - (index % 8))) & 1;
    const where = at + index;
    const mask = 0x80 >> (where & 7);
    out[where >> 3] = bit === 1 ? out[where >> 3]! | mask : out[where >> 3]! & ~mask;
  }
  return out;
}

const TRANSFER_CODE: Partial<Record<VideoTransferCharacteristics, number>> = { bt709: 1, 'iec61966-2-1': 13 };

/**
 * The record with its first SPS saying BT.709 and `transfer` where it said "unspecified"; null when the record's first
 * SPS has no such description.
 */
function withSpsColours(avcC: Uint8Array, transfer: number): Uint8Array | null {
  const record = readRecord(avcC);
  const first = record?.entries.find((entry) => entry.type === SPS);
  if (!record || !first) return null;
  const colour = readSpsColour(first.nal);
  if (colour?.payload === undefined || colour.unspecifiedAt === undefined) return null;
  const nal = new Uint8Array([first.nal[0]!, ...escapeNal(withColourDescription(colour.payload, colour.unspecifiedAt, transfer))]);
  const entries = record.entries.map((entry) => (entry === first ? { type: SPS, nal } : entry));
  const head = avcC.subarray(0, 5);
  const out: number[] = [...head];
  for (const type of [SPS, PPS]) {
    const ofType = entries.filter((entry) => entry.type === type);
    out.push(type === SPS ? (avcC[5]! & 0xe0) | ofType.length : ofType.length);
    for (const entry of ofType) out.push(entry.nal.length >> 8, entry.nal.length & 0xff, ...entry.nal);
  }
  return new Uint8Array([...out, ...record.rest]);
}

/** Whether this is WebKit's own H.264 encoder (Safari and the browsers built on its engine, not Chrome or Android). */
export const isWebKitEncoder = (userAgent: string): boolean => /AppleWebKit/.test(userAgent) && !/Chrom|Android/.test(userAgent);

/**
 * Fixes the decoder config an encoder handed out, in place. Doubled parameter set headers are undone. On WebKit the
 * colour space reports the range the SPS really has, and with `writeColours` an SPS that leaves its colours
 * unspecified gets the BT.709 description the stream was made with.
 */
export function fixDecoderConfig(config: VideoDecoderConfig | undefined, options: { writeColours: boolean; userAgent: string }): void {
  if (config?.description === undefined || !config.codec.startsWith('avc1')) return;
  try {
    const tidied = undoubleAvcHeaders(bytesOf(config.description));
    if (tidied) config.description = tidied;
    if (!isWebKitEncoder(options.userAgent) || !config.colorSpace) return;
    const avcC = bytesOf(config.description);
    const record = readRecord(avcC);
    const sps = record?.entries.find((entry) => entry.type === SPS);
    const colour = sps ? readSpsColour(sps.nal) : null;
    if (!colour) return;
    const { primaries, transfer, matrix } = config.colorSpace;
    config.colorSpace = { primaries, transfer, matrix, fullRange: colour.fullRange };
    const code = transfer ? TRANSFER_CODE[transfer] : undefined;
    if (!options.writeColours || code === undefined || primaries !== 'bt709' || matrix !== 'bt709') return;
    const written = withSpsColours(avcC, code);
    if (written) config.description = written;
  } catch {
    // A config that can't be read is handed on as it came.
  }
}
