/**
 * Drawing on a drawing: the Draw button on a selected drawing (or picked
 * layer), the tray above the tool bar while a drawing is open (its four
 * tools, each tool's size, the drawing's own colors and Any color, or the
 * eraser's Clear edits), the shapes the fill tool colors from the keyboard
 * (a list only screen readers and the keys reach), and the edits rows of a
 * drawing's Layers menu.
 */

import { Eye, EyeOff, Palette, SquarePen, Trash2 } from 'lucide-react';
import { useEffect, useId, useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type KeyboardEvent as ReactKeyboardEvent } from 'react';
import type { DrawingStrokeStyle, DrawingStrokeTool, FillShape, ImageElement } from '@openartifactsai/whiteboard-core';
import { PAINT_MESSAGES, SHAPES_HINT, paintToolName, paletteColorName, shapeLabel } from '../lib/drawing-paint.ts';
import { PEN_HEIGHTS, SIZE_LABEL, COLOR_LABEL } from '../lib/pen-case.ts';
import { SIZE_NAMES, SIZE_STEPS, type PenSlot } from '../lib/pen-kit.ts';
import { announceIfIdle } from '../services/announce.ts';
import { redo, undo } from '../services/commands.ts';
import { undoKeyCommand } from '../services/keyboard.ts';
import {
  clearDrawingEdits,
  hasEditsToClear,
  layerNameOf,
  openPainting,
  paintColor,
  paintingElement,
  paintStyleOf,
  paintsDark,
  paletteOf,
  recolorShape,
  shapesToColor,
  showDrawingEdits,
  toolColor,
} from '../services/drawing-paint.ts';
import { layerEditBlocked } from '../services/drawing-layers.ts';
import { useBoard } from '../state/board.ts';
import { useDrawingPaint } from '../state/drawing-paint.ts';
import { ColorChip, ColorPopover } from './ColorPopover.tsx';
import { NibPreview, PEN_ART, DippingPenArt } from './PencilCaseArt.tsx';
import { RadioOptions, type RadioOption } from './RadioOptions.tsx';
import { Card, ChromeDivider, ChromeMenuItem, ChromeMenuSeparator, Tip, ToolButton, type ChromeSide } from './chrome.tsx';

/** The tools, in the tray's order. */
const TOOLS: readonly DrawingStrokeTool[] = ['line', 'pencil', 'fill', 'away'];
/** How wide each tool's slot is, case units. */
const SLOT_UNITS = 64;
/** After focus rests this long outside the tray, ms, it says what it is. */
const TRAY_HINT_MS = 4000;

function units(count: number): string {
  return `calc(var(--wb-case-u) * ${String(count)})`;
}

/** The pen art standing for a tool. */
function artSlot(tool: DrawingStrokeTool, style: DrawingStrokeStyle): PenSlot {
  if (tool === 'line') return 'pen';
  if (tool === 'pencil') return 'pencil';
  if (tool === 'away') return 'eraser';
  return style === 'watercolor' ? 'watercolor' : 'marker';
}

/** The Draw button of a drawing that can be drawn on (`layer`: the picked layer, which strokes keep to). */
export function DrawOnDrawingButton({ image, layer, side }: { image: ImageElement; layer?: string; side: ChromeSide }) {
  const current = useBoard((state) => state.byId.get(image.id));
  if (current?.type !== 'image' || paintStyleOf(current) === undefined) return null;
  return <ToolButton label={PAINT_MESSAGES.named} tip={PAINT_MESSAGES.paint} tipSide={side} icon={<SquarePen aria-hidden="true" />} data-testid="wb-brush" onClick={() => void openPainting(image.id, layer)} />;
}

/** A drawing's Edits rows at the top of its Layers menu: open the whole drawing for drawing, and hide or show its edits. */
export function PaintEditsRows({ image }: { image: ImageElement }) {
  const current = useBoard((state) => state.byId.get(image.id));
  if (current?.type !== 'image' || paintStyleOf(current) === undefined) return null;
  if (Object.keys({ ...current.brushed, ...current.recolored }).length === 0) return null;
  const why = layerEditBlocked();
  const off = current.brushedOff === true;
  return (
    <>
      <ChromeMenuItem icon={<SquarePen aria-hidden="true" />} disabled={why !== undefined} {...(why !== undefined ? { title: why } : {})} onSelect={() => void openPainting(current.id)}>
        <span className={off ? 'text-chrome-muted' : undefined}>{PAINT_MESSAGES.edits}</span>
      </ChromeMenuItem>
      <ChromeMenuItem icon={off ? <Eye aria-hidden="true" /> : <EyeOff aria-hidden="true" />} disabled={why !== undefined} {...(why !== undefined ? { title: why } : {})} onSelect={() => void showDrawingEdits(current.id, off)}>
        {off ? PAINT_MESSAGES.show : PAINT_MESSAGES.hide}
      </ChromeMenuItem>
      <ChromeMenuSeparator />
    </>
  );
}

/** The tray while a drawing is open for drawing. */
export function PaintTray() {
  const on = useDrawingPaint((state) => state.on);
  const kit = useDrawingPaint((state) => state.kit);
  useDrawingPaint((state) => state.colors);
  const element = useBoard((state) => (on === null ? undefined : state.byId.get(on.id)));
  const image = element?.type === 'image' ? element : undefined;
  const style = paintStyleOf(image);
  const box = useRef<HTMLDivElement>(null);
  const options = useRef<HTMLDivElement>(null);
  const [optionsHeight, setOptionsHeight] = useState(12);
  useLayoutEffect(() => {
    const node = options.current;
    if (node === null) return;
    const measure = (): void => setOptionsHeight(node.offsetHeight + 1);
    measure();
    const watch = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(measure);
    watch?.observe(node);
    return () => watch?.disconnect();
  }, [kit.tool]);
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const rest = (): void => {
      if (timer !== undefined) clearTimeout(timer);
      timer = setTimeout(() => {
        if (box.current !== null && !box.current.contains(document.activeElement)) announceIfIdle(PAINT_MESSAGES.tray);
      }, TRAY_HINT_MS);
    };
    rest();
    window.addEventListener('focusin', rest);
    return () => {
      window.removeEventListener('focusin', rest);
      if (timer !== undefined) clearTimeout(timer);
    };
  }, [on?.id]);
  if (image === undefined || style === undefined || on === null) return null;
  const dark = paintsDark(image, style);
  const palette = paletteOf(image, style, dark);
  const setTool = (tool: DrawingStrokeTool): void => useDrawingPaint.getState().setKit({ ...useDrawingPaint.getState().kit, tool });
  const onStandKeys = (event: ReactKeyboardEvent<HTMLDivElement>): void => {
    const step = event.key === 'ArrowRight' ? 1 : event.key === 'ArrowLeft' ? -1 : 0;
    if (step === 0) return;
    const buttons = [...event.currentTarget.querySelectorAll<HTMLElement>('[data-slot]')];
    const at = buttons.indexOf(event.target as HTMLElement);
    if (at < 0) return;
    event.preventDefault();
    buttons[(at + step + buttons.length) % buttons.length]?.focus();
  };
  return (
    <Card
      role="toolbar"
      aria-label={PAINT_MESSAGES.tray}
      className="wb-tray wb-case wb-brush-tray"
      onKeyDown={(event) => {
        if (event.key !== 'Escape' || event.defaultPrevented) return;
        event.preventDefault();
        document.getElementById(`wb-${image.id}`)?.focus({ preventScroll: true });
      }}
    >
      <div ref={box} className="wb-case-box" data-line="wide" style={{ '--wb-case-lip': `${String(optionsHeight)}px` } as CSSProperties}>
        <div className="wb-case-reach" style={{ height: `calc(${units(PEN_HEIGHTS.up + 3)} + ${String(optionsHeight)}px)` }} />
        <div className="wb-case-well" />
        <div className="wb-case-stand" onKeyDown={onStandKeys}>
          {TOOLS.map((tool) => {
            const current = tool === kit.tool;
            const name = paintToolName(tool, style);
            const slot = artSlot(tool, style);
            const ink = tool === 'away' ? 'currentColor' : paintColor(toolColor(image, tool, palette, style), dark);
            return (
              <Tip key={tool} label={name} side="top">
                <button
                  type="button"
                  className="wb-case-slot"
                  aria-label={name}
                  aria-pressed={current}
                  data-slot={tool}
                  style={{ width: units(SLOT_UNITS), height: units(current ? PEN_HEIGHTS.up + 6 : PEN_HEIGHTS.hover + 4) }}
                  onClick={() => setTool(tool)}
                >
                  <span className="wb-case-tool" style={{ width: units(PEN_ART.w * 1.12), marginLeft: units(-PEN_ART.w * 0.56), transform: `translateY(${units(-(current ? PEN_HEIGHTS.up : PEN_HEIGHTS.rest))})` }}>
                    <DippingPenArt slot={slot} ink={ink} size={kit.size[tool]} rubs={tool === 'away'} />
                  </span>
                </button>
              </Tip>
            );
          })}
        </div>
        <div className="wb-case-shade" />
        <div className="wb-case-lip">
          <div key={kit.tool} ref={options} className="wb-case-options">
            <ToolOptions image={image} style={style} dark={dark} palette={palette} tool={kit.tool} layer={on.layer} />
          </div>
        </div>
      </div>
    </Card>
  );
}

/** What the tool in hand offers: its size, then Clear edits for the eraser or the colors for the others (and the shapes list for the fill tool). */
function ToolOptions({ image, style, dark, palette, tool, layer }: { image: ImageElement; style: DrawingStrokeStyle; dark: boolean; palette: readonly string[]; tool: DrawingStrokeTool; layer: string | undefined }) {
  const kit = useDrawingPaint((state) => state.kit);
  const slot = artSlot(tool, style);
  const color = toolColor(image, tool, palette, style);
  const shown = tool === 'away' ? 'currentColor' : paintColor(color, dark);
  const sizes = useMemo(() => SIZE_STEPS.map((step): RadioOption => ({ value: String(step), label: SIZE_NAMES[step], icon: <NibPreview slot={slot} step={step} paint={shown} /> })), [slot, shown]);
  const size = (
    <RadioOptions
      label={SIZE_LABEL}
      testid="wb-brush-size"
      options={sizes}
      value={String(kit.size[tool])}
      onChange={(value) => {
        const step = SIZE_STEPS.find((each) => String(each) === value);
        if (step !== undefined) useDrawingPaint.getState().setKit({ ...kit, size: { ...kit.size, [tool]: step } });
      }}
    />
  );
  if (tool === 'away') {
    const clearable = hasEditsToClear(image, layer);
    return (
      <>
        {size}
        <ChromeDivider className="wb-case-split" />
        <ToolButton label={PAINT_MESSAGES.eraseAll} icon={<Trash2 aria-hidden="true" />} disabled={!clearable} data-testid="wb-brush-clear" onClick={() => void clearDrawingEdits()} />
      </>
    );
  }
  const offered = palette.includes(color) ? palette : [...palette, color];
  const swatches: RadioOption[] = offered.map((each) => ({ value: each, label: paletteColorName(each, offered), icon: <ColorChip paint={paintColor(each, dark)} /> }));
  const pick = (value: string): void => useDrawingPaint.getState().pickColor(image.id, tool, value);
  return (
    <>
      {size}
      <ChromeDivider className="wb-case-split" />
      <div className="wb-case-inks">
        <RadioOptions label={COLOR_LABEL} testid="wb-brush-colors" options={swatches} value={color} onChange={pick} />
      </div>
      <ColorPopover label={PAINT_MESSAGES.anyColor} side="top" rows={[]} current={undefined} paint={shown} glyph={<Palette aria-hidden="true" />} custom={{ start: shown.startsWith('#') ? shown : '#000000', onPick: (hex) => pick(hex.toLowerCase()) }} onPick={pick} testid="wb-brush-any" />
      {tool === 'fill' ? <ShapesList image={image} style={style} layer={layer} color={color} palette={offered} /> : null}
    </>
  );
}

/**
 * The shapes the fill tool can color, as a list only screen readers and
 * the keys reach: the arrow keys (and Home, End) move through them, the
 * one picked is outlined on the drawing, Enter or Space colors it, and
 * the undo keys work from it as from the board.
 */
function ShapesList({ image, style, layer, color, palette }: { image: ImageElement; style: DrawingStrokeStyle; layer: string | undefined; color: string; palette: readonly string[] }) {
  const id = useId();
  const [focused, setFocused] = useState(false);
  const [at, setAt] = useState(0);
  const erased = Object.entries(image.brushed ?? {})
    .flatMap(([key, stroke]) => (stroke.tool === 'away' ? [key] : []))
    .join();
  const shapes = useMemo(() => shapesToColor(image, layer, style), [image.src, layer, style, erased, image.w, image.h, image.crop?.x, image.crop?.y, image.crop?.zoom]);
  const index = Math.min(at, shapes.length - 1);
  const shape: FillShape | undefined = shapes[index];
  const name = (each: FillShape): string => shapeLabel(each.color === 'currentColor' ? 'ink' : each.color, palette, each.layer === undefined ? undefined : layerNameOf(each.layer.id));
  useEffect(() => {
    if (!focused || shape === undefined) {
      useDrawingPaint.getState().point(null);
      return;
    }
    useDrawingPaint.getState().point(`${name(shape)}. ${SHAPES_HINT}`, shape.contours);
  }, [focused, shape, palette]);
  useEffect(() => () => useDrawingPaint.getState().point(null), []);
  useLayoutEffect(() => {
    if (!focused || shape !== undefined) return;
    setFocused(false);
    document.querySelector<HTMLElement>('.wb-brush-tray [data-slot="fill"]')?.focus();
  }, [focused, shape]);
  if (shape === undefined) return null;
  const choose = (target: FillShape): void => {
    const current = paintingElement();
    if (current?.id === image.id) recolorShape(current, target, color, palette);
  };
  const onKeyDown = (event: ReactKeyboardEvent<HTMLDivElement>): void => {
    const history = undoKeyCommand(event.nativeEvent);
    if (history !== undefined) {
      event.preventDefault();
      if (history === 'undo') undo();
      else redo();
      return;
    }
    if (event.altKey || event.ctrlKey || event.metaKey || event.shiftKey || shapes.length === 0) return;
    const moves: Readonly<Record<string, number>> = { ArrowDown: 1, ArrowRight: 1, ArrowUp: -1, ArrowLeft: -1 };
    if (event.key in moves) {
      event.preventDefault();
      setAt((index + (moves[event.key] ?? 0) + shapes.length) % shapes.length);
    } else if (event.key === 'Home' || event.key === 'End') {
      event.preventDefault();
      setAt(event.key === 'Home' ? 0 : shapes.length - 1);
    } else if (event.key === 'Enter' || event.key === ' ') {
      event.preventDefault();
      if (!event.repeat) choose(shape);
    } else return;
    event.stopPropagation();
  };
  return (
    <div
      role="listbox"
      tabIndex={0}
      className="sr-only"
      aria-label={PAINT_MESSAGES.shapes}
      aria-activedescendant={`${id}-${String(index)}`}
      aria-describedby={`${id}-keys`}
      onFocus={() => setFocused(true)}
      onBlur={() => setFocused(false)}
      onKeyDown={onKeyDown}
      data-testid="wb-brush-shapes"
    >
      {shapes.map((each, position) => (
        <div
          key={each.key}
          id={`${id}-${String(position)}`}
          role="option"
          aria-selected={position === index}
          onClick={() => {
            setAt(position);
            choose(each);
          }}
        >
          {name(each)}
        </div>
      ))}
      <span id={`${id}-keys`} hidden>{SHAPES_HINT}</span>
    </div>
  );
}
