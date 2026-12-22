/**
 * The Style menu of the agent's drawings: one tile per style, each showing
 * the first selected drawing in it. Pointing at or focusing a tile shows
 * that style on the board for a moment; picking one restyles the drawings
 * that can take it. A pin on each tile sets the style the agent uses for
 * its next drawings.
 *
 * A tap keeps the menu open to compare styles; a mouse or keyboard pick
 * closes it.
 */

import { useEffect, useRef, useState, type KeyboardEvent, type PointerEvent as ReactPointerEvent } from 'react';
import { Palette, Pin } from 'lucide-react';
import { BOARD_THEME_COLORS, imageCropCss, type DrawingStyle, type ImageElement } from '@openartifactsai/whiteboard-core';
import { drawingTakesStyle, drawnImageSrc, type DrawnPen } from '../export/drawn-svg.ts';
import { useDrawnPen } from '../elements/hooks.ts';
import { isRasterLook } from '../lib/drawing-looks.ts';
import { DRAWING_STYLE_NAMES, STYLE_MENU_ORDER, STYLE_MESSAGES, styleTilePlacement } from '../lib/style-menu.ts';
import { pinDrawingStyle, restyleDrawings } from '../services/actions.ts';
import { lookRequestKey, requestDrawingLook, retainDrawingLook, type LookRequest } from '../services/drawing-looks.ts';
import { useDrawingLooks } from '../state/drawing-looks.ts';
import { useStylePreview } from '../state/style-preview.ts';
import { ChromePopover, Tip, TipGroup, ToolButton, type ChromeSide } from './chrome.tsx';

/** Wait before a pointed-at style shows on the board, ms. */
const PREVIEW_SHOW_MS = 100;
/** Wait before the board goes back to the drawings' own style, ms. */
const PREVIEW_CLEAR_MS = 160;
/** The tiles' selector, for moving between them with the arrow keys. */
const TILE = '[data-wb-style]';

/** A painted look of a tile's drawing, once painted. */
function useTilePainting(request: LookRequest | undefined): string | undefined {
  const key = request === undefined ? undefined : lookRequestKey(request).key;
  const painted = useDrawingLooks((state) => (key === undefined ? undefined : state.painted.get(key)));
  useEffect(() => {
    if (request === undefined || key === undefined) return;
    const release = retainDrawingLook(key);
    void requestDrawingLook(request);
    return release;
    // The key names the request.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);
  return painted;
}

interface TileProps {
  drawing: ImageElement;
  style: DrawingStyle;
  pen: DrawnPen;
  /** The drawings' style now. */
  kept: boolean;
  pinned: boolean;
  /** The tile the arrow keys and Tab start from. */
  stop: boolean;
  side: ChromeSide;
  onStop(): void;
  onTry(style: DrawingStyle | undefined): void;
  onPick(style: DrawingStyle, keepOpen: boolean): void;
}

function StyleTile({ drawing, style, pen, kept, pinned, stop, side, onStop, onTry, onPick }: TileProps) {
  const hovered = useRef(false);
  const refused = !kept && !drawingTakesStyle(drawing.src, style);
  const tried = refused || kept ? undefined : style;
  const scheme = pen === 'chalk' ? 'dark' : 'light';
  const place = styleTilePlacement(drawing.w, drawing.h);
  const painting = useTilePainting(isRasterLook(style) ? { src: drawing.src, look: style, scheme, w: place.width, h: place.height, scale: 2 } : undefined);
  const src = painting ?? (style === 'draft' || !isRasterLook(style) ? drawnImageSrc({ src: drawing.src, style }, pen) : undefined);
  const name = refused ? STYLE_MESSAGES.refused(style) : DRAWING_STYLE_NAMES[style];
  return (
    <div
      className="group/style relative"
      onPointerEnter={(event: ReactPointerEvent) => {
        hovered.current = event.pointerType !== 'touch' && event.buttons === 0;
        if (hovered.current) onTry(tried);
      }}
      onFocus={onStop}
    >
      <Tip label={name} side={side}>
        <button
          type="button"
          data-wb-style={style}
          aria-label={name}
          aria-pressed={kept}
          aria-disabled={refused || undefined}
          tabIndex={stop ? 0 : -1}
          className="relative block h-[48px] w-[66px] overflow-hidden rounded-[8px] outline-none ring-1 ring-inset ring-chrome-line aria-disabled:opacity-40 aria-pressed:ring-2 aria-pressed:ring-chrome-accent focus-visible:ring-2 focus-visible:ring-chrome-accent"
          style={{ backgroundColor: BOARD_THEME_COLORS[scheme].paper }}
          onFocus={(event) => {
            if (event.currentTarget.matches(':focus-visible')) onTry(tried);
          }}
          onClick={(event) => {
            if (refused) return;
            onPick(style, !hovered.current && event.detail !== 0);
          }}
        >
          <span className="absolute left-1/2 top-1/2" style={place}>
            {src !== undefined ? <img src={src} alt="" draggable={false} className="block size-full" style={drawing.crop ? imageCropCss(drawing.crop) : undefined} /> : null}
          </span>
        </button>
      </Tip>
      <Tip label={pinned ? STYLE_MESSAGES.unpin : STYLE_MESSAGES.pin} side={side}>
        <button
          type="button"
          data-wb-pin={style}
          data-kept={kept ? '' : undefined}
          aria-label={STYLE_MESSAGES.pinLabel(style)}
          aria-pressed={pinned}
          tabIndex={stop ? 0 : -1}
          className="absolute right-0.5 top-0.5 grid size-5 place-items-center rounded-[5px] bg-chrome text-chrome-fg opacity-0 shadow-chrome-popup outline-none transition-opacity group-hover/style:opacity-100 focus-visible:opacity-100 focus-visible:ring-2 focus-visible:ring-chrome-accent aria-pressed:opacity-100 [&_svg]:size-3"
          onClick={() => pinDrawingStyle(pinned ? undefined : style)}
        >
          <Pin aria-hidden="true" fill={pinned ? 'currentColor' : 'none'} />
        </button>
      </Tip>
    </div>
  );
}

const ahead = (at: number, count: number): number => (at + 1) % count;
const behind = (at: number, count: number): number => (at + count - 1) % count;

/** Where each key takes the focus among `count` tiles, from tile `at`. */
const TILE_KEYS: Readonly<Record<string, (at: number, count: number) => number>> = {
  ArrowRight: ahead,
  ArrowDown: ahead,
  ArrowLeft: behind,
  ArrowUp: behind,
  Home: () => 0,
  End: (_at, count) => count - 1,
};

/** Moves focus between tiles with the arrow keys, Home and End (the tiles wrap around). */
function moveBetweenTiles(event: KeyboardEvent<HTMLDivElement>): void {
  const move = TILE_KEYS[event.key];
  if (move === undefined || event.altKey || event.metaKey || event.ctrlKey) return;
  const tiles = [...event.currentTarget.querySelectorAll<HTMLElement>(TILE)];
  const at = tiles.indexOf(document.activeElement as HTMLElement);
  if (at === -1) return;
  event.preventDefault();
  tiles[move(at, tiles.length)]?.focus();
}

/** Props of {@link StyleMenuButton}. */
export interface StyleMenuButtonProps {
  /** The drawings it restyles, the first shown in the tiles. */
  drawings: readonly ImageElement[];
  /** Their shared style (`undefined`: they differ). */
  value: DrawingStyle | undefined;
  /** The pinned style. */
  pinned: DrawingStyle | undefined;
  side: ChromeSide;
}

/** The Style button of the selection bar and its menu. */
export function StyleMenuButton({ drawings, value, pinned, side }: StyleMenuButtonProps) {
  const [open, setOpen] = useState(false);
  const [stop, setStop] = useState<DrawingStyle | undefined>(undefined);
  const focusOnOpen = useRef(false);
  const tiles = useRef<HTMLDivElement>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const [first] = drawings;
  const pen = useDrawnPen(first);
  const ids = drawings.map((drawing) => drawing.id);
  const idKey = ids.join(' ');
  const styleKey = drawings.map((drawing) => drawing.style).join(' ');

  const clearPreview = (): void => {
    clearTimeout(timer.current);
    useStylePreview.getState().clear();
  };
  useEffect(() => clearPreview, [idKey, styleKey]);
  const tryStyle = (style: DrawingStyle | undefined): void => {
    clearTimeout(timer.current);
    timer.current = setTimeout(
      () => (style === undefined ? useStylePreview.getState().clear() : useStylePreview.getState().show(ids, style)),
      style === undefined ? PREVIEW_CLEAR_MS : PREVIEW_SHOW_MS,
    );
  };
  const close = (): void => {
    clearPreview();
    setStop(undefined);
    setOpen(false);
  };
  if (first === undefined) return null;
  const stopAt = stop ?? value ?? STYLE_MENU_ORDER[0];
  return (
    <ChromePopover
      open={open}
      onOpenChange={(next) => (next ? setOpen(true) : close())}
      side={side}
      align="center"
      label={STYLE_MESSAGES.name}
      className="p-1.5"
      initialFocus={(openedBy) => {
        const focus = focusOnOpen.current || openedBy === 'keyboard';
        focusOnOpen.current = false;
        return focus ? (tiles.current?.querySelector<HTMLElement>(`${TILE}[tabindex="0"]`) ?? null) : false;
      }}
      trigger={
        <ToolButton
          label={STYLE_MESSAGES.label(value)}
          tip={STYLE_MESSAGES.name}
          tipSide={side}
          data-fold-keep=""
          icon={<Palette aria-hidden="true" />}
          onKeyDown={(event) => {
            if (open || (event.key !== 'ArrowDown' && event.key !== 'ArrowUp') || event.altKey || event.metaKey || event.ctrlKey || event.shiftKey) return;
            event.preventDefault();
            focusOnOpen.current = true;
            setOpen(true);
          }}
        />
      }
    >
      <div
        ref={tiles}
        className="grid grid-cols-4 gap-1.5"
        onKeyDown={moveBetweenTiles}
        onPointerLeave={() => tryStyle(undefined)}
        onBlur={(event) => {
          if (!event.currentTarget.contains(event.relatedTarget)) tryStyle(undefined);
        }}
      >
        <TipGroup>
          {STYLE_MENU_ORDER.map((style) => (
            <StyleTile
              key={style}
              drawing={first}
              style={style}
              pen={pen}
              kept={style === value}
              pinned={style === pinned}
              stop={style === stopAt}
              side={side}
              onStop={() => setStop(style)}
              onTry={tryStyle}
              onPick={(picked, keepOpen) => {
                if (picked !== value) restyleDrawings(ids, picked, (image) => drawingTakesStyle(image.src, picked));
                if (keepOpen) clearPreview();
                else close();
              }}
            />
          ))}
        </TipGroup>
      </div>
    </ChromePopover>
  );
}
