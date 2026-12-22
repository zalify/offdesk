import { drawThings } from '../draw/index.ts';
import { easeInOut, easeOut, isRecord, listOf, mix, within } from './basics.ts';
import { cast } from './cast.ts';
import { combine, landing, leaving } from './motion.ts';
import { fitted, grid, rectCss } from './rects.ts';
import type { Rect } from './rects.ts';
import { showScreen } from './screens.ts';
import type { Ctx, Options } from './shell.ts';
import type { Thing } from './things.ts';

const isBare = (t: Thing): boolean => t.el instanceof HTMLDivElement && t.el.dataset['motifSvg'] === '1';

/** A place: the line holds in its band above while the picture under it changes, shot by shot. */
export function place(ctx: Ctx): void {
  const { W, H, wide, U, beat, B, o } = ctx;
  const given = listOf(o['shots']);
  const shots: Options[] = (given.length > 0 ? given : [o]).map((q) => (isRecord(q) ? q : {}));
  if (shots.some((q) => ['back', 'row', 'hang', 'pile', 'screen', 'people'].every((k) => q[k] == null && (k !== 'back' || o['back'] == null))))
    ctx.fail('place takes shots: a list of { back, row, hang, pile, days, deep, burst, screen, people }, each with more than days or a burst.');
  const room = Math.max(1, Math.min(3, Math.floor(B / 4)));
  if (shots.length > room) ctx.said(`has time for ${room} shots; it got ${shots.length}.`);
  const used = shots.slice(0, room);
  const bandH = H * (wide ? 0.25 : 0.2);
  const pic: Rect = { x: 0, y: bandH, w: W, h: H - bandH };
  const hero = o['hero'] != null ? String(o['hero']) : null;
  const carried = ctx.carry();
  const carrySize = bandH * 0.7;
  const band: Rect = { x: W * 0.06, y: bandH * 0.12, w: W * 0.88 - (carried ? carrySize * 1.3 : 0), h: bandH * 0.76 };
  if (hero !== null && ctx.lines.length > 0) {
    ctx.line({ ...band, w: band.w * 0.66 }, ctx.b(1), 'left');
    ctx.words(hero, { x: band.x + band.w * 0.7, y: band.y, w: band.w * 0.3, h: band.h }, ctx.b(2), { role: 'hero' });
  } else if (hero !== null) ctx.words(hero, band, ctx.b(1), { role: 'hero' });
  else ctx.line(band, ctx.b(1));
  if (carried) {
    const size = carrySize;
    const el = ctx.put(carried, { x: W - size * 1.1, y: (bandH - size) / 2, w: size, h: size }, 'contain', ctx.layers.top);
    ctx.pose(el, (t) => combine(landing(t, ctx.b(0.5), beat * 0.5, 'pop', size), { r: Math.sin(t * 2) * 4 }));
  }
  const span = B / used.length;
  used.forEach((q, i) => {
    const s0 = ctx.b(i * span);
    const s1 = ctx.b((i + 1) * span);
    const shot = document.createElement('div');
    shot.setAttribute('data-motif-shot', String(i));
    shot.style.cssText = rectCss({ x: 0, y: 0, w: W, h: H }) + 'transform-origin:50% 70%;will-change:transform';
    ctx.layers.pictures.appendChild(shot);
    ctx.shots.push(shot);
    const whip = beat * 0.35;
    const last = i === used.length - 1;
    ctx.on((t) => {
      const shown = (i === 0 || t >= s0 - whip) && (last || t < s1);
      shot.style.display = shown ? '' : 'none';
      if (!shown) return;
      const u = within(t, s0, s1);
      const step = easeOut(within(t, mix(s0, s1, 0.5), mix(s0, s1, 0.5) + beat * 0.4));
      const enter = i === 0 ? 0 : 1 - easeOut(within(t, s0 - whip, s0));
      const exit = last ? 0 : easeInOut(within(t, s1 - whip, s1));
      shot.style.transform = `translateX(${((enter - exit) * W * (ctx.dir === 'left' ? -1 : 1)).toFixed(1)}px) scale(${(1 + 0.03 * u + 0.05 * step).toFixed(4)})`;
    });
    const floorY = pic.y + pic.h * 0.9;
    const back = q['back'] ?? o['back'];
    if (back != null) {
      const t = ctx.thing(back);
      if (!isBare(t)) ctx.fail("place's back takes an SVG of the film's own; a photo goes in photos or hold.");
      const el = ctx.put(t, pic, 'cover', shot);
      const svg = el.querySelector('svg');
      if (svg) {
        svg.setAttribute('preserveAspectRatio', 'xMidYMax slice');
        const inner = el.firstElementChild;
        if (inner instanceof HTMLElement) inner.style.cssText = 'position:absolute;inset:0;width:100%;height:100%';
      }
      ctx.turn(el, s0 + beat * 1.5);
    }
    if (typeof q['floor'] === 'string') {
      const floor = document.createElement('div');
      floor.style.cssText = rectCss({ x: 0, y: floorY, w: W, h: H - floorY }) + `background:${q['floor']}`;
      shot.appendChild(floor);
    }
    const rowThings = listOf(q['row']).map((x) => ctx.thing(x, { inList: true }));
    const bare = rowThings.length > 0 && rowThings.every(isBare);
    const most = bare ? 8 : rowThings.length <= 3 ? 3 : 6;
    if (rowThings.length > most) ctx.said(`stands ${most} of its own things whole in a row; it got ${rowThings.length}.`);
    const standing = rowThings.slice(0, most);
    const rowEls: HTMLElement[] = [];
    if (standing.length > 0) {
      const n = standing.length;
      const size = bare && n >= 6 ? W / n : Math.min(pic.h * (n <= 3 ? 0.62 : 0.4), (W * 0.86) / n);
      const total = size * n;
      standing.forEach((t, k) => {
        const r = { x: (W - total) / 2 + k * size, y: floorY - size, w: size, h: size };
        const el = ctx.put(t, r, 'contain', shot);
        rowEls.push(el);
        ctx.pose(el, (tt) => landing(tt, s0 + k * beat * 0.25, beat * 0.6, 'drop', size));
        ctx.turn(el, s0 + beat * (1.5 + k * 0.5));
      });
      if (q['deep'] === true) {
        const town = document.createElement('div');
        town.style.cssText = rectCss({ x: 0, y: 0, w: W, h: H }) + 'transform-origin:50% 90%';
        shot.insertBefore(town, shot.firstChild?.nextSibling ?? null);
        [0.55, 0.36].forEach((k, j) => {
          standing.forEach((t, m) => {
            const s = size * k;
            const r = { x: W / 2 - (s * n * 1.6) / 2 + m * s * 1.6, y: floorY - size * (0.9 + j * 0.5) - s, w: s, h: s };
            const el = ctx.put(ctx.thing(t.source, { inList: true }), r, 'contain', town);
            ctx.turn(el, s0 + beat * 2);
            el.style.opacity = '0';
            ctx.pose(el, (tt) => ({ o: within(tt, mix(s0, s1, 0.5), mix(s0, s1, 0.5) + beat * 0.5) * (1 - j * 0.25) }));
          });
        });
        const pullAt = mix(s0, s1, 0.5);
        for (const el of rowEls) ctx.pose(el, (tt) => combine(landing(tt, s0, beat * 0.6, 'drop', size), { k: mix(1, 0.7, easeInOut(within(tt, pullAt, pullAt + beat))) }));
      }
    }
    const hang = listOf(q['hang']).map((x) => ctx.thing(x, { inList: true }));
    if (hang.length > 0) {
      const railY = pic.y + pic.h * 0.05;
      const rail = document.createElement('div');
      rail.style.cssText = rectCss({ x: 0, y: railY, w: W, h: Math.max(4, U * 0.008) }) + 'background:color-mix(in srgb, #000 35%, transparent)';
      shot.appendChild(rail);
      const size = Math.min(pic.h * 0.26, (W * 0.8) / hang.length);
      hang.forEach((t, k) => {
        const x = (W / (hang.length + 1)) * (k + 1) - size / 2;
        const holder = document.createElement('div');
        holder.style.cssText = rectCss({ x, y: railY, w: size, h: size * 1.3 }) + 'transform-origin:50% 0';
        holder.innerHTML = `<div style="position:absolute;left:50%;top:0;width:2px;height:${size * 0.3}px;background:color-mix(in srgb, #000 40%, transparent)"></div>`;
        shot.appendChild(holder);
        ctx.put(t, { x: 0, y: size * 0.3, w: size, h: size }, 'contain', holder);
        ctx.pose(holder, (tt) => combine(landing(tt, s0 + beat * (0.25 + k * 0.25), beat * 0.6, 'up', size * 2), { r: Math.sin(tt * 1.7 + k) * 5 }));
        ctx.turn(holder, s0 + beat * (2 + k * 0.5));
      });
    }
    const pile = listOf(q['pile'])[0];
    if (pile != null) {
      const size = pic.h * 0.2;
      const x0 = rowEls.length > 0 ? W * 0.84 : W / 2 - size / 2;
      for (let k = 0; k < 6; k++) {
        const r = { x: x0 + ((k % 2) - 0.5) * size * 0.18, y: floorY - size * (k + 1) * 0.55, w: size, h: size };
        const el = ctx.put(ctx.thing(pile, { inList: true }), r, 'contain', shot);
        ctx.pose(el, (tt) => combine(landing(tt, s0 + beat * (1 + k * 0.5), beat * 0.4, 'drop', H * 0.6), { r: ((k * 37) % 11) - 5 }));
      }
    }
    const days = typeof q['days'] === 'number' ? Math.max(4, Math.min(8, Math.round(q['days']))) : 0;
    if (days > 0) {
      const size = pic.h * 0.16;
      const each = (s1 - s0) / days;
      for (let k = 0; k < days; k++) {
        const holder = document.createElement('div');
        holder.style.cssText = rectCss({ x: 0, y: 0, w: size, h: size });
        holder.innerHTML = String(drawThings(ctx.palette, k % 2 ? 'moon' : 'sun', { tile: false, pick: k }, () => undefined));
        const drawn = holder.firstElementChild;
        if (drawn instanceof SVGElement) drawn.style.cssText = 'display:block;width:100%;height:100%;overflow:visible';
        shot.appendChild(holder);
        ctx.pose(holder, (tt) => {
          const u = within(tt, s0 + k * each, s0 + (k + 1) * each);
          const shown = tt >= s0 + k * each && tt < s0 + (k + 1) * each;
          return { x: mix(-size, W, u), y: pic.y + pic.h * 0.32 - Math.sin(u * Math.PI) * pic.h * 0.24, o: shown ? 1 : 0 };
        });
      }
    }
    const burst = listOf(q['burst']);
    if (burst.length > 0) {
      const size = U * 0.14;
      for (let k = 0; k < 10; k++) {
        const t = ctx.thing(burst[k % burst.length], { inList: true });
        const el = ctx.put(t, { x: W / 2 - size / 2, y: pic.y + pic.h / 2 - size / 2, w: size, h: size }, 'contain', shot);
        const a = (k / 10) * Math.PI * 2;
        const go = s1 - beat * 1.5;
        ctx.pose(el, (tt) => {
          const u = easeOut(within(tt, go, go + beat * 1.2));
          return { x: Math.cos(a) * u * W * 0.42, y: Math.sin(a) * u * pic.h * 0.5, k: 0.4 + u, r: u * 90, o: tt < go ? 0 : 1 - within(tt, go + beat, go + beat * 1.5) };
        });
      }
    }
    cast(ctx, q, pic, s0, shot);
    if (q['screen'] != null) {
      const side = ctx.dir === 'left' ? 'left' : 'right';
      const roomR: Rect = { x: side === 'right' ? W * 0.62 : W * 0.04, y: pic.y + pic.h * 0.04, w: W * 0.34, h: pic.h * 0.92 };
      const screen = showScreen(ctx, q['screen'], fitted(roomR, 0.5), shot);
      ctx.pose(screen.box, (tt) => landing(tt, s0 + beat, beat * 0.6, 'down', pic.h * 0.6));
    }
  });
}

