/**
 * Style conversion for the renderer: the model's normalized declarations
 * (`StyleMap`) become React style objects, and one stylesheet carries the
 * subset's defaults (tag sizes, flex columns, table rules).
 *
 * Text fitting: every font size (and px line height) is written as
 * `calc(Npx * var(--open-artifacts-fit, 1))`, so a squeezed box shrinks all the text it
 * holds by setting one custom property on itself (see fit.ts).
 */

import type { CSSProperties } from 'react';
import { DEFAULT_FONT_STACK, SLIDE_HEIGHT, SLIDE_WIDTH, type ItemMargin, type NodeTiming, type StyleMap } from '@openartifactsai/slides-core';

/** Section declarations that lay out its flow children (they go on the flow root). */
export const SECTION_LAYOUT = new Set<string>([
  'display',
  'flex-direction',
  'flex-wrap',
  'gap',
  'align-items',
  'justify-content',
  'justify-items',
  'grid-template-columns',
  'grid-template-rows',
  'padding',
]);

/** `-webkit-text-fill-color` → `WebkitTextFillColor`, `font-size` → `fontSize`. */
function camel(property: string): string {
  const name = property.startsWith('-webkit-') ? `Webkit-${property.slice(8)}` : property;
  return name.replace(/-([a-z])/g, (_, c: string) => c.toUpperCase());
}

/** Scales a px length by the fit factor. */
export function fitted(value: string): string {
  return /^-?[\d.]+px$/.test(value) ? `calc(${value} * var(--open-artifacts-fit, 1))` : value;
}

/** Options of {@link toReactStyle}. */
export interface StyleOptions {
  /** Drop these properties (e.g. section layout or pinned offsets handled elsewhere). */
  omit?: ReadonlySet<string>;
  /** Keep only these properties. */
  only?: ReadonlySet<string>;
  /** Resolves `url(…)` references inside backgrounds. */
  resolveUrl?: (url: string) => string;
}

/** A list's style with the margin of its items, which the slide stylesheet gives every `<li>` under it. */
export function withItemMargin(style: CSSProperties, margin: ItemMargin | undefined): CSSProperties {
  if (!margin) return style;
  return { ...style, '--open-artifacts-item-top': `${margin.top}px`, '--open-artifacts-item-bottom': `${margin.bottom}px` } as CSSProperties;
}

/** Converts a style map into a React style object. */
export function toReactStyle(style: StyleMap, options: StyleOptions = {}): CSSProperties {
  const out: Record<string, string> = {};
  for (const [property, raw] of Object.entries(style) as [string, string][]) {
    if (options.omit?.has(property)) continue;
    if (options.only && !options.only.has(property)) continue;
    let value = raw;
    if (property === 'font-size') value = fitted(value);
    else if (property === 'line-height' && value.endsWith('px')) value = fitted(value);
    else if ((property === 'background' || property === 'background-image') && options.resolveUrl && value.includes('url(')) {
      value = value.replace(/url\((['"]?)([^'")]+)\1\)/g, (_, q: string, url: string) => `url(${q}${options.resolveUrl!(url)}${q})`);
    }
    out[property.startsWith('--') ? property : camel(property)] = value;
  }
  return out as CSSProperties;
}

/** Root class of a rendered slide. */
export const SLIDE_CLASS = 'open-artifacts-slide';

/** Build effects: the transform an element enters from / leaves to. */
export const BUILD_FROM: Record<string, string> = {
  fade: 'none',
  rise: 'translateY(48px)',
  drop: 'translateY(-48px)',
  left: 'translateX(-96px)',
  right: 'translateX(96px)',
  scale: 'scale(0.85)',
  pop: 'scale(0.6)',
  move: 'translate(var(--oa-move-x,0px),var(--oa-move-y,0px))',
  scroll: 'translateY(100%)',
};

/** The transform a build effect starts from (entering) or ends at (leaving). */
export function buildTransform(effect: string | undefined): string {
  return (effect && BUILD_FROM[effect]) || 'none';
}

/** Duration of one build step in ms. */
export const BUILD_MS = 450;

export function buildVariables(timing: NodeTiming): Record<string, string> {
  return {
    '--oa-build-length': `${timing.duration ?? 500}ms`,
    '--oa-build-delay': `${timing.delay ?? 0}ms`,
    '--oa-build-easing': timing.easing ?? 'ease-out',
    '--oa-move-x': `${timing.x ?? 0}px`,
    '--oa-move-y': `${timing.y ?? 0}px`,
  };
}

const buildRules = Object.entries(BUILD_FROM)
  .map(
    ([effect, from]) =>
      `@keyframes open-artifacts-in-${effect}{from{opacity:0;translate:none;transform:${from}}}` +
      `@keyframes open-artifacts-out-${effect}{to{opacity:0;transform:${from}}}` +
      `.${SLIDE_CLASS} .open-artifacts-build-in.open-artifacts-fx-${effect}{animation:open-artifacts-in-${effect} var(--oa-build-length,${BUILD_MS}ms) var(--oa-build-easing,cubic-bezier(.2,.7,.2,1)) var(--oa-build-delay,0ms) both}` +
      `.${SLIDE_CLASS} .open-artifacts-build-out.open-artifacts-fx-${effect}{animation:open-artifacts-out-${effect} var(--oa-build-length,${BUILD_MS}ms) var(--oa-build-easing,ease-in) var(--oa-build-delay,0ms) both}`,
  )
  .join('\n');

/**
 * The subset's defaults, scoped to rendered slides, at the deck's current
 * slide size (`SLIDE_WIDTH` × `SLIDE_HEIGHT` follow deck.json `size`).
 */
export function slideStylesheet(): string {
  if (cachedSheet?.width !== SLIDE_WIDTH || cachedSheet?.height !== SLIDE_HEIGHT) {
    cachedSheet = {
      width: SLIDE_WIDTH,
      height: SLIDE_HEIGHT,
      css: SLIDE_STYLESHEET_BASE.replace('width:1920px;height:1080px', `width:${SLIDE_WIDTH}px;height:${SLIDE_HEIGHT}px`),
    };
  }
  return cachedSheet.css;
}
let cachedSheet: { width: number; height: number; css: string } | undefined;

const EXTRA_COUNTERS = `
@counter-style decimal-paren{system:extends decimal;suffix:") "}
@counter-style lower-alpha-paren{system:extends lower-alpha;suffix:") "}
@counter-style lower-alpha-parens{system:extends lower-alpha;prefix:"(";suffix:") "}
@counter-style upper-alpha-paren{system:extends upper-alpha;suffix:") "}
@counter-style upper-alpha-parens{system:extends upper-alpha;prefix:"(";suffix:") "}
@counter-style lower-roman-paren{system:extends lower-roman;suffix:") "}
@counter-style lower-roman-parens{system:extends lower-roman;prefix:"(";suffix:") "}
@counter-style upper-roman-paren{system:extends upper-roman;suffix:") "}
@counter-style upper-roman-parens{system:extends upper-roman;prefix:"(";suffix:") "}
@counter-style circled-decimal{system:fixed;symbols:"\\2460" "\\2461" "\\2462" "\\2463" "\\2464" "\\2465" "\\2466" "\\2467" "\\2468" "\\2469" "\\246A" "\\246B" "\\246C" "\\246D" "\\246E" "\\246F" "\\2470" "\\2471" "\\2472" "\\2473";suffix:" "}
`;

/** The stylesheet at 16:9 (see {@link slideStylesheet}). */
const SLIDE_STYLESHEET_BASE = `
${EXTRA_COUNTERS}
.${SLIDE_CLASS}{position:relative;width:1920px;height:1080px;overflow:hidden;box-sizing:border-box;
  font-family:${DEFAULT_FONT_STACK};font-size:calc(32px * var(--open-artifacts-fit, 1));line-height:1.2;font-weight:400;color:#000;background:#fff;
  -webkit-font-smoothing:antialiased;text-rendering:optimizeLegibility;contain:layout paint;isolation:isolate;text-align:left;flex:none}
.${SLIDE_CLASS} *,.${SLIDE_CLASS} *::before,.${SLIDE_CLASS} *::after{box-sizing:border-box}
.${SLIDE_CLASS} .open-artifacts-flow{position:absolute;inset:0;display:flex;flex-direction:column;min-width:0;min-height:0}
.${SLIDE_CLASS} h1,.${SLIDE_CLASS} h2,.${SLIDE_CLASS} h3,.${SLIDE_CLASS} p,.${SLIDE_CLASS} ul,.${SLIDE_CLASS} ol{margin:0;min-width:0;min-height:0;overflow-wrap:break-word}
.${SLIDE_CLASS} h1{font-size:calc(96px * var(--open-artifacts-fit, 1));font-weight:600;line-height:1.1}
.${SLIDE_CLASS} h2{font-size:calc(64px * var(--open-artifacts-fit, 1));font-weight:600;line-height:1.2}
.${SLIDE_CLASS} h3{font-size:calc(44px * var(--open-artifacts-fit, 1));font-weight:600;line-height:1.2}
.${SLIDE_CLASS} ul,.${SLIDE_CLASS} ol{--open-artifacts-marker:currentColor;padding-inline-start:1.25em}
.${SLIDE_CLASS} ul{list-style-type:disc}
.${SLIDE_CLASS} ol{list-style-type:decimal}
.${SLIDE_CLASS} ul ul{list-style-type:circle}
.${SLIDE_CLASS} ul ul ul{list-style-type:square}
.${SLIDE_CLASS} ol ol{list-style-type:lower-alpha}
.${SLIDE_CLASS} ol ol ol{list-style-type:lower-roman}
.${SLIDE_CLASS} li{margin-top:var(--open-artifacts-item-top, 0);margin-bottom:var(--open-artifacts-item-bottom, 0)}
.${SLIDE_CLASS} li[data-level]{margin-inline-start:calc(var(--open-artifacts-level) * 1.25em)}
.${SLIDE_CLASS} li::marker{color:var(--open-artifacts-marker,currentColor)}
.${SLIDE_CLASS} a{color:inherit;text-decoration:underline}
.${SLIDE_CLASS} .open-artifacts-box,.${SLIDE_CLASS} .open-artifacts-textbox,.${SLIDE_CLASS} .open-artifacts-tablebox{display:flex;flex-direction:column;min-width:0;min-height:0}
.${SLIDE_CLASS} .open-artifacts-textbox>*{flex:none}
.${SLIDE_CLASS} .open-artifacts-textbox ul,.${SLIDE_CLASS} .open-artifacts-textbox ol{padding-left:var(--open-artifacts-indent, 1.25em)}
.${SLIDE_CLASS} .open-artifacts-table{border-collapse:collapse;table-layout:fixed;width:100%;font:inherit;color:inherit}
.${SLIDE_CLASS} .open-artifacts-table th,.${SLIDE_CLASS} .open-artifacts-table td{border:1px solid color-mix(in srgb, currentColor 25%, transparent);padding:0.35em 0.6em;vertical-align:top;text-align:left;overflow-wrap:break-word}
.${SLIDE_CLASS} .open-artifacts-table th{font-weight:600}
.${SLIDE_CLASS} .open-artifacts-img{position:relative;overflow:hidden;display:block;flex:none}
.${SLIDE_CLASS} .open-artifacts-img>img,.${SLIDE_CLASS} .open-artifacts-img>video{display:block;max-width:none}
.${SLIDE_CLASS} .open-artifacts-media-empty{position:absolute;inset:0;display:flex;align-items:center;justify-content:center;background:repeating-conic-gradient(#0001 0 25%,transparent 0 50%) 0 0 / 32px 32px;color:#00000059}
.${SLIDE_CLASS} .open-artifacts-clip-play{position:absolute;inset:0;display:flex;align-items:center;justify-content:center;container-type:size;pointer-events:none}
.${SLIDE_CLASS} .open-artifacts-clip-button{display:flex;align-items:center;justify-content:center;width:clamp(24px,22cqmin,160px);aspect-ratio:1;padding:0;border:0;border-radius:999px;background:rgb(58 58 58/.62);-webkit-backdrop-filter:blur(12px);backdrop-filter:blur(12px);box-shadow:0 1px 6px rgb(0 0 0/.25);color:#fff}
.${SLIDE_CLASS} [data-open-artifacts-clip-sign=small] .open-artifacts-clip-button{width:46cqmin;max-width:none}
.${SLIDE_CLASS} .open-artifacts-clip-button>svg{width:44%;height:44%;margin-left:6%}
.${SLIDE_CLASS} button.open-artifacts-clip-button{pointer-events:auto;cursor:pointer;transition:background-color .12s}
.${SLIDE_CLASS} button.open-artifacts-clip-button:hover{background:rgb(40 40 40/.75)}
.${SLIDE_CLASS} button.open-artifacts-clip-button:focus-visible{outline:3px solid rgb(255 255 255/.8);outline-offset:3px}
.${SLIDE_CLASS} .open-artifacts-clip-controls{position:absolute;inset:0;container-type:size;cursor:pointer}
.${SLIDE_CLASS} .open-artifacts-clip-bar{position:absolute;left:4cqmin;bottom:4cqmin;display:flex;align-items:center;gap:1cqmin;height:clamp(28px,11cqmin,80px);padding:0 1.5cqmin;border-radius:999px;background:rgb(58 58 58/.62);-webkit-backdrop-filter:blur(12px);backdrop-filter:blur(12px);box-shadow:0 1px 6px rgb(0 0 0/.25);color:#fff;opacity:0;transition:opacity .2s;pointer-events:none}
.${SLIDE_CLASS} .open-artifacts-clip-controls[data-awake] .open-artifacts-clip-bar,.${SLIDE_CLASS} .open-artifacts-clip-bar:focus-within{opacity:1;pointer-events:auto}
.${SLIDE_CLASS} .open-artifacts-clip-bar>button{display:flex;align-items:center;justify-content:center;height:100%;aspect-ratio:1;padding:0;border:0;border-radius:999px;background:transparent;color:inherit;cursor:pointer}
.${SLIDE_CLASS} .open-artifacts-clip-bar>button:hover{background:rgb(255 255 255/.14)}
.${SLIDE_CLASS} .open-artifacts-clip-bar>button:focus-visible{outline:2px solid rgb(255 255 255/.8);outline-offset:-2px}
.${SLIDE_CLASS} .open-artifacts-clip-bar svg{width:46%;height:46%}
.${SLIDE_CLASS} .open-artifacts-contents{display:contents}
.${SLIDE_CLASS} svg[data-open-artifacts-kind="svg"]{display:block;flex:none}
.${SLIDE_CLASS} .open-artifacts-icon{flex:none;display:block}
.${SLIDE_CLASS} .open-artifacts-icon>svg{display:block;width:100%;height:100%}
.${SLIDE_CLASS} .open-artifacts-shape{flex:none;display:block}
.${SLIDE_CLASS} .open-artifacts-connector{flex:none}
.${SLIDE_CLASS} .open-artifacts-chart{flex:none;display:block;overflow:visible}
.${SLIDE_CLASS} .open-artifacts-chart>svg{display:block;width:100%;height:100%}
.${SLIDE_CLASS} math{font-family:Cambria Math,STIX Two Math,Latin Modern Math,serif}
.${SLIDE_CLASS} .open-artifacts-embed{border:0;background:transparent;display:block}
.${SLIDE_CLASS} .open-artifacts-embed-still{background:repeating-linear-gradient(45deg,#0000000a 0 16px,#00000005 16px 32px)}
.${SLIDE_CLASS} .open-artifacts-rule{flex:none;align-self:stretch;height:0;margin:0;border:0;border-top:2px solid currentColor}
.${SLIDE_CLASS} [data-open-artifacts-clip]{overflow:hidden}
.${SLIDE_CLASS} .open-artifacts-build-hidden{visibility:hidden}
${buildRules}
@media (prefers-reduced-motion: reduce){.${SLIDE_CLASS} .open-artifacts-build-in,.${SLIDE_CLASS} .open-artifacts-build-out{animation-duration:1ms!important;animation-delay:0ms!important}}
`;

/** Installs the slide stylesheet into a document, or brings it to the current slide size. */
export function installSlideStyles(doc: Document = document): void {
  const css = slideStylesheet();
  const existing = doc.getElementById('open-artifacts-slide-styles');
  if (existing) {
    if (existing.textContent !== css) existing.textContent = css;
    return;
  }
  const el = doc.createElement('style');
  el.id = 'open-artifacts-slide-styles';
  el.textContent = css;
  doc.head.appendChild(el);
}
