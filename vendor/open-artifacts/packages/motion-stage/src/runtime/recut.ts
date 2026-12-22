import { inPlayOrder, parseRecutRecord } from '@openartifactsai/motion-core';
import type { FilmSeconds, PlaySeconds, ScoreData } from '@openartifactsai/motion-core';
import type { Chapter, FilmPart, PlayedScore } from '../protocol.ts';

/** A part of the film on its own time, before a person's lengths are laid on it. */
export interface NaturalPart {
  key: string | null;
  label: string;
  a0: FilmSeconds;
  nat: number;
  /** A piece of a scene split by hand. */
  split?: { of: string; from: number; was: number };
}

export interface SceneClock {
  parts: FilmPart[];
  duration: PlaySeconds;
  moved: boolean;
  /** The lengths asked for would take the film past its limit, so every part plays at its own. */
  aside: boolean;
  at(t: PlaySeconds): { T: FilmSeconds; rate: number };
  back(T: FilmSeconds): PlaySeconds;
  /** The moment of the film is in a hidden scene, so it is never played. */
  hides(T: FilmSeconds): boolean;
}

const MOST_FILM_S = 36000;
const NEAR_S = 0.001;
const EDGE_S = 1e-9;
const MOST_RECORD_CHARS = 262144;
const MOST_ENTRIES = 33;
const CUT_GAP_S = 0.05;
const MOST_PIECES = 32;
const LEAST_PIECE_S = 1;
const ID = /^[a-z][a-z0-9-]{0,31}$/;

const round6 = (x: number): number => Math.round(x * 1e6) / 1e6;
const film = (x: number): FilmSeconds => x as FilmSeconds;
const play = (x: number): PlaySeconds => x as PlaySeconds;

/**
 * The film cut on its own time: at 0, and at each labelled chapter more than CUT_GAP_S from the cut before it and
 * from the end. `ids`: the scenes' ids, in a film made of scenes.
 */
export function filmParts(duration: number, chapters: readonly Chapter<FilmSeconds>[], ids: readonly string[] | null): NaturalPart[] {
  const cuts: Array<{ t: number; label: string }> = [{ t: 0, label: '' }];
  for (const chapter of chapters) {
    if (chapter.label.trim() === '' || chapter.t >= duration - CUT_GAP_S) continue;
    const first = cuts[0];
    if (chapter.t <= CUT_GAP_S) {
      if (cuts.length === 1 && first) first.label = chapter.label;
      continue;
    }
    const last = cuts[cuts.length - 1];
    if (last && chapter.t - last.t > CUT_GAP_S) cuts.push({ t: chapter.t, label: chapter.label });
  }
  const keyed = !!ids && ids.length === cuts.length;
  return cuts.map((cut, i) => ({
    key: keyed ? (ids?.[i] ?? null) : null,
    label: cut.label,
    a0: film(cut.t),
    nat: round6((cuts[i + 1]?.t ?? duration) - cut.t),
  }));
}

const record = (value: unknown): Record<string, unknown> => (value !== null && typeof value === 'object' ? (value as Record<string, unknown>) : {});

const HIDDEN_CHARACTERS =
  /[\p{Cc}\p{Cf}\p{Co}\p{Cs}\p{Zl}\p{Zp}\p{Noncharacter_Code_Point}\p{Default_Ignorable_Code_Point}⠀￼\u{16fe4}\s]+/gu;
const tidyName = (name: string): string => Array.from(name.slice(0, 96)).slice(0, 48).join('').replace(HIDDEN_CHARACTERS, ' ').trim();

function fits(nat: number, length: unknown): length is number {
  return (
    typeof length === 'number' &&
    isFinite(length) &&
    length >= nat * 0.5 - 1e-9 &&
    length <= nat * 3 + 1e-9 &&
    length >= Math.min(1, nat) &&
    length <= MOST_FILM_S
  );
}

function readEntries(text: string | null): unknown[] {
  if (typeof text !== 'string' || text.length > MOST_RECORD_CHARS) return [];
  let parsed: unknown = null;
  try {
    parsed = JSON.parse(text);
  } catch {
    return [];
  }
  const root = record(parsed);
  return root['v'] === 1 && Array.isArray(root['scenes']) ? root['scenes'].slice(0, MOST_ENTRIES) : [];
}

const near = (a: unknown, b: number): boolean => typeof a === 'number' && Math.abs(a - b) <= NEAR_S;

/**
 * The scenes `recut.json` leaves out of the film as played: each by id, while the film still gives it its "was"
 * seconds. Never every scene: then none is left out.
 */
export function hiddenScenes(scenes: ReadonlyArray<{ id: string | null; dur: number }>, text: string | null): Set<string> {
  const entries = readEntries(text).map(record);
  const hidden = new Set<string>();
  for (const scene of scenes) {
    if (scene.id === null) continue;
    if (entries.some((entry) => entry['id'] === scene.id && near(record(entry['gone'])['was'], scene.dur))) hidden.add(scene.id);
  }
  return hidden.size < scenes.length ? hidden : new Set();
}

const ENTER_NAMES: readonly string[] = ['cut', 'fade', 'push', 'wipe', 'iris'];

/**
 * The entrance a person picked for a scene instead of its own (`own`: the kind `scenes.json` gives it, `cut` for
 * none), while the film still brings it on that way; `null` when they picked none, or it no longer counts.
 */
export function pickedEntrance(id: string, own: string, text: string | null): string | null {
  let picked: string | null = null;
  for (const entry of readEntries(text).map(record)) {
    if (entry['id'] !== id) continue;
    const enter = record(entry['enter']);
    const was = enter['was'];
    const v = enter['v'];
    if (was === own && typeof v === 'string' && v !== was && ENTER_NAMES.includes(v)) picked = v;
  }
  return picked;
}

const isLength = (value: unknown): value is number => typeof value === 'number' && isFinite(value) && value > 0 && value <= MOST_FILM_S;

/**
 * The film's own parts with the scenes `recut.json` splits made into pieces: each piece a part of its own, at least
 * LEAST_PIECE_S long, and MOST_PIECES parts at most. A split counts while its scene lasts its "was" seconds.
 */
export function splitParts(own: readonly NaturalPart[], text: string | null): NaturalPart[] {
  const taken = new Set(own.flatMap((part) => (part.key === null ? [] : [part.key])));
  const cuts: Array<{ id: string; of: string; was: number; at: number }> = [];
  for (const entry of readEntries(text).map(record)) {
    const id = entry['id'];
    const split = record(entry['split']);
    const { of, was, at } = split;
    if (typeof id !== 'string' || !ID.test(id) || taken.has(id) || typeof of !== 'string' || !isLength(was) || typeof at !== 'number' || !isFinite(at)) continue;
    taken.add(id);
    cuts.push({ id, of, was, at });
  }
  if (cuts.length === 0) return [...own];
  cuts.sort((a, b) => a.at - b.at);
  let room = MOST_PIECES - own.length;
  const pieces = own.flatMap((part): NaturalPart[] => {
    if (part.key === null) return [part];
    const starts: Array<{ id: string; at: number }> = [{ id: part.key, at: 0 }];
    for (const cut of cuts) {
      const after = cut.at - (starts[starts.length - 1]?.at ?? 0);
      if (cut.of !== part.key || !near(cut.was, part.nat) || after < LEAST_PIECE_S - EDGE_S || part.nat - cut.at < LEAST_PIECE_S - EDGE_S || room <= 0) continue;
      starts.push({ id: cut.id, at: cut.at });
      room -= 1;
    }
    if (starts.length === 1) return [part];
    return starts.map((start, i) => ({
      key: start.id,
      label: part.label,
      a0: film(part.a0 + start.at),
      nat: round6((starts[i + 1]?.at ?? part.nat) - start.at),
      split: { of: part.key ?? start.id, from: start.at, was: part.nat },
    }));
  });
  return pieces;
}

/** The stretch of a scene `nat` long that a person kept by trimming it, `[from, to]`; `null` for all of it. */
function keptSpan(trim: Record<string, unknown>, nat: number): [number, number] | null {
  const { was, from, to } = trim;
  if (!near(was, nat) || typeof from !== 'number' || typeof to !== 'number' || from < 0 || to > nat + NEAR_S) return null;
  const start = from <= NEAR_S ? 0 : from;
  const end = to >= nat - NEAR_S ? nat : to;
  return end - start >= LEAST_PIECE_S - EDGE_S && (start > 0 || end < nat) ? [start, end] : null;
}

/** The trim a person set on a scene (its last one that still fits it), or `null`. */
function trimOf(key: string, nat: number, entries: readonly Record<string, unknown>[]): [number, number] | null {
  let kept: [number, number] | null = null;
  for (const entry of entries) {
    if (entry['id'] !== key) continue;
    const span = keptSpan(record(entry['trim']), nat);
    if (span) kept = span;
  }
  return kept;
}

/**
 * The parts as played, from the film's own parts and `modules/recut.json`. An entry stands only while the film still
 * says its "was", and a length only within the limits; one that does not is ignored, never clamped. A hidden scene is
 * not played: the parts skip its stretch of the film.
 */
export function sceneClock(given: readonly NaturalPart[], text: string | null): SceneClock {
  const entries = readEntries(text);
  const own = inPlayOrder(splitParts(given, text), parseRecutRecord(text), (p) => p.key);
  const reordered = own.some((item, i) => i > 0 && item.a0 < own[i - 1]!.a0);
  const hidden = hiddenScenes(
    own.map((part) => ({ id: part.key, dur: part.nat })),
    text,
  );
  const read = entries.map(record);
  // A trimmed part shows only the stretch kept: it starts later in the film, and is shorter.
  const shown = own
    .filter((part) => part.key === null || !hidden.has(part.key))
    .map((part): NaturalPart & { trim?: { from: number; was: number } } => {
      const kept = part.key === null ? null : trimOf(part.key, part.nat, read);
      if (!kept) return part;
      return { ...part, a0: film(part.a0 + kept[0]), nat: round6(kept[1] - kept[0]), trim: { from: kept[0], was: part.nat } };
    });
  const lay = (stretch: boolean): FilmPart[] => {
    let p0 = 0;
    return shown.map((part) => {
      // Entries for chapters count by the place of the part in the film's own list (a chapter is never split or trimmed).
      const i = given.indexOf(part);
      let dur = part.nat;
      let label = part.label;
      for (const entry of entries) {
        if (entry === null || typeof entry !== 'object') continue;
        const fields = record(entry);
        const name = record(fields['name']);
        const length = record(fields['dur']);
        const matches = part.key !== null ? fields['id'] === part.key : fields['part'] === i && fields['id'] === undefined && name['was'] === part.label;
        if (!matches) continue;
        const was = length['was'];
        if (stretch && typeof was === 'number' && Math.abs(was - part.nat) <= NEAR_S && fits(part.nat, length['v'])) dur = length['v'];
        const given = name['v'];
        if (name['was'] === part.label && typeof given === 'string' && tidyName(given) !== '') label = tidyName(given);
      }
      const played: FilmPart = {
        key: part.key,
        label,
        own: part.label,
        a0: part.a0,
        nat: part.nat,
        p0: play(p0),
        dur,
        ...(part.trim ? { trim: part.trim } : {}),
        ...(part.split ? { split: part.split } : {}),
      };
      p0 = round6(p0 + dur);
      return played;
    });
  };
  const endOf = (parts: FilmPart[]): number => {
    const last = parts[parts.length - 1];
    return last ? round6(last.p0 + last.dur) : 0;
  };
  const isMoved = (parts: FilmPart[]): boolean =>
    reordered || hidden.size > 0 || parts.some((part) => part.dur !== part.nat || part.trim !== undefined);
  let parts = lay(true);
  const aside = endOf(parts) > MOST_FILM_S && isMoved(parts);
  if (aside) parts = lay(false);
  // Where nothing is moved the two clocks are one, to the last digit.
  if (!isMoved(parts)) for (const part of parts) part.p0 = play(part.a0);
  const last = parts[parts.length - 1];
  const original = reordered ? [...parts].sort((a, b) => a.a0 - b.a0) : parts;
  const final = original.at(-1);
  const filmEnd = final ? final.a0 + final.nat : 0;
  const playEnd = endOf(parts);
  const find = (by: 'a0' | 'p0', value: number): FilmPart | undefined => {
    const spans = by === 'a0' ? original : parts;
    let found = spans[0];
    for (const part of spans.slice(1)) if (part[by] <= value + (reordered ? 1e-10 : 0)) found = part;
    return found;
  };
  return {
    parts,
    duration: play(playEnd),
    moved: isMoved(parts),
    aside,
    // A part stops just short of the next one's first instant.
    at(t: PlaySeconds) {
      const clamped = t < 0 ? 0 : t > playEnd ? playEnd : t;
      const part = find('p0', clamped);
      if (!part) return { T: film(clamped), rate: 1 };
      return {
        T: film(
          part.a0 +
            Math.min(
              part === last && part === final ? part.nat : part.nat - (reordered ? 1e-6 : EDGE_S),
              Math.max(0, clamped - part.p0) * (part.nat / part.dur),
            ),
        ),
        rate: part.nat / part.dur,
      };
    },
    // A moment of the film no part shows: in a hidden scene, or in a stretch trimmed off.
    hides(T: FilmSeconds) {
      if (!isMoved(parts)) return false;
      const first = given[0];
      const lastOwn = given[given.length - 1];
      if (!first || !lastOwn || T < first.a0 || T >= lastOwn.a0 + lastOwn.nat) return false;
      return !parts.some((part) => T >= part.a0 - EDGE_S && T < part.a0 + part.nat - EDGE_S);
    },
    // Before 0 and past the end it runs on at normal speed: a score's lead-in and tail.
    back(T: FilmSeconds) {
      if (T < 0) return play(T);
      if (T >= filmEnd) return play(playEnd + (T - filmEnd));
      const part = find('a0', T);
      if (!part) return play(T);
      // In a hidden stretch after a part, the moment is that part's end.
      if (reordered && T >= part.a0 + part.nat - 1e-10) {
        const next = original.find((row) => row.a0 >= T);
        if (next) return next.p0;
      }
      if (reordered && part === last && T >= part.a0 + part.nat - 1.01e-6) return play(playEnd);
      return play(part.p0 + Math.max(0, Math.min(T - part.a0, part.nat)) * (part.dur / part.nat));
    },
  };
}

/** A scene as played, or a piece of one split by hand: where it starts in the film, how long it runs there, and whether its two ends are played. */
export interface PlayedPiece {
  id: string;
  /** The scene whose code draws it. */
  of: string;
  a0: number;
  nat: number;
  start: boolean;
  end: boolean;
}

/**
 * The scenes cut into the pieces `recut.json` splits them into, in film order, each saying whether its first and its
 * last moment are played (not hidden, not trimmed off). A piece after the first is a scene of its own as far as
 * entrances go: it may come on over the piece before it.
 */
export function playedPieces(scenes: ReadonlyArray<{ id: string; dur: number }>, text: string | null): PlayedPiece[] {
  const own: NaturalPart[] = [];
  let at = 0;
  for (const scene of scenes) {
    own.push({ key: scene.id, label: scene.id, a0: film(at), nat: scene.dur });
    at += scene.dur;
  }
  const parts = sceneClock(own, text).parts;
  return inPlayOrder(splitParts(own, text), parseRecutRecord(text), (p) => p.key).flatMap((piece) => {
    if (piece.key === null) return [];
    const end = piece.a0 + piece.nat;
    return [
      {
        id: piece.key,
        of: piece.split?.of ?? piece.key,
        a0: piece.a0,
        nat: piece.nat,
        start: parts.some((part) => Math.abs(part.a0 - piece.a0) <= NEAR_S),
        end: parts.some((part) => Math.abs(part.a0 + part.nat - end) <= NEAR_S),
      },
    ];
  });
}

/** The clock of a film nobody retimed. */
export function plainClock(duration: number): SceneClock {
  return sceneClock(filmParts(duration, [], null), null);
}

export function playedSpan(clock: SceneClock, start: FilmSeconds, duration: number): number {
  const part = clock.parts.find((p) => start >= p.a0 - 1e-9 && start < p.a0 + p.nat - 1e-9);
  if (part && clock.parts.some((p, i) => i > 0 && p.a0 < clock.parts[i - 1]!.a0)) {
    // A cue ending at a cut stays on the outgoing picture, even if the next picture is now elsewhere.
    const remaining = part.a0 + part.nat - start;
    if (duration <= remaining + 1e-6) return Math.max(0, (duration * part.dur) / part.nat);
    const tail = clock.back(film(start + duration)) - clock.back(start);
    if (tail <= 0) return Math.max(0, (remaining * part.dur) / part.nat);
  }
  return Math.max(0, clock.back(film(start + duration)) - clock.back(start));
}

/** The score is recorded on the film's own time and played on played time; a stretched part's sound slows with it, at the same pitch. */
export function playedScore(score: ScoreData, clock: SceneClock): PlayedScore {
  return {
    ...score,
    events: score.events
      .filter((event) => !clock.hides(event.t))
      .map((event) => {
        const t = clock.back(event.t);
        return { ...event, t, dur: Math.max(0.01, playedSpan(clock, event.t, event.dur)) };
      })
      .sort((a, b) => a.t - b.t),
  };
}
