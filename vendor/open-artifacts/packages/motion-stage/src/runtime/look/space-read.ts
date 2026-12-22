import { areaOf, insideFrame, type Box } from './boxes.ts';
import { sampleCanvas } from './canvas-sample.ts';
import type { SpaceFrame, SpaceHurt, SpaceLine, SpaceScreen } from './space.ts';

/** Marked by the motifs: their screens, words, the carried object, a join's layer and its phase, the moving ground. */
const SCREEN = '[data-motif-screen], [data-screen]';
const PICTURE_TAGS = new Set(['img', 'svg', 'canvas', 'video']);
const MOST_ELEMENTS = 4000;
/** Display words: letters this share of the frame's shorter side tall, or more. */
const DISPLAY = 0.06;

const keys = new WeakMap<Element, number>();
let nextKey = 1;
const keyOf = (element: Element): number => {
  let key = keys.get(element);
  if (key === undefined) keys.set(element, (key = nextKey++));
  return key;
};

const boxOf = (rect: DOMRect): Box => ({ x: rect.left, y: rect.top, w: rect.width, h: rect.height });
const tidy = (text: string): string => text.replace(/\s+/g, ' ').trim();

function rgbOf(color: string): [number, number, number, number] | null {
  const m = /rgba?\(([\d.]+)[, ]+([\d.]+)[, ]+([\d.]+)(?:[, /]+([\d.]+))?/.exec(color);
  if (!m) return null;
  return [Number(m[1]), Number(m[2]), Number(m[3]), m[4] === undefined ? 1 : Number(m[4])];
}
/** Two colors a viewer hardly tells apart. */
const alike = (a: readonly number[], b: readonly number[]): boolean => Math.abs((a[0] ?? 0) - (b[0] ?? 0)) + Math.abs((a[1] ?? 0) - (b[1] ?? 0)) + Math.abs((a[2] ?? 0) - (b[2] ?? 0)) < 60;

/** How strongly an element shows: the opacities up to the stage multiplied, 0 where one is hidden. */
function showing(stage: Element): (element: Element) => number {
  const known = new Map<Element, number>();
  const of = (element: Element): number => {
    if (element === stage || !element.parentElement) return 1;
    const kept = known.get(element);
    if (kept !== undefined) return kept;
    const css = getComputedStyle(element);
    const own = css.display === 'none' || css.visibility === 'hidden' ? 0 : parseFloat(css.opacity) || 0;
    const v = own === 0 ? 0 : own * of(element.parentElement);
    known.set(element, v);
    return v;
  };
  return of;
}

/** What a picture is, said to the agent. */
function nameOf(element: Element): string {
  if (element.closest(SCREEN)) return 'their screen';
  if (element instanceof HTMLImageElement) return /\.(jpe?g|webp|avif)(?:[?#]|$)/i.test(element.currentSrc || element.src) || element.hasAttribute('data-motif-picture') ? 'a photo' : 'a picture';
  if (element instanceof SVGElement) return 'a drawing';
  if (element instanceof HTMLVideoElement) return 'a video';
  return 'a card';
}

interface Painted {
  element: Element;
  box: Box;
}

/** Reads how the frame on `stage` is used: see {@link SpaceFrame}. `fx`: the effects canvas holds a picture. */
export function readSpace(stage: HTMLElement, fx: boolean): SpaceFrame {
  const F = boxOf(stage.getBoundingClientRect());
  const frameArea = Math.max(1, areaOf(F));
  const wide = F.w >= F.h;
  const cols = wide ? 16 : 9;
  const rows = Math.max(1, Math.round(F.h / (F.w / cols)));
  const cellW = F.w / cols;
  const cellH = F.h / rows;
  const shows = showing(stage);
  const ground = rgbOf(getComputedStyle(stage).backgroundColor) ?? [255, 255, 255, 1];
  const joinLayers = [...stage.querySelectorAll('[data-motif-join]')];
  const joining: SpaceFrame['joining'] = joinLayers.some((j) => j.getAttribute('data-motif-join') === 'out' && shows(j) > 0.05) ? 'out' : joinLayers.some((j) => j.getAttribute('data-motif-join') === 'in' && shows(j) > 0.05) ? 'in' : '';

  // The things the frame shows: pictures, and boxes filled with a color of their own; never its ground.
  const things: Painted[] = [];
  const drawn = new Map<number, string>();
  const elements = [...stage.querySelectorAll('*')].slice(0, MOST_ELEMENTS);
  for (const element of elements) {
    if (element instanceof SVGElement && element.ownerSVGElement !== null) continue;
    if (element.closest('[data-motif-ground]') || element.closest('[data-motif-join="done"]')) continue;
    if (shows(element) < 0.05) continue;
    const box = insideFrame(boxOf(element.getBoundingClientRect()), F);
    if (box === null || box.w < 2 || box.h < 2) continue;
    const near = areaOf(box) >= 0.9 * frameArea;
    if (PICTURE_TAGS.has(element.localName)) {
      if (element.localName === 'canvas' && element.id === 'fx') continue;
      if (element instanceof HTMLCanvasElement && (near || element.hasAttribute('data-motif-cast'))) {
        const samples = sampleCanvas(element, F, cols, rows);
        if (samples) {
          let left = cols, right = -1, first = rows, last = -1;
          samples.forEach((value, i) => {
            if (!value) return;
            const x = i % cols, y = Math.floor(i / cols);
            left = Math.min(left, x);
            right = Math.max(right, x);
            first = Math.min(first, y);
            last = Math.max(last, y);
            drawn.set(i, (drawn.get(i) ?? '') + '/' + value);
          });
          if (right >= left) things.push({ element, box: {
            x: F.x + left * cellW, y: F.y + first * cellH,
            w: (right - left + 1) * cellW, h: (last - first + 1) * cellH,
          } });
          continue;
        }
        if (near) continue;
      }
      things.push({ element, box });
      continue;
    }
    const css = getComputedStyle(element);
    const fill = rgbOf(css.backgroundColor);
    if ((fill !== null && fill[3] > 0.5 && !alike(fill, ground) && !near) || css.backgroundImage.includes('url(')) things.push({ element, box });
  }

  // The words, gathered by the element that sets them.
  const owners = new Map<Element, { text: string; boxes: Box[] }>();
  const walker = document.createTreeWalker(stage, NodeFilter.SHOW_TEXT);
  const range = document.createRange();
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    const parent = node.parentElement;
    if (!parent || !/\S/.test(node.textContent ?? '') || ['style', 'script'].includes(parent.localName.toLowerCase()) || shows(parent) < 0.05) continue;
    // Words drawn in no color are not seen: bars stand in for them.
    if ((rgbOf(getComputedStyle(parent).color)?.[3] ?? 1) < 0.05) continue;
    if (parent.closest('[data-motif-join="done"]')) continue;
    const owner = parent.closest('[data-motif-words]') ?? parent;
    range.selectNodeContents(node);
    const boxes = [...range.getClientRects()].map(boxOf).filter((b) => b.w > 1 && b.h > 1);
    if (boxes.length === 0) continue;
    const kept = owners.get(owner) ?? { text: '', boxes: [] };
    kept.text = tidy(kept.text + ' ' + (node.textContent ?? ''));
    kept.boxes.push(...boxes);
    owners.set(owner, kept);
  }
  const unionOf = (boxes: readonly Box[]): Box => {
    const x0 = Math.min(...boxes.map((b) => b.x));
    const y0 = Math.min(...boxes.map((b) => b.y));
    return { x: x0, y: y0, w: Math.max(...boxes.map((b) => b.x + b.w)) - x0, h: Math.max(...boxes.map((b) => b.y + b.h)) - y0 };
  };

  // Empty space: the cells with nothing in them or within a cell of them. Each box marks its own cells and the ring of
  // cells round them, so the cells left unmarked are the empty ones.
  const near = new Uint8Array(cols * rows);
  // The cells from `from` to `to` that are in the grid, one more each side; null when none is.
  const grown = (from: number, to: number, count: number): [number, number] | null => {
    const lo = Math.max(0, from);
    const hi = Math.min(count - 1, to);
    return lo > hi ? null : [Math.max(0, lo - 1), Math.min(count - 1, hi + 1)];
  };
  const markCells = (box: Box): void => {
    const across = grown(Math.floor((box.x - F.x) / cellW), Math.floor((box.x + box.w - F.x - 0.01) / cellW), cols);
    const down = grown(Math.floor((box.y - F.y) / cellH), Math.floor((box.y + box.h - F.y - 0.01) / cellH), rows);
    if (!across || !down) return;
    for (let r = down[0]; r <= down[1]; r++) near.fill(1, r * cols + across[0], r * cols + across[1] + 1);
  };
  for (const thing of things) markCells(thing.box);
  for (const words of owners.values()) for (const box of words.boxes) {
    const inside = insideFrame(box, F);
    if (inside) markCells(inside);
  }
  const empty = near.reduce((sum, v) => sum + (v === 0 ? 1 : 0), 0);

  // The main thing: the largest thing, or a group of things side by side under one parent.
  let main = 0;
  const byParent = new Map<Element, Box[]>();
  for (const thing of things) {
    if (thing.element.closest('[data-motif-carry]')) continue;
    main = Math.max(main, areaOf(thing.box) / frameArea);
    const parent = thing.element.parentElement?.parentElement ?? null;
    if (parent) byParent.set(parent, [...(byParent.get(parent) ?? []), thing.box]);
  }
  for (const boxes of byParent.values()) {
    if (boxes.length < 2) continue;
    const union = unionOf(boxes);
    const sum = boxes.reduce((n, b) => n + areaOf(b), 0);
    if (sum >= 0.35 * areaOf(union)) main = Math.max(main, areaOf(union) / frameArea);
  }

  // Their screens, and the edges that cut them.
  const screens: SpaceScreen[] = [];
  for (const screen of stage.querySelectorAll(SCREEN)) {
    if (shows(screen) < 0.05) continue;
    const whole = boxOf(screen.getBoundingClientRect());
    const area = areaOf(whole);
    if (area < 4) continue;
    let room = F;
    let boxed = false;
    for (let at = screen.parentElement; at && at !== stage; at = at.parentElement) {
      if (getComputedStyle(at).overflow === 'visible') continue;
      const clip = boxOf(at.getBoundingClientRect());
      if (areaOf(clip) < 0.95 * frameArea) {
        room = clip;
        boxed = true;
      }
      break;
    }
    const edges: string[] = [];
    const slack = 0.01;
    if (whole.y < room.y - slack * whole.h) edges.push('top');
    if (whole.x + whole.w > room.x + room.w + slack * whole.w) edges.push('right');
    if (whole.y + whole.h > room.y + room.h + slack * whole.h) edges.push('bottom');
    if (whole.x < room.x - slack * whole.w) edges.push('left');
    const seen = insideFrame(whole, room);
    screens.push({ name: 'their screen', cut: edges, boxed: boxed && edges.length > 0, off: seen ? 1 - areaOf(seen) / area : 1, cells: (seen ? areaOf(seen) : 0) / frameArea, tall: whole.h / F.h });
  }

  // Display lines: what lies under them, what covers them, and the frame's edge.
  const lines: SpaceLine[] = [];
  const hurt: SpaceHurt[] = [];
  const texts: SpaceFrame['texts'] = [];
  const isPicture = (element: Element): boolean => things.some((t) => t.element === element) || PICTURE_TAGS.has(element.localName);
  for (const [owner, words] of owners) {
    const onScreen = owner.closest(SCREEN) !== null;
    const role = owner.getAttribute('data-motif-words') ?? '';
    const label = role === 'label';
    // How tall its letters are as drawn, whatever scales them: a row's box is about 1.2 of them.
    const rowHeight = Math.max(...words.boxes.map((b) => b.h));
    const tall = rowHeight / 1.2 / Math.min(F.w, F.h);
    texts.push({ text: words.text, screen: onScreen, label, tall });
    const display = role !== '' || tall >= DISPLAY;
    if (!display || onScreen) continue;
    const box = unionOf(words.boxes);
    const key = keyOf(owner);
    const whole = shows(owner) >= 0.95 && box.x >= F.x - 1 && box.y >= F.y - 1 && box.x + box.w <= F.x + F.w + 1 && box.y + box.h <= F.y + F.h + 1;
    const line: SpaceLine = {
      key,
      text: words.text,
      whole,
      join: owner.closest('[data-motif-join]') !== null,
      carry: owner.closest('[data-motif-carry]') !== null,
      lift: role === 'piece',
      label,
      w: box.w / F.w,
      h: box.h / F.h,
      y: (box.y + box.h / 2 - F.y) / F.h,
      under: null,
    };
    if (!line.join && !line.lift && shows(owner) >= 0.5) {
      let under = 0;
      let covered = 0;
      let underWhat = '';
      let coverWhat = '';
      let points = 0;
      for (const part of words.boxes) {
        const letters = { x: part.x, y: part.y + part.h * 0.25, w: part.w, h: part.h * 0.5 };
        for (let i = 0; i < 5; i++)
          for (let j = 0; j < 3; j++) {
            const x = letters.x + ((i + 0.5) / 5) * letters.w;
            const y = letters.y + ((j + 0.5) / 3) * letters.h;
            if (x < F.x || y < F.y || x > F.x + F.w || y > F.y + F.h) continue;
            points++;
            const stack = document.elementsFromPoint(x, y).filter((e) => stage.contains(e) && e !== stage);
            const mine = stack.findIndex((e) => owner.contains(e));
            // The carried object goes where the words are, to tap or point: it is no picture they lie on.
            const seen = (e: Element): boolean => !e.contains(owner) && isPicture(e) && shows(e) >= 0.05 && !e.closest('[data-motif-carry]');
            const above = stack.slice(0, Math.max(0, mine)).find((e) => seen(e) && !e.closest('[data-motif-join]'));
            const below = mine < 0 ? undefined : stack.slice(mine + 1).find((e) => seen(e) && !e.closest('[data-motif-ground]'));
            if (above) {
              covered++;
              coverWhat ||= nameOf(above);
            } else if (below) {
              under++;
              underWhat ||= nameOf(below);
            }
          }
      }
      if (points > 0 && under / points >= 0.15) line.under = { share: under / points, what: underWhat };
      if (points > 0 && covered / points >= 0.15) hurt.push({ key, text: words.text, what: coverWhat, how: 'by' });
    }
    // Cut by the frame: a third of a row or more of it lies past an edge.
    const past = rowHeight * 0.3;
    if (!line.join && shows(owner) >= 0.5 && insideFrame(box, F) !== null && (F.x - box.x > past || F.y - box.y > past || box.x + box.w - (F.x + F.w) > past || box.y + box.h - (F.y + F.h) > past)) hurt.push({ key, text: words.text, what: '', how: 'edge' });
    lines.push(line);
  }

  // What each part of the frame shows, to tell a still stretch.
  const shown: string[] = [];
  for (let r = 0; r < rows; r++)
    for (let c = 0; c < cols; c++) {
      const top = document.elementFromPoint(F.x + (c + 0.5) * cellW, F.y + (r + 0.5) * cellH);
      if (!top || top === stage || !stage.contains(top) || top.closest('[data-motif-ground]')) {
        shown.push('');
        continue;
      }
      const rect = top.getBoundingClientRect();
      shown.push(keyOf(top) + ':' + Math.round(rect.width / 8) + 'x' + Math.round(rect.height / 8) + ':' + Math.round(shows(top) * 10) + ':' + Math.round(rect.left / 16) + ',' + Math.round(rect.top / 16));
    }

  for (const [i, token] of drawn) shown[i] += token;
  return { cols, rows, empty: empty / (cols * rows), main, lines, hurt, screens, texts, shows: shown, fx, joining };
}

