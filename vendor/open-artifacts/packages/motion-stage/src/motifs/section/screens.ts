import type { Ctx } from './shell.ts';
import type { Rect } from './rects.ts';
import { fitted, rectCss } from './rects.ts';
import type { Thing } from './things.ts';

/** A screen of theirs on the stage: whole, a phone in a device frame, and the pieces that lift out of it. */
export interface Screen {
  thing: Thing;
  /** Where it stands, the frame included. */
  box: HTMLElement;
  rect: Rect;
  /** The screen's own area in it (the frame left out). */
  inner: Rect;
  /** A piece of it lifted out: a selector in its markup, or `{ at, as }` for a screenshot. Null when nothing is there. */
  piece(given: unknown): { thing: Thing; from: Rect } | null;
}

/** Puts `source` in `room` as a screen, as large as fits. */
export function showScreen(ctx: Ctx, source: unknown, room: Rect, into?: HTMLElement): Screen {
  const thing = ctx.thing(source);
  const phone = thing.h > thing.w * 1.4 && ctx.o['device'] !== false;
  const bezel = phone ? thing.w * 0.045 : 0;
  const aspect = (thing.w + bezel * 2) / (thing.h + bezel * 2);
  const rect = fitted(room, aspect);
  const box = document.createElement('div');
  box.setAttribute('data-motif-screen', '1');
  const k = rect.w / (thing.w + bezel * 2);
  box.style.cssText = rectCss(rect) + `transform-origin:50% 50%;will-change:transform,opacity;filter:drop-shadow(0 ${(ctx.U * 0.015).toFixed(1)}px ${(ctx.U * 0.03).toFixed(1)}px rgba(0,0,0,.25))`;
  const frame = document.createElement('div');
  frame.style.cssText = `position:absolute;left:0;top:0;width:${thing.w + bezel * 2}px;height:${thing.h + bezel * 2}px;transform:scale(${k.toFixed(4)});transform-origin:0 0;border-radius:${phone ? bezel * 3.2 : thing.w * 0.012}px;background:${phone ? '#16181D' : 'transparent'};overflow:hidden`;
  const screen = document.createElement('div');
  screen.style.cssText = `position:absolute;left:${bezel}px;top:${bezel}px;width:${thing.w}px;height:${thing.h}px;overflow:hidden;border-radius:${phone ? bezel * 2.2 : thing.w * 0.01}px;background:#fff`;
  screen.appendChild(thing.el);
  ctx.screen ??= thing.el;
  if (thing.el instanceof HTMLImageElement) {
    thing.el.style.width = '100%';
    thing.el.style.height = '100%';
  }
  frame.appendChild(screen);
  if (phone) frame.insertAdjacentHTML('beforeend', `<div style="position:absolute;left:50%;top:${bezel * 1.6}px;width:${thing.w * 0.26}px;height:${bezel * 1.3}px;margin-left:${-thing.w * 0.13}px;border-radius:${bezel}px;background:#16181D"></div>`);
  box.appendChild(frame);
  (into ?? ctx.layers.pictures).appendChild(box);
  const inner: Rect = { x: rect.x + bezel * k, y: rect.y + bezel * k, w: thing.w * k, h: thing.h * k };
  return {
    thing,
    box,
    rect,
    inner,
    piece(given) {
      if (given !== null && typeof given === 'object' && !(given instanceof Element)) {
        const spot: unknown = Reflect.get(given, 'at');
        const as: unknown = Reflect.get(given, 'as');
        const nums = Array.isArray(spot) ? spot.filter((v: unknown): v is number => typeof v === 'number') : [];
        const [x = 0, y = 0, w = 0, h = 0] = nums;
        if (Array.isArray(spot) && spot.length === 4 && nums.length === 4) {
          const from = { x: inner.x + x * inner.w, y: inner.y + y * inner.h, w: w * inner.w, h: h * inner.h };
          return { thing: ctx.thing(as ?? `<div style="width:520px;height:${Math.round((520 * h * inner.h) / Math.max(1, w * inner.w))}px"></div>`), from };
        }
      }
      if (typeof given === 'string' && !given.trim().startsWith('<')) {
        const found = thing.el.querySelector(given) ?? (thing.el.matches?.(given) ? thing.el : null);
        if (!(found instanceof HTMLElement)) {
          ctx.said(`found nothing at ${JSON.stringify(given.slice(0, 40))} in the screen: give a selector in its markup, or [x, y, w, h] as shares of a screenshot.`);
          return null;
        }
        const left = found.offsetLeft + offsetFrom(found, thing.el, 'offsetLeft');
        const top = found.offsetTop + offsetFrom(found, thing.el, 'offsetTop');
        const from = { x: inner.x + left * k, y: inner.y + top * k, w: found.offsetWidth * k, h: found.offsetHeight * k };
        const copy = found.cloneNode(true);
        if (!(copy instanceof HTMLElement)) return null;
        copy.style.margin = '0';
        copy.style.width = `${found.offsetWidth}px`;
        copy.style.height = `${found.offsetHeight}px`;
        copy.style.boxSizing = 'border-box';
        const lifted = ctx.thing(copy);
        lifted.w = found.offsetWidth;
        lifted.h = found.offsetHeight;
        return { thing: lifted, from };
      }
      if (given == null) return null;
      return { thing: ctx.thing(given), from: { x: inner.x + inner.w * 0.1, y: inner.y + inner.h * 0.4, w: inner.w * 0.8, h: inner.h * 0.12 } };
    },
  };
}

/** How far `el`'s offset parents up to `top` push it, along one axis. */
function offsetFrom(el: HTMLElement, top: Element, axis: 'offsetLeft' | 'offsetTop'): number {
  let sum = 0;
  let p = el.offsetParent;
  while (p instanceof HTMLElement && p !== top && top.contains(p)) {
    sum += p[axis];
    p = p.offsetParent;
  }
  return sum;
}
