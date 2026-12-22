/**
 * Over the picture while the layers can be read: an outline round the picked layer and the one under the pointer,
 * and presses that pick. A press again where the picked layer lies goes one level in; with Cmd or Ctrl held it goes
 * to the innermost layer at once.
 */

import { useState, type MouseEvent as ReactMouseEvent, type PointerEvent as ReactPointerEvent, type ReactElement } from 'react';
import { findLayer } from '@openartifactsai/motion-stage/layers';
import type { LayerBox } from '@openartifactsai/motion-stage/protocol';
import { useComments } from '../comments/comments.ts';
import type { StageOverlayContext } from '../player/overlays.ts';
import { useFilm } from '../stores/film.ts';
import { usePlayback } from '../stores/playback.ts';
import { useUi } from '../stores/ui.ts';
import { directEditing, layerAt, pickLayer, TWEAKS_PANEL } from './reader.ts';
import { useWorking } from '../stores/working.ts';
import { useStoryboard } from '../storyboard/board.ts';
import { useVersions } from '../versions/store.ts';
import { setNear, useLayers } from './store.ts';
import { layerAccessibleLabel } from './tree.ts';
import { LayerFrame } from './LayerFrame.tsx';
import { LayerMenu, type LayerMenuAt } from './LayerMenu.tsx';
import { PicturePlay } from './PicturePlay.tsx';
import { PointsOverlay } from './PointsOverlay.tsx';
import { pointsRow } from './points.ts';
import { pointsOn } from './points-edit.ts';
import { placedOf } from './place.ts';
import { stretchTakesRetouch } from './stretch.ts';
import { appearanceRow } from './tints.ts';

/** How far outside a layer's box, in screen pixels, a press still finds it. */
const SLACK_PX = 6;

/** The last point the pointer was at over the picture (film pixels), to look again when Cmd or Ctrl is pressed. */
let lastPoint: { x: number; y: number; slack: number; width: number; height: number } | null = null;

/** Finds the layer under the pointer again (Cmd or Ctrl went down or up). */
export function refreshHover(): void {
  if (lastPoint === null) return;
  const { x, y, slack, width, height } = lastPoint;
  setNear(layerAt({ x, y, slack, deep: useLayers.getState().deep }, width, height)?.id ?? null);
}

function Outline({ box, scale, picked }: { box: LayerBox; scale: number; picked: boolean }): ReactElement {
  const [x, y, w, h] = box;
  return (
    <div
      aria-hidden
      className={picked ? 'absolute rounded-[2px] border-2 border-accent' : 'absolute rounded-[2px] border border-accent/70'}
      style={{ left: x * scale - (picked ? 2 : 1), top: y * scale - (picked ? 2 : 1), width: w * scale + (picked ? 4 : 2), height: h * scale + (picked ? 4 : 2), pointerEvents: 'none' }}
    />
  );
}

export function SelectionOverlay({ context }: { context: StageOverlayContext }): ReactElement | null {
  const { scale, filmWidth, filmHeight } = context;
  const state = useLayers((s) => s.state);
  const report = useLayers((s) => s.report);
  const pickedId = useLayers((s) => s.pickedId);
  const nearId = useLayers((s) => s.nearId);
  useUi((s) => s.panel);
  useWorking((s) => s.activity);
  useWorking((s) => s.readOnlyReason);
  useVersions((s) => s.grid);
  useStoryboard((s) => s.open);
  const direct = directEditing();
  const fullscreen = useUi((s) => s.fullscreen);
  const ready = useFilm((s) => s.stage === 'ready');
  const playing = usePlayback((s) => s.playing);
  const commenting = useComments((s) => s.on);
  const time = usePlayback((s) => s.time);
  const stretch = useLayers((s) => s.stretch);
  const scenes = useFilm((s) => s.meta?.scenes ?? null);
  const points = useLayers((s) => s.points);
  const [area, setArea] = useState<HTMLDivElement | null>(null);
  const [menu, setMenu] = useState<LayerMenuAt | null>(null);

  const on = direct && !fullscreen && ready && !playing && report !== null && (state === 'read' || state === 'reading');
  if (!on || report === null) return null;
  const rows = report.rows;
  const picked = findLayer(rows, pickedId);
  const near = nearId !== pickedId ? findLayer(rows, nearId) : null;
  const capture = !commenting;

  const pointAt = (event: ReactPointerEvent | ReactMouseEvent): { x: number; y: number } | null => {
    const rect = area?.getBoundingClientRect();
    if (rect === undefined || scale <= 0) return null;
    return { x: (event.clientX - rect.left) / scale, y: (event.clientY - rect.top) / scale };
  };
  const slack = SLACK_PX / (scale > 0 ? scale : 1);
  // The picked layer's frame, while the reading is of the moment on show and a change by hand would hold there.
  const film = { width: filmWidth, height: filmHeight };
  const framed = picked !== null && picked.hidden === false && report.at === time && stretch !== null && stretchTakesRetouch(stretch, scenes) ? appearanceRow(picked) : null;
  const placed = framed === null ? null : placedOf(framed, film);
  const shape = picked !== null && picked.hidden === false && report.at === time && stretch !== null && stretchTakesRetouch(stretch, scenes) ? pointsRow(picked) : null;
  const pointing = shape === null ? null : pointsOn(shape, pickedId, points);

  return (
    <div
      ref={setArea}
      className="absolute inset-0 data-[layer-grab]:!cursor-move"
      data-video-layers=""
      style={{ pointerEvents: capture ? 'auto' : 'none', cursor: capture && near !== null ? 'pointer' : undefined }}
      onPointerMove={(event) => {
        const point = pointAt(event);
        if (point === null) return;
        lastPoint = { ...point, slack, width: filmWidth, height: filmHeight };
        const deep = event.metaKey || event.ctrlKey;
        if (deep !== useLayers.getState().deep) useLayers.setState({ deep });
        setNear(layerAt({ ...point, slack, deep, clicks: 1 }, filmWidth, filmHeight)?.id ?? null);
      }}
      onPointerLeave={() => {
        lastPoint = null;
        setNear(null);
      }}
      onClick={(event) => {
        const point = pointAt(event);
        if (point === null) return;
        event.stopPropagation();
        // A double click goes one level further in; a single one on the picked layer keeps it.
        const row = layerAt({ ...point, slack, deep: event.metaKey || event.ctrlKey, clicks: event.detail >= 2 ? 2 : 1 }, filmWidth, filmHeight);
        pickLayer(row, 'keep');
      }}
      onContextMenu={(event) => {
        const point = pointAt(event);
        if (point === null || (event.nativeEvent as PointerEvent).pointerType === 'touch') return;
        const under = layerAt({ ...point, slack, deep: event.metaKey || event.ctrlKey }, filmWidth, filmHeight);
        if (under !== null && under.id !== pickedId) pickLayer(under, 'keep');
        const row = under ?? picked;
        if (row === null) return;
        event.preventDefault();
        setMenu({ x: event.clientX, y: event.clientY, row, on: 'picture' });
      }}
      onKeyDown={(event) => {
        const asks = event.key === 'ContextMenu' || (event.key === 'F10' && event.shiftKey);
        if (!asks || event.metaKey || event.ctrlKey || event.altKey || picked === null || !(event.target instanceof Element) || event.target.closest('[data-layer-box]') === null) return;
        event.preventDefault();
        const box = event.target.getBoundingClientRect();
        setMenu({ x: box.left + box.width / 2, y: box.bottom, row: picked, on: 'picture' });
      }}
    >
      {near !== null && near.box !== null ? <Outline box={near.box} scale={scale} picked={false} /> : null}
      {shape !== null && pointing !== null ? (
        <>
          {picked !== null && picked.box !== null ? <Outline box={picked.box} scale={scale} picked /> : null}
          <PointsOverlay key={`points ${shape.id}`} layer={shape} on={pointing} film={film} />
        </>
      ) : framed !== null && placed !== null ? (
        <LayerFrame key={framed.id} row={framed} placed={placed} scale={scale} film={film} area={area} />
      ) : picked !== null && picked.box !== null ? (
        <Outline box={picked.box} scale={scale} picked />
      ) : null}
      {time === 0 ? <PicturePlay width={filmWidth * scale} height={filmHeight * scale} /> : null}
      {menu !== null ? (
        <LayerMenu
          at={{ ...menu, row: findLayer(rows, menu.row.id) ?? menu.row }}
          hidden={false}
          onProperties={() => useUi.getState().openPanel(TWEAKS_PANEL)}
          onClose={() => {
            setMenu(null);
            requestAnimationFrame(() => document.querySelector<HTMLElement>('[data-layer-box] [data-layer-move]')?.focus({ preventScroll: true }));
          }}
        />
      ) : null}
      {picked !== null ? (
        <span className="sr-only" role="status">
          {layerAccessibleLabel(picked)}
        </span>
      ) : null}
    </div>
  );
}
