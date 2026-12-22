/**
 * A 720p frame can leave two 3.5 MiB buffers waiting for garbage collection. Give back a frame's
 * private storage as soon as its last reader is done. A view into a larger buffer may have siblings.
 */
export function releaseFrame(bytes: Uint8Array<ArrayBuffer> | Uint8ClampedArray<ArrayBuffer>): void {
  const buffer: ArrayBuffer & { transfer?(length: number): ArrayBuffer } = bytes.buffer;
  if (bytes.byteLength !== buffer.byteLength) return;
  try {
    buffer.transfer?.(0);
  } catch {
    // A browser that cannot detach this buffer will collect it normally.
  }
}
