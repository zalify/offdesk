import type { NarrationReport, StageMeta } from '../protocol.ts';

/** Compare a small crop after allowing for a gentle pan. Captions alone do not count as new illustration. */
export function mostlyStill(left: Uint8ClampedArray, right: Uint8ClampedArray, width: number, captions: boolean): boolean {
  if (!left.length || left.length !== right.length || width < 8) return false;
  const height = Math.floor(left.length / (width * 4));
  const rows = Math.floor(height * (captions ? 0.75 : 1));
  const margin = Math.min(3, Math.floor(Math.min(width, rows) / 4));
  if (margin <= 0) return false;
  const allowance = 0.006 * (width - 2 * margin) * (rows - 2 * margin);
  for (let radius = 0; radius <= margin; radius++) {
    for (let dy = -radius; dy <= radius; dy++)
      for (let dx = -radius; dx <= radius; dx++) {
        if (Math.max(Math.abs(dx), Math.abs(dy)) !== radius) continue;
        const shift = 4 * (dy * width + dx);
        let different = 0;
        for (let y = margin; y < rows - margin && different <= allowance; y++) {
          for (let x = margin; x < width - margin; x++) {
            const a = 4 * (y * width + x),
              b = a + shift;
            if (
              Math.abs(left[a]! - right[b]!) > 22 ||
              Math.abs(left[a + 1]! - right[b + 1]!) > 22 ||
              Math.abs(left[a + 2]! - right[b + 2]!) > 22
            )
              different++;
            if (different > allowance) break;
          }
        }
        if (different <= allowance) return true;
      }
  }
  return false;
}

type Sample = (t: number, width: number, height: number) => Promise<Uint8ClampedArray>;

/** Skip the closing shot, which may intentionally hold a credit or a call to action. */
export async function narrationHolds(meta: StageMeta, voice: NarrationReport | null, sample: Sample, stop: () => boolean): Promise<string[]> {
  if (!voice?.lines.length || voice.hush === 'all') return [];
  const width = Math.max(8, Math.round((96 * meta.width) / Math.max(meta.width, meta.height)));
  const height = Math.max(8, Math.round((96 * meta.height) / Math.max(meta.width, meta.height)));
  const notes: string[] = [];
  const last = meta.parts.at(-1);
  const muted = voice.hush ?? [];
  const captions = !!meta.captionCues?.length && !meta.captionsOff;
  const speaking = (a: number, b: number): number =>
    voice.lines.reduce((sum, line) => {
      const start = Math.max(a, line.at),
        end = Math.min(b, line.at + line.dur);
      const quiet = muted.reduce((len, [from, to]) => len + Math.max(0, Math.min(to, end) - Math.max(from, start)), 0);
      return sum + Math.max(0, end - start - quiet);
    }, 0);
  for (const part of meta.parts.slice(0, -1)) {
    if (stop() || notes.length >= 3) break;
    const key = part.split?.of ?? part.key;
    if ((key && key === (last?.split?.of ?? last?.key)) || meta.scenes?.some((s) => s.id === key && s.state === 'failed')) continue;
    const at = (i: number) => part.p0 + 0.1 + i * 0.9;
    const frames = new Map<number, Uint8ClampedArray>();
    const get = async (i: number) => {
      if (!frames.has(i)) frames.set(i, await sample(at(i), width, height));
      return frames.get(i)!;
    };
    for (let i = 0; at(i + 3) <= part.p0 + part.dur - 0.1; i++) {
      if (stop()) return notes;
      if (speaking(at(i), at(i + 3)) < 2) continue;
      const start = await get(i);
      if (!mostlyStill(start, await get(i + 3), width, captions)) continue;
      let end = i;
      while (
        !stop() &&
        at(end + 1) <= part.p0 + part.dur - 0.1 &&
        speaking(at(end), at(end + 1)) > 0 &&
        mostlyStill(start, await get(end + 1), width, captions)
      )
        end++;
      if (end - i < 3) continue;
      notes.push(`${key ?? part.label} holds the same picture during narration from ${at(i).toFixed(1)}s to ${at(end).toFixed(1)}s.`);
      break;
    }
  }
  return notes;
}
