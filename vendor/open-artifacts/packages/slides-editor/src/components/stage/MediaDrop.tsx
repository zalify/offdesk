/** An empty frame accepts a drop. Replacing an existing picture or clip takes Alt. */
import { uiText } from '../../i18n/locale.ts';
import { useEffect, useRef, useState, type DragEvent } from 'react';
import { isLocked, nodeAt, rotationOf, SLIDE_HEIGHT, SLIDE_WIDTH } from '@openartifactsai/slides-core';
import { isPlaceable, isVideoFile, placeFiles, replaceImage } from '../../services/assets.ts';
import { editableEntry } from '../../services/commands.ts';
import { useView } from '../../state/view.ts';
import { elementOf, toSlidePoint } from './geometry.ts';
import { deepestAt, type StageContext } from './gestures.ts';
import { finishCrop } from './crop-session.ts';

type Drag = DragEvent<HTMLDivElement>;

function targetAt(ctx: StageContext, e: Drag) {
  const slide = editableEntry(ctx.slideId)?.slide;
  if (!slide) return;
  const path = deepestAt(ctx, slide, e.clientX, e.clientY);
  if (!path || isLocked(slide, path)) return;
  const node = nodeAt(slide, path);
  if (node?.kind !== 'image' || node.video?.link) return;
  const element = elementOf(ctx.root, path);
  if (!element) return;
  const video = !!node.video?.src;
  const empty = !video && !node.src;
  if (empty && node.style.background) return;
  const bounds = element.getBoundingClientRect();
  const turn = path.reduce((degrees, _, i) => {
    const parent = nodeAt(slide, path.slice(0, i + 1));
    return degrees + (parent ? rotationOf(parent) : 0);
  }, 0);
  return {
    video, empty, path, turn, active: e.altKey || empty,
    width: element.offsetWidth * ctx.scale,
    height: element.offsetHeight * ctx.scale,
    x: bounds.x + bounds.width / 2,
    y: bounds.y + bounds.height / 2,
    top: bounds.y,
    bottom: bounds.bottom,
  };
}

export function useMediaDrop(ctx: StageContext | null) {
  const [hover, setHover] = useState<ReturnType<typeof targetAt>>();
  const timer = useRef(0);
  function clear() { window.clearTimeout(timer.current); setHover(undefined); }
  useEffect(() => {
    window.addEventListener('dragend', clear);
    window.addEventListener('drop', clear);
    return () => {
      window.clearTimeout(timer.current);
      window.removeEventListener('dragend', clear);
      window.removeEventListener('drop', clear);
    };
  }, []);

  function onDragOver(e: Drag): void {
    if (!e.dataTransfer.types.includes('Files')) return;
    e.preventDefault();
    if (!ctx || !editableEntry(ctx.slideId)) {
      e.dataTransfer.dropEffect = 'none';
      return clear();
    }
    e.dataTransfer.dropEffect = 'copy';
    const items = Array.from(e.dataTransfer.items).filter(item => item.kind === 'file');
    const hit = items.length === 1 ? targetAt(ctx, e) : undefined;
    const mime = items[0]?.type;
    if (!hit || !(hit.video ? mime?.startsWith('video/') : !mime || mime.startsWith('image/'))) return clear();
    setHover(hit);
    window.clearTimeout(timer.current);
    timer.current = window.setTimeout(clear, 700);
  }

  function onDrop(e: Drag): void {
    clear();
    const files = Array.from(e.dataTransfer.files);
    if (!files.length) return;
    e.preventDefault();
    if (!ctx || !editableEntry(ctx.slideId)) return;
    finishCrop();
    const hit = files.length === 1 ? targetAt(ctx, e) : undefined;
    const first = files[0]!;
    if (hit?.active && isPlaceable(first) && hit.video === isVideoFile(first)) {
      if (e.altKey) window.addEventListener('keyup', key => { if (key.key === 'Alt') key.preventDefault(); }, { once: true, capture: true });
      useView.getState().select([hit.path]);
      void replaceImage(hit.path, first, hit.video ? 'video' : 'image');
      return;
    }
    const p = toSlidePoint(ctx.root, e.clientX, e.clientY, ctx.scale);
    void placeFiles(files, { x: Math.min(SLIDE_WIDTH, Math.max(0, p.x)), y: Math.min(SLIDE_HEIGHT, Math.max(0, p.y)) });
  }

  const hint = !hover ? null : (
    <div className="pointer-events-none fixed inset-0 z-40 overflow-hidden" data-media-drop={hover.active ? 'target' : 'hint'}>
      {hover.active && <div className="absolute -translate-x-1/2 -translate-y-1/2 rounded-xs bg-accent/10 outline-2 outline-accent"
        style={{ left: hover.x, top: hover.y, width: hover.width, height: hover.height, transform: `rotate(${hover.turn}deg)` }} />}
      {!hover.empty && <div role="status" className="absolute -translate-x-1/2 rounded-control bg-surface px-3 py-1.5 text-xs text-fg shadow-popup"
        style={{ left: Math.max(92, Math.min(innerWidth - 92, hover.x)), top: hover.top > 52 ? hover.top - 42 : Math.min(innerHeight - 40, hover.bottom + 8) }}>
        {hover.active ? (hover.video ? uiText('Replace video') : uiText('Replace picture')) : uiText('Hold Alt to replace')}
      </div>}
    </div>
  );
  return { onDragOver, onDrop, hint };
}
