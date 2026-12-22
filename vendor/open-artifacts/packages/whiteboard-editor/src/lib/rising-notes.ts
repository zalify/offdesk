/**
 * Notes rise as they are dragged: a picked note carried onto something drawn
 * above it is put back on top, with what is stuck to it. A note that grows
 * over something as it is typed into rises the same way. Which items go up
 * together is fixed when the drag starts ({@link notesThatRise}); each step
 * then lifts them over the highest item they have come to cover
 * ({@link riseStep}).
 */

import {
  arrowBoundsBox,
  arrowEndIds,
  boxCenter,
  boxContainsBox,
  elementBounds,
  findRiderHost,
  reorderElements,
  stickersOnHosts,
  type BoardContent,
  type BoardElement,
  type Box,
  type ElementId,
  type ElementMeasures,
  type NoteElement,
} from '@openartifactsai/whiteboard-core';

/** What goes up with dragged notes: each item with the box it started at, or `undefined` for what only tags along (arrows, things resting on a note). */
export type RisingNotes = ReadonlyMap<ElementId, Box | undefined>;

/** Items that hide what is under them, so a note slid under one has gone under it. */
const SOLID_KINDS: ReadonlySet<BoardElement['type']> = new Set(['note', 'shape', 'image', 'html', 'timer', 'link', 'table']);

function isSolid(element: BoardElement): boolean {
  return SOLID_KINDS.has(element.type) && !(element.type === 'shape' && element.hollow === true);
}

/** True when two boxes share some area (touching edges do not count). */
function overlap(a: Box, b: Box): boolean {
  const across = Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x);
  const down = Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y);
  return across > 0 && down > 0;
}

function boundsOf(element: BoardElement, elements: readonly BoardElement[], measures: ElementMeasures | undefined): Box | undefined {
  if (element.type !== 'arrow') return elementBounds(element, measures);
  return arrowBoundsBox(element, new Map(elements.map((each) => [each.id, each])), measures);
}

/**
 * The items among `among` (sections left out) that form a pile with the
 * items `seeds` picks: going up the stack, an item joins when it is a seed
 * or overlaps one that already joined. Arrows among them, or tied to one,
 * tag along.
 */
function pileFrom(elements: readonly BoardElement[], seeds: (element: BoardElement) => boolean, among: ReadonlySet<ElementId>, measures: ElementMeasures | undefined): Map<ElementId, Box | undefined> {
  const pile = new Map<ElementId, Box | undefined>();
  for (const element of elements) {
    if (!among.has(element.id) || element.type === 'container') continue;
    const box = elementBounds(element, measures);
    if (box === undefined) continue;
    const touching = [...pile.values()].some((each) => each !== undefined && overlap(each, box));
    if (seeds(element) || touching) pile.set(element.id, box);
  }
  if (pile.size === 0) return pile;
  for (const element of elements) {
    if (element.type === 'arrow' && (among.has(element.id) || arrowEndIds(element).some((end) => pile.has(end)))) pile.set(element.id, undefined);
  }
  return pile;
}

/**
 * What rises when the items `moving` are dragged with `picked` selected:
 * the picked notes, the moving items piled on them, their arrows, and the
 * items left in place that rest on them (stuck to one, or lying on one
 * below them: wholly for a solid item, by its center for anything else).
 */
export function notesThatRise(elements: readonly BoardElement[], picked: ReadonlySet<ElementId>, moving: ReadonlySet<ElementId>, measures?: ElementMeasures): RisingNotes {
  const rising = pileFrom(elements, (element) => element.type === 'note' && picked.has(element.id), moving, measures);
  const under: Box[] = [];
  for (const element of elements) {
    const start = rising.get(element.id);
    if (start !== undefined) under.push(start);
    if (under.length === 0 || moving.has(element.id) || element.type === 'container') continue;
    const box = boundsOf(element, elements, measures);
    if (box === undefined) continue;
    const host = findRiderHost(element, elements, measures)?.id;
    const resting =
      host !== undefined ? rising.has(host) : under.some((below) => (isSolid(element) ? boxContainsBox(below, box) : boxContainsBox(below, { ...boxCenter(box), w: 0, h: 0 })));
    if (resting) rising.set(element.id, undefined);
  }
  return rising;
}

/** A reorder: put `ids` just over `over`. */
export interface RiseOver {
  ids: ReadonlySet<ElementId>;
  over: ElementId;
}

/**
 * Where the rising items go after a drag step: over the highest item
 * (and the stickers on it) that a rising item now covers but did not start
 * under. Only rising items that are dragged, or still touch what is, go up.
 * `undefined` when nothing has been slid under.
 */
export function riseStep(content: BoardContent, rising: RisingNotes, moving: ReadonlySet<ElementId>, measures?: ElementMeasures): RiseOver | undefined {
  const { elements } = content;
  const seen: Array<{ start: Box; now: Box }> = [];
  const lifted: Box[] = [];
  const passed = new Set<ElementId>();
  const left = new Set<ElementId>();
  for (const element of elements) {
    if (element.type === 'arrow' && (moving.has(element.id) || arrowEndIds(element).some((end) => moving.has(end)))) continue;
    const isRising = rising.has(element.id);
    const now = isRising || (isSolid(element) && !moving.has(element.id)) ? boundsOf(element, elements, measures) : undefined;
    if (now === undefined) continue;
    const start = rising.get(element.id);
    if (start !== undefined) seen.push({ start, now });
    if (isRising) {
      // A rising item goes up when it is dragged, or touches one going up; otherwise it stays.
      const goesUp = moving.has(element.id) || lifted.some((box) => overlap(box, now));
      if (goesUp) lifted.push(now);
      else left.add(element.id);
      continue;
    }
    // Drawn above a rising item and now over it, without having lain wholly on it at the start: it was slid under.
    const slidUnder = seen.some(({ start: from, now: at }) => overlap(at, now) && !boxContainsBox(from, now));
    if (slidUnder) passed.add(element.id);
  }
  if (passed.size === 0) return undefined;
  // What was slid under brings the stickers on it; the rising items go over the highest of them.
  const covered = new Set([...passed, ...stickersOnHosts(passed, elements, measures).filter((id) => !moving.has(id))]);
  let highest = elements.length - 1;
  while (!covered.has(elements[highest]!.id)) highest -= 1;
  const ids = new Set<ElementId>();
  elements.forEach((element, index) => {
    if (index < highest && rising.has(element.id) && !left.has(element.id)) ids.add(element.id);
  });
  return { ids, over: elements[highest]!.id };
}

/** `content` with the rising items lifted for this step (the same content when nothing rises). */
export function withNotesRisen<T extends BoardContent>(content: T, rising: RisingNotes, moving: ReadonlySet<ElementId>, measures?: ElementMeasures): T {
  const step = riseStep(content, rising, moving, measures);
  return step === undefined || step.ids.size === 0 ? content : reorderElements(content, step.ids, { over: step.over });
}

/** `content` with its items back in the order `order` lists them (items it does not list keep their place after them). */
export function inOrder<T extends BoardContent>(content: T, order: readonly ElementId[]): T {
  const rank = new Map(order.map((id, index) => [id, index]));
  const sorted = content.elements
    .map((element, index) => ({ element, rank: rank.get(element.id) ?? order.length + index }))
    .sort((a, b) => a.rank - b.rank)
    .map((each) => each.element);
  return sorted.every((element, index) => element === content.elements[index]) ? content : { ...content, elements: sorted };
}

/**
 * How a note being typed into rises over what it has grown to cover:
 * `start` is the note as it was when typing began and `startBox` its bounds
 * then. What lay on it then (and what lies wholly on those, and the
 * stickers on them) goes up with it. `all` lists the pile;
 * `undefined` while it covers nothing new.
 */
export function growingNoteRise(content: BoardContent, start: NoteElement, startBox: Box, measures?: ElementMeasures): { step: RiseOver; all: ElementId[] } | undefined {
  const { elements } = content;
  const others = elements.flatMap((element) => {
    if (element.id === start.id || element.type === 'container') return [];
    const box = boundsOf(element, elements, measures);
    return box === undefined ? [] : [{ id: element.id, box, line: element.type === 'arrow' }];
  });
  const declared: Box = { x: start.x, y: start.y, w: start.w, h: start.h };
  const onIt = others.filter(({ box }) => overlap(box, declared) || boxContainsBox(startBox, box));
  const along = new Set<ElementId>([start.id]);
  for (const other of others) {
    if (onIt.some((below) => below.id === other.id || (!below.line && boxContainsBox(below.box, other.box)))) along.add(other.id);
  }
  for (const id of stickersOnHosts(along, elements, measures)) along.add(id);
  const pile = pileFrom(elements, (element) => element.type === 'note' && element.id === start.id, along, measures);
  const rising: RisingNotes = new Map([...pile.keys()].map((id) => [id, id === start.id ? declared : undefined]));
  const step = riseStep(content, rising, new Set(rising.keys()), measures);
  return step === undefined ? undefined : { step, all: [...rising.keys()] };
}

/** `content` with a note being typed into lifted over what it has grown to cover (see {@link growingNoteRise}). */
export function withGrowingNoteRisen<T extends BoardContent>(content: T, start: NoteElement, startBox: Box, measures?: ElementMeasures): T {
  const rise = growingNoteRise(content, start, startBox, measures);
  return rise === undefined || rise.step.ids.size === 0 ? content : reorderElements(content, rise.step.ids, { over: rise.step.over });
}
