/**
 * The film as text, scene by scene: its name, where it starts, its description, the words it puts on screen (read
 * from the stage's layers) and the voiceover lines said in it. Read as text lists it, the hidden section for screen
 * readers reads it, and Save text writes it out. Pure.
 */

import { isMediaSceneId, partSceneId, retypedSince, sceneKeyOrIndex, wordsAsRetyped, type ClockPart, type HandTitle, type RetypedLine, type SceneEntry } from '@openartifactsai/motion-core';
import type { LayerRow, SceneReport } from '@openartifactsai/motion-stage/protocol';

/** One scene (or chapter, or the whole film) as text. */
export interface SceneText {
  /** What it is called; '' where the film gives it no name. */
  name: string;
  /** Where it starts, as played. */
  from: number;
  /** Its description from the scene list; '' when it has none. */
  note: string;
  /** The words on screen: `undefined` not read yet, `null` could not be read. */
  shown: readonly string[] | null | undefined;
  /** The lines said in it (the voiceover's and its video's captions), in order. */
  spoken: readonly string[];
  /** The language of each spoken line, where it is known. */
  spokenLang?: readonly (string | undefined)[];
  /** What is heard of the score: the music beginning or ending, and the effects. */
  sounds?: readonly string[];
  /** The descriptions of the videos and pictures laid over it. */
  also?: readonly string[];
  /** Its description was written before the scene was trimmed or split. */
  trimmed?: boolean;
}

/** A line said in the film: a voiceover line, or a video scene's caption with the language it is in. */
export interface SpokenLine {
  at: number;
  /** How long it is said; 0 where not known. */
  dur: number;
  text: string;
  lang?: string;
}

/** What a reading of one stretch found: its lines and whether each was already on as the stretch began. */
export interface ReadLine {
  text: string;
  atStart: boolean;
  /** When it is first on and last off in the stretch, as played; absent where the reading gave no times. */
  from?: number;
  to?: number;
  /** Its words' box at the moment read, in film pixels: x, y, width, height. */
  box?: readonly [number, number, number, number] | null;
}

/** The stretches the film is read in: each part, or the film as one when it has none. */
export interface TextPart {
  key: string | null;
  label: string;
  from: number;
  to: number;
  /** How a person's titles name it (its id, or `_<n>`). */
  titleKey: string;
  /** Its length on the film's own clock, the seconds its titles are timed in. */
  span: number;
  /** Cut from a scene the agent made: split, or trimmed in one of its pieces. */
  cut?: true;
}

/** What the scene list needs of a line said: when it starts, its words, and their language. */
export type SaidWords = Pick<SpokenLine, 'at' | 'text'> & { lang?: string };

/** A moment counts as a stretch's start within this much. */
const START_SLACK = 0.05;

/** Spaces collapsed, ends trimmed. */
export function plainWords(text: string): string {
  return text.replace(/\s+/g, ' ').trim();
}

export function textParts(parts: readonly ClockPart[], duration: number): TextPart[] {
  if (parts.length === 0) return [{ key: null, label: '', from: 0, to: Math.max(0, duration), titleKey: sceneKeyOrIndex(null, 0), span: Math.max(0, duration) }];
  // A part cut from a scene by hand reads as that scene; its titles are its own.
  return parts.map((part, index) => ({
    key: partSceneId(part),
    label: part.label,
    from: part.playStart,
    to: part.playStart + part.playDur,
    titleKey: sceneKeyOrIndex(part.key, index),
    span: part.filmDur,
    ...(wasCut(parts, part) ? { cut: true } : {}),
  }));
}

/** A scene the agent made that is split, or trimmed in one of its pieces: its description may tell of what is cut. */
function wasCut(parts: readonly ClockPart[], part: ClockPart): boolean {
  const id = partSceneId(part);
  if (id === null || isMediaSceneId(id, true)) return false;
  return part.piece !== undefined || parts.some((other) => partSceneId(other) === id && other.whole !== undefined);
}

/** Tells one reading of a stretch from another: a changed cut reads again. */
export const partKey = (part: TextPart, index: number): string => `${index}:${part.key ?? ''}:${part.from}:${part.to}`;

/** A row whose words are its own: plain words, or words on a box they paint (a chip, a badge), but not a drawing. */
const wordsRow = (row: LayerRow): boolean => row.kind === 'text' || (row.kind === 'shape' && row.drawn === '');

/**
 * The lines of words a reading found, in the order the layers list them, each once. A line whose row is on from
 * the stretch's first moment is marked, so one held over from the scene before can be left out there.
 */
export function readLines(rows: readonly LayerRow[], from: number): ReadLine[] {
  const found: ReadLine[] = [];
  const seen = new Set<string>();
  const visit = (row: LayerRow): void => {
    if (wordsRow(row)) {
      const atStart = row.spans.length > 0 && row.spans[0]![0] <= from + START_SLACK;
      for (const raw of row.texts) {
        const text = plainWords(raw);
        if (text === '' || seen.has(text)) continue;
        seen.add(text);
        const first = row.spans[0];
        const last = row.spans[row.spans.length - 1];
        found.push({ text, atStart, ...(first !== undefined && last !== undefined ? { from: first[0], to: last[1] } : {}), box: row.wordsBox ?? row.box });
      }
    }
    for (const kid of row.kids) visit(kid);
  };
  for (const row of rows) visit(row);
  return found;
}

/** A stretch's lines, less those still on from the stretch before it (already listed there). */
export function shownLines(mine: readonly ReadLine[], before: readonly ReadLine[] | null): string[] {
  const earlier = new Set((before ?? []).map((line) => line.text));
  return mine.filter((line) => !(line.atStart && earlier.has(line.text))).map((line) => line.text);
}

/** The lines said from `from` up to `to`, with words. */
function saidIn<T extends SaidWords>(lines: readonly T[], from: number, to: number): T[] {
  return lines.filter((line) => line.at >= from - 1e-6 && line.at < to - 1e-6 && plainWords(line.text) !== '');
}

/** The words of the lines said from `from` up to `to`. */
export function spokenBetween(lines: readonly SaidWords[], from: number, to: number): string[] {
  return saidIn(lines, from, to).map((line) => plainWords(line.text));
}

/** The voiceover's lines and the videos' captions as one list, in the order they are said. */
export function spokenLines(voiceover: readonly SpokenLine[], captions: readonly SpokenLine[]): SpokenLine[] {
  return [...voiceover, ...captions].sort((a, b) => a.at - b.at);
}

/** The lines said, one list for each language they are in (lines with none given first), in the order they come. */
export function linesByLanguage<T extends { lang?: string }>(lines: readonly T[]): { lang?: string; lines: T[] }[] {
  const groups = new Map<string | undefined, T[]>();
  for (const line of lines) {
    const list = groups.get(line.lang);
    if (list === undefined) groups.set(line.lang, [line]);
    else list.push(line);
  }
  return [...groups]
    .sort(([a], [b]) => (a === undefined ? -1 : b === undefined ? 1 : 0))
    .map(([lang, list]) => (lang === undefined ? { lines: list } : { lang, lines: list }));
}

/** The words of a person's titles that show at some moment of the part, in the order they were made. */
export function titlesIn(titles: readonly Pick<HandTitle, 'scene' | 'text' | 'from' | 'to'>[], part: TextPart): string[] {
  return titles
    .filter((title) => title.scene === part.titleKey && (title.from ?? 0) < part.span && (title.to ?? Number.POSITIVE_INFINITY) > 0)
    .map((title) => plainWords(title.text))
    .filter((text) => text !== '');
}

export interface SceneTextInput {
  parts: readonly TextPart[];
  /** The scene list, for the descriptions; null when the film has none. */
  scenes: readonly SceneEntry[] | null;
  /** How each scene stands (one not yet made has no words to read); null for a film not made of scenes. */
  reports: readonly SceneReport[] | null;
  /** What was read, by {@link partKey}: the lines, or null where the reading failed. */
  read: ReadonlyMap<string, readonly ReadLine[] | null>;
  spoken: readonly SaidWords[];
  /** A person's titles (hand-titles.json): on screen with the words the scene draws. */
  titles?: readonly Pick<HandTitle, 'scene' | 'text' | 'from' | 'to'>[];
  /** Each part's sound lines, in the order of `parts`. */
  sounds?: readonly (readonly string[])[];
  /** Each part's laid descriptions, in the order of `parts`. */
  also?: readonly (readonly string[])[];
  /** The retyped lines in force: a description shows their words as retyped. */
  retyped?: readonly RetypedLine[];
}

export function sceneTexts(input: SceneTextInput): SceneText[] {
  const retyped = retypedSince(null, input.retyped ?? []);
  return input.parts.map((part, index) => {
    const state = part.key === null ? null : (input.reports?.find((report) => report.id === part.key)?.state ?? null);
    const mine = input.read.get(partKey(part, index));
    const previous = index === 0 ? null : (input.read.get(partKey(input.parts[index - 1]!, index - 1)) ?? null);
    const read = state === 'todo' ? [] : state === 'failed' ? null : mine === undefined ? undefined : mine === null ? null : shownLines(mine, previous);
    const titles = state === 'todo' || state === 'failed' ? [] : titlesIn(input.titles ?? [], part);
    const shown = read === null || read === undefined ? read : [...titles, ...read.filter((line) => !titles.includes(line))];
    const entry = part.key === null ? undefined : input.scenes?.find((scene) => scene.id === part.key);
    const said = saidIn(input.spoken, part.from, index === input.parts.length - 1 ? Number.POSITIVE_INFINITY : part.to);
    const note = wordsAsRetyped(plainWords(entry?.desc ?? ''), retyped);
    const also = (input.also?.[index] ?? []).map(plainWords).filter((text) => text !== '');
    return {
      name: part.label,
      from: part.from,
      note,
      shown,
      spoken: said.map((line) => plainWords(line.text)),
      spokenLang: said.map((line) => line.lang),
      sounds: input.sounds?.[index] ?? [],
      ...(also.length > 0 ? { also } : {}),
      ...(note !== '' && part.cut === true ? { trimmed: true } : {}),
    };
  });
}

/** The next stretch still to read: not read on this load and not waiting to be made; -1 when all are read. */
export function nextUnread(parts: readonly TextPart[], reports: readonly SceneReport[] | null, read: ReadonlyMap<string, unknown>): number {
  return parts.findIndex((part, index) => {
    const state = part.key === null ? null : (reports?.find((report) => report.id === part.key)?.state ?? null);
    return state !== 'todo' && state !== 'failed' && !read.has(partKey(part, index));
  });
}

/** Labels the text file uses; passed in so the words stay in `words.ts`. */
export interface TextFileWords {
  /** A scene with no name of its own, by its place from 0. */
  scene: (index: number) => string;
  length: string;
  shows: string;
  trimmed: string;
  alsoShows: string;
  onScreen: string;
  unread: string;
  spoken: string;
  sound: string;
}

/** Whole minutes and seconds, as m:ss. */
const minutesSeconds = (seconds: number): string => `${Math.floor(seconds / 60)}:${String(Math.floor(seconds % 60)).padStart(2, '0')}`;

/**
 * The film as a plain text file: the title and its length, then each scene with where it starts, its name and
 * description, what else it shows, the words on screen, what is said and what is heard.
 */
export function filmTextFile(title: string, duration: number, scenes: readonly SceneText[], words: TextFileWords): string {
  const block = (head: string, lines: readonly string[]): string[] => (lines.length === 0 ? [] : [`${head}:`, ...lines.map((line) => `  ${line}`)]);
  const sceneText = (scene: SceneText, index: number): string =>
    [
      `${minutesSeconds(scene.from + 1e-6)}  ${plainWords(scene.name) || words.scene(index)}`,
      ...(scene.note === '' ? [] : [`${words.shows}: ${scene.note}${scene.trimmed === true ? ` ${words.trimmed}` : ''}`]),
      ...(scene.also ?? []).map((text) => `${words.alsoShows}: ${text}`),
      ...(scene.shown === null || scene.shown === undefined ? [`${words.onScreen}: ${words.unread}`] : block(words.onScreen, scene.shown)),
      ...block(words.spoken, scene.spoken),
      ...block(words.sound, scene.sounds ?? []),
    ].join('\n');
  return `${[`${plainWords(title)}\n${words.length} ${minutesSeconds(Math.floor(duration + 1e-6))}`, ...scenes.map(sceneText)].join('\n\n')}\n`;
}

/** A file name from the film's title: letters, digits and dashes, else `animation`. */
export function textFileName(title: string): string {
  const base = title
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 60);
  return `${base === '' ? 'animation' : base}.txt`;
}
