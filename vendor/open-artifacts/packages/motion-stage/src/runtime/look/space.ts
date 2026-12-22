/**
 * How a reel uses its frame over time: what a look's scan read in each frame, turned into the lines it says. Pure: the
 * stage reads the frames (space-read.ts), this weighs them.
 */

/** A display line in a frame, as fractions of the frame for its size and place. */
export interface SpaceLine {
  key: number;
  text: string;
  /** Shown whole: fully opaque and inside the frame. */
  whole: boolean;
  /** Part of a join's own card, the carried object, a piece lifted from a screen, or a label. */
  join: boolean;
  carry: boolean;
  lift: boolean;
  label: boolean;
  /** Width, height and the middle's height, as fractions of the frame. */
  w: number;
  h: number;
  y: number;
  /** What lies under it, and how much of it lies there. */
  under: { share: number; what: string } | null;
}

/** Words that something hurts: the frame's edge cuts them, or a picture drawn above covers part. */
export interface SpaceHurt {
  key: number;
  text: string;
  what: string;
  how: 'edge' | 'by';
}

export interface SpaceScreen {
  name: string;
  /** The edges that cut it (top, right, bottom, left), none when it shows whole. */
  cut: string[];
  /** Cut by a box round it rather than the frame. */
  boxed: boolean;
  /** How much of it is out of view, and how much of the frame its box takes. */
  off: number;
  cells: number;
  /** Its height over the frame's. */
  tall: number;
}

/** One frame as the scan read it. */
export interface SpaceFrame {
  cols: number;
  rows: number;
  /** The share of the frame with nothing in it or within a cell of it. */
  empty: number;
  /** The share of the frame the largest thing or group takes. */
  main: number;
  lines: SpaceLine[];
  hurt: SpaceHurt[];
  screens: SpaceScreen[];
  /** Every run of words in the frame, and whether it is on a screen of theirs or a label. */
  texts: { text: string; screen: boolean; label: boolean; tall: number }[];
  /** What each part of the frame shows, to tell a still stretch. */
  shows: string[];
  /** The effects canvas holds a picture, which can't be read here. */
  fx: boolean;
  /** A join is taking the frame (`out`) or giving it back (`in`). */
  joining: '' | 'in' | 'out';
}

type Kind = 'empty' | 'small' | 'cut' | 'words' | 'still' | 'wordy';
const KINDS: readonly Kind[] = ['empty', 'small', 'cut', 'words', 'still', 'wordy'];

/** Seconds between frames read; longer films are read further apart. */
export const SPACE_STEP = 0.2;
export const spaceStep = (length: number): number => (length > 36 ? 2 * SPACE_STEP : length > 24 ? 1.5 * SPACE_STEP : SPACE_STEP);
/** The share of the frame left empty that is a fault, and the larger share one line across the middle may leave. */
const EMPTY = 0.56;
const TITLE = 0.66;
/** The main thing is small under MAIN of the frame, said where ROOM of the frame is empty too; on the end card under END_MAIN. */
const MAIN = 0.34;
const ROOM = 0.42;
const END_MAIN = 0.06;
/** The last seconds: the end card, with a logo that wants room and words of its own. */
const END_SECONDS = 4;
/** How long a fault lasts before it is one, and how many of each are said one by one. */
const LASTS: Record<Kind, number> = { empty: 1, small: 1, cut: 0.5, words: 0.35, wordy: 0.5, still: 0 };
const SAID: Record<Kind, number> = { empty: 2, small: 1, cut: 2, words: 3, still: 2, wordy: 2 };
/** Words a frame holds at once (more on the end card), seconds a line, words a line, different numbers in a reel. */
const AT_ONCE = 9;
const END_AT_ONCE = 14;
const LINE_SECONDS = 5;
const LINE_WORDS = 6;
const NUMBERS = 2;
/** A number counts once it has held this long; one on their screen once it is this share of the shorter side tall. */
const HELD = 0.6;
const SCREEN_FIGURE = 0.045;
/** A bar where the film gives no beat; how many parts of the frame must change for a still stretch to end. */
const BAR = 1.92;
const MOVED = 2;

const HAN_KANA = /[\p{sc=Han}\p{sc=Hira}\p{sc=Kana}ー]/gu;

/** Words in a run of text: two Chinese or Japanese characters a word, a lone letter none. With `letters`, a word needs two letters. */
export function wordsIn(text: string, letters = false): number {
  const s = text.trim();
  const chars = [...s];
  const letter = (ch: string | undefined): boolean => ch !== undefined && /\p{L}/u.test(ch);
  // A lone letter, or one with a mark after it, is no word.
  if (chars.length <= 2 && letter(chars[0]) && !letter(chars[1]) && !/\d/.test(s)) return 0;
  let n = 0;
  for (const word of s.split(/\s+/)) {
    const wide = (word.match(HAN_KANA) ?? []).length;
    if (wide > 0) n += Math.ceil(wide / 2);
    else if (letters ? /\p{L}{2}/u.test(word) || /^\P{N}*\p{L}\P{N}*$/u.test(word) : /[\p{L}\p{N}]/u.test(word)) n += 1;
  }
  return n;
}

/** Seconds a line needs to be read: one, and 0.3 a word, a second and a half at least. */
export const readSeconds = (text: string): number => Math.max(1.5, 1 + 0.3 * wordsIn(text));

/** Text cut to `most` characters, an ellipsis ending it where it was cut. */
export const cutText = (text: string, most: number): string => (text.length > most ? text.slice(0, most - 1) + '…' : text);

export interface Figure {
  /** As it shows (`$12k`), its value, whether it is rounded (k, m), a time of day, year or day, and a date. */
  as: string;
  v: number;
  rough: boolean;
  when: boolean;
  date: boolean;
}

const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];

/** The figures in a run of text: a range or a ratio is one, a number joined to a word is none. */
export function figuresIn(text: string): Figure[] {
  const out: Figure[] = [];
  const lower = text.toLowerCase();
  const hasMonth = MONTHS.some((m) => new RegExp(`\\b${m}[a-z]*\\.? \\d|\\d(?:st|nd|rd|th)? ${m}`).test(lower));
  const number = /([$€£¥#]?)(\d{1,2}:\d\d|\d(?:[\d,.]*\d)?)(%|[kKmM](?!\p{L}))?/gu;
  for (let m = number.exec(text); m; m = number.exec(text)) {
    const before = text.slice(0, m.index);
    if (/\p{L}$/u.test(before) || /\d ?[–/-] ?$/.test(before)) continue;
    if (/^\p{L}/u.test(text.slice(m.index + m[0].length)) && !m[3]) continue;
    const sign = m[1] ?? '';
    const digits = m[2] ?? '';
    const unit = m[3] ?? '';
    const time = digits.includes(':');
    const cents = /[.,]\d{1,2}$/.exec(digits);
    const whole = (cents ? digits.slice(0, cents.index) : digits).replace(/[.,]/g, '');
    const value = time ? 1 : parseFloat(whole + (cents ? '.' + cents[0].slice(1) : '')) * (/k/i.test(unit) ? 1e3 : /m/i.test(unit) ? 1e6 : 1);
    if (!value) continue;
    const bare = !sign && !unit && /^\d+$/.test(digits);
    const year = bare && value >= 1900 && value <= 2099;
    out.push({ as: sign + digits + unit, v: time ? Number(digits.replace(':', '.')) : value, rough: /[km]/i.test(unit), when: time || year || (bare && value <= 31), date: year || (hasMonth && bare && value <= 31) });
  }
  return out;
}

interface Fault {
  kind: Kind;
  scene: string;
  from: number;
  to: number;
  step: number;
  /** The worst share it reached, the sum and count of its shares. */
  v: number;
  sum: number;
  n: number;
  what?: string;
  edges?: string[];
  boxed?: boolean;
  text?: string;
  how?: 'edge' | 'by';
  counted?: boolean;
}

interface Seen {
  first: number;
  last: number;
  n: number;
}

const FIRST: Record<Kind, string> = {
  empty: 'empty space from ',
  small: 'small main thing from ',
  cut: 'screen cut off from ',
  words: 'words over content from ',
  still: 'nothing moves from ',
  wordy: 'too many words from ',
};
const percent = (v: number): string => Math.round(v * 100) + '%';
/** Kinds of fault told scene by scene. */
const BY_SCENE = new Set<Kind>(['cut', 'wordy']);
const listed = (edges: readonly string[]): string => {
  const last = edges[edges.length - 1] ?? '';
  return edges.length > 1 ? [edges.slice(0, -1).join(', '), last].join(' and ') : last;
};

/** The scan of one film: fed its frames in order, it says each fault once it has lasted, and the budget at the end. */
export class SpaceScan {
  readonly bar: number;
  readonly step: number;
  private readonly length: number;
  private open = new Map<string, Fault>();
  private ended: Fault[] = [];
  private readonly all: Fault[] = [];
  private readonly said: Record<Kind, number> = { empty: 0, small: 0, cut: 0, words: 0, still: 0, wordy: 0 };
  private readonly more: Record<Kind, Fault[]> = { empty: [], small: [], cut: [], words: [], still: [], wordy: [] };
  private readonly saidWords = new Set<string>();
  private rest: { t: number; scene: string; said: string; shows: string[] } | null = null;
  private readonly told = new Map<string, Seen>();
  private readonly seen = new Map<string, Seen>();
  private figures = new Map<number, number>();
  private readonly held = new Map<number, Figure>();
  private shownSince = new Map<string, number>();
  private last: { text: string; since: number }[] = [];
  private joining: '' | 'in' | 'out' = '';
  private readonly early: { t: number; scene: string; text: string; had: number; need: number }[] = [];
  private earlySaid = 0;
  private soFar: string[] | null = null;
  private done = false;
  private closed = false;
  private bare: number | null = null;
  unread = 0;

  /** `beat`: the film's beat in seconds, when it gives one. */
  constructor(length: number, beat: number | null) {
    this.length = length;
    this.bar = beat !== null && beat > 0.2 && beat < 1.5 ? 4 * beat : BAR;
    this.step = spaceStep(length);
  }

  /** The faults of one frame; `end`: it is on the end card. */
  private faultsOf(f: SpaceFrame, end: boolean): (Omit<Fault, 'scene' | 'from' | 'to' | 'step' | 'sum' | 'n'> & { key: string })[] {
    const out: (Omit<Fault, 'scene' | 'from' | 'to' | 'step' | 'sum' | 'n'> & { key: string })[] = [];
    if (f.joining !== '') return out;
    if (!f.fx) {
      const title = f.lines.some((l) => l.w >= 0.72 && l.h * f.rows >= 0.075 * f.cols && l.y > 0.35 && l.y < 0.65);
      if (!end && f.empty >= (title ? TITLE : EMPTY)) out.push({ kind: 'empty', key: 'empty', v: f.empty });
      const whole = f.screens.some((s) => s.cut.length === 0 && s.tall >= (f.rows > f.cols ? 0.58 : 0.8));
      const loud = title || f.lines.some((l) => l.w * l.h >= 0.2);
      if (f.main < (end ? END_MAIN : MAIN) && f.empty >= ROOM && !whole && (end || !loud)) out.push({ kind: 'small', key: 'small', v: 1 - f.main });
    }
    const many = f.texts.reduce((n, x) => n + (x.screen || x.label ? 0 : wordsIn(x.text)), 0);
    if (many > (end ? END_AT_ONCE : AT_ONCE)) out.push({ kind: 'wordy', key: 'wordy', v: many });
    const cut = f.screens.filter((s) => s.cut.length > 0 && s.cells >= 0.04).sort((a, b) => b.cells - a.cells)[0];
    if (cut) out.push({ kind: 'cut', key: 'cut', v: cut.off, what: cut.name, edges: cut.cut, boxed: cut.boxed });
    for (const l of f.lines) if (l.under) out.push({ kind: 'words', key: 'w' + l.key, v: l.under.share, text: l.text, what: l.under.what });
    for (const h of f.hurt) out.push({ kind: 'words', key: 'h' + h.key, v: 1, text: h.text, what: h.what, how: h.how });
    return out;
  }

  /** Reads the frame at `t` (null: it could not be read) in scene `scene`. */
  read(t: number, scene: string, f: SpaceFrame | null): void {
    const now = new Map<string, Fault>();
    if (f === null) this.unread++;
    const end = t >= this.length - END_SECONDS;
    for (const x of f === null ? [] : this.faultsOf(f, end)) {
      // A screen cut off and too many words are told scene by scene.
      const key = BY_SCENE.has(x.kind) ? `${x.key}|${scene}` : x.key;
      const g: Fault = this.open.get(key) ?? { kind: x.kind, scene, from: t, to: t, step: this.step, v: -1, sum: 0, n: 0 };
      Object.assign(g, { to: t, sum: g.sum + x.v, n: g.n + 1 });
      // The worst frame names what was wrong; the latest gives the words.
      if (x.v > g.v) {
        g.v = x.v;
        g.what = x.what ?? g.what;
        g.edges = x.edges ?? g.edges;
        g.boxed = x.boxed ?? g.boxed;
      }
      g.text = x.text ?? g.text;
      g.how = x.how ?? g.how;
      now.set(key, g);
    }
    // A still stretch: the same things and words as at its start, in one scene, outside a join and the end card.
    const can = f !== null && !f.fx && f.joining === '' && !end;
    const said = f === null ? '' : f.lines.map((l) => l.text).join('\n');
    const was = this.rest;
    if (can && was && was.scene === scene && was.said === said && was.shows.filter((c, i) => f.shows[i] !== c).length < MOVED) {
      const stays = this.open.get('still') ?? { kind: 'still', scene, from: was.t, to: t, step: 0, v: 0, sum: 0, n: 0 };
      stays.to = t;
      now.set('still', stays);
    } else this.rest = can ? { t, scene, said, shows: f.shows } : null;
    for (const [key, g] of this.open) if (!now.has(key)) this.ended.push(g);
    this.open = now;
    // When a join starts to take the frame, how long each line before it was shown whole.
    const joining = f?.joining ?? '';
    const lines = f === null ? [] : f.lines.filter((l) => !l.join && !l.carry);
    if (joining === 'out' && this.joining !== 'out')
      for (const l of this.last) {
        const had = t - l.since;
        if (had + this.step < readSeconds(l.text) - 1e-6) this.early.push({ t, scene, text: l.text, had, need: readSeconds(l.text) });
      }
    const since = new Map<string, number>();
    this.last = [];
    if (joining !== 'out')
      for (const l of lines) {
        const at = this.shownSince.get(l.text) ?? t;
        if (l.whole || this.shownSince.has(l.text)) since.set(l.text, at);
        this.last.push({ text: l.text, since: at });
      }
    this.shownSince = since;
    this.joining = joining;
    // The film's words, each once, and its numbers once they have held, dates apart.
    const mark = (into: Map<string, Seen>, key: string): void => {
      const g = into.get(key) ?? { first: t, last: -1, n: 0 };
      if (g.last !== t) g.n++;
      g.last = t;
      into.set(key, g);
    };
    for (const l of f?.lines ?? []) if (l.whole && !l.carry && !l.lift && !l.label && wordsIn(l.text) > (/\d/.test(l.text) ? 2 : 0)) mark(this.told, l.text);
    const figures = new Map<number, number>();
    for (const x of f?.texts ?? []) {
      if (!x.screen && !x.label) mark(this.seen, x.text.trim().replace(/\d[\d,.]*/g, '0'));
      if (x.screen && x.tall < SCREEN_FIGURE) continue;
      for (const m of figuresIn(x.text)) {
        if (m.date || (m.when && end)) continue;
        const from = this.figures.get(m.v) ?? t;
        figures.set(m.v, from);
        if (t - from + this.step >= HELD - 1e-6 && !this.held.has(m.v)) this.held.set(m.v, m);
      }
    }
    this.figures = figures;
  }

  /** The scan has read its last frame. */
  finish(): void {
    for (const g of this.open.values()) this.ended.push(g);
    this.open = new Map();
    this.done = true;
  }

  private lengthOf = (g: Fault): number => g.to - g.from + g.step;

  private wordsOf(g: Fault): string {
    const len = this.lengthOf(g).toFixed(1) + ' s';
    const at = FIRST[g.kind] + g.from.toFixed(2) + ' s' + (g.scene ? ', scene ' + g.scene : '') + ': ';
    const text = cutText(g.text ?? '', 40);
    switch (g.kind) {
      case 'empty':
        return at + 'about ' + percent(g.sum / g.n) + ' of the frame holds nothing for ' + len + '.';
      case 'still':
        return at + 'nothing arrives, turns or changes place for ' + len + ', more than a bar.';
      case 'wordy':
        return at + 'up to ' + g.v + " words can be read at once for " + len + "; a reel's frame holds about 8 (a line of up to 5 and one figure or lifted piece).";
      case 'small':
        return at + 'the largest thing or group takes about ' + percent(1 - g.sum / g.n) + ' of the frame for ' + len + '.';
      case 'cut': {
        const edges = g.edges ?? [];
        return at + (g.what ?? 'their screen') + ' is cut by the ' + (g.boxed ? 'box round it at its ' : "frame's ") + listed(edges) + (edges.length > 1 ? ' edges' : ' edge') + ' (up to ' + percent(g.v) + ' of it out of view) for ' + len + '.';
      }
      case 'words':
        if (g.how === 'edge') return 'words cut off from ' + at.slice(FIRST.words.length) + '"' + text + "\" is cut by the frame's edge for " + len + '.';
        if (g.how === 'by') return at + '"' + text + '" is partly covered by ' + (g.what ?? '') + ' for ' + len + '.';
        return at + '"' + text + '" lies on ' + (g.what ?? '') + ' for ' + len + '.';
    }
  }

  /** What the film as a whole asks a viewer to read, the end card's words apart. */
  private budget(): { most: number; lines: string[]; long: string[]; words: number; figures: Figure[]; twins: [Figure, Figure] | null } {
    const D = this.length;
    const mine = (g: Seen): boolean => g.n > 1 && g.first < D - END_SECONDS && g.last < D - 1;
    let lines = [...this.told].filter(([, g]) => mine(g)).map(([text]) => text);
    lines = lines.filter((a) => !lines.some((b) => b !== a && b.includes(a)));
    let words = this.held.size;
    for (const [text, g] of this.seen) if (mine(g)) words += wordsIn(text, true);
    const figures = [...this.held.values()];
    // Two figures of 10 or more that are one figure shown two ways: the same whole part, the same when rounded, or
    // one given roughly (12k) and the other in full within 3%.
    const oneFigure = (a: Figure, b: Figure): boolean => {
      const lo = Math.min(a.v, b.v);
      const hi = Math.max(a.v, b.v);
      if (a.when || b.when || lo < 10) return false;
      return Math.floor(lo) === Math.floor(hi) || Math.round(lo) === Math.round(hi) || (a.rough !== b.rough && hi - lo <= 0.03 * hi);
    };
    let twins: [Figure, Figure] | null = null;
    for (const [i, a] of figures.entries()) {
      const b = figures.slice(i + 1).find((other) => oneFigure(a, other));
      if (b) {
        twins = [a, b];
        break;
      }
    }
    return { most: Math.ceil(D / LINE_SECONDS - 0.1), lines, long: lines.filter((l) => wordsIn(l) > LINE_WORDS), words, figures, twins };
  }

  private overBudget(): string[] {
    const b = this.budget();
    const out: string[] = [];
    const over = b.lines.length > b.most || b.words > LINE_WORDS * (b.most + 1);
    const long = b.long
      .slice(0, 3)
      .map((l) => `"${cutText(l, 40)}" has ${wordsIn(l)}`)
      .join(', ');
    const lineCount = b.lines.length === 1 ? '1 line' : `${b.lines.length} lines`;
    const tooMany = `${lineCount} and ${b.words} words in ${Math.round(this.length)} s; about ${b.most} lines of up to 5 words can be read`;
    const said = over ? [tooMany, long].filter((part) => part !== '').join(', and ') : `${long} words; a line of up to 5 can be read`;
    if (over || long) out.push(`too many words in the film: ${said}.`);
    const twins = b.twins;
    if (b.figures.length > NUMBERS || twins)
      out.push(
        'too many numbers in the film: ' +
          (b.figures.length > NUMBERS ? b.figures.slice(0, 8).map((m) => cutText(m.as, 16)).join(', ') + (b.figures.length > 8 ? ' and ' + (b.figures.length - 8) + ' more' : '') + (twins ? ', and ' : '') : '') +
          (twins ? cutText(twins[0].as, 16) + ' and ' + cutText(twins[1].as, 16) + ' are one figure shown two ways' : '') +
          '; a reel holds one, two at most, the same wherever it shows.',
      );
    return out;
  }

  /**
   * The lines to say now: at most a few of a kind one by one, the rest in one line a kind at the end; the chapters with
   * no join, given the starts of the chapters after the first (`chapters`, as [second, scene]) and of the joins.
   */
  say(chapters: readonly (readonly [number, string])[], joins: readonly number[], at: number): string[] {
    const out: string[] = [];
    const left = this.ended.sort((a, b) => a.from - b.from);
    const wait: Fault[] = [];
    this.ended = [];
    for (const g of left) {
      if (g.kind === 'still' ? this.lengthOf(g) <= this.bar + 1e-6 : this.lengthOf(g) - (g.step - SPACE_STEP) <= (g.how ? 0.45 : LASTS[g.kind]) + 1e-6) continue;
      if (g.kind === 'small') {
        // A small thing on an empty frame is one fault, said as empty space.
        const open = this.open.get('empty');
        if (open && open.from <= g.to) {
          wait.push(g);
          continue;
        }
        const together = (e: Fault): number => Math.max(0, g.step + Math.min(e.to, g.to) - Math.max(e.from, g.from));
        const emptyToo = [...this.all, ...left].filter((e) => e.kind === 'empty' && this.lengthOf(e) > LASTS.empty + 1e-6);
        if (2 * emptyToo.reduce((sum, e) => sum + together(e), 0) >= this.lengthOf(g)) continue;
      }
      this.all.push(g);
      if (g.kind === 'words') {
        const key = g.text ?? '';
        if (this.saidWords.has(key)) continue;
        this.saidWords.add(key);
      }
      if (this.said[g.kind] < SAID[g.kind]) {
        this.said[g.kind]++;
        out.push(this.wordsOf(g));
      } else this.more[g.kind].push(g);
    }
    this.ended = wait;
    for (const e of this.early.splice(0)) {
      this.earlySaid++;
      if (this.earlySaid > 2) continue;
      const where = e.scene ? `${e.t.toFixed(2)} s, scene ${e.scene}` : `${e.t.toFixed(2)} s`;
      const shown = `${Math.max(0, e.had).toFixed(1)} s of the ${e.need.toFixed(1)} s it needs`;
      out.push(`kit.motifs.join: the join at ${where}, starts when "${cutText(e.text, 40)}" has been shown ${shown}.`);
    }
    if (this.done && !this.closed) {
      this.closed = true;
      for (const kind of KINDS) {
        const rest = this.more[kind];
        if (rest.length > 0) out.push(FIRST[kind] + rest.slice(0, 8).map((g) => g.from.toFixed(2) + ' s' + (g.scene ? ' (' + g.scene + ')' : '') + (g.text ? ' "' + cutText(g.text, 24) + '"' : '')).join(', ') + ' too.');
      }
      out.push(...this.overBudget().filter((l) => !(this.soFar ?? []).includes(l)));
    } else if (!this.done && this.soFar === null && at >= 0.6 * this.length) {
      // A look may end before the scan does: what is over budget part way is said then, and at the end only where it grew.
      this.soFar = this.overBudget();
      out.push(...this.soFar.map((l) => l.replace(' in the film: ', ' in the film so far: ')));
    }
    if (this.bare === null) {
      const joined = (start: number): boolean => joins.some((j) => Math.abs(j - start) < 0.05);
      const bare: string[] = [];
      for (const [start, scene] of chapters) if (!joined(start)) bare.push(scene);
      this.bare = bare.length;
      const which = bare.length > 1 ? ['chapters', 'come'] : ['chapter', 'comes'];
      if (bare.length > 0) out.push(`kit.motifs.join: ${which[0]} ${bare.slice(0, 12).join(', ')} ${which[1]} in with no join.`);
    }
    return out;
  }
}
