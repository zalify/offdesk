import {
  cardColors,
  hexToRgb,
  isPlainObject,
  normalizeHexColor,
  rgbToHex,
  type CardBook,
  type CardPage,
  type JsonObject,
} from '@openartifactsai/motion-core';
import { rng } from '../kit/random.ts';
import { cardCalculator, type CardVariables } from './formula.ts';

interface Area {
  x: number;
  y: number;
  w: number;
  h: number;
}
export interface CardLayers {
  content: HTMLElement;
  ground: HTMLElement;
  over: HTMLElement;
}

const allowed = new Set([
  'circle',
  'rect',
  'ellipse',
  'line',
  'g',
  'path',
  'pattern',
  'linear',
  'radial',
  'curve',
  'grain',
  'repeat',
  'use',
]);
const measures = 'width height x y r rx ry cx cy x1 y1 x2 y2 opacity fill-opacity stroke-opacity stroke-width stroke-dashoffset'.split(' ');
const ns = 'http://www.w3.org/2000/svg';
const safeId = (id: unknown): id is string => typeof id === 'string' && /^[A-Za-z][\w-]{0,35}$/.test(id);
function svg(tag: string, attrs: Record<string, number | string> = {}): SVGElement {
  const node = document.createElementNS(ns, tag);
  for (const [key, value] of Object.entries(attrs)) node.setAttribute(key, String(value));
  return node;
}

function inkAreas(content: HTMLElement, selector: string, lines: boolean, limit: number): Area[] {
  const parent = content.parentElement!;
  const rect = parent.getBoundingClientRect();
  if (!rect.width || !rect.height) return [];
  const out: Area[] = [];
  for (const item of content.querySelectorAll(selector)) {
    const range = document.createRange();
    range.selectNodeContents(item);
    const rows = lines ? [...range.getClientRects()] : [item.getBoundingClientRect()];
    for (const match of rows) {
      if (out.length >= limit) return out;
      if (!match.width || !match.height) continue;
      out.push({
        x: ((match.left - rect.left) * 1920) / rect.width,
        y: ((match.top - rect.top) * 1080) / rect.height,
        w: (match.width * 1920) / rect.width,
        h: (match.height * 1080) / rect.height,
      });
    }
  }
  return out;
}

class Artwork {
  private readonly random: () => number;
  private readonly calc = cardCalculator();
  private readonly paints: Record<string, string>;
  private readonly prefix: string;
  private readonly variables: CardVariables;
  private readonly source: JsonObject;
  private readonly layers: CardLayers;
  private readonly layout: CardPage['layout'];
  private left = 900;
  private attempts = 4500;
  private samples = 8000;
  private masks = 6;
  private blurs = 3;
  private readonly ids = new Set<string>();

  constructor(book: CardBook, index: number, layers: CardLayers, source: JsonObject) {
    this.layout = book.frames[index]!.layout;
    this.layers = layers;
    this.source = source;
    this.prefix = 'card-art-' + index + '-';
    this.paints = cardColors(book);
    this.random = rng(17091 + 137 * index + 503 * Number(book.values.seed || 0));
    const vars: Record<string, number> = { i: index, n: book.frames.length, W: 1920, H: 1080, w: 1920, h: 1080, t: 0 };
    for (const [name, value] of Object.entries(book.values)) if (typeof value !== 'string') vars['$' + name] = Number(value);
    for (let i = 1; i <= 8; i++) vars['r' + i] = this.random();
    this.variables = vars;
  }

  private color(value: string, vars: CardVariables): string {
    const name = value.trim();
    if (Object.hasOwn(this.paints, name)) return this.paints[name]!;
    if (name.startsWith('#')) return normalizeHexColor(name) ?? 'none';
    if (name === 'white' || name === 'black' || name === 'currentColor') return name;
    const ref = /^url\(#([\w-]+)\)$/.exec(name);
    if (ref && safeId(ref[1])) return 'url(#' + this.prefix + ref[1] + ')';
    const mixing = /^mix\(([\w#-]+),\s*([\w#-]+),\s*(.{1,160})\)$/.exec(name);
    if (!mixing) return 'none';
    const [a, b] = mixing.slice(1, 3).map((token) => this.color(token, vars));
    if (!a?.startsWith('#') || !b?.startsWith('#')) return 'none';
    const end = hexToRgb(b);
    return rgbToHex(hexToRgb(a).map((v, k) => v + (end[k]! - v) * this.calc(mixing[3], vars)));
  }

  private path(row: JsonObject, vars: CardVariables): string {
    const count = Math.min(240, this.samples, Math.floor(this.calc(row.n, vars, 80)));
    if (count < 2) return '';
    this.samples -= count;
    const pts: number[][] = [];
    for (let k = 0; k < count; k++) {
      const here = { ...vars, t: k / (count - 1), rnd: this.random() };
      pts.push([this.calc(row.x, here), this.calc(row.y, here)]);
    }
    let d = 'M' + pts[0]!.join(' ');
    for (let i = 1; i < count - 1; i++) {
      const a = pts[i]!,
        b = pts[i + 1]!;
      d += row.smooth === false ? 'L' + a.join(' ') : 'Q' + a.join(' ') + ' ' + a.map((v, j) => (v + b[j]!) / 2).join(' ');
    }
    d += 'L' + pts.at(-1)!.join(' ');
    if (row.base != null) d += 'V' + this.calc(row.base, vars) + 'H' + pts[0]![0] + 'Z';
    else if (row.close) d += 'Z';
    return d;
  }

  private draw(parent: SVGElement, input: unknown, env: CardVariables, depth = 0): void {
    if (!Array.isArray(input) || depth > 14) return;
    for (const row of input) {
      if (--this.attempts < 0 || this.left < 1) return;
      if (!isPlainObject(row) || typeof row.el !== 'string' || !allowed.has(row.el)) continue;
      const vars: CardVariables = { ...env, rnd: this.random() };
      const num = (v: unknown, fallback = 0) => this.calc(v, vars, fallback);
      if (row.if != null && !num(row.if)) continue;
      const kind = row.el;
      this.left--;
      if (kind === 'repeat') {
        const count = Math.min(240, Math.floor(num(row.n)));
        for (let j = 0; j < count && this.left > 0 && this.attempts > 0; j++) {
          this.draw(parent, row.kids, { ...vars, j, u: j / Math.max(1, count - 1), j2: env.j ?? 0, u2: env.u ?? 0 }, depth + 1);
        }
        continue;
      }
      const tag =
        kind === 'linear'
          ? 'linearGradient'
          : kind === 'radial'
            ? 'radialGradient'
            : kind === 'use'
              ? 'g'
              : kind === 'grain' || kind === 'curve'
                ? 'path'
                : kind;
      const node = svg(tag);
      const id = safeId(row.id) ? this.prefix + row.id : '';
      if (id && !this.ids.has(id)) {
        node.id = id;
        this.ids.add(id);
      }
      if (kind === 'curve') node.setAttribute('d', this.path(row, vars));
      if (kind === 'path') {
        if (typeof row.d !== 'string' || row.d.length > 10000 || !/^[MLHVZQACST+\-.\d,\se]+$/i.test(row.d)) continue;
        node.setAttribute('d', row.d);
      }
      if (kind === 'grain') {
        const count = Math.min(this.samples, 2200);
        this.samples -= count;
        let d = '';
        for (let i = 0; i < count; i++) d += 'M' + Math.floor(this.random() * 1920) + ' ' + Math.floor(this.random() * 1080) + 'h.1';
        node.setAttribute('d', d);
        node.setAttribute('stroke', this.color(String(row.color ?? 'ink'), vars));
        node.setAttribute('stroke-width', String(num(row.size, 1)));
        node.setAttribute('stroke-linecap', 'round');
      }
      if (kind === 'pattern') node.setAttribute('patternUnits', 'userSpaceOnUse');
      if ((kind === 'linear' || kind === 'radial') && Array.isArray(row.stops)) {
        for (const stop of row.stops.slice(0, 32)) {
          if (!Array.isArray(stop) || typeof stop[1] !== 'string' || this.left < 1) continue;
          this.left--;
          node.append(svg('stop', { offset: num(stop[0]), 'stop-color': this.color(stop[1], vars), 'stop-opacity': num(stop[2], 1) }));
        }
      }
      for (const prop of measures) if (row[prop] != null) node.setAttribute(prop, String(num(row[prop])));
      for (const key of ['fill', 'stroke']) if (typeof row[key] === 'string') node.setAttribute(key, this.color(row[key], vars));
      for (const key of ['stroke-dasharray', 'stroke-linejoin', 'stroke-linecap']) {
        const attr = row[key];
        if (typeof attr === 'string' && /^[a-z0-9 ,.]{1,64}$/i.test(attr)) node.setAttribute(key, attr);
      }
      if (safeId(row.class)) node.setAttribute('class', row.class);
      if (typeof row.blend === 'string' && ['overlay', 'multiply', 'screen', 'soft-light', 'difference'].includes(row.blend))
        node.style.mixBlendMode = row.blend;
      if (row.blur && this.blurs-- > 0) node.style.filter = 'blur(' + Math.min(100, Math.max(0, num(row.blur))) + 'px)';
      const transform: string[] = [];
      if (Array.isArray(row.move)) transform.push(`translate(${num(row.move[0])} ${num(row.move[1])})`);
      if (row.rot != null) {
        const [angle, x, y] = Array.isArray(row.rot) ? row.rot : [row.rot];
        const pivot = kind === 'linear' || kind === 'radial' ? 0.5 : 0;
        transform.push(`rotate(${num(angle)} ${num(x, pivot)} ${num(y, pivot)})`);
      }
      if (row.scale != null) {
        const [x, y] = Array.isArray(row.scale) ? row.scale : [row.scale];
        transform.push(`scale(${num(x, 1)} ${num(y, num(x, 1))})`);
      }
      if (transform.length)
        node.setAttribute(
          kind === 'pattern' ? 'patternTransform' : tag.endsWith('Gradient') ? 'gradientTransform' : 'transform',
          transform.join(' '),
        );
      if (kind === 'use') {
        if (!isPlainObject(this.source.parts) || !safeId(row.part) || !Object.hasOwn(this.source.parts, row.part)) continue;
        this.draw(node, this.source.parts[row.part], vars, depth + 1);
      }
      if (kind === 'g' || kind === 'pattern') this.draw(node, row.kids, vars, depth + 1);
      if (row.avoid != null && this.masks-- > 0) {
        const padding = Math.max(0, num(row.avoid));
        const key = this.prefix + 'padding-' + this.masks;
        const mask = svg('mask', { id: key, maskUnits: 'userSpaceOnUse', x: 0, y: 0, width: 1920, height: 1080 });
        mask.append(svg('rect', { width: 1920, height: 1080, fill: 'white' }));
        for (const { x, y, w, h } of inkAreas(this.layers.content, '[data-text]', true, Math.min(100, this.left))) {
          mask.append(svg('rect', { x: x - padding, y: y - padding, width: w + 2 * padding, height: h + 2 * padding, fill: 'black' }));
          this.left--;
        }
        parent.append(mask);
        node.setAttribute('mask', 'url(#' + key + ')');
      }
      parent.append(node);
    }
  }

  render(): void {
    const back = svg('svg', { viewBox: '0 0 1920 1080', width: 1920, height: 1080 });
    const front = back.cloneNode();
    if (!(front instanceof SVGElement)) return;
    this.layers.ground.replaceChildren(back);
    this.layers.over.replaceChildren(front);
    const defs = svg('defs');
    back.append(defs);
    this.draw(defs, this.source.defs, this.variables);
    for (const [key, parent] of [
      ['ground', back],
      ['over', front],
    ] as const) {
      const field = this.source[key];
      this.draw(parent, isPlainObject(field) ? (field[this.layout] ?? field['*']) : field, this.variables);
    }
    if (Array.isArray(this.source.marks)) {
      for (const rule of this.source.marks.slice(0, 48)) {
        if (!isPlainObject(rule) || !safeId(rule.on) || this.left <= 0) continue;
        if (rule.layout && rule.layout !== this.layout) continue;
        const selector = rule.on === 'hl' ? '.hl' : '[data-part="' + rule.on + '"]';
        const [px, py] = Array.isArray(rule.pad) ? rule.pad : [rule.pad, rule.pad];
        const dx = this.calc(px, this.variables),
          dy = this.calc(py, this.variables);
        for (const { x, y, w, h } of inkAreas(this.layers.content, selector, rule.each === 'line', Math.min(80, this.left))) {
          if (this.left-- <= 0) break;
          const group = svg('g', { transform: `translate(${x - dx} ${y - dy})` });
          this.draw(group, rule.kids, { ...this.variables, w: w + 2 * dx, h: h + 2 * dy });
          (rule.layer === 'over' ? front : back).append(group);
        }
      }
    }
  }
}

export function decorate(book: CardBook, index: number, layers: CardLayers): void {
  const art = book.design?.art;
  if (isPlainObject(art)) new Artwork(book, index, layers, art).render();
}
