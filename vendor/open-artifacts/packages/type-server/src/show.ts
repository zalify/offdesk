/**
 * `show`: the agent asks open pages to bring a place into view (a dashboard card, artboards, a page, an area of the
 * canvas, or a few words inside one artboard). The request lives on the open artifact, not on disk, and is part of
 * the agent status for {@link SHOW_HOLD_MS}: a page acts on it once, when it arrives.
 */

import { isPlainObject, parseParameters } from '@openartifactsai/data-core';
import type { AgentView } from '@openartifactsai/runtime/capabilities';
import type { TypeAction } from './server.ts';

/** How long a request stays in the agent status, ms. */
export const SHOW_HOLD_MS = 60_000;

const MAX_BOARDS = 64;
const MAX_TEXTS = 3;
const MAX_NAME = 512;
const MAX_TEXT = 200;
/** The canvas reaches this far from its origin, px. */
const MAX_COORDINATE = 10_000_000;

/** What the agent asked to show, before it gets its number. */
export type ShowPlace = Omit<AgentView, 'n'>;

/** A request that names nothing to show, or names it wrongly; its message says how to fix it. */
export class ShowArgsError extends Error {}

/** The design's own operations the agent can `call`. */
export const DESIGN_ACTIONS = [
  {
    name: 'show',
    title:
      'Bring a place into view on the open pages while they follow you: artboards, a page, an area, or words inside one artboard (the view zooms to the smallest element showing them). args.done: true takes it back',
    effect: 'read',
    schema: {
      type: 'object',
      properties: {
        boards: { type: 'array', items: { type: 'string' }, description: 'Artboard paths under project/ (Main.dc.html).' },
        page: { type: 'string', description: 'A page id or name.' },
        area: { type: 'object', description: '{x, y, w, h} in canvas px.' },
        text: { type: 'array', items: { type: 'string' }, description: 'With one artboard: up to three pieces of its text.' },
        present: { type: 'boolean', description: 'With one artboard: open it on its own.' },
        done: { type: 'boolean', description: 'true: nothing is shown any more.' },
      },
    },
  },
] satisfies readonly TypeAction[];

const dataProperties = {
  at: { type: 'array', items: { type: 'string' }, maxItems: 64, description: 'Show the first visible element with one of these ids.' },
  in: { type: 'string', description: 'The enclosing tab or section id, if it needs opening first.' },
  filters: { type: 'object', description: 'Temporary dashboard filters for the owner. Use {} to reset.' },
};
const dataTitle = 'Show a dashboard card or section by id, optionally with temporary filters. Use done to stop locating it.';

export function showActions(design: boolean, data: boolean): readonly TypeAction[] {
  if (!data) return design ? DESIGN_ACTIONS : [];
  const base = DESIGN_ACTIONS[0]!;
  const properties = design
    ? { ...base.schema.properties, ...dataProperties }
    : { ...dataProperties, done: base.schema.properties.done };
  return [{
    ...base,
    title: design ? base.title + '. ' + dataTitle : dataTitle,
    schema: { type: 'object', properties },
  }];
}

function hasDesignTarget(args: Record<string, unknown>): boolean {
  return ['page', 'area', 'text', 'present', 'boards'].some(key => Object.hasOwn(args, key));
}

export function dashboardPlaceOf(args: Record<string, unknown>): ShowPlace {
  if (hasDesignTarget(args)) throw new ShowArgsError('Use at or in for a dashboard.');
  const ids = (name: 'at' | 'in'): string[] => {
    const input = args[name];
    if (input === undefined) return [];
    const values = Array.isArray(input) && name === 'at' ? input : [input];
    if (values.length > 64) throw new ShowArgsError('at takes at most 64 ids.');
    const names = new Set<string>();
    for (const value of values) {
      if (typeof value !== 'string' || !value.trim() || value.length > 256 || /[\s\p{Cc}]/u.test(value))
        throw new ShowArgsError(`${name} needs an element id of 1 to 256 characters without spaces.`);
      names.add(value);
    }
    return [...names];
  };
  const at = ids('at');
  const [container] = ids('in');
  const place: ShowPlace = {};
  if (at.length) place.at = at;
  if (container) place.in = container;
  if (args.filters !== undefined) {
    if (!isPlainObject(args.filters)) throw new ShowArgsError('filters must be a JSON object.');
    const params = parseParameters(args.filters);
    if (Object.keys(params).length !== Object.keys(args.filters).length)
      throw new ShowArgsError('Use valid dashboard filter names with scalar values, lists or null.');
    place.filters = { ...params };
  }
  if (!Object.keys(place).length) throw new ShowArgsError('Name a dashboard element with at, a container with in, or give filters.');
  return place;
}

/** Strings given as one string or a list, each with its runs of white space made one space. */
function strings(value: unknown, what: string, max: number, longest: number): string[] {
  if (value === undefined) return [];
  const list = Array.isArray(value) ? value : [value];
  const out: string[] = [];
  for (const item of list) {
    if (typeof item !== 'string') throw new ShowArgsError(`${what}: strings only.`);
    const clean = item.replace(/\s+/g, ' ').trim();
    if (!clean) continue;
    if (clean.length > longest) throw new ShowArgsError(`${what}: "${clean.slice(0, 40)}…" is longer than ${longest} characters.`);
    if (!out.includes(clean)) out.push(clean);
  }
  if (out.length > max) throw new ShowArgsError(`${what}: at most ${max}.`);
  return out;
}

function areaOf(value: unknown): ShowPlace['area'] {
  if (value === undefined) return undefined;
  const box = typeof value === 'object' && value !== null ? (value as Record<string, unknown>) : {};
  const within = (n: unknown, low: number): n is number => typeof n === 'number' && Number.isFinite(n) && n >= low && n <= MAX_COORDINATE;
  const { x, y, w, h } = box;
  if (!within(x, -MAX_COORDINATE) || !within(y, -MAX_COORDINATE) || !within(w, 1) || !within(h, 1)) {
    throw new ShowArgsError('area: {x, y, w, h} in canvas px, with w and h at least 1.');
  }
  return { x, y, w, h };
}

/** Reads the `show` arguments; throws {@link ShowArgsError} with what to change. */
export function showPlaceOf(args: Record<string, unknown>): ShowPlace {
  if (isDashboardShow(args)) throw new ShowArgsError('Use boards, page or area for a design.');
  const boards = strings(args.boards, 'boards', MAX_BOARDS, MAX_NAME);
  const page = strings(args.page, 'page', 1, MAX_NAME)[0];
  const area = areaOf(args.area);
  const text = strings(args.text, 'text', MAX_TEXTS, MAX_TEXT);
  const present = args.present === true;
  if ((text.length || present) && boards.length !== 1) throw new ShowArgsError('text and present need exactly one artboard in boards.');
  if (text.length && present) throw new ShowArgsError('Give text or present, not both.');
  if (!boards.length && page === undefined && !area) throw new ShowArgsError('Name what to show: boards, a page or an area.');
  return {
    ...(boards.length ? { boards } : {}),
    ...(page !== undefined ? { page } : {}),
    ...(area ? { area } : {}),
    ...(text.length ? { text } : {}),
    ...(present ? { present: true as const } : {}),
  };
}

/** The open artifact's request, numbered so each one differs from the last. */
export class ShownPlace {
  private view: AgentView | null = null;
  private until = 0;
  private last = 0;

  /** Records a request (`null`: nothing is shown any more). */
  set(place: ShowPlace | null, now = Date.now()): void {
    if (!place) {
      this.view = null;
      return;
    }
    this.last = Math.max(now, this.last + 1);
    this.view = { n: this.last, ...place };
    this.until = now + SHOW_HOLD_MS;
  }

  /** The request while it holds. */
  current(now = Date.now()): AgentView | undefined {
    if (this.view && now >= this.until) this.view = null;
    return this.view ?? undefined;
  }

  /** When the request stops holding (ms since the epoch), or null with none. */
  endsAt(): number | null {
    return this.view ? this.until : null;
  }
}

export const isDashboardShow = (args: Record<string, unknown>): boolean => Object.keys(dataProperties).some(key => Object.hasOwn(args, key));

/** Read the options for either kind of page before looking up the open folder. */
export function showArgsOf(argv: readonly string[]): { dir: string; args: Record<string, unknown> } {
  const boards: string[] = [];
  const at: string[] = [];
  const text: string[] = [];
  const args: Record<string, unknown> = {};
  let dir: string | undefined;
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i]!;
    const value = (): string => {
      const next = argv[++i];
      if (next === undefined) throw new ShowArgsError(`${arg} needs a value.`);
      return next;
    };
    if (arg === '--json') continue;
    if (arg === '--at') at.push(value());
    else if (arg === '--in') args.in = value();
    else if (arg === '--filters') {
      try {
        args.filters = JSON.parse(value());
      } catch {
        throw new ShowArgsError('--filters needs a JSON object.');
      }
    } else if (arg === '--page') args.page = value();
    else if (arg === '--text') text.push(value());
    else if (arg === '--area') {
      const numbers = value().split(',').map(Number);
      if (numbers.length !== 4) throw new ShowArgsError('--area takes x,y,w,h.');
      const [x, y, w, h] = numbers;
      args.area = { x, y, w, h };
    } else if (arg === '--present') args.present = true;
    else if (arg === '--done') args.done = true;
    else if (arg.startsWith('--')) throw new ShowArgsError(`Unknown option ${arg}.`);
    else if (dir === undefined) dir = arg;
    else boards.push(arg);
  }
  if (dir === undefined) throw new ShowArgsError('Pass the artifact folder: show <dir> [artboard…].');
  if (at.length) args.at = at;
  if (boards.length) args.boards = boards;
  if (text.length) args.text = text;
  if (isDashboardShow(args) && hasDesignTarget(args)) throw new ShowArgsError('Choose dashboard options or design options.');
  return { dir, args };
}
