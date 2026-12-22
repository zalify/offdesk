/**
 * Marks a film written in the older format as current (`"prompt":"2"` in `scenes.json`) and notes, for whoever changes
 * it next, what in it is still written the older way and what it holds that stays as it is. Everything is read as text:
 * no film code runs.
 */

import type { FilmModule } from './documents.ts';
import { joinModule } from './film/split.ts';
import { isPlainObject, parseJsonRecord } from './json.ts';
import { LONG_FILM_SECONDS } from './limits.ts';
import {
  MODULES_COLLECTION,
  NARRATION_MODULE,
  PAGE_ONLY_RECORDS,
  SCENES_MODULE,
  SCORE_MODULE,
  SHARED_MODULE,
  VERSIONS_COLLECTION,
  isModuleKind,
  moduleDocumentPath,
  sceneIdOfModule,
} from './names.ts';
import { FILM_PROMPT, withFilmPrompt } from './scenes-file.ts';

/**
 * One thing to know about a film before changing it. `code` is stable; `message` is for people and agents. `kind` says
 * what to do about it: `older` is written the older way, to change when the film is next worked on; `keep` is something
 * the film holds that stays as it is.
 */
export interface UpgradeNote {
  code: UpgradeNoteCode;
  message: string;
  kind: UpgradeNoteKind;
}

export type UpgradeNoteKind = 'older' | 'keep';

export type UpgradeNoteCode =
  | 'shared-whole-w'
  | 'scene-adds-to-w'
  | 'no-plan'
  | 'no-shared-parts'
  | 'old-score'
  | 'narration'
  | 'narration-from'
  | 'long-film'
  | 'page-records'
  | 'versions';

const KEPT: ReadonlySet<UpgradeNoteCode> = new Set(['narration', 'narration-from', 'long-film', 'page-records', 'versions']);

/**
 * What an upgrade does to a film. `already`: it is current, nothing to write. `no-scenes`: it sets `window.CUT` itself
 * (an older form still), nothing to write. `upgrade`: write `write` (the scenes module document, whole). `unreadable`:
 * `scenes.json` cannot be read, nothing to write.
 */
export type FilmUpgrade =
  | { kind: 'already'; notes: UpgradeNote[] }
  | { kind: 'no-scenes'; notes: UpgradeNote[] }
  | { kind: 'unreadable'; reason: string; notes: UpgradeNote[] }
  | { kind: 'upgrade'; write: { path: string; data: Record<string, unknown> }; notes: UpgradeNote[] };

/** Calls of the score's first form, which still play. */
const OLD_SCORE_CALLS = ['program', 'note', 'chord', 'pattern', 'run', 'drum', 'drums', 'fx', 'beat', 'ticks'] as const;

const escapeRegExp = (text: string): string => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** The modules of a film's documents (path → raw JSON text), split ones joined. */
function filmModules(files: ReadonlyMap<string, string>): Map<string, FilmModule> {
  const prefix = `${MODULES_COLLECTION}/`;
  const stored: FilmModule[] = [];
  for (const [path, text] of files) {
    if (!path.startsWith(prefix) || path.slice(prefix.length).includes('/')) continue;
    const data = parseJsonRecord(text, Number.MAX_SAFE_INTEGER);
    if (data === null || typeof data.text !== 'string') continue;
    stored.push({ name: path.slice(prefix.length), kind: isModuleKind(data.kind) ? data.kind : 'text', text: data.text });
  }
  const joined = new Map<string, FilmModule>();
  const names = new Set(stored.map((module) => module.name.replace(/~[1-9][0-9]?$/, '')));
  for (const name of names) {
    const found = joinModule(name, stored);
    if (found !== null) joined.set(name, found);
  }
  return joined;
}

/** The name the score's builder goes by in `score.js` (`kit.score((S, T) => …)` → `S`). */
function scoreBuilderName(code: string): string {
  const found = /\bkit\s*\.\s*score\s*\(\s*(?:async\s+)?(?:function\b[^(]*)?\(?\s*([A-Za-z_$][\w$]*)/.exec(code);
  return found?.[1] ?? 'S';
}

/** What to know about a film before changing it, read from its modules' text: what is written the older way, and what stays. */
export function filmUpgradeNotes(files: ReadonlyMap<string, string>): UpgradeNote[] {
  const modules = filmModules(files);
  const notes: Array<Omit<UpgradeNote, 'kind'>> = [];
  const text = (name: string): string => modules.get(name)?.text ?? '';
  const shared = text(SHARED_MODULE);
  const parts = [...modules.keys()].filter((name) => /^shared-\d+-.+\.js$/.test(name)).sort((a, b) => a.localeCompare(b, 'en', { numeric: true }));
  if (/\bwindow\s*\.\s*W\s*=(?!=)/.test(shared))
    notes.push({
      code: 'shared-whole-w',
      message: 'shared.js sets window.W = {…} whole; in the current format it starts window.W ||= {}; and holds only the plan (W.plan): the player has its runner.',
    });
  const adding = [...modules.keys()].filter((name) => {
    if (sceneIdOfModule(name) === null) return false;
    return /(^|[^\w$.])(?:window\s*\.\s*)?W\s*\.\s*[A-Za-z_$][\w$]*\s*=(?!=)|Object\s*\.\s*assign\s*\(\s*(?:window\s*\.\s*)?W\b/m.test(text(name));
  });
  if (adding.length > 0)
    notes.push({
      code: 'scene-adds-to-w',
      message: `${adding.join(', ')} ${adding.length === 1 ? 'adds' : 'add'} to W; what more than one scene shows goes in a shared-<n>-<thing>.js of its own, and no scene's file adds to W.`,
    });
  const planned = [shared, ...parts.map(text)].some((code) => /\bW\s*\.\s*plan\b/.test(code));
  if (!planned) notes.push({ code: 'no-plan', message: 'There is no W.plan: the shared modules hold no plan of the film for scenes to follow.' });
  if (parts.length === 0)
    notes.push({
      code: 'no-shared-parts',
      message: 'There are no shared-<n>-<thing>.js modules; the kit and each thing several scenes show would each be one of its own.',
    });
  const score = text(SCORE_MODULE);
  if (score !== '') {
    const builder = escapeRegExp(scoreBuilderName(score));
    const used = OLD_SCORE_CALLS.filter((call) => new RegExp(`\\b${builder}\\s*\\.\\s*${call}\\s*\\(`).test(score));
    if (used.length > 0)
      notes.push({
        code: 'old-score',
        message: `score.js uses the first form of the score (${used.map((call) => `S.${call}`).join(', ')}); it still plays. The current form is one S.scene per scene on the band's tracks.`,
      });
  }
  const narration = text(NARRATION_MODULE);
  if (modules.has(NARRATION_MODULE)) {
    notes.push({ code: 'narration', message: 'modules/narration.js gives the film a voice or a clip’s own sound; keep it as it is.' });
    if (/\bfrom\s*:/.test(narration))
      notes.push({ code: 'narration-from', message: 'narration.js has lines with from: they play a cut of a clip’s own sound; keep them.' });
  }
  const scenes = parseJsonRecord(text(SCENES_MODULE), Number.MAX_SAFE_INTEGER);
  const list = scenes !== null && Array.isArray(scenes.scenes) ? scenes.scenes : [];
  const seconds = list.reduce((sum: number, scene: unknown) => sum + (isPlainObject(scene) && typeof scene.dur === 'number' && scene.dur > 0 ? scene.dur : 0), 0);
  if (seconds > LONG_FILM_SECONDS)
    notes.push({
      code: 'long-film',
      message: `The scenes add up to ${Math.round(seconds * 100) / 100} s, over ${LONG_FILM_SECONDS} s: a long film for the current format's pages; it still plays.`,
    });
  const records = PAGE_ONLY_RECORDS.filter((name) => modules.has(name));
  if (records.length > 0)
    notes.push({
      code: 'page-records',
      message: `The page keeps what people set by hand in ${records.join(', ')}; never write them, and keep the names and ids they point at.`,
    });
  const versions = [...files.keys()].filter((path) => path.startsWith(`${VERSIONS_COLLECTION}/`)).length;
  if (versions > 0)
    notes.push({
      code: 'versions',
      message: `The film has ${versions} other ${versions === 1 ? 'version' : 'versions'}; only the first version is marked. Each other version's ${SCENES_MODULE} (version-modules/<id>.${SCENES_MODULE}) keeps the format it was written in.`,
    });
  return notes.map((note) => ({ ...note, kind: KEPT.has(note.code) ? 'keep' : 'older' }));
}

/** What upgrading a film's documents (path → raw JSON text, as on disk) would do. Pure: the caller writes. */
export function planFilmUpgrade(files: ReadonlyMap<string, string>): FilmUpgrade {
  const notes = filmUpgradeNotes(files);
  const path = moduleDocumentPath(SCENES_MODULE);
  const raw = files.get(path);
  if (raw === undefined) {
    const split = [...files.keys()].some((name) => name.startsWith(`${path}~`));
    return split
      ? { kind: 'unreadable', reason: `${path} is stored in parts; join it into one document first.`, notes }
      : { kind: 'no-scenes', notes };
  }
  const document = parseJsonRecord(raw, Number.MAX_SAFE_INTEGER);
  if (document === null || typeof document.text !== 'string') return { kind: 'unreadable', reason: `${path} is not a module document {"kind", "text"}.`, notes };
  const scenes = parseJsonRecord(document.text, Number.MAX_SAFE_INTEGER);
  if (scenes === null) return { kind: 'unreadable', reason: `${path}'s text is not a JSON object.`, notes };
  if (scenes.prompt === FILM_PROMPT) return { kind: 'already', notes };
  const text = withFilmPrompt(document.text);
  if (text === null) return { kind: 'unreadable', reason: `${path}'s text is not a JSON object.`, notes };
  return { kind: 'upgrade', write: { path, data: { ...document, text } }, notes };
}
