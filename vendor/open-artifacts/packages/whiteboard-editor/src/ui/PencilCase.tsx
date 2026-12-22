/**
 * The drawing tools: a case above the tool bar while the pen is in hand,
 * its pens standing in it (Pen, Crayon, Marker, Brush, Eraser), the one in
 * hand raised. Pressing another pen takes it; pressing the one in hand
 * opens its options under the pens (pressing again, Escape or a pen being
 * used closes them): the eraser's way and its size, or an ink pen's size
 * and colors. The wheel over the case steps the size.
 *
 * Opened from the keyboard, the options put the focus on their picked
 * choice. A window wide enough lays the options out in one line with the
 * whole palette; a narrower one shows five colors and offers the rest in
 * Any color. The case grows in, its pens rise one after another, and when
 * the pen is put down they drop before it goes.
 */

import { useAlone } from '../state/alone.ts';
import { uiText } from '../i18n/locale.ts';
import { Eraser, Highlighter, Spline, Trash2 } from 'lucide-react';
import { useCallback, useEffect, useId, useLayoutEffect, useMemo, useRef, useState, type FocusEvent as ReactFocusEvent, type MouseEvent as ReactMouseEvent } from 'react';
import { isComposingKey } from '@openartifactsai/ui';
import { brushInkColor, isCustomInkColor, themedInkColor, type HexColor, type InkColor } from '@openartifactsai/whiteboard-core';
import { inkCode } from '../lib/color-rows.ts';
import { REMOVE_INK_IDLE_TIP, removeInkLabel, removedInkMessage } from '../lib/draw-tray.ts';
import {
  CASE_LABEL,
  COLOR_LABEL,
  ERASES_LABEL,
  PEN_BOUNCE,
  PEN_HEIGHTS,
  PRESS_AGAIN,
  RUB_OUT_LABEL,
  SHEER_SWATCH_ALPHA,
  SIZE_LABEL,
  WHOLE_LINE_LABEL,
  casePalette,
  caseMotion,
  extraCaseInks,
  keepsPickedInk,
  moveCase,
  paletteInkFor,
  rollWheel,
  sheerPickedInk,
  shownCaseInks,
  switchedMarkerInk,
  wheelRoll,
  type CaseScene,
} from '../lib/pen-case.ts';
import { CASE_SLOTS, SIZE_NAMES, SIZE_STEPS, SLOT_NAMES, caseSlotOf, isMarkerSlot, stepsSize, withMarker, withPen, withSlotColor, withSlotSize, type InkSlot, type PenKit, type PenSlot } from '../lib/pen-kit.ts';
import { penShortcutKey } from '../lib/tools.ts';
import { announce } from '../services/announce.ts';
import { removeBoardInk } from '../services/commands.ts';
import { isTypingTarget } from '../services/keyboard.ts';
import { useBoard } from '../state/board.ts';
import { usePreferences } from '../state/preferences.ts';
import { useColorScheme } from '../state/theme.ts';
import { useTool } from '../state/tool.ts';
import { useInteraction } from '../selection/store.ts';
import { stepPenSize } from '../tools/pen.ts';
import { ColorChip, ColorPopover } from './ColorPopover.tsx';
import { NibPreview, PEN_ART, DippingPenArt } from './PencilCaseArt.tsx';
import { RadioOptions, type RadioOption } from './RadioOptions.tsx';
import { focusTrayOpener, trayTakesFocus } from './Tray.tsx';
import { useCoarsePointer } from './hooks.ts';
import { Card, ChromeDivider, Tip, ToolButton } from './chrome.tsx';

/** Every hue around: Any color's face while the color in hand is laid out. */
const ALL_HUES = 'conic-gradient(#f0524a,#f5c542,#4fb96a,#3fa9f5,#8b62e8,#f0524a)';

/** How wide each pen's slot is, case units. */
const SLOT_UNITS: Readonly<Record<PenSlot, number>> = { pen: 56, pencil: 56, marker: 60, highlighter: 60, watercolor: 56, eraser: 60 };

/** The narrowest window, rem plus 32px, whose case lays its options out in one line (mouse, touch). */
const WIDE_CASE_REM = { fine: 28, coarse: 32 } as const;

/** A second click this close (px) to the one that opened the options, while the pointer stays, closes them again; on touch only this long after, ms. */
const OPENING_TAP = { px: 14, touchMs: 3000 } as const;

/** A length in case units. */
function units(count: number): string {
  return `calc(var(--wb-case-u) * ${String(count)})`;
}

/** Whether a popup (a menu, dialog or list) is open over the board. */
function popupOpen(): boolean {
  return document.querySelector('[role="dialog"][data-open], [role="alertdialog"][data-open], [role="menu"][data-open], [role="listbox"][data-open]') !== null;
}

/** Whether a node is gone or in an inert part. */
function unreachable(node: Element): boolean {
  return !node.isConnected || node.closest('[inert]') !== null;
}

/** The pen's color as it draws on this board. */
function drawnInk(pen: InkSlot, color: string, scheme: 'light' | 'dark'): string {
  return pen === 'pen' ? themedInkColor(color, scheme) : brushInkColor(pen, color, scheme);
}

/** The drawing tools' case. `leaving`: the pen was put down and the case is going. */
export function PencilCase({ leaving }: { leaving: boolean }) {
  const kit = useTool((state) => state.kit);
  const keysOn = usePreferences((state) => state.letterKeys);
  const busy = useInteraction((state) => state.transform === 'draw');
  const coarse = useCoarsePointer();
  const scheme = useColorScheme();
  const slot = caseSlotOf(kit.pen);
  const [wanted, setWanted] = useState(false);
  const open = wanted && !busy && !leaving;
  if (wanted && !open) setWanted(false);
  const [optionsHeight, setOptionsHeight] = useState(0);
  const [wide, setWide] = useState(false);
  const [mixing, setMixing] = useState(false);
  const [againId, optionsId] = [useId(), useId()];
  const box = useRef<HTMLDivElement>(null);
  const options = useRef<HTMLDivElement>(null);
  const tools = useRef(new Map<PenSlot, HTMLSpanElement>());
  const [motion] = useState(() => caseMotion(CASE_SLOTS));
  const frame = useRef<number | undefined>(undefined);
  const scene = useRef<CaseScene>({ slot, leaving, busy, open: undefined, still: false });

  const animate = useCallback(() => {
    if (frame.current !== undefined) return;
    let last = performance.now();
    const tick = (): void => {
      const now = performance.now();
      const moving = moveCase(motion, scene.current, Math.min(0.034, (now - last) / 1000));
      last = now;
      frame.current = moving ? requestAnimationFrame(tick) : undefined;
      const card = box.current?.parentElement;
      if (card == null) return;
      const grown = motion.grown.at;
      card.style.opacity = String(Math.max(0, Math.min(1, grown * 1.6)));
      card.style.translate = grown === 1 ? '' : `0 ${((1 - grown) * 12).toFixed(2)}px`;
      card.style.scale = grown === 1 ? '' : `${(0.86 + 0.14 * grown).toFixed(4)} ${(0.94 + 0.06 * grown).toFixed(4)}`;
      card.style.setProperty('--wb-case-lip', `${motion.lip.at.toFixed(2)}px`);
      for (const [each, tool] of tools.current) {
        const pen = motion.pens.get(each);
        if (pen !== undefined) tool.style.transform = `translateY(calc(var(--wb-case-u) * ${(-pen.rise.at).toFixed(2)})) rotate(${pen.lean.at.toFixed(2)}deg)`;
      }
    };
    frame.current = requestAnimationFrame(tick);
  }, [motion]);

  useEffect(
    () => () => {
      if (frame.current !== undefined) cancelAnimationFrame(frame.current);
      frame.current = undefined;
    },
    [],
  );

  useEffect(() => {
    scene.current = { slot, leaving, busy, open: open ? optionsHeight : undefined, still: typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches };
    animate();
  }, [slot, leaving, busy, open, optionsHeight, animate]);

  // The pen in hand is flicked up when its color, size or way changes, or the marker turns see-through.
  const looks = [slot !== 'eraser' ? kit.color[kit.pen === 'highlighter' ? 'highlighter' : slot] : '', kit.size[slot], kit.rubs, kit.sheer].join();
  const seen = useRef({ slot, looks });
  useEffect(() => {
    if (seen.current.slot === slot && seen.current.looks !== looks && !mixing) {
      const pen = motion.pens.get(slot);
      if (pen !== undefined) pen.rise.speed += PEN_BOUNCE;
      animate();
    }
    seen.current = { slot, looks };
  }, [slot, looks, mixing, motion, animate]);

  useLayoutEffect(() => {
    const root = box.current?.closest<HTMLElement>('.wb-root');
    if (root == null) return;
    const measure = (): void => setWide(root.clientWidth >= WIDE_CASE_REM[coarse ? 'coarse' : 'fine'] * parseFloat(getComputedStyle(document.documentElement).fontSize) + 32);
    measure();
    const watch = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(measure);
    watch?.observe(root);
    return () => watch?.disconnect();
  }, [coarse]);

  useLayoutEffect(() => {
    const element = options.current;
    if (element === null) return;
    const measure = (): void => setOptionsHeight(element.offsetHeight + 1);
    measure();
    const watch = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(measure);
    watch?.observe(element);
    return () => watch?.disconnect();
  }, [slot]);

  // Focus: the picked choice when opened from the keyboard; the pen in hand (or the Draw button, once the case goes) when the focused control went away.
  const focused = useRef<Element | undefined>(undefined);
  const openedByKeys = useRef(false);
  useLayoutEffect(() => {
    const was = focused.current;
    if (open && openedByKeys.current) options.current?.querySelector<HTMLElement>('[role="radio"][tabindex="0"]')?.focus();
    else if (was !== undefined && unreachable(was) && (document.activeElement === was || document.activeElement === document.body)) {
      if (leaving || busy) focusTrayOpener('draw');
      else box.current?.querySelector<HTMLElement>('[aria-pressed="true"]')?.focus({ preventScroll: true });
    }
    openedByKeys.current = false;
  }, [open, slot, leaving, busy]);

  useEffect(() => {
    if (trayTakesFocus()) box.current?.querySelector<HTMLElement>('[aria-pressed="true"]')?.focus();
  }, []);

  useEffect(() => {
    if (!open) return;
    const onKey = (event: KeyboardEvent): void => {
      if (event.key !== 'Escape' || isComposingKey(event) || event.defaultPrevented || popupOpen() || isTypingTarget(event.target)) return;
      event.preventDefault();
      event.stopImmediatePropagation();
      setWanted(false);
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [open]);

  // The wheel over the case (below its top, or on the pen in hand) steps the size.
  const sized = stepsSize(kit);
  useEffect(() => {
    const element = box.current;
    if (element === null || !sized) return;
    const roll = wheelRoll();
    const onWheel = (event: WheelEvent): void => {
      if (event.ctrlKey || event.metaKey || Math.abs(event.deltaY) < Math.abs(event.deltaX)) return;
      const onHeldPen = event.target instanceof Element && event.target.closest('[aria-pressed="true"]') !== null;
      if (!onHeldPen && event.clientY < element.getBoundingClientRect().top) return;
      event.preventDefault();
      event.stopPropagation();
      const step = rollWheel(roll, event.deltaY, event.deltaMode, event.timeStamp);
      if (step !== 0) stepPenSize(step);
    };
    element.addEventListener('wheel', onWheel, { passive: false });
    return () => element.removeEventListener('wheel', onWheel);
  }, [sized]);

  // Where the click that opened the options was, so a second one there closes them instead of picking an option that slid under it.
  const opening = useRef<{ x: number; y: number; until: number } | undefined>(undefined);
  const pointerType = useRef('mouse');
  const nearOpening = (event: { clientX: number; clientY: number; timeStamp: number }): boolean => {
    const at = opening.current;
    return at !== undefined && event.timeStamp <= at.until && Math.hypot(event.clientX - at.x, event.clientY - at.y) <= OPENING_TAP.px;
  };

  const pressSlot = (pen: PenSlot, event: ReactMouseEvent<HTMLButtonElement>): void => {
    if (pen !== kit.pen) {
      useTool.getState().pickPen(pen);
      return;
    }
    openedByKeys.current = event.detail === 0;
    opening.current =
      open || openedByKeys.current ? undefined : { x: event.clientX, y: event.clientY, until: pointerType.current === 'touch' ? event.timeStamp + OPENING_TAP.touchMs : Infinity };
    setWanted(!open);
  };

  const pressLip = (event: ReactMouseEvent<HTMLDivElement>): void => {
    if (!(event.target instanceof Node) || !event.currentTarget.contains(event.target)) return;
    if (!open) {
      opening.current = undefined;
      setWanted(true);
      return;
    }
    if (event.detail === 0 || !nearOpening(event)) return;
    event.stopPropagation();
    opening.current = undefined;
    setWanted(false);
  };

  const setKit = (change: (kit: PenKit) => PenKit): void => {
    const state = useTool.getState();
    state.setKit(change(state.kit));
  };

  const release = (): void => {
    motion.pressed = undefined;
    animate();
  };

  return (
    <Card
      role="toolbar"
      aria-label={CASE_LABEL}
      className="wb-tray wb-case"
      inert={leaving}
      onKeyDown={(event) => {
        if (event.key === 'Escape' && !event.defaultPrevented && focusTrayOpener('draw')) event.preventDefault();
      }}
    >
      <div
        ref={box}
        className="wb-case-box"
        data-busy={busy ? '' : undefined}
        data-line={wide ? 'wide' : 'short'}
        onFocus={(event: ReactFocusEvent<HTMLDivElement>) => {
          focused.current = event.target;
        }}
        onBlur={(event: ReactFocusEvent<HTMLDivElement>) => {
          if (!(event.relatedTarget === null && unreachable(event.target))) focused.current = undefined;
        }}
        onMouseDown={(event) => {
          if (event.target instanceof Element && event.currentTarget.contains(event.target) && event.target.closest('input, [role="slider"]') === null) event.preventDefault();
        }}
        onPointerMove={(event) => {
          if (event.pointerType !== 'touch' && !nearOpening(event)) opening.current = undefined;
        }}
      >
        <div className="wb-case-reach" data-wb-reach="" style={{ height: `calc(${units(PEN_HEIGHTS.up + 3)} + ${String(open ? optionsHeight : 12)}px)` }} />
        <div className="wb-case-well" />
        <div
          className="wb-case-stand"
          onPointerLeave={() => {
            motion.hovered = undefined;
            release();
          }}
          onKeyDown={(event) => {
            const step = event.key === 'ArrowRight' ? 1 : event.key === 'ArrowLeft' ? -1 : 0;
            if (step === 0) return;
            const buttons = [...event.currentTarget.querySelectorAll<HTMLElement>('[data-slot]')];
            const at = buttons.findIndex((button) => button === event.target);
            if (at < 0) return;
            event.preventDefault();
            buttons[(at + step + buttons.length) % buttons.length]?.focus();
          }}
        >
          {CASE_SLOTS.map((each) => {
            const pen = each === 'marker' && kit.sheer ? 'highlighter' : each;
            const current = pen === kit.pen;
            const again = current && !open;
            const key = penShortcutKey(pen, keysOn);
            return (
              <Tip key={each} label={again ? PRESS_AGAIN : SLOT_NAMES[each]} side="top" {...(key !== undefined && !again ? { shortcut: key } : {})}>
                <button
                  type="button"
                  className="wb-case-slot"
                  aria-label={SLOT_NAMES[each]}
                  aria-pressed={current}
                  aria-keyshortcuts={key}
                  {...(current ? { 'aria-expanded': open, 'aria-controls': optionsId, ...(again ? { 'aria-describedby': againId } : {}) } : {})}
                  data-slot={each}
                  style={{ width: units(SLOT_UNITS[each]), height: units(current ? PEN_HEIGHTS.up + 6 : PEN_HEIGHTS.hover + 4) }}
                  onPointerMove={(event) => {
                    if (event.pointerType === 'touch') return;
                    const rect = event.currentTarget.getBoundingClientRect();
                    motion.hovered = each;
                    motion.across = ((event.clientX - rect.left) / rect.width) * 2 - 1;
                    animate();
                  }}
                  onPointerDown={(event) => {
                    pointerType.current = event.pointerType;
                    motion.pressed = each;
                    animate();
                  }}
                  onPointerUp={release}
                  onPointerCancel={release}
                  onClick={(event) => pressSlot(pen, event)}
                >
                  <span
                    ref={(node) => {
                      if (node === null) tools.current.delete(each);
                      else tools.current.set(each, node);
                    }}
                    className="wb-case-tool"
                    style={{ width: units(PEN_ART.w * 1.12), marginLeft: units(-PEN_ART.w * 0.56) }}
                  >
                    <DippingPenArt slot={pen} ink={pen === 'eraser' ? 'currentColor' : drawnInk(pen, kit.color[pen], scheme)} size={kit.size[pen]} rubs={kit.rubs} />
                  </span>
                </button>
              </Tip>
            );
          })}
        </div>
        <div className="wb-case-shade" />
        <span hidden id={againId}>
          {PRESS_AGAIN}
        </span>
        <div className="wb-case-lip" data-shut={open ? undefined : ''} onClickCapture={pressLip}>
          <div key={slot} ref={options} id={optionsId} className="wb-case-options" inert={!open}>
            <SlotOptions pen={kit.pen} kit={kit} wide={wide} scheme={scheme} onKit={setKit} onMixing={setMixing} />
          </div>
        </div>
      </div>
    </Card>
  );
}

/** What the pen in hand offers: the eraser's way and size, or an ink pen's size and colors. */
function SlotOptions({ pen, kit, wide, scheme, onKit, onMixing }: { pen: PenSlot; kit: PenKit; wide: boolean; scheme: 'light' | 'dark'; onKit: (change: (kit: PenKit) => PenKit) => void; onMixing: (open: boolean) => void }) {
  const paint = pen === 'eraser' ? 'currentColor' : drawnInk(pen, kit.color[pen], scheme);
  const sizes = useMemo(
    () => SIZE_STEPS.map((step): RadioOption => ({ value: String(step), label: SIZE_NAMES[step], icon: <NibPreview slot={pen} step={step} paint={paint} /> })),
    [pen, paint],
  );
  const sizeValue = pen === 'eraser' && !kit.rubs ? undefined : String(kit.size[pen]);
  const size = (
    <RadioOptions
      label={SIZE_LABEL}
      testid="wb-case-size"
      options={sizes}
      value={sizeValue}
      onChange={(value) => {
        const step = SIZE_STEPS.find((each) => String(each) === value);
        if (step !== undefined) onKit((current) => withSlotSize(current, pen, step));
      }}
    />
  );
  if (pen === 'eraser') {
    const ways: readonly RadioOption[] = [
      { value: 'rub', label: RUB_OUT_LABEL, icon: <Eraser aria-hidden="true" /> },
      { value: 'whole', label: WHOLE_LINE_LABEL, icon: <Spline aria-hidden="true" /> },
    ];
    return (
      <>
        <RadioOptions label={ERASES_LABEL} testid="wb-case-erases" options={ways} value={kit.rubs ? 'rub' : 'whole'} onChange={(value) => onKit((current) => ({ ...current, rubs: value === 'rub' }))} />
        <ChromeDivider className="wb-case-split" />
        {size}
      </>
    );
  }
  return (
    <>
      {size}
      <ChromeDivider className="wb-case-split" />
      <CaseColors pen={pen} kit={kit} wide={wide} scheme={scheme} onKit={onKit} onMixing={onMixing} />
    </>
  );
}

/** An ink pen's colors: the palette laid out, Any color, and removing one of the board's colors. */
function CaseColors({ pen, kit, wide, scheme, onKit, onMixing }: { pen: InkSlot; kit: PenKit; wide: boolean; scheme: 'light' | 'dark'; onKit: (change: (kit: PenKit) => PenKit) => void; onMixing: (open: boolean) => void }) {
  const own = useTool((state) => state.ownInks);
  const inks = useBoard((state) => state.board.content.inks);
  const added = useMemo(() => (inks ?? []).map((entry) => entry.color), [inks]);
  const color = kit.color[pen];
  const marker = isMarkerSlot(pen);
  const sheer = pen === 'highlighter';
  const [picking, setPicking] = useState<HexColor | undefined>(undefined);
  const switched = useRef<string | undefined>(undefined);
  const palette = useMemo(() => casePalette(color, sheer), [color, sheer]);
  const shown = useMemo(() => shownCaseInks(palette, wide, sheer), [palette, wide, sheer]);
  const extras = extraCaseInks(pen, kit, added, own, palette);
  const offered = [...(wide ? [] : palette.map((entry) => ({ ink: entry.ink, label: entry.label }))), ...extras.map((hex) => ({ ink: hex, label: hex.toUpperCase() }))];
  const laidOut = shown.some((entry) => entry.ink === color);
  const drawn = (ink: string): string => drawnInk(pen, ink, scheme) + (sheer ? SHEER_SWATCH_ALPHA : '');
  const pick = (ink: InkColor): void => onKit((current) => withSlotColor(current, pen, ink));
  const removable = added.find((hex) => hex === color);
  const alone = useAlone((state) => state.alone);
  const switchSheer = (): void =>
    onKit((current) => {
      const next = isMarkerSlot(current.pen) && current.pen === 'highlighter' ? 'marker' : 'highlighter';
      const ink = switchedMarkerInk(current, next === 'marker', switched.current);
      switched.current = ink;
      return withPen(withSlotColor(current, next, ink), next);
    });
  return (
    <>
      <div className="wb-case-inks">
        <RadioOptions
          label={COLOR_LABEL}
          testid="wb-case-colors"
          options={shown.map((entry): RadioOption => ({ value: entry.ink, label: entry.label, icon: <ColorChip paint={drawn(entry.ink)} /> }))}
          value={color}
          onChange={(ink) => {
            const entry = shown.find((each) => each.ink === ink);
            if (entry !== undefined) pick(entry.ink);
          }}
        />
      </div>
      <span className="wb-case-any" data-worn={laidOut ? undefined : ''}>
        <ColorPopover
          label={uiText("Any color")}
          side="top"
          testid="wb-case-ink"
          rows={offered.map((entry) => ({ name: entry.ink, label: entry.label, value: drawn(entry.ink), ...(isCustomInkColor(entry.ink) ? { code: entry.ink } : {}) }))}
          current={offered.some((entry) => entry.ink === color) ? color : undefined}
          paint={drawn(color)}
          code={inkCode(color)}
          glyph={<ColorChip paint={laidOut ? ALL_HUES : drawn(color)} />}
          custom={{
            start: picking ?? inkCode(color),
            live: true,
            onPick: (value) => {
              const hex = value.toLowerCase();
              if (!isCustomInkColor(hex)) return;
              setPicking(hex);
              pick(sheer ? sheerPickedInk(hex) : paletteInkFor(hex, palette));
            },
          }}
          onPick={(ink) => {
            setPicking(undefined);
            const entry = offered.find((each) => each.ink === ink);
            if (entry !== undefined) pick(entry.ink);
          }}
          onOpenChange={(next) => {
            onMixing(next);
            if (next || picking === undefined) return;
            setPicking(undefined);
            const now = useTool.getState().kit.color[pen];
            if (!keepsPickedInk(pen, now, palette, added)) return;
            if (marker) onKit((current) => withMarker(current, { color: now, sheer: pen === 'highlighter' }));
            else useTool.getState().keepOwnInk(now);
          }}
        />
      </span>
      {marker ? <ToolButton size="lg" label={SLOT_NAMES.highlighter} tipSide="top" icon={<Highlighter aria-hidden="true" />} pressed={sheer} onClick={switchSheer} /> : null}
      {!marker && added.length > 0 ? (
        <ToolButton
          size="lg"
          label={removable !== undefined ? removeInkLabel(removable, alone) : REMOVE_INK_IDLE_TIP}
          tipSide="top"
          icon={<Trash2 aria-hidden="true" />}
          disabled={removable === undefined}
          onClick={(event) => {
            event.currentTarget.closest('.wb-case-options')?.querySelector<HTMLElement>('.wb-case-any button')?.focus();
            if (removable === undefined) return;
            const held = kit.pen === 'pen' && kit.color.pen === removable;
            removeBoardInk(removable);
            useTool.getState().forgetInk(removable);
            announce(removedInkMessage(removable, held ? 'pen' : undefined));
          }}
        />
      ) : null}
    </>
  );
}

