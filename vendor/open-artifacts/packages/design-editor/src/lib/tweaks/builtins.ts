/**
 * Element tweaks the canvas offers without asking anyone: three for each kind
 * of element. They are ordinary tweaks, read through the same checks as the
 * agent's.
 */

import { uiText } from '../../i18n/locale.ts';
import { readRecipe } from './check.ts';
import { sameRecipe, type Recipe } from './recipe.ts';

/** What kind of element a tweak is for. */
export type TweakSubject = 'picture' | 'text' | 'chart' | 'group' | 'surface';

type Raw = Record<string, unknown>;
const slider = (id: string, label: string, min: number, max: number, unit: string, value: number): Raw => ({ id, label, type: 'slider', min, max, step: 1, unit, default: value });
const color = (id: string, label: string, value: string): Raw => ({ id, label, type: 'color', default: value });
const choice = (id: string, label: string, options: string[]): Raw => ({ id, label, type: 'choice', options, default: options[0] });
const toggle = (id: string, label: string, value: boolean): Raw => ({ id, label, type: 'toggle', default: value });
const point = (id: string, label: string, x: number, y: number): Raw => ({ id, label, type: 'point', default: [x, y] });
const level = (id: string, label: string, value: number): Raw => ({ id, label, type: 'level', default: value });
const words = (id: string, label: string, value: string): Raw => ({ id, label, type: 'text', default: value });
const shuffle = (id: string, label: string, value: number): Raw => ({ id, label, type: 'shuffle', default: value });
const presets = (...list: [string, Raw][]): Raw[] => list.map(([name, values]) => ({ name, values }));

/** Three color presets that share their names across tweaks. */
const temperatures = (from: string, to: string): Raw[] =>
  presets(['Warm', { [from]: '#f3d9c8', [to]: '#c2410c' }], ['Cool', { [from]: '#dbeafe', [to]: '#1e3a8a' }], ['Mono', { [from]: '#e8e6dc', [to]: '#141413' }]);

/** A hard shadow stacked `steps` deep along `dx`, `dy`. */
const stackedShadow = (steps: number): string =>
  Array.from({ length: steps }, (_, k) => `{dx*${k + 1}}px {dy*${k + 1}}px 0 {ink}`).join(', ');

const PICTURE: Raw[] = [
  {
    name: 'Spotlight',
    why: 'Darkens and blurs everything but one spot.',
    controls: [point('at', 'Light', 0.5, 0.4), slider('size', 'Size', 15, 80, '%', 38), slider('dark', 'Darkness', 0, 90, '%', 62), slider('blur', 'Blur', 0, 12, 'px', 4)],
    presets: presets(['Soft', { size: 52, dark: 40, blur: 2 }], ['Drama', { size: 32, dark: 80, blur: 3 }], ['Focus', { size: 40, dark: 25, blur: 9 }]),
    layers: [
      {
        style: {
          'mask-image': 'radial-gradient(circle {size/100*max(W,H)}px at {at_x*100}% {at_y*100}%, transparent 55%, #000 125%)',
          'background-color': '{alpha(#0b0604,dark/100)}',
          'backdrop-filter': 'blur({blur}px)',
        },
      },
    ],
  },
  {
    name: 'Duotone',
    why: 'Recolors the picture in two colors.',
    controls: [color('dark', 'Shadows', '#3b1a5c'), color('light', 'Highlights', '#ffc9a3'), slider('power', 'Strength', 0, 100, '%', 100), slider('pop', 'Contrast', 80, 180, '%', 120)],
    presets: presets(['Dusk', { dark: '#3b1a5c', light: '#ffc9a3' }], ['Roast', { dark: '#5a1a12', light: '#fbf0d4' }], ['Mint', { dark: '#0b3d3a', light: '#c8f7dc' }]),
    self: { filter: 'grayscale({power/100}) contrast({pop/100})' },
    layers: [
      { style: { opacity: '{power/100}', 'mix-blend-mode': 'multiply', 'background-color': '{light}' } },
      { style: { opacity: '{power/100}', 'mix-blend-mode': 'lighten', 'background-color': '{dark}' } },
    ],
  },
  {
    name: 'Shape',
    why: 'Frames the picture in a shape.',
    controls: [choice('shape', 'Shape', ['Arch', 'Circle', 'Blob', 'Leaf']), point('at', 'Center', 0.5, 0.5), slider('inset', 'Inset', 0, 25, '%', 0)],
    presets: presets(['Arch', { shape: 'Arch' }], ['Round', { shape: 'Circle' }], ['Pebble', { shape: 'Blob', inset: 4 }]),
    vars: {
      cx: 'at_x * 100',
      cy: 'at_y * 100',
      fromLeft: 'clamp(inset * (2 * at_x), 0, 50)',
      fromTop: 'clamp(inset * (2 * at_y), 0, 50)',
      fromRight: '2 * inset - fromLeft',
      fromBottom: '2 * inset - fromTop',
      corners: "shape == 'Arch' ? '50% 50% 0 0 / 55% 55% 0 0' : shape == 'Blob' ? '62% 38% 46% 54% / 52% 60% 40% 48%' : '60% 0 60% 0'",
      ring: "'circle(' + (48 - inset) + '% at ' + cx + '% ' + cy + '%)'",
      frame: "'inset(' + fromTop + '% ' + fromRight + '% ' + fromBottom + '% ' + fromLeft + '% round ' + corners + ')'",
    },
    self: {
      'object-fit': 'cover',
      'object-position': '{cx}% {cy}%',
      'clip-path': "{shape == 'Circle' ? ring : frame}",
    },
  },
];

const TEXT: Raw[] = [
  {
    name: 'Extrude',
    why: 'Gives the letters a printed depth.',
    controls: [point('to', 'Direction', 0.75, 0.8), slider('depth', 'Depth', 1, 20, 'px', 8), color('ink', 'Color', '#d97757')],
    presets: presets(['Thin', { depth: 3 }], ['Poster', { depth: 8 }], ['Deep', { depth: 18 }]),
    vars: { dx: 'clamp((to_x-0.5)*4,-1,1)*depth/10', dy: 'clamp((to_y-0.5)*4,-1,1)*depth/10' },
    self: { 'text-shadow': stackedShadow(10) },
  },
  {
    name: 'Wave',
    why: 'Lets the letters ride a wave.',
    controls: [slider('high', 'Height', 0, 40, '%', 12), slider('long', 'Length', 3, 20, '', 8), slider('tilt', 'Tilt', 0, 20, '°', 7), slider('shift', 'Shift', 0, 100, '%', 0)],
    presets: presets(['Ripple', { high: 6, long: 5, tilt: 4 }], ['Swell', { high: 12, long: 8, tilt: 7 }], ['Surf', { high: 24, long: 12, tilt: 14 }]),
    vars: { a: '(i/long+shift/100)*2*PI' },
    letter: { rotate: '{cos(a)*tilt}deg', translate: '0 {sin(a)*high/100}em' },
  },
  {
    name: 'Marker',
    why: 'Draws a highlighter stroke under the words.',
    controls: [color('ink', 'Color', '#ffd84d'), slider('thick', 'Thickness', 5, 90, '%', 36), slider('up', 'Height', 0, 70, '%', 22), choice('line', 'Line', ['Solid', 'Wavy', 'Double'])],
    presets: presets(['Low', { thick: 18, up: 4 }], ['Half', { thick: 36, up: 22 }], ['Full', { thick: 85, up: 68 }]),
    vars: { solid: "line=='Solid'" },
    self: {
      'text-decoration-line': 'underline',
      'text-decoration-style': "{solid ? 'solid' : line=='Wavy' ? 'wavy' : 'double'}",
      'text-decoration-color': '{ink}',
      'text-decoration-thickness': '{solid ? thick/100 : thick/500}em',
      'text-underline-offset': '{solid ? -up/100 : up/400}em',
      'text-decoration-skip-ink': 'none',
    },
  },
];

const CHART: Raw[] = [
  {
    name: 'Target line',
    why: 'Shows which bars clear a line you drag.',
    controls: [level('goal', 'Target', 0.55), slider('fade', 'Fade', 0, 85, '%', 60), words('label', 'Label', 'Target'), color('ink', 'Color', '#141413')],
    presets: presets(['Low', { goal: 0.35 }], ['Middle', { goal: 0.55 }], ['High', { goal: 0.8 }]),
    vars: { gy: 'H*(1-goal)' },
    each: { opacity: "{v>=goal ? '' : 1-fade/100}" },
    layers: [
      {
        draw: [
          { tag: 'line', x1: '0', y1: '{gy}', x2: '{W}', y2: '{gy}', stroke: '{ink}', 'stroke-width': '2', 'stroke-dasharray': '6 5' },
          { tag: 'text', x: '{W}', y: '{gy-7}', fill: '{ink}', 'font-size': '14', 'font-weight': '600', 'text-anchor': 'end', text: '{label}' },
        ],
      },
    ],
  },
  {
    name: 'Call out',
    why: 'Points at one bar and quiets the rest.',
    controls: [slider('pick', 'Rank', 1, 12, '', 1), words('label', 'Note', 'Peak'), slider('fade', 'Fade', 0, 85, '%', 55), color('ink', 'Color', '#141413')],
    presets: presets(['Top', { pick: 1 }], ['Second', { pick: 2 }], ['Quiet', { pick: 12, label: 'Lowest' }]),
    vars: { on: 'rank==min(pick,kids)-1', cx: 'x(i)+w(i)/2' },
    each: { opacity: "{on ? '' : 1-fade/100}" },
    layers: [
      {
        draw: [
          {
            tag: 'g',
            repeat: 'kids',
            when: 'on',
            kids: [
              { tag: 'line', x1: '{cx}', y1: '{y(i)-4}', x2: '{cx}', y2: '{y(i)-16}', stroke: '{ink}', 'stroke-width': '2' },
              { tag: 'text', x: '{cx}', y: '{y(i)-22}', fill: '{ink}', 'font-size': '14', 'font-weight': '600', 'text-anchor': 'middle', text: '{label}' },
            ],
          },
        ],
      },
    ],
  },
  {
    name: 'Heat',
    why: 'Colors each bar by its size.',
    controls: [color('low', 'Low', '#f3d9c8'), color('high', 'High', '#c2410c'), slider('round', 'Corners', 0, 24, 'px', 8), toggle('trend', 'Trend line', true)],
    presets: temperatures('low', 'high'),
    vars: { lift: '8' },
    each: { 'background-color': '{mix(low, high, top > 0 ? v / top : 0)}', 'border-radius': '{round}px {round}px 0px 0px' },
    layers: [
      {
        draw: [
          {
            tag: 'line',
            when: 'trend',
            repeat: 'kids - 1',
            x1: '{x(i) + w(i) / 2}',
            x2: '{x(i + 1) + w(i + 1) / 2}',
            y1: '{y(i) - lift}',
            y2: '{y(i + 1) - lift}',
            stroke: '{high}',
            'stroke-linecap': 'round',
            'stroke-width': '2',
          },
        ],
      },
    ],
  },
];

const GROUP: Raw[] = [
  {
    name: 'Feature one',
    why: 'Makes one item stand out from the rest.',
    controls: [slider('pick', 'Item', 1, 12, '', 2), slider('lift', 'Lift', 0, 24, 'px', 10), slider('dim', 'Dim others', 0, 70, '%', 25), color('ink', 'Outline', '#d97757')],
    presets: presets(['Gentle', { lift: 4, dim: 0 }], ['Clear', { lift: 10, dim: 25 }], ['Bold', { lift: 20, dim: 55 }]),
    vars: { on: 'i==min(pick,n)-1' },
    each: {
      opacity: "{on ? '' : 1-dim/100}",
      translate: "{on ? '0 '+(-lift)+'px' : ''}",
      scale: "{on ? 1+lift/400 : ''}",
      'box-shadow': "{on ? '0 0 0 2px '+ink+', 0 '+lift+'px '+lift*2.5+'px rgba(0,0,0,0.2)' : ''}",
    },
  },
  {
    name: 'Scatter',
    why: 'Tilts the items like notes on a table.',
    controls: [slider('tilt', 'Tilt', 0, 14, '°', 4), slider('shift', 'Shift', 0, 30, 'px', 8), toggle('shade', 'Shadow', true), shuffle('seed', 'Arrange', 3)],
    presets: presets(['Neat', { tilt: 1, shift: 2 }], ['Casual', { tilt: 4, shift: 8 }], ['Messy', { tilt: 11, shift: 22 }]),
    vars: { jx: '(rand(i+20,seed)-0.5)*2*shift', jy: '(rand(i+40,seed)-0.5)*2*shift' },
    each: { translate: '{jx}px {jy}px', rotate: '{(rand(i,seed)-0.5)*2*tilt}deg', 'box-shadow': "{shade ? '0 6px 16px rgba(0,0,0,0.16)' : ''}" },
  },
  {
    name: 'Color ramp',
    why: 'Steps the items from one color to another.',
    controls: [color('from', 'First', '#f3d9c8'), color('to', 'Last', '#c2410c'), slider('round', 'Corners', 0, 32, 'px', 10), toggle('flip', 'Reverse', false)],
    presets: temperatures('from', 'to'),
    vars: { c: 'mix(from,to,flip ? 1-t : t)' },
    each: { color: '{readable(c)}', 'background-color': '{c}', 'border-radius': '{round}px' },
  },
];

const SURFACE: Raw[] = [
  {
    name: 'Glow',
    why: 'Adds a pool of light behind the content.',
    controls: [point('at', 'Light', 0.8, 0.15), color('ink', 'Color', '#f5a524'), slider('size', 'Size', 20, 120, '%', 70), slider('power', 'Strength', 5, 100, '%', 45)],
    presets: presets(['Dawn', { ink: '#f59e8b', at: [0.15, 0.9] }], ['Noon', { ink: '#f5a524', at: [0.8, 0.15] }], ['Dusk', { ink: '#6a3de8', at: [0.5, 1] }]),
    self: { 'background-image': 'radial-gradient(circle at {at_x*100}% {at_y*100}%, {alpha(ink,power/100)}, {alpha(ink,0)} {size}%)' },
  },
  {
    name: 'Pattern',
    why: 'Adds a quiet texture to the background.',
    controls: [choice('kind', 'Pattern', ['Dots', 'Grid', 'Stripes']), slider('size', 'Size', 8, 64, 'px', 22), slider('power', 'Strength', 5, 60, '%', 18), color('ink', 'Color', '#141413')],
    presets: presets(['Fine', { size: 12, power: 14 }], ['Notebook', { kind: 'Grid', size: 28 }], ['Awning', { kind: 'Stripes', size: 40, power: 10 }]),
    vars: {
      c: 'alpha(ink,power/100)',
      dots: "'radial-gradient('+c+' 12%, transparent 14%)'",
      grid: "'linear-gradient('+c+' 1px, transparent 1px), linear-gradient(90deg, '+c+' 1px, transparent 1px)'",
      bars: "'linear-gradient(90deg, '+c+' 50%, transparent 50%)'",
    },
    self: { 'background-size': '{size}px {size}px', 'background-image': "{kind=='Dots' ? dots : kind=='Grid' ? grid : bars}" },
  },
  {
    name: 'Lift',
    why: 'Casts a shadow away from a light you move.',
    controls: [point('at', 'Light', 0.3, 0.1), slider('height', 'Height', 2, 48, 'px', 18), slider('power', 'Strength', 5, 60, '%', 22), toggle('hard', 'Hard edge', false)],
    presets: presets(['Soft', { height: 28, power: 16, hard: false }], ['Card', { height: 12, power: 24, hard: false }], ['Block', { height: 14, power: 60, hard: true }]),
    self: { 'box-shadow': '{(0.5-at_x)*height*2}px {(0.5-at_y)*height*2}px {hard ? 0 : height*2}px {alpha(#000000,power/100)}' },
  },
];

const RAW: Record<TweakSubject, Raw[]> = { picture: PICTURE, text: TEXT, chart: CHART, group: GROUP, surface: SURFACE };

let read: Record<TweakSubject, Recipe[]> | null = null;

/** The canvas's own tweaks for a kind of element. */
export function builtinTweaks(subject: TweakSubject): Recipe[] {
  read ??= Object.fromEntries(Object.entries(RAW).map(([key, list]) => [key, list.map(readRecipe).filter((recipe): recipe is Recipe => recipe !== null)])) as Record<TweakSubject, Recipe[]>;
  return read[subject];
}

/** The raw built-in tweaks, for tests that check each one reads. */
export const BUILTIN_SOURCES: Readonly<Record<TweakSubject, readonly Raw[]>> = RAW;

/** Display strings are separate from names in the file, including every choice used in a formula. */
export function tweakLabels(recipe: Recipe): (label: string) => string {
  const builtin = (Object.keys(RAW) as TweakSubject[]).some(kind =>
    builtinTweaks(kind).some(item => item.name === recipe.name && sameRecipe(item, recipe)));
  if (!builtin) return label => label;
  return label => label === 'Light' ? uiText('Light source') : uiText(label);
}

export const tweakTitle = (recipe: Recipe) => tweakLabels(recipe)(recipe.name);
