/**
 * The layers of the stretch on show as a tree: each row's icon, label and words, an eye that hides it by hand, and
 * the keys of a tree (arrows move and open, Enter or Space picks, Escape lets the pick go).
 */

import { uiText } from '../i18n/labels.ts';
import { useEffect, useId, useMemo, useRef, useState, type KeyboardEvent, type ReactElement } from 'react';
import {
  Boxes,
  ChevronRight,
  Circle,
  Eye,
  EyeOff,
  Frame,
  Lock,
  Group,
  Image as ImageIcon,
  Minus,
  Pentagon,
  Shapes,
  Spline,
  Square,
  Type,
  type LucideIcon,
} from 'lucide-react';
import { IconButton, cn } from '@openartifactsai/ui';
import { announce } from '@openartifactsai/editor-kit';
import { findLayer, isLayerOnAt, type PlacedLayer } from '@openartifactsai/motion-stage/layers';
import type { LayerRow } from '@openartifactsai/motion-stage/protocol';
import { entryCounts } from './entry.ts';
import { deselectLayer, pickLayer } from './reader.ts';
import { toggleFromList } from '../group/controller.ts';
import { pickOfRow } from '../group/members.ts';
import { samePick } from '../group/picks.ts';
import { useGroup } from '../group/store.ts';
import { rowEntry, setLayerProperty } from './retouch.ts';
import { liveKey, setNear, setOpen, useLayers } from './store.ts';
import { THUMB_SIZE } from './thumb-picture.ts';
import { useThumbOf } from './thumbs.ts';
import { holdersOf, isTextNamed, joinLabel, layerAccessibleLabel, layerIconKind, layerShortLabel, layerSummary, layerToggleName, layerTypeLabel, showsLayerCaretColumn, siblingsOf, visibleLayers, type LayerIconKind } from './tree.ts';
import { UNLOCK } from '../objects/words.ts';
import { lockLayer } from './layer-actions.ts';
import { LayerMenu, type LayerMenuAt } from './LayerMenu.tsx';
import { isLocked } from './place-edit.ts';
import { appearanceRow } from './tints.ts';
import * as words from './words.ts';

/** The layer's small picture once it is drawn; its kind's icon until then. */
function LayerThumb({ row, Icon }: { row: LayerRow; Icon: LucideIcon }): ReactElement {
  const url = useThumbOf(row);
  return (
    <span aria-hidden className="inline-flex shrink-0 items-center justify-center" style={{ width: THUMB_SIZE, height: THUMB_SIZE }}>
      {url === undefined ? (
        <Icon className="size-3.5 text-fg-subtle" />
      ) : (
        <img src={url} alt="" draggable={false} width={THUMB_SIZE} height={THUMB_SIZE} className="block rounded bg-fg/5 outline outline-1 -outline-offset-1 outline-fg/10" />
      )}
    </span>
  );
}

const ICONS: Readonly<Record<LayerIconKind, LucideIcon>> = {
  text: Type,
  image: ImageIcon,
  rectangle: Square,
  oval: Circle,
  group: Group,
  pack: Boxes,
  ground: Frame,
  line: Minus,
  path: Spline,
  polygon: Pentagon,
  graphic: Shapes,
};

/** Whether a row is hidden by hand: by what is being dragged, the record's entry for it, else the reading. */
export function rowHidden(row: LayerRow): boolean {
  const live = useLayers.getState().live.get(liveKey(row.id, 'hidden'));
  if (live !== undefined) return live === 1;
  const look = row.look;
  if (look !== null) {
    const entry = rowEntry(row, look);
    if (entry !== null) return entryCounts(entry, look, 'hidden', useLayers.getState().touched);
    if (look.entry !== null) return false;
  }
  return row.hidden === 'own';
}

/** The eye is offered where hiding by hand would hold: a layer the stage can find again, shown by the film, not inside a hidden one. */
const eyeOffered = (row: LayerRow, inHidden: boolean): boolean =>
  row.kind !== 'ground' && row.look !== null && row.look.hidden === 0 && row.look.kin !== null && !/[+*]/.test(row.id) && !inHidden && row.hidden !== 'held';

export function LayerList({ rows, at, retouchable }: { rows: readonly LayerRow[]; at: number; retouchable: boolean }): ReactElement {
  const pickedId = useLayers((s) => s.pickedId);
  const grouped = useGroup((s) => s.members);
  const carried = useLayers((s) => s.carried);
  const nearId = useLayers((s) => s.nearId);
  const hintId = useId();
  const open = useLayers((s) => s.open);
  // Read so the eyes follow writes made since the reading.
  useLayers((s) => s.touched);
  useLayers((s) => s.seen);
  useLayers((s) => s.live);
  const tree = useRef<HTMLDivElement>(null);
  const shown = useMemo(() => visibleLayers(rows, open), [rows, open]);
  const [focusId, setFocusId] = useState<string | null>(null);
  const [menu, setMenu] = useState<LayerMenuAt | null>(null);
  const current = shown.find((placed) => placed.row.id === (focusId ?? pickedId))?.row.id ?? shown[0]?.row.id ?? null;
  // A closed row that holds the pick stands for it.
  const overId = holdersOf(rows, pickedId).find((id) => !open.has(id)) ?? null;

  const saidFor = useRef(pickedId);
  useEffect(() => {
    const before = saidFor.current;
    saidFor.current = pickedId;
    if (pickedId === null || pickedId === before || pickedId === carried) return;
    const row = findLayer(rows, pickedId);
    if (row !== null && document.activeElement?.closest('[data-video-text]') == null) announce(words.layerSelected(layerAccessibleLabel(row)));
    // Only a new pick is said, once.
  }, [pickedId]);

  useEffect(() => {
    if (pickedId === null || tree.current === null) return;
    tree.current.querySelector<HTMLElement>(`[data-layer="${CSS.escape(pickedId)}"]`)?.scrollIntoView({ block: 'nearest' });
  }, [pickedId]);

  const focusRow = (id: string | undefined): void => {
    if (id === undefined) return;
    setFocusId(id);
    tree.current?.querySelector<HTMLElement>(`[data-layer="${CSS.escape(id)}"]`)?.focus();
  };

  const openMenu = (row: LayerRow, x: number, y: number): void => {
    if (!retouchable) return;
    if (row.id !== pickedId) pickLayer(row, 'keep');
    setFocusId(row.id);
    setMenu({ x, y, row, on: 'row' });
  };

  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>): void => {
    if (event.metaKey || event.ctrlKey || event.altKey) return;
    if (event.key === 'ContextMenu' || (event.key === 'F10' && event.shiftKey)) {
      const row = shown.find((placed) => placed.row.id === current)?.row;
      const element = row === undefined ? null : tree.current?.querySelector<HTMLElement>(`[data-layer="${CSS.escape(row.id)}"]`);
      if (row === undefined || element == null) return;
      event.preventDefault();
      const box = element.getBoundingClientRect();
      openMenu(row, box.left + box.width / 2, box.bottom);
      return;
    }
    // A row's buttons (the eye) take their own Enter and Space.
    if ((event.key === 'Enter' || event.key === ' ') && event.target instanceof Element && event.target.closest('button') !== null) return;
    const index = shown.findIndex((placed) => placed.row.id === current);
    const placed = shown[index];
    if (placed === undefined) return;
    const row = placed.row;
    const hasKids = row.kids.length > 0;
    let handled = true;
    if (event.key === 'ArrowDown') focusRow(shown[index + 1]?.row.id);
    else if (event.key === 'ArrowUp') focusRow(shown[index - 1]?.row.id);
    else if (event.key === 'Home') focusRow(shown[0]?.row.id);
    else if (event.key === 'End') focusRow(shown[shown.length - 1]?.row.id);
    else if (event.key === 'ArrowRight') {
      if (hasKids && open.has(row.id)) focusRow(row.kids[0]?.id);
      else if (hasKids) setOpen(row.id, true);
    } else if (event.key === 'ArrowLeft') {
      if (hasKids && open.has(row.id)) setOpen(row.id, false);
      else focusRow(placed.ups[placed.ups.length - 1]?.id);
    } else if (event.key === 'Enter' || event.key === ' ') pickLayer(row);
    else if (event.key === 'Escape') {
      handled = deselectLayer();
      if (handled && pickedId !== row.id) announce(words.NOTHING_SELECTED);
    }
    else handled = false;
    if (handled) {
      event.preventDefault();
      event.stopPropagation();
    }
  };

  return (
    <div ref={tree} role="tree" aria-label={words.LAYER_TREE_LABEL} className="flex flex-col py-0.5" onKeyDown={onKeyDown} onMouseLeave={() => setNear(null)} data-layers-tree="">
      <span id={hintId} hidden>
        {words.ESCAPE_DESELECTS}
      </span>
      {shown.map((placed) => (
        <LayerItem
          key={placed.row.id}
          placed={placed}
          siblings={siblingsOf(rows, placed)}
          at={at}
          picked={placed.row.id === pickedId || grouped.some((pick) => samePick(pick, pickOfRow(placed.row)))}
          over={placed.row.id === overId}
          hintId={hintId}
          allRows={rows}
          near={placed.row.id === nearId}
          open={open.has(placed.row.id)}
          tabbable={placed.row.id === current}
          retouchable={retouchable}
          onFocus={() => setFocusId(placed.row.id)}
          onMenu={(x, y) => openMenu(placed.row, x, y)}
        />
      ))}
      {menu !== null ? (
        <LayerMenu
          at={menu}
          hidden={rowHidden(menu.row)}
          onProperties={() => undefined}
          onClose={() => {
            const id = menu.row.id;
            setMenu(null);
            requestAnimationFrame(() => tree.current?.querySelector<HTMLElement>(`[data-layer="${CSS.escape(id)}"]`)?.focus({ preventScroll: true }));
          }}
        />
      ) : null}
    </div>
  );
}

function LayerItem({
  placed,
  siblings,
  at,
  picked,
  over,
  hintId,
  allRows,
  near,
  open,
  tabbable,
  retouchable,
  onFocus,
  onMenu,
}: {
  placed: PlacedLayer;
  siblings: readonly LayerRow[];
  at: number;
  picked: boolean;
  over: boolean;
  hintId: string;
  allRows: readonly LayerRow[];
  near: boolean;
  open: boolean;
  tabbable: boolean;
  retouchable: boolean;
  onFocus: () => void;
  onMenu: (x: number, y: number) => void;
}): ReactElement {
  const { row, ups } = placed;
  const hasKids = row.kids.length > 0;
  const showsCarets = showsLayerCaretColumn(ups.length, siblings);
  const inHidden = row.hidden === 'held' || ups.some((up) => rowHidden(up));
  const under = row.hidden === 'held' ? findLayer(allRows, row.under) : null;
  const hiddenUp = row.hidden === 'held' ? (under !== null && rowHidden(under) ? under : null) : (ups.find((up) => rowHidden(up)) ?? null);
  const hidden = rowHidden(row);
  const off = row.box === null || !isLayerOnAt(row, at);
  const Icon = ICONS[layerIconKind(row)];
  const type = layerTypeLabel(row);
  const summary = layerSummary(row);
  const [rowName, rowWords] = isTextNamed(row) ? [summary, ''] : [type, summary];
  const toggleName = layerToggleName(row, siblings);
  const offered = retouchable && eyeOffered(row, inHidden);
  const locked = row.look !== null && isLocked(appearanceRow(row));
  const label = joinLabel([
    rowName,
    rowWords,
    hidden ? words.HIDDEN_ROW : '',
    locked ? words.LOCKED_ROW : '',
    off ? words.OFF_PICTURE : '',
    hiddenUp !== null ? words.inHiddenLayer(layerShortLabel(hiddenUp)) : inHidden ? words.IN_HIDDEN_LAYER : '',
    over ? words.CONTAINS_PICKED : '',
  ]);

  const toggle = (): void => {
    if (row.look === null) return;
    setLayerProperty({ row, look: row.look, property: 'hidden', v: hidden ? null : 1 }, hidden ? words.UNDO_SHOW : words.UNDO_HIDE);
  };

  return (
    <div
      role="treeitem"
      aria-level={ups.length + 1}
      aria-posinset={siblings.indexOf(row) + 1}
      aria-setsize={siblings.length}
      aria-expanded={hasKids ? open : undefined}
      aria-selected={picked}
      aria-label={label}
      aria-describedby={picked || over ? hintId : undefined}
      tabIndex={tabbable ? 0 : -1}
      data-layer={row.id}
      className={cn(
        'group flex h-7 cursor-default select-none items-center rounded-control pr-1 text-xs outline-none focus-visible:outline-2 focus-visible:outline-accent',
        picked ? 'bg-accent-soft font-medium text-fg' : near ? 'bg-surface-2 text-fg' : 'text-fg-muted hover:bg-surface-2',
      )}
      style={{ paddingLeft: 6 + 16 * ups.length + (showsCarets ? 0 : 2) }}
      onClick={(event) => (event.shiftKey && toggleFromList(pickOfRow(row)) ? undefined : pickLayer(row))}
      onMouseEnter={() => setNear(row.id)}
      onFocus={onFocus}
      onContextMenu={(event) => {
        if (!retouchable || (event.nativeEvent as PointerEvent).pointerType === 'touch') return;
        event.preventDefault();
        onMenu(event.clientX, event.clientY);
      }}
    >
      {hasKids ? (
        <button
          type="button"
          tabIndex={-1}
          aria-label={`${open ? uiText('Collapse') : uiText('Expand')} ${layerAccessibleLabel(row)}`}
          className="flex size-5 shrink-0 items-center justify-center rounded text-fg-subtle hover:text-fg"
          onClick={(event) => {
            event.stopPropagation();
            setOpen(row.id, !open);
          }}
        >
          <ChevronRight className={cn('size-3 transition-transform', open ? 'rotate-90' : 'rotate-0')} />
        </button>
      ) : showsCarets ? (
        <span aria-hidden className="w-5 shrink-0" />
      ) : null}
      <span className={cn('flex min-w-0 flex-1 items-center gap-1.5', hidden || inHidden ? 'opacity-50' : 'opacity-100')}>
        <LayerThumb row={row} Icon={Icon} />
        <span dir="auto" className={cn('min-w-0 flex-initial truncate', off && !picked ? 'text-fg-subtle' : undefined)} title={rowName}>
          {rowName}
        </span>
        {rowWords !== '' ? <span className="min-w-0 flex-1 truncate font-normal text-fg-subtle">{rowWords}</span> : null}
      </span>
      {locked ? (
        <span className="shrink-0" onClick={(event) => event.stopPropagation()}>
          <IconButton
            size="sm"
            label={words.unlockLayer(layerAccessibleLabel(row))}
            title={UNLOCK}
            noTooltip
            tabIndex={tabbable ? 0 : -1}
            data-layer-lock=""
            icon={<Lock className="size-3.5" />}
            onClick={(event) => {
              (event.currentTarget.closest('[data-layer]') as HTMLElement | null)?.focus();
              lockLayer(row, false);
            }}
          />
        </span>
      ) : null}
      {offered ? (
        <span className={cn('shrink-0', hidden ? 'opacity-100' : 'opacity-0 group-hover:opacity-100 group-focus-within:opacity-100')} onClick={(event) => event.stopPropagation()}>
          <IconButton
            size="sm"
            label={hidden ? words.showLayer(toggleName) : words.hideLayer(toggleName)}
            title={hidden ? words.SHOW : words.HIDE}
            noTooltip
            tabIndex={tabbable ? 0 : -1}
            icon={hidden ? <EyeOff className="size-3.5" /> : <Eye className="size-3.5" />}
            onClick={toggle}
          />
        </span>
      ) : null}
    </div>
  );
}
