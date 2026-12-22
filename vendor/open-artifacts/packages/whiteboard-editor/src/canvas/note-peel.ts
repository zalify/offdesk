/**
 * The Note tool's held note: with a mouse, the note to be placed hangs from
 * the pointer by its top edge, swinging and curling as it moves. It shrinks
 * as it nears the tool bar, sits small beside the arrow over other
 * controls, starts from the Note button when the tool was just taken (or
 * dragged off it), and flies back into the button when the tool is put
 * down. Dropped, it lands: the new note shows the held sheet settling flat
 * onto the board before its words take over.
 */

import { useEffect, useLayoutEffect, type RefObject } from 'react';
import { noteColorForAuthor, noteFillColor, type ColorScheme, type NoteElement } from '@openartifactsai/whiteboard-core';
import {
  BESIDE_POINTER,
  GRIP_SHARE,
  LIFTED_POSE,
  NEAR_BAR_PX,
  OVERSIZE,
  PEEL_SIZES,
  PEEL_TIMES,
  tunedSpring,
  ZOOM_CAP,
  clamp,
  distanceToRect,
  easeOut,
  gripShare,
  lerp,
  smooth,
  type PeelPose,
} from '../lib/note-peel.ts';
import { canEditBoard, viewerAuthor } from '../services/actions.ts';
import { useCamera } from '../state/camera.ts';
import { useColorScheme } from '../state/theme.ts';
import { effectiveTool, useTool } from '../state/tool.ts';
import { NOTE_TEMPLATE_SIZE } from '../tools/place.ts';
import { createPeelCanvas, type PeelCanvas } from './note-peel-draw.ts';

/** Where the pointer is for the held note: over the board, over controls, or where it does not show. */
export type PeelLook = 'board' | 'beside' | 'hidden';

interface Holder {
  fill: string;
  zoom: number;
  scheme: ColorScheme;
}

const reducedMotion = (): boolean => globalThis.matchMedia?.('(prefers-reduced-motion: reduce)').matches ?? false;
const forcedColors = (): boolean => globalThis.matchMedia?.('(forced-colors: active)').matches ?? false;

function visibleRect(selector: string): DOMRect | undefined {
  const rect = document.querySelector(selector)?.getBoundingClientRect();
  return rect !== undefined && rect.width > 0 ? rect : undefined;
}

/** Where the held note rests on the Note button, in client pixels. */
function buttonGrip(): { x: number; y: number } | undefined {
  const rect = visibleRect('[data-wb-drags="note"]');
  return rect && { x: rect.left + rect.width / 2, y: rect.top + (rect.height - PEEL_SIZES.button) / 2 };
}

function barDistance(point: { x: number; y: number }): number {
  const rect = visibleRect('[data-wb-region="toolbar"]');
  return rect === undefined ? Infinity : distanceToRect(point, rect);
}

/** A fixed layer over the page the held note is drawn in. */
function peelLayer(): HTMLElement {
  const found = document.querySelector<HTMLElement>('[data-wb-peel-layer]');
  if (found) return found;
  const layer = document.createElement('div');
  layer.setAttribute('data-wb-peel-layer', '');
  layer.setAttribute('aria-hidden', 'true');
  document.body.append(layer);
  return layer;
}

/** One held note on the page: it follows `aim` until it is dropped or sent back. */
interface Held {
  aim(holder: Holder, point: { x: number; y: number; look: PeelLook }): void;
  back(): void;
  drop(): PeelPose | undefined;
  gone(): boolean;
}

function holdNote(first: Holder, start: { x: number; y: number; look: PeelLook }): Held | undefined {
  const sheet = createPeelCanvas(NOTE_TEMPLATE_SIZE, NOTE_TEMPLATE_SIZE);
  if (sheet === undefined) return undefined;
  const { canvas } = sheet;
  const born = performance.now();
  const button = buttonGrip();
  const fromButton = button !== undefined && Math.hypot(button.x - start.x, button.y - start.y) < NEAR_BAR_PX ? { x: button.x - start.x, y: button.y - start.y } : undefined;
  const springs = {
    scale: tunedSpring('scale', PEEL_SIZES.button / NOTE_TEMPLATE_SIZE),
    beside: tunedSpring('beside', start.look === 'beside' ? 1 : 0),
    opacity: tunedSpring('opacity', fromButton === undefined ? 0 : 1),
    lean: tunedSpring('lean', 0),
    curl: tunedSpring('curl', 0.2),
    twist: tunedSpring('twist', 0.4),
  };
  let holder = first;
  let target = start;
  let last = start;
  let lastAt = born;
  let speed = { x: 0, y: 0 };
  let frame: number | undefined;
  let pose: PeelPose | undefined;

  const paint = (shown: PeelPose, opacity: number): void => {
    sheet.draw(shown, holder.fill, holder.scheme);
    canvas.style.translate = `${shown.x}px ${shown.y}px`;
    canvas.style.opacity = String(opacity);
  };
  const tick = (): void => {
    frame = undefined;
    const now = performance.now();
    const still = reducedMotion();
    const seconds = still ? Infinity : clamp((now - lastAt) / 1000, 0.001, 0.1);
    // Smoothed pointer speed, pixels a second.
    const settle = Math.exp(-22 * seconds);
    speed = { x: lerp((target.x - last.x) / seconds, speed.x, settle), y: lerp((target.y - last.y) / seconds, speed.y, settle) };
    if (!Number.isFinite(speed.x) || !Number.isFinite(speed.y)) speed = { x: 0, y: 0 };
    [last, lastAt] = [target, now];
    const full = OVERSIZE * Math.min(holder.zoom, ZOOM_CAP);
    const beside = clamp(springs.beside.step(target.look === 'board' ? 0 : 1, seconds));
    const nearBar = smooth(barDistance(target) / NEAR_BAR_PX);
    const sized = springs.scale.step(lerp(PEEL_SIZES.overBar / NOTE_TEMPLATE_SIZE, full, nearBar), seconds);
    const scale = lerp(Math.max(sized, 0.02), Math.min(PEEL_SIZES.beside / NOTE_TEMPLATE_SIZE, full / 2), beside);
    const lean = springs.lean.step(0.135 * Math.tanh(speed.x / 900), seconds);
    const grip = gripShare(NOTE_TEMPLATE_SIZE, holder.zoom) * NOTE_TEMPLATE_SIZE * scale;
    const leaving = still ? 0 : 1 - easeOut((now - born) / PEEL_TIMES.fromButton);
    pose = {
      x: target.x + BESIDE_POINTER.x * beside + Math.sin(lean) * grip + (fromButton?.x ?? 0) * leaving,
      y: target.y + BESIDE_POINTER.y * beside - Math.cos(lean) * grip + (fromButton?.y ?? 0) * leaving,
      scale,
      lean,
      lift: 1,
      curl: clamp(springs.curl.step(0.32 + 0.19 * Math.tanh(Math.hypot(speed.x, speed.y) / 900), seconds), 0, 0.95),
      twist: springs.twist.step(clamp(0.45 - speed.x / 500, -1, 1), seconds),
      stuck: GRIP_SHARE,
    };
    const opacity = clamp(springs.opacity.step(target.look === 'hidden' ? 0 : 1, seconds));
    if (target.look === 'hidden' && opacity < 0.01) {
      canvas.remove();
      return;
    }
    paint(pose, opacity);
    if (leaving > 0 || Object.values(springs).some((spring) => !spring.settled)) frame = requestAnimationFrame(tick);
  };
  const stop = (): void => {
    if (frame !== undefined) cancelAnimationFrame(frame);
    frame = undefined;
  };

  peelLayer().append(canvas);
  tick();
  return {
    aim(next, point) {
      [holder, target] = [next, point];
      if (frame !== undefined) return;
      lastAt = performance.now() - 16;
      frame = requestAnimationFrame(tick);
    },
    back() {
      stop();
      const home = buttonGrip();
      if (home === undefined || pose === undefined || target.look === 'hidden' || reducedMotion()) {
        canvas.remove();
        return;
      }
      const from = pose;
      const began = performance.now();
      const fly = (): void => {
        const t = (performance.now() - began) / PEEL_TIMES.back;
        if (t >= 1) {
          canvas.remove();
          return;
        }
        const along = smooth(t);
        paint(
          { ...from, x: lerp(from.x, home.x, along), y: lerp(from.y, home.y, along), scale: lerp(from.scale, PEEL_SIZES.button / NOTE_TEMPLATE_SIZE, easeOut(t)), lean: from.lean * (1 - along) },
          1 - smooth((t - 0.75) / 0.25),
        );
        requestAnimationFrame(fly);
      };
      fly();
    },
    drop() {
      stop();
      canvas.remove();
      return target.look === 'board' ? pose : undefined;
    },
    gone: () => !canvas.isConnected,
  };
}

/** Lands a note placed from a held one: the held sheet settles flat on it, then the note shows as itself. */
function landNote(note: NoteElement, node: HTMLElement, surface: HTMLElement, zoom: number, held: PeelPose | undefined): (() => void) | undefined {
  if (reducedMotion() || forcedColors()) return undefined;
  const sheet = createPeelCanvas(note.w, note.h, zoom);
  if (sheet === undefined) return undefined;
  const box = node.getBoundingClientRect();
  const height = node.offsetHeight;
  const began = performance.now();
  const from = held === undefined ? LIFTED_POSE : { ...held, x: (held.x - box.left - box.width / 2) / zoom, y: (held.y - box.top) / zoom, scale: held.scale / zoom };
  const turnsLeft = from.twist < -0.05;
  const fill = noteFillColor(note.color);
  const scheme: ColorScheme = document.documentElement.dataset.theme === 'dark' ? 'dark' : 'light';
  let frame = 0;
  const clearSheet = (): void => {
    sheet.canvas.remove();
    node.removeAttribute('data-wb-lands');
  };
  const finish = (): void => {
    cancelAnimationFrame(frame);
    clearSheet();
    surface.removeAttribute('data-wb-landing');
  };
  const step = (): void => {
    const elapsed = performance.now() - began;
    if (elapsed >= PEEL_TIMES.land + PEEL_TIMES.fade || node.offsetHeight !== height) {
      finish();
      return;
    }
    frame = requestAnimationFrame(step);
    if (elapsed >= PEEL_TIMES.land) {
      clearSheet();
      surface.setAttribute('data-wb-landing', 'done');
      return;
    }
    const t = elapsed / PEEL_TIMES.land;
    const placed = easeOut(t / 0.22);
    const pressed = smooth((t - 0.28) / 0.72);
    const bump = Math.sin(Math.PI * clamp((t - 0.1) / 0.4));
    sheet.canvas.style.translate = `${note.w / 2 + from.x * (1 - placed)}px ${from.y * (1 - placed) + bump}px`;
    sheet.draw(
      {
        scale: lerp(from.scale, 1, placed) * (1 - 0.009 * bump),
        lean: from.lean * (1 - placed),
        lift: 1 - placed,
        curl: lerp(from.curl, 0.8, easeOut(t / 0.34)) * (1 - Math.pow(pressed, 1.5)),
        twist: lerp(from.twist, turnsLeft ? -0.55 : 0.55, easeOut(t / 0.34)),
        stuck: lerp(GRIP_SHARE, 0.72, pressed),
      },
      fill,
      scheme,
    );
  };
  const tilt = note.tilt ?? 0;
  if (tilt !== 0) {
    sheet.canvas.style.rotate = `${tilt}deg`;
    sheet.canvas.style.transformOrigin = `${-parseFloat(sheet.canvas.style.left || '0')}px ${-parseFloat(sheet.canvas.style.top || '0') + note.h / 2}px`;
  }
  node.prepend(sheet.canvas);
  node.setAttribute('data-wb-lands', '');
  surface.setAttribute('data-wb-landing', '');
  step();
  return finish;
}

/** The held note of the page, shared by the board and the placing tools. */
class NotePeel {
  private holder: Holder | undefined;
  private point: { x: number; y: number; look: PeelLook } = { x: 0, y: 0, look: 'hidden' };
  private held: Held | undefined;
  private dropped: PeelPose | undefined;
  private surface: HTMLElement | null = null;

  attach(surface: HTMLElement | null): void {
    this.surface = surface;
  }

  hold(holder: Holder | undefined): void {
    if (holder === undefined) {
      this.surface?.removeAttribute('data-wb-holds-note');
      if (this.held?.gone() === false) this.held.back();
      this.held = undefined;
    }
    this.holder = holder;
    this.refresh();
  }

  pointAt(x: number, y: number, look: PeelLook): void {
    this.point = { x, y, look };
    this.refresh();
  }

  /** Whether the held note shows over the board. */
  shows(): boolean {
    return this.holder !== undefined && this.point.look === 'board';
  }

  /** Puts the held note down where it is (the new note takes its place). */
  drop(): void {
    this.dropped = this.held?.drop();
    this.held = undefined;
  }

  /** Lands the note just placed from the held one. */
  land(note: NoteElement): void {
    const pose = this.dropped;
    this.dropped = undefined;
    const surface = this.surface;
    if (surface === null) return;
    const zoom = useCamera.getState().camera.zoom;
    requestAnimationFrame(() => {
      const node = document.getElementById(`wb-${note.id}`);
      if (node !== null) landNote(note, node, surface, zoom, pose);
    });
  }

  private refresh(): void {
    const holder = this.holder;
    if (holder === undefined) return;
    this.surface?.toggleAttribute('data-wb-holds-note', this.point.look === 'board');
    if (this.held?.gone() === false) this.held.aim(holder, this.point);
    else this.held = this.point.look === 'hidden' ? undefined : holdNote(holder, this.point);
  }
}

export const notePeel = new NotePeel();

/** Where a pointer event puts the held note; `fromButton` is whether the press under way began on the Note button. */
function lookFor(event: PointerEvent, surface: HTMLElement, fromButton: boolean): PeelLook {
  if (event.pointerType === 'touch' || !(event.target instanceof Element)) return 'hidden';
  if (event.buttons !== 0 && !fromButton) return 'hidden';
  if (surface.contains(event.target) && event.target.closest('[data-wb-chrome],[data-no-pan]') === null) return 'board';
  return 'beside';
}

/** Keeps the held note in step with the Note tool and the pointer over `surface`. */
export function useNotePeel(surface: RefObject<HTMLElement | null>): void {
  const tool = useTool((state) => effectiveTool(state));
  const commenting = useTool((state) => state.commentMode);
  const color = useTool((state) => state.noteColor);
  const zoom = useCamera((state) => state.camera.zoom);
  const scheme = useColorScheme();
  const holding = tool === 'note' && !commenting && canEditBoard();
  const author = viewerAuthor().id;
  const fill = holding ? noteFillColor(author !== null ? noteColorForAuthor(author) : color) : undefined;

  useLayoutEffect(() => {
    notePeel.attach(surface.current);
    notePeel.hold(fill === undefined ? undefined : { fill, zoom, scheme });
  }, [surface, fill, zoom, scheme]);

  useEffect(() => {
    const element = surface.current;
    if (element === null) return undefined;
    let fromButton = false;
    const onDown = (event: PointerEvent): void => {
      fromButton = event.target instanceof Element && event.target.closest('[data-wb-drags="note"]') !== null;
    };
    const onMove = (event: PointerEvent): void => notePeel.pointAt(event.clientX, event.clientY, lookFor(event, element, fromButton));
    const onLeave = (event: PointerEvent): void => {
      if (event.relatedTarget === null) notePeel.pointAt(event.clientX, event.clientY, 'hidden');
    };
    window.addEventListener('pointerdown', onDown, true);
    window.addEventListener('pointermove', onMove, true);
    window.addEventListener('pointerover', onMove, true);
    document.documentElement.addEventListener('pointerleave', onLeave);
    return () => {
      window.removeEventListener('pointerdown', onDown, true);
      window.removeEventListener('pointermove', onMove, true);
      window.removeEventListener('pointerover', onMove, true);
      document.documentElement.removeEventListener('pointerleave', onLeave);
      notePeel.hold(undefined);
    };
  }, [surface]);
}
