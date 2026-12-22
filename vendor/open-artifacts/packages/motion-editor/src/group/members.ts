import { shapeBounds } from '@openartifactsai/motion-core';
/**
 * The things of a group as they are now, and where each goes under a view: layers through their place, titles by
 * their middle and size, laid things by their box.
 */

import { keepTitleInFrame, laidSpan, MAX_HAND_TITLE_SIZE, MIN_HAND_TITLE_SIZE, MIN_LAID_BOX_SIDE, type HandTitle, type LaidBox, type LaidItem } from '@openartifactsai/motion-core';
import { findLayer, flattenLayers } from '@openartifactsai/motion-stage/layers';
import type { LayerRow, TitleBox } from '@openartifactsai/motion-stage/protocol';
import { laidEndNow, laidParts, shownLaid } from '../laid/state.ts';
import { editsHold } from '../layers/copies.ts';
import { isLocked, placeReader } from '../layers/place-edit.ts';
import { boxAt, middleAt, moveTo, placedOf, SCALE_RANGE, shownTurn, standOf, turnedBounds, type FilmSize, type Placed, type Stand } from '../layers/place.ts';
import { useLayers } from '../layers/store.ts';
import { appearanceRow } from '../layers/tints.ts';
import { usePlayback } from '../stores/playback.ts';
import { allTitlesNow, titleSceneAt, useTitles } from '../titles/store.ts';
import { coversFilm, viewRect, type Pick, type Rect, type SizeRoom, type View } from './picks.ts';

/** What the group is drawn from: the film's size and what is on the picture now. */
export interface GroupWorld {
  film: FilmSize;
  rows: readonly LayerRow[] | null;
  titles: readonly HandTitle[];
  sizes: ReadonlyMap<string, TitleBox>;
  laid: readonly LaidItem[];
  /** Changes by hand hold at the moment on show. */
  holds: boolean;
}

interface Base {
  pick: Pick;
  /** Its box on the picture now, in film pixels. */
  box: Rect;
}

export interface LayerMember extends Base {
  kind: 'layer';
  row: LayerRow;
  /** The row a change is written on. */
  target: LayerRow;
  /** Null: it cannot be moved here (only its ring follows). */
  placed: Placed | null;
  stand: Stand | null;
}

export interface TitleMember extends Base {
  kind: 'title';
  title: HandTitle;
  size: TitleBox;
}

export interface LaidMember extends Base {
  kind: 'laid';
  item: LaidItem;
}

export type Member = LayerMember | TitleMember | LaidMember;

/** Where a member lands. */
export interface Landing {
  box: Rect;
  /** The box drawn round it, turned as it is. */
  ring: Rect & { turn: number; ox: number; oy: number };
  stand?: Stand;
  title?: { x: number; y: number; size: number };
  laid?: LaidBox;
}

const rectOf = ([x, y, w, h]: readonly [number, number, number, number]): Rect => ({ x, y, w, h });

/** The titles on the picture now. */
export function titlesOnPicture(time: number): HandTitle[] {
  const scene = titleSceneAt(time);
  return allTitlesNow().filter((title) => title.scene === scene && title.hidden !== true);
}

/** The laid things on the picture now (sounds aside). */
export function laidOnPicture(time: number): LaidItem[] {
  const parts = laidParts();
  const end = laidEndNow(shownLaid(), parts);
  return shownLaid().items.filter((item) => {
    if (item.kind === 'sound' || item.hidden === true) return false;
    const span = laidSpan(item, parts, end);
    return span !== null && time >= span.start && time < span.end;
  });
}

export function worldNow(film: FilmSize): GroupWorld {
  const time = usePlayback.getState().time;
  const report = useLayers.getState().report;
  return {
    film,
    rows: report !== null && report.at === time ? report.rows : null,
    titles: titlesOnPicture(time),
    sizes: useTitles.getState().boxes,
    laid: laidOnPicture(time),
    holds: editsHold(),
  };
}

/** The row a layer pick names: by row id, or a duplicate by its entry. */
export function rowOfPick(rows: readonly LayerRow[] | null, pick: Pick): LayerRow | null {
  if (pick.kind === 'layer') return findLayer(rows, pick.id);
  if (pick.kind !== 'copy') return null;
  return flattenLayers(rows).find((row) => row.look?.twin === true && row.look.entry === pick.id) ?? null;
}

/** The pick of a row: a duplicate goes by its entry, which stays when the layers are read again. */
export const pickOfRow = (row: LayerRow): Pick => (row.look?.twin === true && row.look.entry != null ? { kind: 'copy', id: row.look.entry } : { kind: 'layer', id: row.id });

const titleRectAt = (at: { x: number; y: number }, size: { w: number; h: number }, film: FilmSize): Rect => {
  const kept = keepTitleInFrame(at, size, film);
  return { x: kept.x * film.width - size.w / 2, y: kept.y * film.height - size.h / 2, w: size.w, h: size.h };
};

/** The members the picks name, as they are now; `hidden` keeps hidden layers (for removing). */
export function collect(picks: readonly Pick[], world: GroupWorld, hidden = false): Member[] {
  const { film } = world;
  return picks.flatMap((pick): Member[] => {
    if (pick.kind === 'title') {
      const title = world.titles.find((each) => each.id === pick.id);
      const size = world.sizes.get(pick.id);
      return title === undefined || size === undefined ? [] : [{ kind: 'title', pick, title, size, box: titleRectAt(title, size, film) }];
    }
    if (pick.kind === 'laid') {
      const item = world.laid.find((each) => each.id === pick.id);
      if (item === undefined) return [];
      return [{ kind: 'laid', pick, item, box: shapeBounds(item, film) }];
    }
    const row = rowOfPick(world.rows, pick);
    const seen = row?.wordsBox ?? row?.box ?? null;
    if (row === null || seen === null || (row.hidden !== false && !hidden)) return [];
    const target = appearanceRow(row);
    const placed = world.holds ? placedOf(target, film) : null;
    if (placed === null || !placed.moves) return [{ kind: 'layer', pick, row, target, placed: null, stand: null, box: rectOf(seen) }];
    const stand = standOf(target, placed, placeReader(target));
    return [{ kind: 'layer', pick, row, target, placed, stand, box: turnedBounds(placed, stand) }];
  });
}

/** A member that moves with the group (a layer the page cannot place only shows its ring). */
export const isPlaced = (member: Member): boolean => member.kind !== 'layer' || member.placed !== null;

/** Whether a pick may be moved at all (nothing locked). */
export function isMovable(pick: Pick, world: GroupWorld): boolean {
  if (pick.kind === 'title') return world.titles.every((title) => title.id !== pick.id || title.locked !== true);
  if (pick.kind === 'laid') return world.laid.every((item) => item.id !== pick.id || item.locked !== true);
  const row = rowOfPick(world.rows, pick);
  return row === null || !isLocked(appearanceRow(row));
}

const plainRing = (box: Rect): Landing['ring'] => ({ ...box, turn: 0, ox: 0.5, oy: 0.5 });

/** Where a member lands under `view`. */
export function landing(member: Member, view: View, film: FilmSize): Landing {
  if (member.kind === 'title') {
    const size = { w: member.size.w * view.k, h: member.size.h * view.k };
    const middle = viewRect(view, member.box, { w: 0, h: 0 });
    const at = keepTitleInFrame({ x: middle.x / film.width, y: middle.y / film.height }, size, film);
    const box = titleRectAt(at, size, film);
    return { box, ring: plainRing(box), title: { ...at, size: member.title.size * view.k } };
  }
  if (member.kind === 'laid') {
    const raw = member.item.box;
    const endBox =
      member.item.bend && raw ? { x: raw.x * film.width, y: raw.y * film.height, w: raw.w * film.width, h: raw.h * film.height } : member.box;
    const box = viewRect(view, endBox, {
      w: Math.max(endBox.w * view.k, MIN_LAID_BOX_SIDE * film.width),
      h: Math.max(endBox.h * view.k, MIN_LAID_BOX_SIDE * film.height),
    });
    const laid =
      raw && view.k === 1
        ? { ...raw, x: raw.x + view.x / film.width, y: raw.y + view.y / film.height }
        : { x: box.x / film.width, y: box.y / film.height, w: box.w / film.width, h: box.h / film.height };
    const rendered = shapeBounds({ ...member.item, box: laid }, film);
    return { box: rendered, ring: plainRing(rendered), laid };
  }
  const { placed, stand } = member;
  if (placed === null || stand === null) {
    const box = viewRect(view, member.box);
    return { box, ring: plainRing(box) };
  }
  const sized = placed.scales && view.k !== 1 ? { ...stand, size: Math.round(stand.size * view.k * 1e4) / 1e4 } : stand;
  const grown = boxAt(placed, sized);
  const to = viewRect(view, boxAt(placed, stand), { w: grown.w, h: grown.h });
  const moved = moveTo(placed, sized, to.x, to.y, film);
  const ring = boxAt(placed, moved);
  const about = middleAt(placed, moved);
  return {
    box: turnedBounds(placed, moved),
    ring: { ...ring, turn: shownTurn(placed, moved.turn), ox: (about.x - ring.x) / ring.w, oy: (about.y - ring.y) / ring.h },
    stand: moved,
  };
}

/** How small and large each member may be scaled. */
export function sizeRooms(members: readonly Member[]): SizeRoom[] {
  return members.flatMap((member): SizeRoom[] => {
    if (member.kind === 'title') return [[member.title.size, MIN_HAND_TITLE_SIZE, member.title.size, MAX_HAND_TITLE_SIZE]];
    if (member.kind === 'laid') {
      const box = member.item.box ?? { x: 0, y: 0, w: 1, h: 1 };
      return [[Math.min(box.w, box.h), MIN_LAID_BOX_SIDE, Math.max(box.w, box.h), 2]];
    }
    return member.placed?.scales === true && member.stand !== null ? [[member.stand.size, SCALE_RANGE[0], member.stand.size, SCALE_RANGE[1]]] : [];
  });
}

/** The backdrop: a press on it sweeps rather than picks. */
export const isBackdrop = (member: Member, film: FilmSize): boolean => !isPlaced(member) && coversFilm(member.box, film);
