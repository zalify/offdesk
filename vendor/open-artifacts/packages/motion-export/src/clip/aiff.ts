/** AIFF stores its sample rate as an 80-bit extended float. PCM and float AIFC files share the same chunk layout. */
export function aiffSamples(bytes: ArrayBuffer): { sampleRate: number; planes: Float32Array<ArrayBuffer>[] } | null {
  const view = new DataView(bytes);
  const tag = (at: number) => String.fromCharCode(...new Uint8Array(bytes, at, 4));
  if (bytes.byteLength < 12 || tag(0) !== 'FORM' || !['AIFF', 'AIFC'].includes(tag(8))) return null;
  const end = Math.min(bytes.byteLength, 8 + view.getUint32(4));
  let spec = 0,
    audio = 0,
    limit = 0,
    format = 'NONE';
  for (let pos = 12; pos + 8 <= end; ) {
    const len = view.getUint32(pos + 4);
    const start = pos + 8;
    if (len > end - start) return null;
    switch (tag(pos)) {
      case 'COMM':
        if (len < 18) return null;
        spec = start;
        if (tag(8) === 'AIFC') {
          if (len < 22) return null;
          format = tag(start + 18);
        }
        break;
      case 'SSND':
        if (len < 8) return null;
        audio = start + 8 + view.getUint32(start);
        limit = start + len;
        break;
    }
    pos = start + len + (len % 2);
  }
  if (!spec || !audio || audio >= limit) return null;
  const count = view.getUint16(spec);
  const frames = view.getUint32(spec + 2);
  const sampleRate = Math.round(Number(view.getBigUint64(spec + 10)) * 2 ** (view.getUint16(spec + 8) - 16383 - 63));
  if (!count || !frames || sampleRate < 3000 || sampleRate > 192000 || frames > 180 * sampleRate) return null;
  const floating = /^fl(32|64)$/i.test(format);
  if (!floating && !['NONE', 'twos', 'sowt'].includes(format)) return null;
  const width = floating ? Number(format.slice(2)) / 8 : Math.ceil(view.getUint16(spec + 6) / 8);
  const step = width * count;
  if (width < 1 || (!floating && width > 4) || step * frames > limit - audio) return null;
  const le = format === 'sowt';
  function sample(i: number): number {
    if (floating) return width === 8 ? view.getFloat64(i) : view.getFloat32(i);
    // Read the sign byte first and append the remaining bytes in order of significance.
    let cursor = i + (le ? width - 1 : 0);
    let n = view.getInt8(cursor);
    for (let j = 1; j < width; j++) {
      cursor += le ? -1 : 1;
      n = n * 256 + view.getUint8(cursor);
    }
    return n / 2 ** (8 * width - 1);
  }
  const planes = Array.from({ length: Math.min(count, 2) }, (_, c) => {
    const data = new Float32Array(frames);
    let offset = audio + c * width;
    for (let i = 0; i < frames; i++, offset += step) {
      const n = sample(offset);
      data[i] = Number.isFinite(n) ? Math.max(-1, Math.min(1, n)) : 0;
    }
    return data;
  });
  return { sampleRate, planes };
}
