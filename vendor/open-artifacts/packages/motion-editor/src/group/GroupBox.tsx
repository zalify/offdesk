/**
 * A group on the picture: a ring round each thing in it, a box round them all with a corner at each end to scale them
 * and the inside to move them, the box being swept, the Selection bar (Align, Comment, Properties) and the group's menu.
 */

import { uiText } from '../i18n/labels.ts';
import { useLayoutEffect, useRef, useState, type ReactElement } from 'react';
import {
  AlignHorizontalSpaceBetween,
  AlignVerticalSpaceBetween,
  AlignCenterHorizontal,
  AlignCenterVertical,
  AlignEndHorizontal,
  AlignEndVertical,
  AlignStartHorizontal,
  AlignStartVertical,
  MessageSquarePlus,
  SlidersHorizontal,
} from 'lucide-react';
import { ALIGN_ACTIONS, alignShortcut, type AlignAction } from '@openartifactsai/editor-kit';
import { ChromeButton, ChromeMenu, ChromeMenuItem, FoldDivider, FoldGroup, FoldToolbar, TipButton, TipGroup } from '@openartifactsai/editor-kit/react';
import { Menu, MenuItem, MenuSeparator } from '@openartifactsai/ui';
import { boxAnchorAt, filmMomentOf } from '../comments/anchor-place.ts';
import { draftComment, useComments } from '../comments/comments.ts';
import { PROPERTIES } from '../objects/words.ts';
import { HANDLES } from '../laid/words.ts';
import { placeTextBar, type TextBarPlace } from '../layers/text-bar-place.ts';
import { useLayers } from '../layers/store.ts';
import * as layerWords from '../layers/words.ts';
import { useLaidUi } from '../laid/state.ts';
import type { StageOverlayContext } from '../player/overlays.ts';
import { useFilm } from '../stores/film.ts';
import { usePlayback } from '../stores/playback.ts';
import { useUi } from '../stores/ui.ts';
import { useTitles } from '../titles/store.ts';
import { TWEAKS_PANEL } from '../tweaks/panel-id.ts';
import { alignGroup, copiesAll, duplicateGroup, groupBox, groupWorld, removeGroup, removesAll, selectAll } from './actions.ts';
import { collect, isPlaced, landing } from './members.ts';
import { GROUP_CORNERS, SAME_VIEW, type Rect } from './picks.ts';
import { useGroup } from './store.ts';
import * as words from './words.ts';

const ALIGN_ICONS: Record<AlignAction, ReactElement> = {
  left: <AlignStartVertical className="size-4" />,
  hcenter: <AlignCenterVertical className="size-4" />,
  right: <AlignEndVertical className="size-4" />,
  top: <AlignStartHorizontal className="size-4" />,
  vcenter: <AlignCenterHorizontal className="size-4" />,
  bottom: <AlignEndHorizontal className="size-4" />,
};

const HANDLE_PX = 10;

const focusMove = (): void => document.querySelector<HTMLElement>('[data-group-move]')?.focus({ preventScroll: true });

function SelectionBar({ box, view, onComment }: { box: Rect; view: { width: number; height: number }; onComment: (() => void) | null }): ReactElement {
  const bar = useRef<HTMLDivElement | null>(null);
  const [place, setPlace] = useState<TextBarPlace | null>(null);
  const world = groupWorld();
  const members = collect(useGroup.getState().members, world);
  const refused = members.some(isPlaced) ? null : words.CANT_MOVE_THESE;
  useLayoutEffect(() => {
    const element = bar.current;
    if (element === null) return;
    const measure = (): void => {
      const next = placeTextBar(view, { width: element.offsetWidth, height: element.offsetHeight }, { left: box.x, top: box.y, right: box.x + box.w, bottom: box.y + box.h });
      setPlace((was) => (was !== null && (Object.keys(next) as (keyof TextBarPlace)[]).every((key) => was[key] === next[key]) ? was : next));
    };
    measure();
    const observer = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(measure);
    observer?.observe(element);
    return () => observer?.disconnect();
  }, [box.x, box.y, box.w, box.h, view.width, view.height]);
  // A bar that goes away with the focus in it hands the keys back to the group.
  useLayoutEffect(() => {
    const element = bar.current;
    return () => void (element?.contains(document.activeElement) === true && document.hasFocus() && focusMove());
  }, []);
  return (
    <TipGroup>
      <FoldToolbar
        ref={bar}
        aria-label={words.SELECTION}
        data-group-bar=""
        className="absolute z-[8] w-max"
        style={place === null ? { left: 0, top: 0, visibility: 'hidden' } : { left: place.left, top: place.top }}
        placed={place?.placed ?? 'above'}
        limit={place?.most ?? Math.max(0, view.width - 16)}
        onKeyDownCapture={(event) => {
          // Keys from the Align menu reach here through its portal: those are the menu's own.
          if (event.key !== 'Escape' || event.repeat || !event.currentTarget.contains(event.target as Node)) return;
          event.preventDefault();
          event.stopPropagation();
          focusMove();
        }}
      >
        <FoldGroup>
          <ChromeMenu
            side="top"
            tip={{ label: refused === null ? words.ALIGN : words.alignRefused(refused) }}
            trigger={
              <ChromeButton square aria-label={words.ALIGN} data-group-align="" aria-disabled={refused !== null ? true : undefined}>
                {ALIGN_ICONS.left}
              </ChromeButton>
            }
          >
            {ALIGN_ACTIONS.map(({ action, label }) => (
              <ChromeMenuItem key={action} icon={ALIGN_ICONS[action]} shortcut={alignShortcut(action)} disabled={refused !== null} title={refused ?? undefined} onSelect={() => alignGroup(action)}>
                {label}
              </ChromeMenuItem>
            ))}
            {members.length >= 3 && (
              <>
                <MenuSeparator />
                <ChromeMenuItem
                  icon={<AlignHorizontalSpaceBetween className="size-4" />}
                  disabled={!members.every(isPlaced)}
                  onSelect={() => alignGroup('across')}
                >
                  {uiText('Distribute horizontally')}
                </ChromeMenuItem>
                <ChromeMenuItem
                  icon={<AlignVerticalSpaceBetween className="size-4" />}
                  disabled={!members.every(isPlaced)}
                  onSelect={() => alignGroup('down')}
                >
                  {uiText('Distribute vertically')}
                </ChromeMenuItem>
              </>
            )}
          </ChromeMenu>
        </FoldGroup>
        <FoldDivider />
        <FoldGroup tail>
          {onComment !== null ? (
            <TipButton square tip={words.COMMENT_ON_THESE} aria-label={words.COMMENT_ON_THESE} data-group-comment="" onClick={onComment}>
              <MessageSquarePlus className="size-4" />
            </TipButton>
          ) : null}
          <TipButton square tip={PROPERTIES} aria-label={PROPERTIES} onClick={() => useUi.getState().openPanel(TWEAKS_PANEL)}>
            <SlidersHorizontal className="size-4" />
          </TipButton>
        </FoldGroup>
      </FoldToolbar>
    </TipGroup>
  );
}

function GroupMenu({ at, count, layers, hiding }: { at: { x: number; y: number }; count: number; layers: number; hiding: boolean }): ReactElement {
  const world = groupWorld();
  const members = collect(useGroup.getState().members, world, true);
  const noCopy = copiesAll(members) ? null : words.CANT_DUPLICATE_ONE;
  const noRemove = removesAll(members, world) ? null : words.CANT_HIDE_ONE;
  const close = (): void => {
    useGroup.setState({ menu: null });
    requestAnimationFrame(() => (document.querySelector<HTMLElement>('[data-group-move]') ?? document.querySelector<HTMLElement>('[data-video-play]'))?.focus({ preventScroll: true }));
  };
  const last = layers === 0 ? uiText('Delete') : hiding ? layerWords.HIDE : words.REMOVE;
  return (
    <Menu
      open
      at={at}
      onOpenChange={(next) => (next ? undefined : close())}
      trigger={<span aria-hidden="true" className="pointer-events-none fixed size-0" style={{ left: at.x, top: at.y }} />}
    >
      <div role="none" aria-label={words.objectActions(count)} data-group-menu="">
        <MenuItem keys={{ mod: true, key: 'D' }} hintOnly disabled={noCopy !== null} title={noCopy ?? undefined} onSelect={duplicateGroup}>
          {layerWords.UNDO_DUPLICATE}
        </MenuItem>
        <MenuItem keys={{ mod: true, key: 'A' }} hintOnly onSelect={selectAll}>
          {words.SELECT_ALL}
        </MenuItem>
        <MenuSeparator />
        <MenuItem keys={{ key: '⌫' }} hintOnly disabled={noRemove !== null} title={noRemove ?? undefined} onSelect={removeGroup}>
          {last}
        </MenuItem>
      </div>
    </Menu>
  );
}

export function GroupBox({ context }: { context: StageOverlayContext }): ReactElement | null {
  const { scale, filmWidth, filmHeight } = context;
  const members = useGroup((s) => s.members);
  const sweep = useGroup((s) => s.sweep);
  const live = useGroup((s) => s.live);
  const menu = useGroup((s) => s.menu);
  useLayers((s) => s.report);
  useLayers((s) => s.live);
  useTitles((s) => s.boxes);
  useLaidUi((s) => s.draft);
  useFilm((s) => s.revision);
  const playing = usePlayback((s) => s.playing);
  const commenting = useComments((s) => s.on);
  const box = useRef<HTMLDivElement | null>(null);
  const film = { width: filmWidth, height: filmHeight };
  const world = groupWorld();
  const carried = live !== null && live.of === members;
  const found = carried ? [...live.base] : collect(members, world);
  const view = carried ? live.by : SAME_VIEW;
  const around = groupBox(found, view, film);
  const shown = found.length > 0 && sweep === null && around !== null && !playing;
  useLayoutEffect(() => {
    if (!shown) return;
    const focus = document.activeElement;
    if (document.hasFocus() && focus?.closest('[role="complementary"], [role="dialog"], [data-video-panel], input, textarea, [data-group-box], [data-group-bar]') == null) focusMove();
  }, [shown]);
  if (playing || (found.length === 0 && sweep === null)) return null;
  const px = (rect: Rect) => ({ left: rect.x * scale, top: rect.y * scale, width: rect.w * scale, height: rect.h * scale });
  const layers = found.filter((member) => member.pick.kind === 'layer').length;
  const hiding = layers === found.length;
  const onComment = commenting
    ? null
    : around === null
      ? null
      : () => {
          const time = usePlayback.getState().time;
          draftComment(boxAnchorAt({ x: around.x, y: around.y }, { x: around.x + around.w, y: around.y + around.h }, film, filmMomentOf(useFilm.getState().clock, time)));
        };
  return (
    <div className="absolute inset-0 z-[9]" style={{ pointerEvents: 'none' }} data-group="">
      {found.map((member) => {
        const ring = landing(member, view, film).ring;
        return (
          <div
            key={`${member.pick.kind} ${member.pick.id}`}
            aria-hidden="true"
            data-group-member=""
            className="absolute rounded-[2px] border border-dashed border-chrome-accent"
            style={{ ...px(ring), rotate: `${ring.turn}deg`, transformOrigin: `${ring.ox * 100}% ${ring.oy * 100}%`, pointerEvents: 'none' }}
          />
        );
      })}
      {shown && around !== null ? (
        <div
          ref={box}
          role="application"
          aria-label={words.selectedCount(found.length)}
          data-group-box=""
          data-live={live !== null && live.keys === undefined ? '' : undefined}
          className="absolute outline-2 outline-chrome-accent"
          style={{ ...px(around), pointerEvents: 'none' }}
          onContextMenu={(event) => {
            event.preventDefault();
            useGroup.setState({ menu: { x: event.clientX, y: event.clientY } });
          }}
        >
          <button type="button" aria-label={words.MOVE} data-group-move="" className="absolute inset-0 cursor-move outline-none" style={{ pointerEvents: 'auto', touchAction: 'none' }} />
          {GROUP_CORNERS.map((corner) => (
            <button
              key={corner}
              type="button"
              aria-label={HANDLES[corner]}
              title={HANDLES[corner]}
              data-group-pull={corner}
              className="absolute rounded-sm border border-chrome-accent bg-white focus-visible:outline-2 focus-visible:outline-chrome-accent"
              style={{
                left: (corner.includes('w') ? 0 : around.w * scale) - HANDLE_PX / 2,
                top: (corner.includes('n') ? 0 : around.h * scale) - HANDLE_PX / 2,
                width: HANDLE_PX,
                height: HANDLE_PX,
                cursor: corner === 'nw' || corner === 'se' ? 'nwse-resize' : 'nesw-resize',
                pointerEvents: 'auto',
                touchAction: 'none',
              }}
            />
          ))}
        </div>
      ) : null}
      {sweep !== null ? <div aria-hidden="true" data-group-sweep="" className="absolute border border-chrome-accent bg-chrome-accent/10" style={{ ...px(sweep), pointerEvents: 'none' }} /> : null}
      {shown && around !== null ? (
        <div style={{ pointerEvents: 'auto' }}>
          <SelectionBar box={{ x: around.x * scale, y: around.y * scale, w: around.w * scale, h: around.h * scale }} view={{ width: context.box.width, height: context.box.height }} onComment={onComment} />
        </div>
      ) : null}
      {menu !== null && found.length > 0 ? <GroupMenu at={menu} count={found.length} layers={layers} hiding={hiding} /> : null}
    </div>
  );
}
