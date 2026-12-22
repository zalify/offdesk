/**
 * SVG pictures that stand still, for a page asked to reduce motion. CSS
 * animations and transitions finish at once. Of the SVG animation elements,
 * one that holds its end (`fill="freeze"`) shows that end, and any other is
 * dropped, so the picture shows as it is drawn; so is one that waits for a
 * click or a hover, which never comes to a picture. The exception is a
 * never-ending animation that keeps its element visible (fading it in from
 * nothing, growing it from no size): dropping it would leave the element
 * hidden, so it keeps running, and so do the other never-ending animations
 * that move the same element. Asset thumbnails can instead request a
 * still poster, using a visible sample of each such animation.
 */

/** Finishes CSS animations and transitions at once. */
export const STILL_CSS = '*, ::before, ::after { transition-property: none !important; animation-duration: 0s !important; animation-delay: 0s !important }';

const ANIMATIONS = new Set(['animate', 'animateTransform', 'animateMotion', 'animateColor', 'set']);

/** Attributes that time an animation or say how it moves between values: replaced when it is held. */
const TIMING = new Set(['begin', 'end', 'dur', 'min', 'max', 'restart', 'repeatCount', 'repeatDur', 'fill', 'from', 'to', 'by', 'values', 'keyTimes', 'keySplines', 'keyPoints', 'calcMode', 'accumulate', 'additive']);

export interface PictureOptions {
  /** A visible sample for loops that would otherwise leave no drawing. */
  poster?: boolean;
  /** How to handle ambiguous or partial SVG data. */
  onError?: 'keep' | 'blank';
}

/** Attributes whose animation, when it never ends, may be what makes its element visible. */
const SHOWING = ['opacity', 'fill-opacity', 'stroke-opacity', 'visibility', 'display'];

interface Tag {
  /** The name without a namespace prefix. */
  name: string;
  written: [string, string][];
  attributes: Map<string, string>;
  parent: Tag | null;
  /** Where the element starts, where its start tag ends, and where it ends (its closing tag included). */
  from: number;
  opened: number;
  to: number;
}

const MARKUP = /<!--[\s\S]*?-->|<!\[CDATA\[[\s\S]*?\]\]>|<[?!][^>]*>|<(\/?)([^\s/>]+)((?:"[^"]*"|'[^']*'|[^'">])*?)(\/?)>/g;

/** An element's attributes, in the order written. */
function attributesOf(text: string): [string, string][] {
  const out: [string, string][] = [];
  for (const match of text.matchAll(/([^\s=/>]+)\s*=\s*(?:"([^"]*)"|'([^']*)')/g)) out.push([match[1]!, match[2] ?? match[3] ?? '']);
  return out;
}

/** The elements of `svg`, in document order. */
function tagsOf(svg: string): Tag[] {
  const tags: Tag[] = [];
  const open: Tag[] = [];
  for (const match of svg.matchAll(MARKUP)) {
    const [whole, closing, qualified, rest, empty] = match;
    if (qualified === undefined) continue;
    const name = qualified.slice(qualified.indexOf(':') + 1);
    if (closing) {
      let depth = open.length - 1;
      while (depth >= 0 && open[depth]!.name !== name) depth -= 1;
      if (depth < 0) continue;
      open[depth]!.to = match.index + whole.length;
      open.length = depth;
      continue;
    }
    const written = attributesOf(rest ?? '');
    const end = match.index + whole.length;
    const tag: Tag = { name, written, attributes: new Map(written), parent: open.at(-1) ?? null, from: match.index, opened: end, to: end };
    tags.push(tag);
    if (!empty) open.push(tag);
  }
  return tags;
}

const escapeAttribute = (value: string): string => value.replace(/&(?!(?:[a-z]+|#\d+|#x[\da-f]+);)/gi, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;');

const isZero = (value: string): boolean => /^[+-]?(?:\d+\.?\d*|\.\d+)(?:e[+-]?\d+)?(?:px|em|rem|%)?$/i.test(value) && parseFloat(value) === 0;

/** The value an element is drawn with for `attribute`: its style first, then the attribute; '' when it has none. */
function drawnValue(tag: Tag, attribute: string): string {
  const style = tag.attributes.get('style') ?? '';
  let fromStyle: string | undefined;
  let priority = false;
  for (const declaration of style.split(';')) {
    const colon = declaration.indexOf(':');
    if (colon <= 0 || declaration.slice(0, colon).trim().toLowerCase() !== attribute) continue;
    const value = declaration.slice(colon + 1).trim();
    const suffix = value.lastIndexOf('!');
    const important = suffix >= 0 && value.slice(suffix + 1).trim().toLowerCase() === 'important';
    if (priority && !important) continue;
    priority = important;
    fromStyle = priority ? value.slice(0, suffix) : value;
  }
  return (fromStyle ?? tag.attributes.get(attribute) ?? '').trim().toLowerCase();
}

const CLOCK = /^[+-]?(?:(?:\d+:){1,2}\d+(?:\.\d+)?|(?:\d+\.?\d*|\.\d+)(?:h|min|s|ms)?)$/;
const AFTER_ANOTHER = /^\S+?\.(?:begin|end)(?:\s*[+-]\s*\S+)?$/;

/**
 * Whether an animation starts by itself: with no `begin`, or at a time or after another animation. One that waits
 * for a click, a hover or a script never starts in a picture.
 */
function startsByItself(animation: Tag): boolean {
  const begin = animation.attributes.get('begin');
  if (begin === undefined) return true;
  return begin.split(';').map((value) => value.trim()).some((value) => CLOCK.test(value.replace(/\s+/g, '')) || AFTER_ANOTHER.test(value));
}

/** The attribute an animation changes. */
const animatedAttribute = (animation: Tag): string => (animation.name === 'animateTransform' ? 'transform' : (animation.attributes.get('attributeName') ?? ''));

/** Sizes that draw nothing when zero or not written, by the shapes they size. */
const SIZES: Record<string, readonly string[]> = { r: ['circle'], rx: ['ellipse'], ry: ['ellipse'], width: ['rect', 'image'], height: ['rect', 'image'] };
/** Geometry that draws nothing when not written, by the shapes it draws. */
const OUTLINES: Record<string, readonly string[]> = { d: ['path'], points: ['polyline', 'polygon'] };

/** Whether `target` would not be seen at all without the animation. */
function hiddenWithout(animation: Tag, target: Tag): boolean {
  const attribute = animatedAttribute(animation);
  const drawn = drawnValue(target, attribute);
  const sized = SIZES[attribute];
  if (sized) return sized.includes(target.name) && (drawn === '' || isZero(drawn));
  const outlined = OUTLINES[attribute];
  if (outlined) return outlined.includes(target.name) && drawn === '';
  switch (attribute) {
    case 'visibility':
      return drawn === 'hidden' || drawn === 'collapse';
    case 'display':
      return drawn === 'none';
    case 'transform':
      return animation.attributes.get('type') === 'scale' && [...drawn.matchAll(/scale\s*\(([^)]*)\)/g)].some((scale) => scale[1]!.split(/[\s,]+/).filter(Boolean).some(isZero));
    default:
      return attribute.endsWith('opacity') && drawn !== '' && parseFloat(drawn) <= 0;
  }
}

/** An animation that holds its end, written to show that end at once; '' when that end can't be told. */
function heldAtEnd(animation: Tag, text: string): string {
  const kept = animation.written.filter(([key]) => !TIMING.has(key)).map(([key, value]) => `${key}="${escapeAttribute(value)}"`);
  const at = (value: string | undefined, name: string): string[] => (value === undefined ? [] : [`${name}="${escapeAttribute(value)}"`]);
  const at0 = 'begin="0s" dur="0.001s" fill="freeze"';
  if (animation.name === 'set') {
    const to = animation.attributes.get('to');
    return to === undefined ? '' : `<set ${[...kept, ...at(to, 'to'), 'begin="0s" fill="freeze"'].join(' ')}/>`;
  }
  if (animation.name === 'animateMotion') {
    const point = animation.attributes.get('keyPoints')?.split(';').at(-1)?.trim() || '1';
    const path = /<mpath\b[^>]*>/.exec(text.slice(animation.from, animation.to))?.[0] ?? '';
    return `<animateMotion ${[...kept, `keyPoints="${point};${point}"`, 'keyTimes="0;1"', 'calcMode="linear"', at0].join(' ')}>${path}</animateMotion>`;
  }
  const values = animation.attributes.get('values');
  const end = values !== undefined ? values.split(';').map((value) => value.trim()).filter(Boolean).at(-1) : (animation.attributes.get('to') ?? undefined);
  if (end === undefined && animation.attributes.has('by')) {
    const by = animation.attributes.get('by')!;
    const origin = animation.attributes.get('from');
    return `<${animation.name} ${[...kept, ...at(origin, 'from'), ...at(by, 'by'), at0].join(' ')}/>`;
  }
  return end === undefined ? '' : `<${animation.name} ${[...kept, ...at(end, 'values'), at0].join(' ')}/>`;
}

/** Keep the highest opacity or largest non-zero size that the author supplied. */
function posterFrame(animation: Tag): string | undefined {
  const attr = animatedAttribute(animation);
  if (!attr || attr === 'transform' && animation.attributes.get('type') !== 'scale') return;
  const values = (animation.attributes.get('values') ?? [animation.attributes.get('from'), animation.attributes.get('to')].join(';'))
    .split(';').map((part) => part.trim()).filter(Boolean);
  if (!values.length) return;
  let frame: string | undefined;
  if (attr === 'display' || attr === 'visibility') frame = values.find((v) => !/^(none|hidden|collapse)$/i.test(v));
  else if (attr === 'd' || attr === 'points') frame = values.find((value) => value !== 'none');
  else if (attr === 'transform' || Object.hasOwn(SIZES, attr) || attr.endsWith('opacity')) {
    let score = 0;
    for (const value of values) {
      const size = Math.min(...value.split(/[,\s]+/).map((n) => Math.abs(parseFloat(n))));
      if (size > score) {
        frame = value;
        score = size;
      }
    }
  }
  if (!frame) return;
  // Every sampled instant is identical. Preserve the animation type and any target reference.
  const attrs = animation.written.filter(([key]) => !TIMING.has(key)).map(([key, value]) => `${key}="${escapeAttribute(value)}"`);
  return `<${animation.name} ${attrs.join(' ')} values="${escapeAttribute(frame)}" begin="0s" dur="1s" repeatCount="indefinite"/>`;
}

/** The SVG with its motion stood still (see the module comment); text that is not an SVG comes back unchanged. */
export function stillSvgText(svg: string, options: PictureOptions = {}): string {
  const tags = tagsOf(svg);
  const root = tags.find((tag) => tag.name === 'svg');
  if (!root || root.opened === root.to) return svg;
  const byId = new Map<string, Tag>();
  for (const tag of tags) {
    const id = tag.attributes.get('id');
    if (id !== undefined && !byId.has(id)) byId.set(id, tag);
  }
  const isAnimation = (tag: Tag | null): boolean => tag !== null && ANIMATIONS.has(tag.name);
  const animations = tags.filter((tag) => isAnimation(tag) && !isAnimation(tag.parent));
  const targetOf = (animation: Tag): Tag | null => {
    const href = animation.attributes.get('href') ?? animation.attributes.get('xlink:href');
    if (href === undefined) return animation.parent;
    return href.startsWith('#') ? (byId.get(href.slice(1)) ?? null) : null;
  };
  const endless = (animation: Tag): boolean =>
    animation.name !== 'set' && startsByItself(animation) && (animation.attributes.get('repeatCount') === 'indefinite' || animation.attributes.get('repeatDur') === 'indefinite');

  const running = new Set(animations.filter((animation) => {
    const target = targetOf(animation);
    return endless(animation) && target !== null && hiddenWithout(animation, target);
  }));
  const moved = new Set([...running].filter((animation) => animation.name === 'animateTransform' || !SHOWING.includes(animatedAttribute(animation))).map(targetOf));
  for (const animation of animations) if (endless(animation) && moved.has(targetOf(animation))) running.add(animation);

  let out = '';
  let from = 0;
  for (const animation of animations) {
    if (animation.from < from || animation.from < root.opened || animation.to > root.to) continue;
    if (running.has(animation)) {
      if (!options.poster) continue;
      const target = targetOf(animation);
      const visible = target && hiddenWithout(animation, target);
      if (visible) {
        const sample = posterFrame(animation);
        if (!sample) continue;
        out += svg.slice(from, animation.from) + sample;
        from = animation.to;
        continue;
      }
    }
    const holds = !startsByItself(animation) ? false : animation.name === 'set'
      ? animation.attributes.get('fill') === 'freeze' || !animation.attributes.has('dur')
      : !endless(animation) && animation.attributes.get('fill') === 'freeze';
    out += svg.slice(from, animation.from) + (holds ? heldAtEnd(animation, svg) : '');
    from = animation.to;
  }
  out += svg.slice(from);
  // Nothing before the root's start tag changed, so it ends at the same place.
  return `${out.slice(0, root.opened)}<style xmlns="http://www.w3.org/2000/svg">${STILL_CSS}</style>${out.slice(root.opened)}`;
}

/** An SVG as a data URL. */
export function svgDataUrl(svg: string): string {
  return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
}

/** An empty picture, shown while a still version is being made. */
export const BLANK_SVG = svgDataUrl('<svg xmlns="http://www.w3.org/2000/svg" width="1" height="1"/>');

/** A still URL from decoded SVG content. Keep the original address when the drawing is already static. */
export function stillSvgFileUrl(content: string, fragment: string, options: PictureOptions = {}): string | null {
  const invalid = options.onError === 'blank' ? BLANK_SVG : null;
  if (!/<(?:[\w.-]+:)?svg(?=[\s/>])/.test(content)) return invalid;
  if (!/<(?:[\w.-]+:)?(?:animate\w*|set)\b|keyframes|animation\s*:|transition\s*:/i.test(content)) return null;
  const still = stillSvgText(content, options);
  if (still === content) return invalid;
  return svgDataUrl(still.replace(/(<\?xml\b[^>]*\bencoding\s*=\s*["'])[^"']+/i, '$1utf-8')) + fragment;
}

/** Read an inline picture without a request. A fragment can identify a particular symbol or view. */
export function stillSvgDataUrl(url: string, options: PictureOptions = {}): string {
  if (!/^data:image\/svg\+xml(?:;|,)/i.test(url)) return url;
  const fail = () => options.onError === 'blank' ? BLANK_SVG : url;
  const comma = url.indexOf(',');
  if (comma < 0) return fail();
  const hash = url.indexOf('#', comma);
  const fragment = hash === -1 ? '' : url.slice(hash);
  const metadata = url.slice(0, comma);
  let content: string;
  try {
    content = decodeURIComponent(url.slice(comma + 1, hash === -1 ? undefined : hash));
    if (/;base64\s*$/i.test(metadata)) {
      const bytes = Uint8Array.from(atob(content), (ch) => ch.charCodeAt(0));
      const encoding = /;charset=["']?([^;"'\s]+)/i.exec(metadata)?.[1] ?? 'utf-8';
      content = new TextDecoder(encoding, { fatal: true }).decode(bytes);
    }
    return stillSvgFileUrl(content, fragment, options) ?? url;
  } catch {
    return fail();
  }
}
