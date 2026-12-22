/**
 * Which inherited properties a standalone copy of an element must say itself (`page-image.ts`).
 *
 * The copy is drawn without the page's stylesheets, so an element in it inherits its parent's value unless the
 * browser's own stylesheet sets the property on that tag: an `h2` is bold and larger, a `th` bold and centred, an `a`
 * link-coloured, `code` monospace, a `button` in the control font. A page that set such a tag to match its parent
 * (`h2 { font-weight: 400 }` under a 400 parent) gets the same computed value as the parent, but the copy left unsaid
 * would come back bold. So an inherited value may be left out only when it equals the parent's AND the browser's
 * stylesheet does not set that property on that tag (in that parent).
 *
 * What the browser's stylesheet sets is found by asking it: the tag is laid inside a parent of the real parent's tag,
 * whose inherited properties are set to probe values, twice with two different sets of values. A property the tag
 * inherits computes to the parent's value both times; one the browser sets computes to its own value, which can match
 * at most one of the two (a property with two values only, like `text-wrap-mode`, needs both to be caught). Pure: the
 * browser is reached through `probe`.
 */

/** Properties children inherit: dropped when equal to the parent's, unless the tag sets them (see above). */
export const INHERITED = new Set([
  'color', 'cursor', 'direction', 'font-family', 'font-feature-settings', 'font-kerning', 'font-size', 'font-stretch',
  'font-style', 'font-variant', 'font-variant-caps', 'font-variant-ligatures', 'font-variant-numeric', 'font-weight',
  'hyphens', 'letter-spacing', 'line-height', 'list-style-image', 'list-style-position', 'list-style-type', 'orphans',
  'quotes', 'tab-size', 'text-align', 'text-align-last', 'text-indent', 'text-rendering', 'text-shadow',
  'text-transform', 'visibility', 'white-space', 'white-space-collapse', 'text-wrap', 'text-wrap-mode', 'widows',
  'word-break', 'word-spacing', 'overflow-wrap', 'writing-mode', 'caret-color', '-webkit-text-fill-color',
  '-webkit-text-stroke-color', '-webkit-text-stroke-width', 'paint-order', 'fill', 'stroke', 'text-size-adjust',
  '-webkit-font-smoothing', 'border-collapse', 'border-spacing', 'empty-cells', 'caption-side',
]);

/**
 * Two values for each inherited property set on the probe's parent, different from each other. Shorthands
 * (`font-variant`, `white-space`, `text-wrap`) are covered by their longhands; `list-style-image` is never set by the
 * browser's stylesheet.
 */
export const PROBE_VALUES: Readonly<Record<string, readonly [string, string]>> = {
  color: ['rgb(1, 2, 3)', 'rgb(4, 5, 6)'],
  cursor: ['crosshair', 'move'],
  direction: ['rtl', 'ltr'],
  'font-family': ['probe-a, serif', 'probe-b, sans-serif'],
  'font-feature-settings': ['"liga" 0', '"kern" 0'],
  'font-kerning': ['none', 'normal'],
  'font-size': ['17px', '19px'],
  'font-stretch': ['75%', '125%'],
  'font-style': ['italic', 'normal'],
  'font-variant-caps': ['small-caps', 'normal'],
  'font-variant-ligatures': ['no-common-ligatures', 'normal'],
  'font-variant-numeric': ['tabular-nums', 'normal'],
  'font-weight': ['300', '500'],
  hyphens: ['none', 'auto'],
  'letter-spacing': ['3px', '5px'],
  'line-height': ['23px', '29px'],
  'list-style-position': ['inside', 'outside'],
  'list-style-type': ['square', 'lower-roman'],
  orphans: ['3', '5'],
  quotes: ['none', '"a" "b"'],
  'tab-size': ['5', '3'],
  // `start` is one: a `th` centres what it would inherit as `start` and takes any other value.
  'text-align': ['start', 'right'],
  'text-align-last': ['right', 'justify'],
  'text-indent': ['7px', '11px'],
  'text-rendering': ['geometricprecision', 'optimizespeed'],
  'text-shadow': ['rgb(1, 2, 3) 1px 1px 0px', 'none'],
  'text-transform': ['lowercase', 'uppercase'],
  visibility: ['hidden', 'visible'],
  'white-space-collapse': ['preserve-breaks', 'break-spaces'],
  'text-wrap-mode': ['nowrap', 'wrap'],
  'text-wrap-style': ['balance', 'pretty'],
  widows: ['3', '5'],
  'word-break': ['break-all', 'keep-all'],
  'word-spacing': ['5px', '9px'],
  'overflow-wrap': ['anywhere', 'break-word'],
  'writing-mode': ['vertical-rl', 'horizontal-tb'],
  'caret-color': ['rgb(1, 2, 3)', 'rgb(4, 5, 6)'],
  '-webkit-text-fill-color': ['rgb(1, 2, 3)', 'rgb(4, 5, 6)'],
  '-webkit-text-stroke-color': ['rgb(1, 2, 3)', 'rgb(4, 5, 6)'],
  '-webkit-text-stroke-width': ['1px', '2px'],
  'paint-order': ['stroke', 'markers'],
  fill: ['rgb(1, 2, 3)', 'rgb(4, 5, 6)'],
  stroke: ['rgb(1, 2, 3)', 'rgb(4, 5, 6)'],
  'text-size-adjust': ['50%', '80%'],
  '-webkit-font-smoothing': ['antialiased', 'none'],
  'border-collapse': ['collapse', 'separate'],
  'border-spacing': ['3px', '5px'],
  'empty-cells': ['hide', 'show'],
  'caption-side': ['bottom', 'top'],
};

/** The probe parent's style for set `which` (0 or 1), as a declaration list. */
export function probeCss(which: 0 | 1): string {
  return Object.entries(PROBE_VALUES)
    .map(([name, values]) => `${name}: ${values[which]}`)
    .join('; ');
}

/** What the browser computed in one probe: the parent's inherited values and the tag's. */
export interface ProbeResult {
  parent: ReadonlyMap<string, string>;
  child: ReadonlyMap<string, string>;
}

/** The inherited properties the tag does not take from its parent in at least one probe: the browser sets them. */
export function setByTag(probes: readonly ProbeResult[]): Set<string> {
  const set = new Set<string>();
  for (const name of INHERITED) {
    if (probes.some(({ parent, child }) => (child.get(name) ?? '') !== (parent.get(name) ?? ''))) set.add(name);
  }
  return set;
}

/**
 * Whether the copy must say an inherited property: its value differs from the parent's, or the browser's stylesheet
 * sets the property on the tag (the copy would get that instead of the parent's).
 */
export function saysInherited(name: string, value: string, parentValue: string, set: ReadonlySet<string>): boolean {
  return value !== parentValue || set.has(name);
}

/**
 * The inherited properties the browser sets on `tag` in a parent of `parentTag`, found with `probe` (which lays the
 * tag in such a parent styled with `css` and returns the two computed styles), and kept per pair.
 */
export function makeTagRules(probe: (parentTag: string, tag: string, css: string) => ProbeResult): (parentTag: string, tag: string) => ReadonlySet<string> {
  const cache = new Map<string, Set<string>>();
  return (parentTag, tag) => {
    const key = `${parentTag} ${tag}`;
    let set = cache.get(key);
    if (!set) {
      set = setByTag([probe(parentTag, tag, probeCss(0)), probe(parentTag, tag, probeCss(1))]);
      cache.set(key, set);
    }
    return set;
  };
}
