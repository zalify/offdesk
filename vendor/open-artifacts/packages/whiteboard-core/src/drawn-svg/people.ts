/**
 * A figure is an editable drawing layer. Keep the description and the
 * generated marks together so a saved board also works as ordinary SVG.
 * Only the marked groups are rewritten. Unrelated SVG, including whitespace,
 * stays byte for byte as the author wrote it.
 */
import { MAX_SVG_SOURCE_CHARS } from '../image-source.ts';
import { topParts, type TopPart } from './layers.ts';
import { shortHash } from './refill.ts';
import { unknownSvgParts } from './vetting.ts';
import { parseSvgTree } from './xml.ts';
import { illustratePerson } from './character-art.ts';

export type FigurePoint = readonly [number, number];
const gestures = ['ear', 'chin', 'head', 'chest', 'hip', 'lap', 'cross', 'wave', 'raise', 'front'] as const;
const items = ['phone', 'cup', 'clipboard', 'book', 'box', 'laptop', 'bag'] as const;
type Item = (typeof items)[number];
type Hand = 'near' | 'far';
export type FigureGesture = (typeof gestures)[number] | FigurePoint;
export interface PersonLayer {
  id: string;
  floor: FigurePoint;
  tall: number;
  facing: number;
  lean: number;
  who: string;
  looks?: FigurePoint;
  age?: number;
  near?: FigureGesture;
  far?: FigureGesture;
  legs?: 'stand' | 'walk' | 'sit';
  look?: 'woman' | 'man';
  mood?: 'calm' | 'happy' | 'relieved' | 'focused' | 'puzzled' | 'worried' | 'annoyed' | 'surprised';
  hair?: 'short' | 'crop' | 'bob' | 'long' | 'wavy' | 'bun' | 'ponytail' | 'curly' | 'coily' | 'braids' | 'bald';
  wear?: 'tee' | 'sweater' | 'shirt' | 'jacket' | 'coat' | 'dress' | 'suit' | 'scrubs' | 'apron';
  skin?: string;
  top?: string;
  bottom?: string;
  holds: Partial<Record<Item, Hand | 'both'>>;
  over?: 'arms' | 'upper';
}

const token = (s: string): number | undefined =>
  /^-?(?:\d{1,5}|\d{0,5}\.\d{1,4})$/.test(s) ? Number(s) : undefined;
const limit = (v: number, min: number, max: number): number => Math.min(max, Math.max(min, v));

function oneOf<T extends string>(value: string, choices: readonly T[]): value is T {
  return choices.some((choice) => choice === value);
}

/** Unknown directives are inert. Coordinates are in viewBox units. */
export function readPersonLayer(id: string, description: string, width: number, height: number): PersonLayer | undefined {
  let floor: FigurePoint | undefined;
  const options: Omit<PersonLayer, 'floor'> = { id, tall: height * 0.8, who: '', facing: 0, lean: 0, holds: {} };
  for (const entry of description.substring(0, 600).split(';')) {
    const [key, value = '', extra = ''] = entry.trim().split(/[\s,]+/);
    const a = token(value);
    const b = token(extra);
    const point: FigurePoint | undefined = a === undefined || b === undefined ? undefined :
      [limit(a, -width, 2 * width), limit(b, -height, 2 * height)];
    switch (key) {
      case 'floor': floor = point; break;
      case 'looks': options.looks = point; break;
      case 'tall': options.tall = a === undefined ? height * 0.8 : limit(a, height / 5, height * 1.2); break;
      case 'who': options.who = /^\w{1,12}$/.test(value) ? value : ''; break;
      case 'facing': options.facing = limit(a ?? 0, -180, 180); break;
      case 'lean': options.lean = limit(a ?? 0, -1, 1); break;
      case 'age': options.age = a === undefined ? undefined : limit(a, 25, 90); break;
      case 'near': case 'far':
        options[key] = oneOf(value, gestures) ? value : point;
        break;
      case 'look':
        if (value === 'woman' || value === 'man') options.look = value;
        break;
      case 'hair':
        if (oneOf(value, ['short', 'crop', 'bob', 'long', 'wavy', 'bun', 'ponytail', 'curly', 'coily', 'braids', 'bald'] as const)) options.hair = value;
        break;
      case 'legs':
        if (oneOf(value, ['sit', 'stand', 'walk'] as const)) options.legs = value;
        break;
      case 'mood':
        if (oneOf(value, ['calm', 'relieved', 'worried', 'puzzled', 'happy', 'focused', 'annoyed', 'surprised'] as const)) options.mood = value;
        break;
      case 'wear':
        if (oneOf(value, ['tee', 'shirt', 'suit', 'coat', 'apron', 'scrubs', 'jacket', 'sweater', 'dress'] as const)) options.wear = value;
        break;
      case 'top': case 'bottom': case 'skin':
        if (/^#[\da-f]{6}$/i.test(value)) options[key] = value;
        break;
      case 'holds':
        if (oneOf(value, items) && Object.keys(options.holds).length < 2)
          options.holds[value] = extra === 'both' || extra === 'far' ? extra : 'near';
        break;
      case 'over':
        if (value === 'upper' || (value === 'arms' && options.over === undefined)) options.over = value;
        break;
    }
  }
  return floor && { ...options, floor };
}

function attribute(svg: string, tag: TopPart, key: string): string | undefined {
  const range = tag.attributes.find(({ name }) => name === key);
  return range && svg.substring(range.from, range.to);
}

interface Actor {
  body: TopPart;
  front?: TopPart;
  person: PersonLayer;
  spec: string;
}

function fitScene(cast: Actor[]): void {
  const tallest = cast.reduce((a, b) => a.person.tall >= b.person.tall ? a : b).person;
  for (const { person } of cast) {
    const distance = Math.max(0, tallest.floor[1] - person.floor[1]);
    const floor = Math.max(tallest.tall / 2, tallest.tall * 0.9 - 2 * distance);
    person.tall = Math.max(person.tall, floor);
  }
  for (const { person } of cast) {
    for (const side of ['near', 'far'] as const) {
      const target = person[side];
      if (target === undefined || typeof target === 'string') continue;
      for (const { person: other } of cast) {
        const y = (other.floor[1] - target[1]) / other.tall;
        if (other !== person && y > 0.2 && y < 0.8 && Math.abs(other.floor[0] - target[0]) < other.tall * 0.11) {
          delete person[side];
          break;
        }
      }
    }
  }
}

function writeGroup(svg: string, tag: TopPart, stamp: string, content: string): string {
  const old = tag.attributes.find((part) => part.name === 'data-drawn');
  const head = old === undefined ? svg.substring(tag.from, tag.open) :
    svg.substring(tag.from, old.at) + svg.substring(old.to + 1, tag.open);
  return head.replace(/\s*\/?>$/, '') + ` data-drawn="${stamp}">${content}</g>`;
}

const drawings = new Map<string, string>();

/** Resolve up to three named characters. A later layer "<name>-front"
 * can carry the arms or the whole upper body across an intervening prop. */
export function drawPeople(svg: string): string {
  if (!svg.includes('data-person') || svg.length > MAX_SVG_SOURCE_CHARS) return svg;
  const cached = drawings.get(svg);
  if (cached !== undefined) return cached;
  if (unknownSvgParts(svg).length) return svg;
  const root = parseSvgTree(svg);
  if (typeof root === 'string') return svg;
  const box = root.getAttribute('viewBox')?.trim().split(/[\s,]+/).map(Number);
  if (box?.length !== 4 || !box.every(Number.isFinite)) return svg;
  const [left, top, width, height] = box;
  if (left || top || width <= 0 || height <= 0 || Math.max(width, height) > 1e6) return svg;
  const groups = new Map<string, TopPart>();
  for (const tag of topParts(svg) ?? []) {
    if (tag.name === 'g' && tag.id && !groups.has(tag.id)) groups.set(tag.id, tag);
  }
  const cast: Actor[] = [];
  let outlined = 0;
  for (const [id, body] of groups) {
    const spec = attribute(svg, body, 'data-person');
    if (spec === undefined) {
      if (!body.empty && attribute(svg, body, 'data-drawn') === undefined)
        outlined += attribute(svg, body, 'stroke') === 'none' ? -1 : 1;
      continue;
    }
    if (cast.length === 3) continue;
    const person = readPersonLayer(id, spec, width, height);
    if (!person) continue;
    const overlay = groups.get(id + '-front');
    const front = overlay && attribute(svg, overlay, 'data-person') === undefined ? overlay : undefined;
    cast.push({ person, spec, body, front });
  }
  if (!cast.length) return svg;
  fitScene(cast);
  const ink = root.getAttribute('stroke') !== 'none' && outlined >= 0;
  const pen = limit(token(root.getAttribute('stroke-width') ?? '') ?? 0.006 * height, 0.004 * height, 0.02 * height);
  const edits = new Map<TopPart, string>();
  for (const { body, front, person, spec } of cast) {
    const overlay = person.over && front;
    const relevant = overlay ? [body, overlay] : [body];
    const mark = shortHash(JSON.stringify([spec, person, ink, pen, !!overlay])) + '.' + Math.floor(person.tall);
    const current = (group: TopPart): boolean => attribute(svg, group, 'data-drawn') === mark && svg.substring(group.open, group.to).includes('<g');
    if (relevant.every(current)) continue;
    if (relevant.some((group) => {
      const t = attribute(svg, group, 'transform');
      return t && !t.startsWith('matrix(') && !attribute(svg, group, 'data-drawn');
    })) continue;
    const art = illustratePerson(person, ink ? pen : 0);
    edits.set(body, writeGroup(svg, body, mark, art.back + (overlay ? '' : art.front)));
    if (overlay) edits.set(overlay, writeGroup(svg, overlay, mark, art.front));
    else if (front && attribute(svg, front, 'data-drawn') !== undefined)
      edits.set(front, writeGroup(svg, front, mark, ''));
  }
  let out = svg;
  for (const [tag, markup] of [...edits].sort(([a], [b]) => b.from - a.from))
    out = out.slice(0, tag.from) + markup + out.slice(tag.to);
  if (out.length > MAX_SVG_SOURCE_CHARS || unknownSvgParts(out).length !== 0) out = svg;
  if (drawings.size >= 48) drawings.delete(drawings.keys().next().value ?? '');
  drawings.set(svg, out);
  return out;
}
