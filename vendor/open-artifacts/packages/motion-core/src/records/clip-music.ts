import { parseJsonRecord, isPlainObject } from '../json.ts';
import { MAX_ASSETS } from '../limits.ts';
import { CLIP_MUSIC_MODULE } from '../names.ts';
import type { Film } from '../film/decode.ts';

export interface MusicReview {
  music: boolean;
  share: number;
  span: [number, number];
  choice?: 'muted' | 'rights';
  film?: string;
}
export type MusicReport = Map<string, MusicReview>;

function digest(text: string): string {
  let n = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) n = Math.imul(text.charCodeAt(i) ^ n, 0x01000193);
  return (n >>> 0).toString(16).padStart(8, '0');
}
export const musicProject = (id: string): string => digest('clip-music ' + id);
export function musicKey(ref: string): string {
  const token = ref.replace(/^\/(?=_blob\/)/, '');
  return ['a', 'b'].map((tag) => digest(`clip-music ${tag} ${token}`)).join('');
}

function isDigest(value: unknown, words: 1 | 2): value is string {
  return typeof value === 'string' && value.length === 8 * words && !/[^a-f0-9]/.test(value);
}

const normalize = (key: string): string => (isDigest(key, 2) ? key : musicKey(key));

// Multiple excerpts can refer to one source. Save their union and keep a mute even when
// another excerpt had a rights confirmation.
function combine(a: MusicReview, b: MusicReview): MusicReview {
  const [begin, end] = a.span;
  const merged: MusicReview = {
    span: [Math.min(begin, b.span[0]), Math.max(end, b.span[1])],
    share: Math.max(a.share, b.share),
    music: a.music || b.music,
  };
  if (a.choice === 'muted' || b.choice === 'muted') {
    merged.choice = 'muted';
  } else if (a.choice || b.choice) {
    merged.choice = 'rights';
    const project = a.film || b.film;
    if (project) merged.film = project;
  }
  return merged;
}

export function musicReport(text: string | undefined | null): MusicReport {
  const data = parseJsonRecord(text);
  const result: MusicReport = new Map();
  if (!data || data.v !== 1 || !isPlainObject(data.clips)) return result;
  const bounded = (value: unknown, top: number): number =>
    typeof value === 'number' && Number.isFinite(value) ? Math.max(0, Math.min(top, value)) : 0;
  for (const [raw, item] of Object.entries(data.clips).slice(-MAX_ASSETS)) {
    if (!raw || raw.length > 200 || !isPlainObject(item) || typeof item.music !== 'boolean') continue;
    const key = normalize(raw);
    const { music, choice, film } = item;
    const [start, end] = Array.isArray(item.span) ? item.span : [0, 0];
    const from = bounded(start, 86400),
      to = bounded(end, 86400);
    const entry: MusicReview = { music, share: bounded(item.share ?? Number(music), 1), span: to >= from ? [from, to] : [0, 0] };
    if (music && (choice === 'muted' || choice === 'rights')) entry.choice = choice;
    if (entry.choice === 'rights' && isDigest(film, 1)) entry.film = film;
    const other = result.get(key);
    result.set(key, other ? combine(other, entry) : entry);
  }
  return result;
}

export function musicText(entries: ReadonlyMap<string, MusicReview>): string {
  const clips = Array.from(entries)
    .slice(-MAX_ASSETS)
    .map(([key, review]) => [
      normalize(key),
      {
        music: review.music,
        share: +review.share.toFixed(3),
        span: review.span.map((t) => +t.toFixed(2)),
        ...(review.music && review.choice ? { choice: review.choice } : {}),
        ...(review.choice === 'rights' && review.film ? { film: review.film } : {}),
      },
    ]);
  return JSON.stringify({ v: 1, clips: Object.fromEntries(clips) });
}

export function reviewFor(clip: MusicReview, project: string | null): MusicReview['choice'] {
  return clip.choice === 'rights' && project !== null && project !== clip.film ? undefined : clip.choice;
}
export const checkedMusic = (value: MusicReview | undefined, a: number, b: number): boolean =>
  !!value && (value.music || (value.span[0] <= a + 0.5 && value.span[1] >= b - 0.5));

export function moveMusicKey(report: MusicReport, previous: string, next: string): void {
  const source = musicKey(previous),
    target = musicKey(next);
  const entry = report.get(source);
  if (!entry || source === target) return;
  const other = report.get(target);
  report.delete(source);
  report.set(target, other ? combine(entry, other) : entry);
}

export function mutedMedia(film: Pick<Film, 'modules' | 'assets'>): Set<string> {
  const report = musicReport(film.modules.find((m) => m.name === CLIP_MUSIC_MODULE)?.text);
  return new Set(report.size ? film.assets.filter((a) => report.get(musicKey(a.ref))?.choice === 'muted').map((a) => a.name) : []);
}
