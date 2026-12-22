import { FILM_FONT_FAMILY_NAMES } from '@openartifactsai/motion-core';
import type { StageFace, StageFaces } from '../protocol.ts';

export type StackName = 'sans' | 'serif' | 'mono' | 'display';

export const STACK_NAMES: readonly StackName[] = ['sans', 'serif', 'mono', 'display'];
export const isStackName = (value: string): value is StackName => STACK_NAMES.some((stack) => stack === value);

const SYSTEM_STACKS: Record<Exclude<StackName, 'display'>, string> = {
  sans: 'ui-sans-serif, system-ui, -apple-system, "Segoe UI", Roboto, sans-serif',
  serif: 'ui-serif, Georgia, "Times New Roman", serif',
  mono: 'ui-monospace, SFMono-Regular, Menlo, Consolas, monospace',
};

/** `kit.fonts`: one object for the whole load, so a film that kept a reference reads the stacks as filled. */
export const fontFamilies: Record<StackName, string> = { ...SYSTEM_STACKS, display: '' };
/** The stacks a face was named for (by the film's scenes.json fonts or a person's choice). */
let filled: StackName[] = [];
/** The typefaces picked for single lines that this load brought files for: each id's family. */
let picked = new Map<string, string>();

type Probe = string | [string, string];
const probes: Probe[] = [];
let fontCss = '';
let fontStyle: HTMLStyleElement | null = null;

export const fontFaceCss = (): string => fontCss;

/** The `<style>` on the stage that holds the faces; it follows every face added later. */
export function attachFontStyle(style: HTMLStyleElement): void {
  fontStyle = style;
  style.textContent = fontCss;
}

/** A face with a unicode-range loads only for text in it, so a probe may carry its sample text. */
function loadFace(probe: Probe): Promise<unknown> {
  const loading = typeof probe === 'string' ? document.fonts.load(probe) : document.fonts.load(probe[0], probe[1]);
  return loading.catch(() => null);
}

// Each field is matched before it is joined into CSS: fetched faces come from outside.
const FACE_FIELDS = {
  family: /^[A-Za-z0-9 _-]{1,64}$/,
  url: /^data:font\/woff2;base64,[A-Za-z0-9+/]+={0,2}$/,
  weight: /^[0-9]{1,4}(?: [0-9]{1,4})?$/,
  style: /^(?:normal|italic)$/,
  range: /^(?:U\+[0-9A-F]{1,6}(?:-[0-9A-F]{1,6})?(?:,(?=U)|$))*$/,
} as const;

export function usableFaces(list: readonly StageFace[] | undefined): StageFace[] {
  return (list ?? []).filter(
    (face) =>
      FACE_FIELDS.family.test(face.family) &&
      FACE_FIELDS.url.test(face.url) &&
      FACE_FIELDS.weight.test(face.weight) &&
      FACE_FIELDS.style.test(face.style) &&
      (face.range === undefined || FACE_FIELDS.range.test(face.range)),
  );
}

/** Faces from the page, shipped or fetched, beside the film's own font assets. Resolves once all are loaded. */
export function addFonts(list: readonly StageFace[] | undefined): Promise<unknown[]> {
  const had = fontCss;
  const loads = usableFaces(list).map((face) => {
    const rule =
      `\n@font-face{font-family:"${face.family}";src:url(${face.url}) format("woff2");font-weight:${face.weight};font-style:${face.style}` +
      (face.range ? ';unicode-range:' + face.range : '') +
      (face.box ? `;ascent-override:${Number(face.box[0])}%;descent-override:${Number(face.box[1])}%;line-gap-override:0%` : '') +
      ';font-display:block}';
    const probe: Probe = [
      `${face.style} ${face.weight.split(' ')[0]} 16px "${face.family}"`,
      typeof face.sample === 'string' && face.sample.length <= 2 ? face.sample : ' ',
    ];
    if (fontCss.indexOf(rule) < 0) {
      fontCss += rule;
      probes.push(probe);
    }
    return probe;
  });
  if (fontStyle && fontCss !== had) fontStyle.textContent = fontCss;
  return Promise.all(loads.map(loadFace));
}

/** A font asset is a face named by its file's stem: `BrandSans-700.woff2` is "BrandSans-700". */
export function addFontAsset(name: string, url: string): void {
  const family = name.replace(/\.[a-z0-9]+$/i, '').replace(/["\\]/g, '');
  fontCss += `\n@font-face{font-family:"${family}";src:url(${url});font-display:block}`;
  probes.push(`16px "${family}"`);
}

export function resetFonts(): void {
  fontCss = '';
  probes.length = 0;
}

/** A family whose files the film lists in a slot of `fonts`, ready to declare: each file's URL, weight range and style. */
export interface SlotFamilyFaces {
  family: string;
  faces: Array<{ url: string; weight: string; style: 'normal' | 'italic' }>;
}

function addSlotFamily(own: SlotFamilyFaces): string {
  const family = own.family.replace(/["\\\n]/g, '');
  for (const face of own.faces) {
    const rule = `\n@font-face{font-family:"${family}";src:url(${face.url});font-weight:${face.weight};font-style:${face.style};font-display:block}`;
    if (fontCss.indexOf(rule) >= 0) continue;
    fontCss += rule;
    probes.push(`${face.style} ${face.weight.split(' ')[0]} 16px "${family}"`);
  }
  if (fontStyle) fontStyle.textContent = fontCss;
  return family;
}

/**
 * The film's faces, and a person's, go to the heads of their stacks before the cut reads them; a family the film
 * supplies the files for goes in front of its slot's stand-in.
 */
export function fillStacks(faces: StageFaces | null, own: Partial<Record<StackName, SlotFamilyFaces>> = {}): void {
  filled = [];
  picked = new Map();
  fontFamilies.sans = SYSTEM_STACKS.sans;
  fontFamilies.serif = SYSTEM_STACKS.serif;
  fontFamilies.mono = SYSTEM_STACKS.mono;
  if (faces) {
    void addFonts(faces.fonts);
    // Only a family a file of this load goes by: else the words would be given a family nothing draws.
    const families = new Set(usableFaces(faces.fonts).map((face) => face.family));
    for (const [id, family] of Object.entries(faces.picks ?? {})) if (families.has(family)) picked.set(id, family);
    const slots = faces.slots;
    filled = (['sans', 'serif', 'mono', 'display'] as const).filter((stack) => typeof slots[stack] === 'string');
    // Sans first: a headline's face falls back to the film's own sans.
    for (const stack of filled) {
      const family = (slots[stack] ?? '').replace(/["\\]/g, '');
      fontFamilies[stack] = `"${family}", ` + (stack === 'display' ? fontFamilies.sans : SYSTEM_STACKS[stack]);
    }
  }
  for (const stack of ['sans', 'serif', 'mono', 'display'] as const) {
    const family = own[stack];
    if (family === undefined || family.faces.length === 0) continue;
    const name = addSlotFamily(family);
    const under = filled.includes(stack) ? fontFamilies[stack] : stack === 'display' ? fontFamilies.sans : SYSTEM_STACKS[stack];
    fontFamilies[stack] = `"${name}", ${under}`;
    if (!filled.includes(stack)) filled.push(stack);
  }
  // Headlines with no face of their own: the sans stack with its first family twice. It draws alike, and words that
  // wear it written out can still be told from words in the sans stack.
  if (!filled.includes('display')) fontFamilies.display = (/^("[^"]*"|[^,]*)/.exec(fontFamilies.sans)?.[0] ?? '') + ', ' + fontFamilies.sans;
}

/**
 * The stacks for a css module, which cannot read the kit: var(--sans) always, and the others where a face fills
 * them. In :where(:root), so that a film's own property of the name wins.
 */
export function stackCss(): string {
  const stacks: StackName[] = ['sans', ...filled.filter((stack) => stack !== 'sans')];
  return ':where(:root){' + stacks.map((stack) => `--${stack}:${fontFamilies[stack]}`).join(';') + '}';
}

/** Waits for every face to be in, before init() measures anything. */
export async function fontsIn(): Promise<void> {
  try {
    await Promise.all(probes.map(loadFace));
    await document.fonts.ready;
  } catch {
    // No font loading API: carry on.
  }
}

/** A family list as the computed style gives it, name by name. */
export const familyList = (stack: string): string[] => stack.split(',').map((name) => name.trim().replace(/^["']|["']$/g, ''));

const GENERIC_FAMILY = /^(?:serif|sans-serif|monospace|cursive|fantasy|system-ui|ui-sans-serif|ui-serif|ui-monospace|ui-rounded|math|emoji|fangsong)$/;

/**
 * The font-family of words in a typeface picked by hand. `id`: a stack's name, or a picked typeface's id. `behind`:
 * what the words wear in the film's own code (a stack, or a family), which draws the letters the typeface lacks.
 * null: a typeface this load brought no file for.
 */
export function pickedStack(id: string, behind: string): string | null {
  if (isStackName(id)) return fontFamilies[id];
  const family = picked.get(id);
  if (family === undefined) return null;
  const head = `"${family.replace(/["\\]/g, '')}", `;
  if (isStackName(behind)) return head + fontFamilies[behind];
  return head + (GENERIC_FAMILY.test(behind) ? behind : `"${behind.replace(/["\\]/g, '')}"`) + ', ' + fontFamilies.sans;
}

/** The family heads that say which stack words wear, filled or not. */
const STACK_HEADS = new Map<string, StackName>([
  ...STACK_NAMES.map((stack): [string, StackName] => [FILM_FONT_FAMILY_NAMES[stack], stack]),
  ['ui-sans-serif', 'sans'],
  ['ui-serif', 'serif'],
  ['ui-monospace', 'mono'],
]);

/**
 * The typeface a font stack shows as the record holds it: the stack whose whole list it begins with, a stack its head
 * names, or its head. null: a head the record cannot tell from a stack's name (the generic `serif`).
 */
export function wornFace(list: readonly string[]): string | null {
  const worn = STACK_NAMES.find((stack) => {
    const names = familyList(fontFamilies[stack]);
    return names.length > 0 && names.every((name, i) => list[i] === name);
  });
  if (worn !== undefined) return worn;
  const head = list[0] ?? '';
  return STACK_HEADS.get(head) ?? (isStackName(head) ? null : head);
}
