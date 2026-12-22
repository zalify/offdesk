/**
 * The presses and keys of a group, taken before the picture's own: Shift and a press adds a thing to what is picked
 * (or takes it out), a drag on the empty picture sweeps a box over things, a drag on the group moves it (with Option,
 * copies) and its corners scale it; arrow keys move or scale it, Escape lets it go, Delete removes it, ⌘D duplicates,
 * ⌥ and a letter lines it up, ⌘A picks everything.
 */

import { alignActionOfKey, announce } from '@openartifactsai/editor-kit';
import { toast, isComposingKey } from '@openartifactsai/ui';
import { isTextEntryTarget } from '../keyboard/install.ts';
import { layerAt, layersActive } from '../layers/reader.ts';
import { useLayers } from '../layers/store.ts';
import { OPEN_POPUP } from '../layers/press-away.ts';
import { snapHandle, snapRect } from '../snap/geometry.ts';
import { heldWithin, pressLost } from '../objects/press.ts';
import { hideGuides, pictureGuides, showGuides, snapOff } from '../snap/guides.ts';
import { useComments } from '../comments/comments.ts';
import { usePlayback } from '../stores/playback.ts';
import { useTyping } from '../text/typing.ts';
import {
  alignGroup,
  clearGroup,
  copiesAll,
  currentPicks,
  dropView,
  duplicateGroup,
  everythingPickable,
  groupBox,
  groupWorld,
  keptScale,
  letGoSingles,
  pickThese,
  removeGroup,
  selectAll,
  showView,
  writeView,
} from './actions.ts';
import { collect, isBackdrop, isMovable, isPlaced, landing, pickOfRow, type GroupWorld, type Member } from './members.ts';
import {
  boxesTouch,
  composeView,
  fitShift,
  keyedScale,
  KEYS_SETTLE_MS,
  nudgeOf,
  oppositeCorner,
  pickKey,
  pointIn,
  SAME_VIEW,
  samePick,
  SWEEP_SLOP_PX,
  togglePick,
  zoomAbout,
  type GroupCorner,
  type Pick,
  type Rect,
  type View,
} from './picks.ts';
import { NO_PICKS, useGroup } from './store.ts';
import * as words from './words.ts';

type How = 'sweep' | 'move' | 'tap' | GroupCorner;

interface Press {
  id: number;
  x: number;
  y: number;
  how: How;
  of: readonly Pick[];
  /** What was picked before a sweep (put back when it is called off). */
  before: readonly Pick[];
  /** The press is the group's: the page does nothing else with it. */
  mine: boolean;
  begun: boolean;
  /** What a press that never moved does. */
  click: (() => void) | null;
  /** The element that holds the pointer while dragging. */
  holder: Element | null;
  /** The things carried, as they stood when the drag began. */
  base: Member[];
}

const PICTURE = '[data-video-stage]';
const ON_PICTURE = '[data-picture-word], [data-video-layers], [data-title-handle], [data-laid-box], [data-laid-pick], [data-group-box] *';
const GROUP_PARTS = '[data-group-box] *, [data-group-bar] *';
/** Presses on these leave the group as it is. */
const KEEPS_GROUP = '[data-video-panel], [data-group-bar], [role="menu"], [role="dialog"], button, a, input, select, textarea, [role="slider"], [role="tab"]';

let press: Press | null = null;
/** A press the group took: the click it makes is swallowed. */
let swallowClick = false;
let keysTimer: ReturnType<typeof setTimeout> | undefined;

/** The film rect between where a sweep began and where the pointer is now, both in page pixels. */
function sweptBetween(from: { x: number; y: number }, to: { x: number; y: number }, picture: DOMRect, per: number): Rect {
  const [left, right] = from.x < to.x ? [from.x, to.x] : [to.x, from.x];
  const [top, bottom] = from.y < to.y ? [from.y, to.y] : [to.y, from.y];
  return { x: (left - picture.left) * per, y: (top - picture.top) * per, w: (right - left) * per, h: (bottom - top) * per };
}

function pictureRect(): DOMRect | null {
  return document.querySelector(PICTURE)?.getBoundingClientRect() ?? null;
}

/** Film pixels per screen pixel. */
function filmPer(world: GroupWorld): number {
  const rect = pictureRect();
  return rect === null || rect.width === 0 ? 1 : world.film.width / rect.width;
}

function inFilm(event: { clientX: number; clientY: number }, world: GroupWorld): { x: number; y: number } | null {
  const rect = pictureRect();
  if (rect === null || rect.width === 0) return null;
  const x = ((event.clientX - rect.left) / rect.width) * world.film.width;
  const y = ((event.clientY - rect.top) / rect.height) * world.film.height;
  return x < 0 || y < 0 || x > world.film.width || y > world.film.height ? null : { x, y };
}

/** The thing under a press: a title, a laid thing, else the layer there. */
function pickUnder(event: PointerEvent, world: GroupWorld): Pick | null {
  const stack = document.elementsFromPoint(event.clientX, event.clientY).filter((element) => element.closest('[data-group-box]') === null);
  for (const element of stack) {
    const title = element.closest('[data-title-handle]')?.getAttribute('data-title-handle');
    if (title) return { kind: 'title', id: title };
    const laid = element.closest('[data-laid-box], [data-laid-pick]');
    if (laid !== null) return { kind: 'laid', id: laid.getAttribute('data-laid-box') ?? laid.getAttribute('data-laid-pick') ?? '' };
    if (element.closest('[data-video-layers]') !== null) break;
  }
  const point = inFilm(event, world);
  if (point === null) return null;
  const per = filmPer(world);
  const row = layerAt({ ...point, slack: 6 * per, deep: event.metaKey || event.ctrlKey }, world.film.width, world.film.height);
  return row === null ? null : pickOfRow(row);
}

/** Whether a press may start a group's work at all now. */
const groupAllowed = (): boolean =>
  layersActive() && !usePlayback.getState().playing && useTyping.getState().session === null && !useComments.getState().on && document.querySelector(OPEN_POPUP) === null;

function startPress(event: PointerEvent, how: How, of: readonly Pick[], mine: boolean, click: (() => void) | null = null): boolean {
  press = { id: event.pointerId, x: event.clientX, y: event.clientY, how, of, before: currentPicks(), mine, begun: false, click, holder: event.target instanceof Element ? event.target : null, base: [] };
  if (mine) {
    event.preventDefault();
    event.stopPropagation();
  }
  return mine;
}

function endPress(up: PointerEvent | null): void {
  const was = press;
  press = null;
  if (was === null) return;
  if (was.holder?.isConnected === true && was.holder.hasPointerCapture(was.id)) was.holder.releasePointerCapture(was.id);
  swallowClick = was.mine || was.begun || was.click !== null;
  if (!was.begun) {
    if (up !== null) was.click?.();
    return;
  }
  hideGuides();
  if (was.how === 'sweep') {
    const swept = useGroup.getState().members;
    useGroup.setState({ sweep: null });
    if (up === null) return pickThese(was.before, false);
    return pickThese(swept);
  }
  const live = useGroup.getState().live;
  useGroup.setState({ live: null });
  if (up === null || live === null) return dropView();
  const count = live.base.length;
  const said = live.copy ? words.duplicatedCount(count) : live.by.k === 1 ? words.movedCount(count) : words.resizedCount(count);
  writeView(live.base, live.by, live.copy, said, live.of);
}

function onPointerDown(event: PointerEvent): void {
  if (press !== null) endPress(null);
  swallowClick = false;
  const target = event.target instanceof Element ? event.target : null;
  if (target === null || event.button !== 0 || !event.isPrimary) return;
  const members = useGroup.getState().members;
  const pull = target.closest('[data-group-pull]')?.getAttribute('data-group-pull') as GroupCorner | null | undefined;
  if (pull && members.length > 0) return void startPress(event, pull, members, true);
  if (event.pointerType === 'touch' || !groupAllowed() || target.closest(ON_PICTURE) === null) {
    if (members.length > 0 && target.closest(KEEPS_GROUP) === null && target.closest(PICTURE) === null) clearGroup();
    return;
  }
  const world = groupWorld();
  const under = pickUnder(event, world);
  const picks = currentPicks(world);
  const held = under !== null && picks.some((pick) => samePick(pick, under));
  const sweepable = under === null || (!held && collect([under], world).every((member) => isBackdrop(member, world.film)));
  if (event.shiftKey && picks.length > 0) {
    if (sweepable) return void startPress(event, 'sweep', picks, true, under === null ? null : () => pickThese(togglePick(picks, under)));
    if (held)
      return members.length > 0
        ? void startPress(event, 'move', members, true, () => pickThese(togglePick(members, under!)))
        : void startPress(event, 'tap', picks, false, () => pickThese(NO_PICKS));
    const next = togglePick(picks, under!).filter((pick) => isMovable(pick, world));
    if (next.length < 2) return clearGroup();
    pickThese(next, false, world);
    return void startPress(event, 'move', next, true);
  }
  const point = inFilm(event, world);
  if (members.length > 0 && (held || (target.closest(GROUP_PARTS) !== null && point !== null && pointIn(groupBox(collect(members, world), SAME_VIEW, world.film), point))))
    return void startPress(event, 'move', members, true, () => pickThese(under === null ? NO_PICKS : [under]));
  clearGroup();
  const frame = document.querySelector('[data-layer-box] [data-layer-move]')?.getBoundingClientRect();
  const onFrame = frame !== undefined && event.clientX >= frame.left && event.clientX <= frame.right && event.clientY >= frame.top && event.clientY <= frame.bottom;
  if (sweepable && !onFrame && event.pointerType === 'mouse' && target.closest('[data-video-layers]') !== null) startPress(event, 'sweep', NO_PICKS, false);
}

/** Where the group goes for a drag of (dx, dy) film pixels from `how`. */
function dragView(how: How, base: readonly Member[], dx: number, dy: number, keys: { metaKey: boolean; ctrlKey: boolean }, world: GroupWorld): View {
  const members = base.filter(isPlaced);
  const box = groupBox(members, SAME_VIEW, world.film);
  if (box === null) return SAME_VIEW;
  const scale = (filmPer(world) > 0 ? 1 / filmPer(world) : 1);
  const guides = snapOff(keys)
    ? null
    : pictureGuides(
        {
          group: {
            laid: members.flatMap((m) => (m.kind === 'laid' ? [m.item.id] : [])),
            titles: members.flatMap((m) => (m.kind === 'title' ? [m.title.id] : [])),
            layers: members.flatMap((m) => (m.kind === 'layer' ? [m.row.id] : [])),
          },
        },
        world.film.width * scale,
        world.film.height * scale,
        world.film.width,
      );
  const onScreen = (rect: Rect): Rect => ({ x: rect.x * scale, y: rect.y * scale, w: rect.w * scale, h: rect.h * scale });
  if (how === 'move') {
    const fit = (x: number, y: number): View => {
      const went = members.map((member) => {
        const a = landing(member, SAME_VIEW, world.film).box;
        const b = landing(member, { k: 1, x, y }, world.film).box;
        return { x: b.x - a.x, y: b.y - a.y };
      });
      return { k: 1, ...fitShift({ x, y }, went, world.film) };
    };
    let view = fit(dx, dy);
    if (guides !== null) {
      const caught = snapRect(onScreen({ ...box, x: box.x + view.x, y: box.y + view.y }), guides);
      if (caught.hits.length > 0) view = fit(view.x + caught.dx / scale, view.y + caught.dy / scale);
      showGuides(caught.hits, onScreen({ ...box, x: box.x + view.x, y: box.y + view.y }), world.film.width * scale, world.film.height * scale);
    } else hideGuides();
    return view;
  }
  if (how === 'sweep' || how === 'tap') return SAME_VIEW;
  const origin = oppositeCorner(box, how);
  const ex = how.includes('w') ? -box.w : box.w;
  const ey = how.includes('n') ? -box.h : box.h;
  let k = keptScale(members, 1 + (dx * ex + dy * ey) / Math.max(1, ex * ex + ey * ey));
  if (guides !== null && ex !== 0) {
    const pull = { x: how.includes('w') ? -1 : 1, y: how.includes('n') ? -1 : 1 } as const;
    const grown = { x: origin.x + (box.x - origin.x) * k, y: origin.y + (box.y - origin.y) * k, w: box.w * k, h: box.h * k };
    const caught = snapHandle(onScreen(box), pull, (grown.w - box.w) * pull.x * scale, (grown.h - box.h) * pull.y * scale, guides, undefined, true);
    if (caught.hits.length > 0) k = keptScale(members, 1 + (caught.dx / scale) * pull.x / box.w);
    const shown = zoomAbout(origin, k);
    showGuides(caught.hits, onScreen({ x: box.x * shown.k + shown.x, y: box.y * shown.k + shown.y, w: box.w * k, h: box.h * k }), world.film.width * scale, world.film.height * scale);
  } else hideGuides();
  return zoomAbout(origin, k);
}

function onPointerMove(event: PointerEvent): void {
  const now = press?.id === event.pointerId ? press : null;
  if (now === null) return;
  if (pressLost(event)) return endPress(null);
  // A press on a pick ('in', 'on') moves at once; a sweep waits for the pointer to travel a little.
  const slop = now.how.length === 2 ? 0 : SWEEP_SLOP_PX;
  if (!now.begun && heldWithin(event, now, slop)) return;
  if (now.how === 'tap') {
    press = null;
    return;
  }
  const world = groupWorld();
  if (now.how !== 'sweep' && !collect(now.of, world).some(isPlaced)) {
    now.click = null;
    endPress(null);
    toast.add({ title: words.CANT_MOVE_THESE });
    return;
  }
  const copy = now.how === 'move' && event.altKey;
  if (copy && !copiesAll(collect(now.of, world))) {
    now.click = null;
    endPress(null);
    toast.add({ title: words.CANT_DUPLICATE_ONE });
    return;
  }
  event.preventDefault();
  event.stopPropagation();
  if (!now.begun) {
    now.begun = true;
    now.base = collect(now.of, world);
    // A pointer that has already gone (a cancelled touch, a pen lifted) cannot be held.
    try {
      if (now.holder?.isConnected === true) now.holder.setPointerCapture(now.id);
    } catch {}
    useLayers.setState({ nearId: null });
    if (now.how === 'sweep') {
      letGoSingles();
      useGroup.setState({ members: now.before, menu: null });
      getSelection()?.removeAllRanges();
    }
  }
  const per = filmPer(world);
  const dx = (event.clientX - now.x) * per;
  const dy = (event.clientY - now.y) * per;
  if (now.how === 'sweep') {
    const rect = pictureRect();
    if (rect === null) return;
    const sweep = sweptBetween(now, { x: event.clientX, y: event.clientY }, rect, per);
    const members = everythingPickable(world).reduce<Pick[]>((picked, member) => (boxesTouch(sweep, member.box) ? togglePick(picked, member.pick) : picked), [...now.before]);
    useGroup.setState({ sweep, members });
    return;
  }
  const view = dragView(now.how, now.base, dx, dy, event, world);
  useGroup.setState({ live: { of: now.of, base: now.base, by: view, copy } });
  showView(now.base, view, copy);
}

function onPointerUp(event: PointerEvent): void {
  if (press?.id !== event.pointerId) return;
  const mine = press.mine || press.begun;
  endPress(event.type === 'pointerup' ? event : null);
  if (mine) event.stopPropagation();
}

function onClick(event: MouseEvent): void {
  if (!swallowClick) return;
  swallowClick = false;
  if (event.detail !== 0) {
    event.preventDefault();
    event.stopPropagation();
  }
}

/** Writes a move or scale made by arrow keys. */
function settleKeys(): void {
  if (keysTimer !== undefined) clearTimeout(keysTimer);
  keysTimer = undefined;
  const live = useGroup.getState().live;
  if (live?.keys === undefined) return;
  useGroup.setState({ live: null });
  const count = live.base.length;
  writeView(live.base, live.by, false, live.by.k === 1 ? words.movedCount(count) : words.resizedCount(count), live.of);
}

const focusMove = (): void => document.querySelector<HTMLElement>('[data-group-move]')?.focus({ preventScroll: true });

function openMenu(focus: Element | null): void {
  const from = focus === null || focus === document.body ? document.querySelector('[data-group-box]') : focus;
  const box = from?.getBoundingClientRect();
  if (box !== undefined) useGroup.setState({ menu: { x: box.left + box.width / 2, y: box.bottom } });
}

function onKey(event: KeyboardEvent): void {
  const now = press;
  if (now?.begun === true) {
    if (event.key === 'Alt' && now.how === 'move') {
      const live = useGroup.getState().live;
      event.preventDefault();
      if (live === null) return;
      const copy = event.type === 'keydown' && copiesAll(live.base);
      useGroup.setState({ live: { ...live, copy } });
      showView(live.base, live.by, copy);
      return;
    }
    if (event.type === 'keydown' && event.key === 'Escape') {
      event.preventDefault();
      event.stopPropagation();
      endPress(null);
    }
    return;
  }
  if (event.type !== 'keydown') return;
  if (nudgeOf(event.key, false) === undefined && event.key !== 'Shift') settleKeys();
  if (event.defaultPrevented || isComposingKey(event) || usePlayback.getState().playing || useTyping.getState().session !== null || document.querySelector(OPEN_POPUP) !== null) return;
  const focus = document.activeElement ?? document.body;
  const inList = focus.closest('[data-layers-tree]') !== null;
  const take = (run: () => void, again = false): void => {
    event.preventDefault();
    event.stopPropagation();
    if (again || !event.repeat) run();
  };
  const mod = event.metaKey || event.ctrlKey;
  if (mod && !event.altKey && !event.shiftKey && event.key.toLowerCase() === 'a' && layersActive() && (inList || (!isTextEntryTarget(focus) && focus.closest('[role="dialog"], [role="menu"], select') === null)))
    return take(selectAll);
  const members = useGroup.getState().members;
  // A group whose things were all undone away has nothing on the picture to act on.
  if (members.length === 0 || !(inList || focus === document.body || focus.closest('[data-group-box], [data-group-bar]') !== null) || collect(members, groupWorld()).length === 0) return;
  if (mod && !event.altKey && !event.shiftKey && event.key.toLowerCase() === 'd') return take(duplicateGroup);
  const align = alignActionOfKey({ key: event.key, code: event.code, alt: event.altKey, ctrl: event.ctrlKey, meta: event.metaKey, shift: event.shiftKey });
  if (align !== null) return take(() => alignGroup(align));
  if (!(focus === document.body || focus.closest('[data-group-box]') !== null) || mod || event.altKey) return;
  if (event.key === 'Escape') return take(() => clearGroup(true));
  if (event.key === 'Delete' || event.key === 'Backspace') return take(removeGroup);
  if (event.key === 'ContextMenu' || (event.key === 'F10' && event.shiftKey)) return take(() => openMenu(focus));
  const step = nudgeOf(event.key, event.shiftKey);
  if (step === undefined) return;
  const world = groupWorld();
  const live = useGroup.getState().live;
  const base = live?.of === members ? live.base : collect(members, world);
  const placed = base.filter(isPlaced);
  if (placed.length === 0) return take(() => void toast.add({ title: words.CANT_MOVE_THESE }));
  take(() => {
    const grip = (focus.getAttribute('data-group-pull') as GroupCorner | null) ?? 'move';
    const was = live?.of === members ? live.by : SAME_VIEW;
    let next: View;
    if (grip === 'move') {
      const by = { k: 1, x: step[0] * world.film.width, y: step[1] * world.film.height };
      const shifted = composeView(was, by);
      const went = placed.map((member) => {
        const a = landing(member, was, world.film).box;
        const b = landing(member, shifted, world.film).box;
        return { x: b.x - a.x, y: b.y - a.y };
      });
      next = composeView(was, { k: 1, ...fitShift({ x: by.x, y: by.y }, went, world.film) });
    } else {
      const box = groupBox(placed, SAME_VIEW, world.film)!;
      const k = keptScale(placed, keyedScale(was.k, grip, step));
      next = zoomAbout(oppositeCorner(box, grip), k);
    }
    useGroup.setState({ live: { of: members, base, by: next, copy: false, keys: grip } });
    showView(base, next, false);
    if (keysTimer !== undefined) clearTimeout(keysTimer);
    keysTimer = setTimeout(settleKeys, KEYS_SETTLE_MS);
  }, true);
}

/** Shift and a press on a row of the layers list adds its layer to what is picked; false when nothing is picked yet. */
export function toggleFromList(pick: Pick): boolean {
  if (currentPicks().length === 0) return false;
  const world = groupWorld();
  pickThese(togglePick(currentPicks(world), pick), true, world);
  return true;
}

export function startGroupController(view: Window = window): () => void {
  const options = { capture: true } as const;
  const down = (event: PointerEvent): void => {
    settleKeys();
    onPointerDown(event);
  };
  view.addEventListener('pointerdown', down, options);
  view.addEventListener('pointermove', onPointerMove, options);
  view.addEventListener('pointerup', onPointerUp, options);
  view.addEventListener('pointercancel', onPointerUp, options);
  view.addEventListener('click', onClick, options);
  view.addEventListener('keydown', onKey, options);
  view.addEventListener('keyup', onKey, options);
  return () => {
    view.removeEventListener('pointerdown', down, options);
    view.removeEventListener('pointermove', onPointerMove, options);
    view.removeEventListener('pointerup', onPointerUp, options);
    view.removeEventListener('pointercancel', onPointerUp, options);
    view.removeEventListener('click', onClick, options);
    view.removeEventListener('keydown', onKey, options);
    view.removeEventListener('keyup', onKey, options);
    endPress(null);
    settleKeys();
  };
}

export { announce, focusMove, pickKey };
