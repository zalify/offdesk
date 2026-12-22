/**
 * What a group of things picked on the picture does: gathering and letting go, moving and scaling them together (shown
 * as they go, written as one step), duplicating, removing, lining them up.
 */

import { uiText } from '../i18n/labels.ts';
import { distributeOffsets } from './picks.ts';
import { alignInfo, alignOffsets, announce, type AlignAction } from '@openartifactsai/editor-kit';
import { removeLaidItem, upsertLaidItem, laidHasRoom, newLaidId, type LaidItem, type LaidRecord } from '@openartifactsai/motion-core';
import { flattenLayers } from '@openartifactsai/motion-stage/layers';
import { toast } from '@openartifactsai/ui';
import { joinUndo } from '../engine/undo.ts';
import { changeLaid, previewLaid, selectLaid, shownLaid, useLaidUi } from '../laid/state.ts';
import { deleteDuplicate, dropDuplicate, duplicateLayers } from '../layers/copies.ts';
import { filmSizeNow, isTwin, setLayerHidden } from '../layers/layer-actions.ts';
import { changesOf, writeMove, type FilmSize } from '../layers/place.ts';
import { PLACE_LABELS } from '../layers/place-edit.ts';
import { pickLayer } from '../layers/reader.ts';
import { cancelLive, setLayerProperties, showLayerDrag, type LayerChange } from '../layers/retouch.ts';
import { useLayers } from '../layers/store.ts';
import * as layerWords from '../layers/words.ts';
import { copyTitles, pickTitle, previewTitles, removeTitle, setTitle } from '../titles/actions.ts';
import { useTitles } from '../titles/store.ts';
import { collect, isBackdrop, isMovable, isPlaced, landing, pickOfRow, rowOfPick, sizeRooms, worldNow, type GroupWorld, type LaidMember, type LayerMember, type Member, type TitleMember } from './members.ts';
import { boundsOf, coversFilm, layerIdInside, limitScale, SAME_VIEW, samePick, togglePick, type Pick, type Rect, type View } from './picks.ts';
import { NO_PICKS, useGroup } from './store.ts';
import * as words from './words.ts';

/** A duplicate lands this share of the picture's shorter side right of and below what it copies. */
const COPY_OFFSET = 0.03;

export const groupWorld = (): GroupWorld => worldNow(filmSizeNow());

/** The members as they are now. */
export const groupMembers = (world: GroupWorld = groupWorld()): Member[] => collect(useGroup.getState().members, world);

/** The box round the members (under `view`), in film pixels. */
export function groupBox(members: readonly Member[], view: View, film: FilmSize): Rect | null {
  return boundsOf(members.map((member) => landing(member, view, film).box));
}

/** Whether `inner` is inside `outer` (both layers): a group never holds a layer and what holds it. */
export function insideOf(world: GroupWorld): (outer: Pick, inner: Pick) => boolean {
  return (outer, inner) => {
    if ((outer.kind !== 'layer' && outer.kind !== 'copy') || (inner.kind !== 'layer' && inner.kind !== 'copy')) return false;
    const a = rowOfPick(world.rows, outer);
    const b = rowOfPick(world.rows, inner);
    return a !== null && b !== null && a !== b && (layerIdInside(a.id, b.id) || flattenLayers(a.kids).includes(b));
  };
}

/** Lets go of the one thing picked (a layer, a title, a laid thing). */
export function letGoSingles(): void {
  pickLayer(null);
  if (useLaidUi.getState().selected !== null) selectLaid(null);
  if (useTitles.getState().picked !== null) pickTitle(null);
}

/** What is picked now: the group, else the one thing picked (not the backdrop). */
export function currentPicks(world: GroupWorld = groupWorld()): Pick[] {
  const members = useGroup.getState().members;
  if (members.length > 0) return [...members];
  const layers = useLayers.getState();
  const row = layers.pickedId === null ? null : (flattenLayers(layers.report?.rows ?? null).find((each) => each.id === layers.pickedId) ?? null);
  const title = useTitles.getState().picked;
  const laid = useLaidUi.getState().selected;
  const single: Pick[] = row !== null ? [pickOfRow(row)] : title !== null ? [{ kind: 'title', id: title }] : laid !== null ? [{ kind: 'laid', id: laid }] : [];
  return single.filter((pick) => !collect([pick], world).every((member) => isBackdrop(member, world.film)));
}

function focusSoon(selector: string): void {
  requestAnimationFrame(() => document.querySelector<HTMLElement>(selector)?.focus({ preventScroll: true }));
}

/**
 * Picks `picks`: two or more (those not locked) make a group, one is picked on its own, none lets go of everything.
 * `focus` puts the keys on what is picked.
 */
export function pickThese(picks: readonly Pick[], focus = true, world: GroupWorld = groupWorld()): void {
  const kept = picks.length > 1 ? picks.filter((pick) => isMovable(pick, world)) : [...picks];
  if (kept.length > 1) {
    letGoSingles();
    useGroup.setState({ members: kept, menu: null });
    announce(words.selectedCount(kept.length));
    return;
  }
  useGroup.setState({ members: NO_PICKS, menu: null });
  const [one] = kept;
  if (one === undefined) return letGoSingles();
  if (one.kind === 'title') {
    pickTitle(one.id);
    if (focus) focusSoon(`[data-title-handle="${one.id}"]`);
    return;
  }
  if (one.kind === 'laid') {
    pickLayer(null);
    selectLaid(one.id);
    if (focus) focusSoon(`[data-laid-box="${one.id}"][data-laid-move]`);
    return;
  }
  const row = rowOfPick(world.rows, one);
  if (useLaidUi.getState().selected !== null) selectLaid(null);
  if (useTitles.getState().picked !== null) pickTitle(null);
  if (row !== null) pickLayer(row, 'keep');
  if (focus) focusSoon('[data-layer-box] [data-layer-move]');
}

/** Adds `pick` to what is picked, or takes it out (Shift and a press). */
export function togglePicked(pick: Pick): void {
  const world = groupWorld();
  pickThese(togglePick(currentPicks(world), pick, insideOf(world)), true, world);
}

/** Lets go of the group; `say` announces it. */
export function clearGroup(say = false): void {
  if (useGroup.getState().members.length === 0) return;
  dropView();
  useGroup.setState({ members: NO_PICKS, live: null, menu: null, sweep: null });
  if (say) announce(words.NOTHING_SELECTED);
}

/** Everything on the picture that can be moved: the outermost layers one can pick, laid things and titles. */
export function everythingPickable(world: GroupWorld = groupWorld()): Member[] {
  const film = world.film;
  const layers: Pick[] = [];
  const walk = (rows: readonly NonNullable<GroupWorld['rows']>[number][]): void => {
    for (const row of rows) {
      if (row.hidden !== false || row.kind === 'ground') continue;
      const box = row.box === null ? null : { x: row.box[0], y: row.box[1], w: row.box[2], h: row.box[3] };
      if (row.full || row.drawn === 'drawing' || (row.many > 0 && row.kids.length > 0) || (box !== null && coversFilm(box, film))) walk(row.kids);
      else if (box !== null) layers.push(pickOfRow(row));
    }
  };
  walk(world.rows ?? []);
  const solid = world.laid.filter((item) => (item.kind === 'shape' ? item.shape === 'rect' && item.outline !== true && item.alpha === undefined : item.fit !== 'contain' && item.circle !== true));
  const insideSolid = (box: Rect): boolean =>
    solid.some((item) => {
      const b = item.box ?? { x: 0, y: 0, w: 1, h: 1 };
      return box.x >= b.x * film.width && box.y >= b.y * film.height && box.x + box.w <= (b.x + b.w) * film.width && box.y + box.h <= (b.y + b.h) * film.height;
    });
  const picks: Pick[] = [...layers, ...world.laid.map((item): Pick => ({ kind: 'laid', id: item.id })), ...world.titles.map((title): Pick => ({ kind: 'title', id: title.id }))];
  return collect(picks, world).filter((member) => isPlaced(member) && isMovable(member.pick, world) && !coversFilm(member.box, film) && !(member.kind === 'layer' && insideSolid(member.box)));
}

/** ⌘A: picks everything that can be moved on the picture. */
export function selectAll(): void {
  const world = groupWorld();
  pickThese(everythingPickable(world).map((member) => member.pick), true, world);
}

// ---- moving and scaling ---------------------------------------------------------------------------------------------

interface Planned {
  layers: { member: LayerMember; to: ReturnType<typeof landing> }[];
  titles: { member: TitleMember; to: ReturnType<typeof landing> }[];
  laid: { member: LaidMember; to: ReturnType<typeof landing> }[];
}

function plan(members: readonly Member[], view: View, film: FilmSize): Planned {
  const out: Planned = { layers: [], titles: [], laid: [] };
  for (const member of members) {
    const to = landing(member, view, film);
    if (member.kind === 'layer') {
      if (member.placed !== null && to.stand !== undefined) out.layers.push({ member, to });
    } else if (member.kind === 'title') out.titles.push({ member, to });
    else out.laid.push({ member, to });
  }
  return out;
}

const layerChanges = (planned: Planned['layers']): LayerChange[] =>
  planned.flatMap(({ member, to }) => {
    const look = member.target.look;
    if (look === null || member.placed === null || to.stand === undefined) return [];
    const what = to.stand.size !== member.stand?.size ? 'size' : 'move';
    return changesOf(member.placed, what, to.stand).map(([property, v]): LayerChange => ({ row: member.target, look, property, v }));
  });

const laidMoved = (record: LaidRecord, planned: Planned['laid']): LaidRecord =>
  planned.reduce((now, { member, to }) => {
    const item = now.items.find((each) => each.id === member.item.id);
    return item === undefined || to.laid === undefined ? now : upsertLaidItem(now, { ...item, box: to.laid });
  }, record);

function laidCopied(record: LaidRecord, planned: Planned['laid'], ids: string[]): LaidRecord {
  let now = record;
  for (const { member, to } of planned) {
    if (!laidHasRoom(now)) return now;
    const id = newLaidId(now.items.map((each) => each.id));
    ids.push(id);
    const copy: LaidItem = { ...member.item, id, ...(to.laid === undefined ? {} : { box: to.laid }) };
    const at = now.items.findIndex((each) => each.id === member.item.id);
    const items = [...now.items];
    items.splice(at < 0 ? items.length : at + 1, 0, copy);
    now = { ...now, items };
  }
  return now;
}

/** Shows the members carried by `view` (as copies with `copy`), writing nothing. */
export function showView(base: readonly Member[], view: View, copy: boolean): void {
  const world = groupWorld();
  const planned = plan(base, view, world.film);
  if (copy) {
    cancelLive();
    if (planned.layers.length > 0) duplicateLayers(planned.layers.map(({ member, to }) => ({ row: member.row, move: writeMove(to.stand!.by) })), world.film, true);
  } else {
    dropDuplicate();
    if (planned.layers.length > 0) showLayerDrag(layerChanges(planned.layers));
  }
  previewTitles(planned.titles.length === 0 ? null : new Map(planned.titles.map(({ member, to }) => [member.title.id, to.title!])), copy);
  const record = shownLaid();
  previewLaid(planned.laid.length === 0 ? null : copy ? laidCopied(record, planned.laid, []) : laidMoved(record, planned.laid));
}

/** Takes away what {@link showView} showed. */
export function dropView(): void {
  cancelLive();
  dropDuplicate();
  previewTitles(null);
  previewLaid(null);
}

/** Whether every layer of the group could be duplicated here. */
export function copiesAll(members: readonly Member[]): boolean {
  return members.every((member) => member.kind !== 'layer' || (member.placed !== null && member.target.look?.copy === 0));
}

/** Whether every layer of the group could be hidden (or deleted, a duplicate) here. */
export function removesAll(members: readonly Member[], world: GroupWorld): boolean {
  return members.every((member) => member.kind !== 'layer' || (world.holds && (isTwin(member.row) || member.row.look?.hidden === 0)));
}

/**
 * Writes the members (as they stood: `base`) carried by `view` as one step (copies of them with `copy`); `said` is
 * announced once done. The group `of` goes on as the copies.
 */
export function writeView(base: readonly Member[], view: View, copy: boolean, said: string, of: readonly Pick[] = useGroup.getState().members): boolean {
  const world = groupWorld();
  dropView();
  const planned = plan(base, view, world.film);
  const scales = view.k !== 1;
  const label = copy ? layerWords.UNDO_DUPLICATE : layerWords.undoLabel(PLACE_LABELS[scales ? 'size' : 'move']);
  let made: Pick[] = [];
  const done = joinUndo(label, () => {
    if (copy) {
      const layerIds = planned.layers.length === 0 ? [] : duplicateLayers(planned.layers.map(({ member, to }) => ({ row: member.row, move: writeMove(to.stand!.by) })), world.film);
      if (layerIds === null) return false;
      const titleIds = planned.titles.length === 0 ? [] : copyTitles(planned.titles.map(({ member, to }) => ({ id: member.title.id, change: to.title! })));
      if (titleIds === null) return false;
      const laidIds: string[] = [];
      if (planned.laid.length > 0 && changeLaid(label, (record) => laidCopied(record, planned.laid, laidIds)) === null) return false;
      made = [...layerIds.map((id): Pick => ({ kind: 'copy', id })), ...laidIds.map((id): Pick => ({ kind: 'laid', id })), ...titleIds.map((id): Pick => ({ kind: 'title', id }))];
      return made.length === planned.layers.length + planned.titles.length + planned.laid.length;
    }
    const changes = layerChanges(planned.layers);
    if (changes.length > 0 && !setLayerProperties(changes, label)) return false;
    for (const { member, to } of planned.titles) setTitle(member.title.id, to.title!);
    const moves = planned.laid.some(({ member, to }) => JSON.stringify(member.item.box ?? null) !== JSON.stringify(to.laid ?? null));
    if (moves && changeLaid(label, (record) => laidMoved(record, planned.laid)) === null) return false;
    return true;
  });
  if (!done) return false;
  if (copy && made.length > 0) {
    useLayers.setState({ made: null });
    if (useTitles.getState().picked !== null) pickTitle(null);
    if (useLaidUi.getState().selected !== null) selectLaid(null);
    if (samePicks(of, useGroup.getState().members)) useGroup.setState({ members: made });
  }
  announce(said);
  return true;
}

const samePicks = (a: readonly Pick[], b: readonly Pick[]): boolean => a.length === b.length && a.every((pick, index) => samePick(pick, b[index]!));

/** The scale the group can take, kept to what every member can be. */
export const keptScale = (members: readonly Member[], k: number): number => limitScale(k, sizeRooms(members));

// ---- the group's commands ---------------------------------------------------------------------------------------------

/** ⌘D: copies of the group a little right of and below it. */
export function duplicateGroup(): void {
  const world = groupWorld();
  const members = groupMembers(world);
  if (!copiesAll(members)) return void toast.add({ title: words.CANT_DUPLICATE_ONE });
  const off = COPY_OFFSET * Math.min(world.film.width, world.film.height);
  writeView(members, { k: 1, x: off, y: off }, true, words.duplicatedCount(members.length));
}

/** Delete or Backspace: layers are hidden (duplicates deleted), titles and laid things deleted, as one step. */
export function removeGroup(): void {
  const world = groupWorld();
  const members = collect(useGroup.getState().members, world, true);
  if (!removesAll(members, world)) return void toast.add({ title: words.CANT_HIDE_ONE });
  const hidden = members.filter((member): member is LayerMember => member.kind === 'layer' && !isTwin(member.row));
  const deleted = members.length - hidden.length;
  const label = deleted === 0 ? layerWords.HIDE : hidden.length === 0 ? uiText('Delete') : words.REMOVE;
  dropView();
  useGroup.setState({ members: NO_PICKS, live: null, menu: null });
  const done = joinUndo(label, () => {
    for (const member of hidden) if (!setLayerHidden(member.row, true)) return false;
    for (const member of members) {
      if (member.kind === 'title') removeTitle(member.title.id);
      else if (member.kind === 'layer' && isTwin(member.row) && !deleteDuplicate(member.row)) return false;
    }
    const laid = members.filter((member): member is LaidMember => member.kind === 'laid');
    if (
      laid.length > 0 &&
      changeLaid(uiText('Delete'), (record) => laid.reduce((now, member) => removeLaidItem(now, member.item.id), record)) === null
    )
      return false;
    return true;
  });
  if (done) announce(deleted === 0 ? words.hiddenCount(hidden.length) : hidden.length === 0 ? words.deletedCount(deleted) : words.hiddenDeleted(hidden.length, deleted));
}

/** ⌥A, ⌥H…: lines the members up on an edge or middle of the box round them all. */
export function alignGroup(action: AlignAction | 'across' | 'down'): void {
  const world = groupWorld();
  const members = groupMembers(world);
  if (!members.some(isPlaced)) return void toast.add({ title: words.CANT_MOVE_THESE });
  const boxes = members.map((member) => member.box);
  const spaced = action === 'across' || action === 'down';
  if (spaced && (boxes.length < 3 || !members.every(isPlaced)))
    return void toast.add({ title: uiText('Select at least three movable objects.') });
  const offsets = spaced
    ? distributeOffsets(boxes, action === 'across' ? 'x' : 'y')
    : alignOffsets(
        boxes.map((box) => ({ left: box.x, top: box.y, width: box.w, height: box.h })),
        action,
      );
  const label = spaced ? uiText('Distribute objects') : layerWords.undoLabel(PLACE_LABELS.move);
  const done = joinUndo(label, () => {
    const planned: Planned = { layers: [], titles: [], laid: [] };
    members.forEach((member, index) => {
      const offset = offsets[index]!;
      if (!offset.dx && !offset.dy) return;
      const to = landing(member, { k: 1, x: offset.dx, y: offset.dy }, world.film);
      if (member.kind === 'layer') {
        if (member.placed !== null && to.stand !== undefined) planned.layers.push({ member, to });
      } else if (member.kind === 'title') planned.titles.push({ member, to });
      else planned.laid.push({ member, to });
    });
    const changes = layerChanges(planned.layers);
    if (changes.length > 0 && !setLayerProperties(changes, label)) return false;
    for (const { member, to } of planned.titles) setTitle(member.title.id, to.title!);
    if (planned.laid.length > 0 && changeLaid(label, (record) => laidMoved(record, planned.laid)) === null) return false;
    return true;
  });
  if (done)
    announce(!spaced ? alignInfo(action).done : action === 'across' ? uiText('Distributed horizontally') : uiText('Distributed vertically'));
}

export { SAME_VIEW };
