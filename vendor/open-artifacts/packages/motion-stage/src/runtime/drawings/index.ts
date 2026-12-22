import { num, record, str, type Values } from '../figures/space.ts';
import { rng } from '../kit/random.ts';
import { Drawing, type CustomShape, type Definition } from './body.ts';
import { curve, ellipse, round, svg } from './paths.ts';
import { Weather, weatherNames, type WeatherName } from './weather.ts';
import { namedSeed } from './profile.ts';
import { colorsFor, materials, preset } from './finishes.ts';

export interface DrawingTools {
  (options: Values): Drawing | Weather | CustomShape;
  seed: number;
  frame: { w: number; h: number };
  look?: Values | string;
  head?: number;
  light?: readonly number[] | { dir?: readonly number[] };
  palette?: readonly string[];
  bg?: string;
  round: typeof round;
  curve: typeof curve;
  ellipse: typeof ellipse;
  add(name: string, description: Definition): DrawingTools;
  kinds(): string[];
  paint(path: string, options?: Values): Drawing;
  weigh(source: SVGElement | { el: SVGElement }, options?: Values): Drawing;
}

export function drawingSeed(key: string) {
  let bits = 0;
  for (let i = 0; i < key.length; i++) bits = Math.imul(0x1000193, bits ^ key.charCodeAt(i));
  return (bits >>> 0) % 100000;
}

export function drawingTools(key: string, width: number, height: number): DrawingTools {
  const definitions = new Map<string, Definition>();
  const seedOf = (opts: Values) => (tools.seed + 1009 * (num(opts.seed) || 1)) >>> 0 || 1;
  const lookOf = (name?: unknown): Values => preset(name ?? tools.look);
  const style = (options: Values) => lookOf(options.look ?? options.style);
  const kinds = () => Array.from(new Set([...weatherNames, ...definitions.keys()]));
  const make = (options: Values = {}) => {
    const name = str(options.kind);
    const seed = seedOf(options);
    const next = rng(seed);
    let def = definitions.get(name);
    if (!def && weatherNames.includes(name as WeatherName))
      return new Weather(name as WeatherName, { bg: tools.bg, hh: tools.head, ...options }, seed, style(options));
    if (def?.forms?.length) {
      const form = str(options.form, def.forms[namedSeed(seed, 'form' + name) % def.forms.length]);
      if (!def.forms.includes(form)) throw new Error('Unknown ' + name + ' form ' + form);
      def = definitions.get(name + '@' + form);
    }
    if (!def) throw new Error('Unknown drawing ' + name + '. Available: ' + kinds().join(', '));
    if (def.make) {
      const custom = def.make(options, materials(seedOf, lookOf, tools.frame));
      if (!custom.on) {
        custom.on = custom.stand = () => {
          console.warn('This drawing has no ground contacts. Use at() to position it.');
          return custom;
        };
      }
      return custom;
    }
    const heads = def.heads || 4;
    const h = num(options.h) > 0 ? num(options.h) : num(options.scale) > 0 ? (num(options.scale) * heads) / 7.9 : 120;
    const head = num(options.hh, num(options.scale) ? num(options.scale) / 7.9 : (tools.head ?? Math.min(h / heads, 0.3 * h)));
    const selected = colorsFor(def.paint, options.palette ?? tools.palette, seed, name);
    const input = { ...options, colors: { ...selected, ...record(options.colors) } };
    return new Drawing(name, input, def, h).build(style(options), next, head, seed, tools.frame, tools.light);
  };
  const tools: DrawingTools = Object.assign(make, {
    seed: drawingSeed(key),
    frame: { w: width, h: height },
    round,
    curve,
    ellipse,
    kinds,
    add(name: string, description: Definition) {
      definitions.set(name, description);
      return tools;
    },
    paint(d: string, o: Values = {}) {
      const def: Definition = {
        metres: 0,
        parts: [
          {
            name: 'stroke',
            d,
            fill: str(o.fill, 'var(--main)'),
            line: o.line !== 0 && o.line !== false,
            even: !o.shade,
            along: typeof o.along === 'number' ? o.along : undefined,
            strength: num(o.strength, 0.45),
          },
        ],
      };
      return new Drawing('paint', o, def, 1).build(
        style(o),
        rng(seedOf(o)),
        num(o.hh, tools.head ?? tools.frame.h / 22),
        seedOf(o),
        tools.frame,
        tools.light,
      );
    },
    weigh(input: SVGElement | { el: SVGElement }, o: Values = {}) {
      const h = num(o.h) > 0 ? num(o.h) : 100;
      const w = num(o.w) > 0 ? num(o.w) : h;
      const given = input && typeof input === 'object' && 'el' in input ? input.el : input;
      if (!given || given.nodeType !== 1 || given.namespaceURI !== 'http://www.w3.org/2000/svg')
        console.warn('kit.weigh: use an SVG element to draw on the stage.');
      if (!(num(o.h) > 0)) console.warn('kit.weigh: provide a positive h in pixels. This drawing uses 100.');
      const node = given?.nodeType === 1 ? given : svg('g');
      const body = new Drawing('weighed', o, { metres: num(o.metres), box: [-w / (2 * h), w / (2 * h), -1] }, h);
      if (node?.nodeType === 1) {
        node.parentNode?.insertBefore(body.el, node);
        body.el.append(node);
      }
      return body;
    },
  });
  return tools;
}
