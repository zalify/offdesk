/** Only the vocabulary below is printed, even when a document came from disk. No browser or XML parser is needed. */
export interface RenderedVisual {
  svg: string;
  width: number;
  height: number;
  title: string;
}

const bad = (message: string): never => {
  throw new Error(message);
};

export function escapeSvg(text: string): string {
  if (/[\x00-\x08\x0B\x0C\x0E-\x1F\uD800-\uDFFF\uFFFE\uFFFF]/u.test(text)) bad('A label contains a character that SVG cannot print.');
  return text.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;').replaceAll('"', '&quot;').replaceAll("'", '&apos;');
}

function decode(raw: string): string {
  const named: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" };
  return raw.replace(/&(?:(amp|lt|gt|quot|apos)|#(x[\da-fA-F]{1,6}|\d{1,7}));|&/g, (entity, name, code) => {
    if (entity === '&') bad('Spell an ampersand as &amp; in SVG.');
    if (name) return named[name]!;
    const point = code.startsWith('x') ? Number.parseInt(code.slice(1), 16) : Number(code);
    if (point > 0x10ffff) bad('Invalid SVG character reference.');
    return String.fromCodePoint(point);
  });
}

const SLUG = /^[\w-]{1,64}$/;
const SVG_NS = 'http://www.w3.org/2000/svg';
const SHAPES = new Set(['rect', 'circle', 'ellipse', 'path', 'polygon', 'polyline', 'line']);
const CONTAINERS = new Set(['svg', 'g', 'defs', 'marker', 'text', 'tspan', 'title', 'desc']);
const TEXT = new Set(['text', 'tspan', 'title', 'desc']);
const COORDS = new Set(
  'x y x1 y1 x2 y2 cx cy rx ry r dx dy width height stroke-width stroke-miterlimit letter-spacing refX refY markerWidth markerHeight'.split(' '),
);
const KEYWORDS: Record<string, readonly string[]> = {
  'text-anchor': ['start', 'middle', 'end'],
  'dominant-baseline': ['middle', 'central', 'alphabetic', 'hanging', 'auto'],
  'stroke-linecap': ['butt', 'round', 'square'],
  'stroke-linejoin': ['miter', 'round', 'bevel'],
  'fill-rule': ['nonzero', 'evenodd'],
  'font-weight': ['normal', 'bold', '100', '200', '300', '400', '500', '600', '700', '800', '900'],
  'font-style': ['italic', 'normal'],
  'font-family': ['sans-serif', 'serif', 'monospace', 'system-ui', 'Arial', 'Helvetica', 'Georgia'],
  markerUnits: ['userSpaceOnUse', 'strokeWidth'],
  orient: ['auto', 'auto-start-reverse'],
  role: ['img'],
  xmlns: [SVG_NS],
};

function measure(raw: string): number {
  const n = Number(raw);
  if (!/^-?(?:\d+(?:\.\d*)?|\.\d+)(?:[Ee][+-]?\d+)?$/.test(raw) || !Number.isFinite(n) || Math.abs(n) > 100000)
    bad(`Invalid SVG coordinate: ${raw.slice(0, 40)}`);
  return n;
}

const dimensions = (value: string): number[] =>
  value
    .trim()
    .split(/[\s,]+/)
    .map(measure);

function viewBox(value: string): number[] {
  const box = dimensions(value);
  if (box.length !== 4 || box[2]! < 1 || box[3]! < 1 || box[2]! > 4096 || box[3]! > 8192 || box[2]! * box[3]! > 16000000)
    bad('Use a viewBox with four numbers and a positive size up to 4096 × 8192 and 16 megapixels.');
  return box;
}

function transform(value: string): boolean {
  const part = /\s*(translate|rotate|scale|matrix|skewX|skewY)\(([-+,.eE\d\s]+)\)\s*/y;
  const sizes: Record<string, number[]> = { translate: [1, 2], rotate: [1, 3], scale: [1, 2], matrix: [6], skewX: [1], skewY: [1] };
  for (let i = 0; i < 8; i++) {
    const hit = part.exec(value);
    if (!hit || !sizes[hit[1]!]!.includes(dimensions(hit[2]!).length)) break;
    if (part.lastIndex === value.length) return true;
  }
  return false;
}

function validAttribute(name: string, value: string, element: string): boolean {
  if (value.length > (name === 'd' || name === 'points' ? 32000 : 1024)) return false;
  if (Object.hasOwn(KEYWORDS, name)) return KEYWORDS[name]!.includes(value);
  if (COORDS.has(name)) return Number.isFinite(measure(value));
  switch (name) {
    case 'data-text-id':
      return (element === 'text' || element === 'tspan') && SLUG.test(value);
    case 'data-anchor':
      return SLUG.test(value);
    case 'aria-label':
      return !!value.trim();
    case 'id':
      return element === 'marker' && SLUG.test(value);
    case 'viewBox':
      return (element === 'svg' || element === 'marker') && !!viewBox(value);
    case 'transform':
      return transform(value);
    case 'font-size':
      return measure(value) >= 1 && Number(value) <= 400;
    case 'opacity':
    case 'fill-opacity':
    case 'stroke-opacity':
      return measure(value) >= 0 && Number(value) <= 1;
    case 'fill':
    case 'stroke':
      return /^(?:none|currentColor|transparent|black|white|#[a-f\d]{3,4}|#[a-f\d]{6}|#[a-f\d]{8})$/i.test(value);
    case 'points':
    case 'stroke-dasharray':
      return dimensions(value).length > 0;
    case 'marker-start':
    case 'marker-mid':
    case 'marker-end':
      return SHAPES.has(element) && /^url\(#[\w-]{1,64}\)$/.test(value);
    case 'd':
      return element === 'path' && /^[Mm][MmZzLlHhVvCcSsQqTtAa\d\s+eE,.-]+$/.test(value);
    default:
      return false;
  }
}

interface Element {
  tag: string;
  attrs: Map<string, string>;
  children: Array<Element | string>;
}

const allowedChild = (parent: string, child: string): boolean => {
  if (parent === 'defs') return child === 'marker';
  if (parent === 'marker') return SHAPES.has(child);
  if (parent === 'text') return child === 'tspan';
  return (parent === 'svg' || parent === 'g') && !['svg', 'marker', 'tspan'].includes(child);
};

function parse(svg: string): Element {
  if (svg.length > 262144) bad('A diagram can have at most 262144 characters.');
  const open = /<([A-Za-z]+)\b/y;
  const close = /<\/([A-Za-z]+)\s*>/y;
  const attribute = /\s+([a-zA-Z][a-zA-Z0-9-]*)\s*=\s*(?:"([^"<]*)"|'([^'<]*)')/y;
  const end = /\s*(\/?)>/y;
  const stack: Element[] = [];
  let root: Element | undefined;
  let elements = 0;
  const seen = new Set<string>();
  const referenced = new Set<string>();
  let markerUses = 0;
  let pos = 0;
  const read = (re: RegExp) => {
    re.lastIndex = pos;
    const token = re.exec(svg);
    if (token) pos = re.lastIndex;
    return token;
  };
  while (pos < svg.length) {
    const parent = stack.at(-1);
    if (svg[pos] !== '<') {
      const next = svg.indexOf('<', pos);
      const words = svg.slice(pos, next < 0 ? svg.length : next);
      pos += words.length;
      if (parent && TEXT.has(parent.tag)) parent.children.push(decode(words));
      else if (words.trim()) bad('Put diagram labels inside text elements.');
      continue;
    }
    const closed = read(close);
    if (closed) {
      if (parent?.tag !== closed[1]) bad(`Unexpected closing tag at ${pos}.`);
      stack.pop();
      continue;
    }
    const tag = read(open)?.[1] ?? bad(`Expected an SVG tag at ${pos}.`);
    if (!(SHAPES.has(tag) || CONTAINERS.has(tag))) bad(`Unexpected diagram element: ${tag}`);
    if (parent ? !allowedChild(parent.tag, tag) : root || tag !== 'svg') bad(`Unexpected ${tag}. A drawing has one svg root.`);
    if (++elements > 3000 || stack.length >= 32) bad('Use fewer than 3001 elements and at most 32 levels in one diagram.');
    const attrs = new Map<string, string>();
    let pair;
    while ((pair = read(attribute))) {
      const name = pair[1]!;
      const value = decode(pair[2] ?? pair[3]!);
      if (attrs.has(name) || !validAttribute(name, value, tag)) bad(`Invalid diagram attribute ${name} on ${tag}.`);
      if (name === 'id' || name === 'data-text-id' || name === 'data-anchor') {
        const key = `${name}/${value}`;
        if (seen.has(key)) bad(`Duplicate ${name} ${value}.`);
        seen.add(key);
      }
      if (name.startsWith('marker-')) {
        if (stack.some(node => node.tag === 'marker')) bad('A marker cannot reference another marker.');
        if (++markerUses > 256) bad('Use at most 256 arrowheads in a drawing.');
        referenced.add(value.slice(5, -1));
      }
      attrs.set(name, value);
    }
    const stop = read(end) ?? bad(`Expected a quoted SVG attribute or the end of ${tag} at ${pos}.`);
    if (parent?.tag === 'marker' && (parent.children.length >= 8 || (attrs.get('d')?.length ?? 0) > 512 || (attrs.get('points')?.length ?? 0) > 512))
      bad('Use a simple shape for an arrowhead.');
    const node: Element = { tag, attrs, children: [] };
    if (parent) parent.children.push(node);
    else root = node;
    if (!stop[1]) stack.push(node);
  }
  if (stack.length) bad(`Missing closing tag for ${stack.at(-1)?.tag}.`);
  for (const marker of referenced) if (!seen.has(`id/${marker}`)) bad(`Missing marker ${marker}.`);
  return root ?? bad('Use an SVG drawing.');
}

export function staticSvgSize(source: string): { width: number; height: number } | null {
  try {
    const { attrs } = parse(source.trimStart().replace(/^<\?xml\s+[^>]*\?>/, ''));
    if (attrs.get('xmlns') !== SVG_NS) return null;
    const box = attrs.get('viewBox');
    const [, , width, height] = viewBox(box ?? `0 0 ${attrs.get('width')} ${attrs.get('height')}`);
    return { width: width!, height: height! };
  } catch {
    return null;
  }
}

function print(node: Element): string {
  const { children, attrs, tag } = node;
  if (tag === 'text' || tag === 'tspan') {
    const nested = children.some(c => typeof c !== 'string');
    if (nested ? attrs.has('data-text-id') || children.some(c => typeof c === 'string' && c.trim()) : !attrs.has('data-text-id'))
      bad('Give each line of text its own data-text-id, including every tspan of a multiline label.');
  }
  const args = [...attrs].map(([key, value]) => ` ${key}="${escapeSvg(value)}"`).join('');
  return `<${tag}${args}>${children.map(child => (typeof child === 'string' ? escapeSvg(child) : print(child))).join('')}</${tag}>`;
}

export function diagram(svg: string, edit?: { id: string; value: string }): RenderedVisual {
  const root = parse(svg);
  const [, , width, height] = viewBox(root.attrs.get('viewBox') ?? '');
  root.attrs.set('xmlns', SVG_NS);
  root.attrs.set('role', 'img');
  root.attrs.set('width', String(width));
  root.attrs.set('height', String(height));
  if (edit) {
    const update = (node: Element): boolean => {
      if (node.attrs.get('data-text-id') !== edit.id) return node.children.some(child => typeof child !== 'string' && update(child));
      if (node.children.some(child => typeof child !== 'string')) bad('Edit each text line by its own id.');
      const previous = node.children.join('');
      if (previous && previous === root.attrs.get('aria-label')) root.attrs.set('aria-label', edit.value);
      node.children = [edit.value];
      return true;
    };
    if (!update(root)) bad(`No label named ${edit.id}.`);
  }
  const title = root.attrs.get('aria-label')?.trim() || bad('Name the diagram with aria-label on svg.');
  const output = print(root);
  if (output.length > 262144) bad('Reduce the diagram size.');
  return { svg: output, width: width!, height: height!, title };
}
