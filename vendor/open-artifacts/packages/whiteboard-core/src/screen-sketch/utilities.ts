/**
 * The utility classes a screen sketch understands (a Tailwind subset: flex,
 * grid, sizes, gaps, borders, fills, alignment), turned into CSS
 * declarations. Anything else is ignored. Responsive variants (`md:`) apply
 * when the screen is at least that wide.
 */

/** Screen widths the responsive variants start at. */
const BREAKPOINTS: Readonly<Record<string, number>> = { sm: 640, md: 768, lg: 1024, xl: 1280, '2xl': 1536 };

/** `max-w-*` names, in px. */
const MAX_WIDTHS: Readonly<Record<string, number>> = {
  xs: 320, sm: 384, md: 448, lg: 512, xl: 576, '2xl': 672, '3xl': 768, '4xl': 896, '5xl': 1024, '6xl': 1152, '7xl': 1280,
};

type Declaration = readonly [property: string, value: string];

/** Classes that stand for one fixed declaration. */
const KEYWORDS = new Map<string, Declaration>();

function keyword(name: string, property: string, value: string): void {
  KEYWORDS.set(name, [property, value]);
}

for (const display of ['flex', 'grid', 'block']) {
  keyword(display, 'display', display);
  keyword(`inline-${display}`, 'display', `inline-${display}`);
}
keyword('hidden', 'display', 'none');
keyword('sr-only', 'display', 'none');
for (const direction of ['row', 'col']) {
  const css = direction === 'col' ? 'column' : 'row';
  keyword(`flex-${direction}`, 'flex-direction', css);
  keyword(`flex-${direction}-reverse`, 'flex-direction', `${css}-reverse`);
}
for (const grows of ['flex-1', 'flex-auto', 'grow', 'flex-grow']) keyword(grows, 'flex', '1');
keyword('flex-none', 'flex', 'none');
keyword('col-span-full', 'grid-column', '1 / -1');
keyword('grid-flow-col', 'grid-auto-flow', 'column');
keyword('grid-flow-row', 'grid-auto-flow', 'row');
for (const edge of ['start', 'center', 'end']) {
  keyword(`justify-${edge}`, 'justify-content', edge);
  keyword(`items-${edge}`, 'align-items', edge);
  keyword(`place-items-${edge}`, 'place-items', edge);
  keyword(`self-${edge}`, 'align-self', edge);
  keyword(`justify-self-${edge}`, 'justify-self', edge);
  keyword(`justify-items-${edge}`, 'justify-items', edge);
  keyword(`place-content-${edge}`, 'place-content', edge);
}
for (const stretched of ['self', 'justify-self', 'justify-items']) {
  keyword(`${stretched}-stretch`, stretched === 'self' ? 'align-self' : stretched, 'stretch');
}
for (const spread of ['between', 'around', 'evenly']) {
  keyword(`justify-${spread}`, 'justify-content', `space-${spread}`);
  keyword(`place-content-${spread}`, 'place-content', `space-${spread}`);
}
keyword('list-none', 'list-style', 'none');
keyword('order-first', 'order', '-1');
keyword('order-last', 'order', '999');
keyword('ml-auto', 'margin-left', 'auto');
keyword('mr-auto', 'margin-right', 'auto');
keyword('mt-auto', 'margin-top', 'auto');
keyword('mx-auto', 'margin-inline', 'auto');
keyword('text-center', 'text-align', 'center');
keyword('rounded', 'border-radius', '4px');
keyword('rounded-full', 'border-radius', '50%');
for (const [name, px] of [['none', 0], ['sm', 2], ['md', 6], ['lg', 8], ['xl', 12], ['2xl', 16], ['3xl', 24]] as const) {
  keyword(`rounded-${name}`, 'border-radius', px === 0 ? '0' : `${px}px`);
}

/** A spacing step (`4`, `2.5`) in px: four per step. */
function spacingStep(step: string): string | undefined {
  return /^\d{1,3}(\.5)?$/.test(step) ? `${Number(step) * 4}px` : undefined;
}

/** A size value: `full`, `px`, a step, a fraction or `[any]`. */
function sizeValue(value: string): string | undefined {
  if (value === 'full') return '100%';
  if (value === 'px') return '1px';
  if (/^\d{1,4}(\.\d)?$/.test(value)) return `${Number(value) * 4}px`;
  const slash = value.indexOf('/');
  if (slash > 0) {
    const [part, whole] = [value.slice(0, slash), value.slice(slash + 1)].map((digits) => (/^\d{1,2}$/.test(digits) ? Number(digits) : NaN));
    return part! >= 0 && whole! > 0 ? `${(part! / whole!) * 100}%` : undefined;
  }
  return bracketed(value);
}

function bracketed(value: string): string | undefined {
  return value.length > 2 && value.startsWith('[') && value.endsWith(']') && !value.slice(1, -1).includes(']') ? value.slice(1, -1) : undefined;
}

/** An edge's line: `0`/`none` draws none, no width or a width of one or two digits draws one. */
function edgeLine(width: string): string | undefined {
  if (width === '0' || width === 'none') return 'none';
  return /^\d{0,2}$/.test(width) ? 'solid' : undefined;
}

/** Words after `bg-` that are not colors. */
const NOT_A_FILL = /^(cover|contain|center|top|bottom|left|right|fixed|local|scroll|repeat|no-repeat|auto|clip-|origin-|blend-|opacity-)/;

/**
 * Classes with a value, by prefix: each turns the value after the prefix
 * (empty for the bare prefix) into a declaration, or refuses it.
 */
const PREFIXED: ReadonlyArray<readonly [prefix: string, read: (value: string) => Declaration | undefined]> = [
  ['grid-cols', (value) => {
    if (/^\d{1,2}$/.test(value)) return ['grid-template-columns', `repeat(${value}, 1fr)`];
    const inside = bracketed(value);
    return inside === undefined ? undefined : ['grid-template-columns', inside.replaceAll('_', ' ')];
  }],
  ['grid-rows', (value) => (/^\d{1,2}$/.test(value) ? ['grid-template-rows', `repeat(${value}, 1fr)`] : undefined)],
  ['col-span', (value) => (/^\d{1,2}$/.test(value) ? ['grid-column', `span ${value}`] : undefined)],
  ['col-start', (value) => (/^\d{1,2}$/.test(value) ? ['grid-column-start', value] : undefined)],
  ['gap-x', (value) => withValue('column-gap', spacingStep(value))],
  ['gap-y', (value) => withValue('row-gap', spacingStep(value))],
  ['space-x', (value) => withValue('column-gap', spacingStep(value))],
  ['space-y', (value) => withValue('row-gap', spacingStep(value))],
  ['gap', (value) => withValue('gap', spacingStep(value))],
  ['basis', (value) => withValue('flex-basis', sizeValue(value))],
  ['max-w', (value) => withValue('max-width', MAX_WIDTHS[value] !== undefined && Object.hasOwn(MAX_WIDTHS, value) ? `${MAX_WIDTHS[value]}px` : sizeValue(value))],
  ['min-h', (value) => withValue('min-height', sizeValue(value))],
  ['w', (value) => withValue('width', sizeValue(value))],
  ['h', (value) => withValue('height', sizeValue(value))],
  ['rounded', (value) => withValue('border-radius', value.startsWith('[') ? bracketed(value) : undefined)],
  ['bg', (value) => (value === '' || NOT_A_FILL.test(value) ? undefined : ['background', value.replace(/^\[/, '').replace(/\]$/, '')])],
  ['border-t', (value) => withValue('border-top', edgeLine(value))],
  ['border-b', (value) => withValue('border-bottom', edgeLine(value))],
  ['border-l', (value) => withValue('border-left', edgeLine(value))],
  ['border-r', (value) => withValue('border-right', edgeLine(value))],
  ['border', (value) => {
    if (value === '0' || value === 'none' || value === 'hidden') return ['border', 'none'];
    return /^(\d{1,2}|\[\d{1,2}px\])?$/.test(value) ? ['border', 'solid'] : undefined;
  }],
  ['shadow', (value) => withValue('box-shadow', shadowValue(value))],
  ['ring', (value) => withValue('box-shadow', shadowValue(value))],
  ['order', (value) => (/^\d{1,3}$/.test(value) ? ['order', value] : undefined)],
  ['flex-grow', (value) => (/^\d{1,4}$/.test(value) ? ['flex', value] : undefined)],
  ['grow', (value) => (/^\d{1,4}$/.test(value) ? ['flex', value] : undefined)],
  ['flex', (value) => {
    const inside = bracketed(value);
    return inside !== undefined && /^\d{1,4}(\.\d{1,3})?$/.test(inside) ? ['flex', inside] : undefined;
  }],
];

function withValue(property: string, value: string | undefined): Declaration | undefined {
  return value === undefined ? undefined : [property, value];
}

function shadowValue(value: string): string | undefined {
  if (value === '0' || value === 'none') return 'none';
  return /^(\d{1,2}|sm|md|lg|xl|2xl|inner)?$/.test(value) ? 'solid' : undefined;
}

/** The declaration of one class (no variants), if a sketch understands it. */
export function utilityDeclaration(name: string): Declaration | undefined {
  const fixed = KEYWORDS.get(name);
  if (fixed !== undefined) return fixed;
  for (const [prefix, read] of PREFIXED) {
    if (name === prefix) return read('');
    if (name.startsWith(`${prefix}-`)) return read(name.slice(prefix.length + 1));
  }
  return undefined;
}

/** Shorthands that stand for two classes. */
const PAIRED: ReadonlyArray<readonly [shorthand: string, first: string, second: string]> = [
  ['size', 'w', 'h'],
  ['border-x', 'border-l', 'border-r'],
  ['border-y', 'border-t', 'border-b'],
];

function expandShorthand(name: string): string[] {
  for (const [shorthand, first, second] of PAIRED) {
    if (name !== shorthand && !name.startsWith(`${shorthand}-`)) continue;
    const tail = name.slice(shorthand.length);
    return [first + tail, second + tail];
  }
  return [name];
}

/**
 * The declarations of a `class` attribute for a screen `width` wide, in the
 * order they apply: plain classes first, then each breakpoint from the
 * smallest up, so a wider variant wins.
 */
export function utilityDeclarations(classes: string, width: number): Declaration[] {
  const ranked: { from: number; order: number; name: string }[] = [];
  let order = 0;
  for (const token of classes.split(/\s+/)) {
    if (token === '') continue;
    const parts = token.split(':');
    const name = parts.pop()!;
    let from = 0;
    let fits = true;
    for (const variant of parts) {
      const breakpoint = Object.hasOwn(BREAKPOINTS, variant) ? BREAKPOINTS[variant] : undefined;
      if (breakpoint === undefined || breakpoint > width) fits = false;
      else from = Math.max(from, breakpoint);
    }
    if (!fits || name === '') continue;
    for (const expanded of expandShorthand(name)) ranked.push({ from, order: order++, name: expanded });
  }
  ranked.sort((a, b) => a.from - b.from || a.order - b.order);
  const out: Declaration[] = [];
  for (const { name } of ranked) {
    const declaration = utilityDeclaration(name);
    if (declaration !== undefined) out.push(declaration);
  }
  return out;
}
