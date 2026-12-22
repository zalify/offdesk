/** Bound the expanded sfnt and Brotli stream before starting the font worker. */
const LIMIT = 32 * 1024 ** 2;

export function checkWoff2(bytes: Uint8Array): void {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const count = view.getUint16(12);
  const size = view.getUint32(16);
  const compressed = view.getUint32(20);
  if (bytes.length > LIMIT || view.getUint32(0) !== 0x774f4632 || view.getUint32(8) !== bytes.length ||
      view.getUint32(4) === 0x74746366 || !count || count > 4095 || size > LIMIT || !compressed) {
    throw new RangeError('Invalid or oversized WOFF2 font');
  }

  let offset = 48;
  function length(): number {
    let n = 0;
    for (let i = 0; i < 5; ++i) {
      const b = view.getUint8(offset++);
      n = n * 128 + (b & 127);
      if (b < 128 && n <= LIMIT) return n;
      if (n > LIMIT || (!i && b === 128)) break;
    }
    throw new RangeError('Invalid WOFF2 table length');
  }

  let expanded = 12 + count * 16;
  let stream = 0;
  for (let i = 0; i < count; ++i) {
    const flags = view.getUint8(offset++);
    const tag = flags & 63;
    // For glyf and loca only, transform version zero signifies a transformation.
    let outline = tag === 10 || tag === 11;
    if (tag === 63) {
      const name = view.getUint32(offset);
      outline = name === 0x676c7966 || name === 0x6c6f6361;
      offset += 4;
    }
    const original = length();
    expanded += Math.ceil(original / 4) * 4;
    const transformed = outline ? flags < 64 : flags >= 64;
    stream += transformed ? length() : original;
  }
  if (expanded !== size || stream > LIMIT || offset + compressed > bytes.length) throw new RangeError('Inconsistent WOFF2 directory');
}

export class FontWorkerError extends Error {}

/** One worker per export, created only if a face actually needs decoding. */
export function fontDecoder() {
  let worker: Worker | undefined;
  let next = 1;
  let closed = false;
  const requests = new Map<number, { resolve: (result: Uint8Array) => void; reject: (reason: Error) => void }>();
  function close() {
    closed = true;
    worker?.terminate();
    for (const request of requests.values()) request.reject(new FontWorkerError());
    requests.clear();
  }
  async function decode(bytes: Uint8Array): Promise<Uint8Array> {
    if (closed || typeof Worker === 'undefined') throw new FontWorkerError();
    if (!worker) {
      try {
        worker = new Worker(new URL('./woff2.worker.ts', import.meta.url), { type: 'module' });
      } catch {
        throw new FontWorkerError();
      }
      worker.onerror = event => { event.preventDefault(); close(); };
      worker.onmessageerror = close;
      worker.onmessage = ({ data: { id, font } }: MessageEvent<{ id: number; font?: Uint8Array }>) => {
        const callback = requests.get(id);
        requests.delete(id);
        if (font?.length && font.length <= LIMIT) callback?.resolve(font);
        else callback?.reject(new RangeError('Invalid WOFF2 data'));
      };
    }
    const id = next++;
    return new Promise((resolve, reject) => {
      requests.set(id, { resolve, reject });
      worker!.postMessage({ id, bytes });
    });
  }
  return { decode, close };
}
