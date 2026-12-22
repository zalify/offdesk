import { easeInOut, mix, within } from './basics.ts';
import { combine, drift, landing } from './motion.ts';
import { grid, rectCss, shrink } from './rects.ts';
import type { Rect } from './rects.ts';
import type { Ctx } from './shell.ts';

/** What a moving frame looks at: the point at its middle, and how far in. */
interface View {
  cx: number;
  cy: number;
  k: number;
}

interface Move {
  at: number;
  to: View;
  takes: number;
}

/** The view at `t` along moves in time order, each easing from where the last left off. */
export function viewAlong(moves: readonly Move[], t: number): View {
  let now = moves[0]?.to ?? { cx: 0, cy: 0, k: 1 };
  for (const m of moves.slice(1)) {
    if (t < m.at) break;
    const u = easeInOut(within(t, m.at, m.at + m.takes));
    now = { cx: mix(now.cx, m.to.cx, u), cy: mix(now.cy, m.to.cy, u), k: mix(now.k, m.to.k, u) };
  }
  return now;
}

const viewCss = (box: Rect, v: View): string =>
  `translate(${(box.w / 2 - v.cx * v.k).toFixed(1)}px,${(box.h / 2 - v.cy * v.k).toFixed(1)}px) scale(${v.k.toFixed(4)})`;

const closeOn = (cell: Rect, box: Rect, fill: number): View => ({ cx: cell.x + cell.w / 2, cy: cell.y + cell.h / 2, k: (Math.min(box.w, box.h) * fill) / cell.w });

/** A frame-sized shot holding a sheet the camera moves over; `clip` keeps what it holds inside its box. */
function shotIn(ctx: Ctx, box: Rect, clip: boolean): { shot: HTMLElement; sheet: HTMLElement } {
  const shot = document.createElement('div');
  shot.style.cssText = rectCss(box) + (clip ? 'overflow:hidden;' : '') + 'will-change:transform';
  const sheet = document.createElement('div');
  sheet.style.cssText = 'position:absolute;left:0;top:0;width:0;height:0;transform-origin:0 0';
  shot.appendChild(sheet);
  ctx.layers.pictures.appendChild(shot);
  ctx.shots.push(shot);
  return { shot, sheet };
}

/** One picture that pulls back into many of its kind; then, beside the line, pages of them, a step in on one, and every one turning at the end. */
export function many(ctx: Ctx): void {
  const { W, H, U, beat, B } = ctx;
  const items = ctx.things('items', 12).slice(0, 18);
  const side = ctx.layout(['left', 'right', 'top', 'bottom']);
  const { words, pictures } = ctx.split(side, 0.4);
  const upright = side === 'left' || side === 'right';
  const room = U * (upright ? 0.24 : 0.26);
  const lineBox = upright ? { ...words, h: words.h - room * 1.1 } : { ...words, w: words.w - room * 1.15 };
  ctx.line(lineBox, ctx.b(2), upright ? 'left' : 'center');
  const covered = ctx.at / beat;
  const whip = beat * 0.35;
  const sign = ctx.dir === 'left' || ctx.dir === 'up' ? -1 : 1;
  const skipWide = covered > 1.1;

  // The wide shot: as many as fit the whole frame, opening close on the first and pulling back on beat 1.
  const frame: Rect = { x: 0, y: 0, w: W, h: H };
  const wide = shotIn(ctx, frame, false);
  const spread = grid(shrink(frame, U * 0.04), Math.min(items.length, 14), 1, 0.1);
  const first = spread[0] ?? frame;
  const wideMoves: Move[] = [
    { at: -Infinity, to: closeOn(first, frame, 0.7), takes: 0 },
    { at: ctx.b(1), to: { cx: W / 2, cy: H / 2, k: 1 }, takes: covered > 0 ? beat : 0.16 },
  ];
  spread.forEach((cell, i) => {
    const thing = items[i];
    if (!thing) return;
    const el = ctx.put(thing, cell, 'contain', wide.sheet);
    const lands = i === 0 ? -Infinity : ctx.b(1) - 0.2 + (i * 0.5 * beat) / spread.length;
    ctx.pose(el, (t) => combine(landing(t, lands, beat * 0.4, 'pop', cell.w), drift(t, i, U * 0.003)));
  });

  // The near shot: the pictures' side, a page of up to nine at a time, two pages, cut to on beat 2.
  const near = shotIn(ctx, pictures, true);
  const local: Rect = { x: 0, y: 0, w: pictures.w, h: pictures.h };
  const perPage = Math.min(9, Math.ceil(items.length / 2));
  const pages = [0, 1].map((p) => grid(shrink({ ...local, x: p * local.w }, U * 0.03), Math.min(perPage, items.length - p * perPage), 1, 0.12));
  const cells = pages.flat();
  const pageView = (p: number): View => ({ cx: p * local.w + local.w / 2, cy: local.h / 2, k: 1 });
  const turnAt = B - 3;
  const nearMoves: Move[] = [{ at: -Infinity, to: pageView(0), takes: 0 }];
  for (let n = 3, p = 1; n <= turnAt; n += 3, p = 1 - p) {
    nearMoves.push({ at: ctx.b(n), to: pageView(p), takes: beat * 0.5 });
    const target = cells[p * perPage + (n % 2)];
    if (n + 1 < turnAt && target) nearMoves.push({ at: ctx.b(n + 1), to: closeOn(target, local, 0.8), takes: beat * 0.5 });
    if (n + 2 <= turnAt) nearMoves.push({ at: ctx.b(n + 2), to: pageView(p), takes: beat * 0.5 });
  }
  const paged: { el: HTMLElement; cell: Rect }[] = [];
  cells.forEach((cell, i) => {
    const thing = items[i];
    if (!thing) return;
    const el = ctx.put(thing, cell, 'contain', near.sheet);
    paged.push({ el, cell });
    const onPage = i % perPage;
    ctx.pose(el, (t) => drift(t, i, U * 0.003));
    ctx.turn(el, ctx.b(turnAt) + (onPage * 1.5 * beat) / perPage);
  });

  const cut = skipWide ? -Infinity : ctx.b(2);
  ctx.on((t) => {
    const leaving = skipWide ? 1 : easeInOut(within(t, cut - whip, cut));
    wide.shot.style.display = leaving >= 1 ? 'none' : '';
    wide.shot.style.transform = `translateX(${(-sign * leaving * W).toFixed(1)}px)`;
    wide.sheet.style.transform = viewCss(frame, viewAlong(wideMoves, t));
    near.shot.style.display = t >= cut - whip ? '' : 'none';
    near.shot.style.transform = `translateX(${(sign * (1 - leaving) * W).toFixed(1)}px)`;
    const v = viewAlong(nearMoves, t);
    near.sheet.style.transform = viewCss(local, v);
    // Off its page a cell is clipped from sight; hiding it keeps it out of what lies under the words.
    for (const { el, cell } of paged) {
      const left = local.w / 2 + (cell.x - v.cx) * v.k;
      const top = local.h / 2 + (cell.y - v.cy) * v.k;
      const out = left + cell.w * v.k <= 0 || left >= local.w || top + cell.h * v.k <= 0 || top >= local.h;
      el.style.visibility = out ? 'hidden' : '';
    }
  });

  const carried = ctx.carry();
  if (!carried) return;
  const wait: Rect = upright
    ? { x: words.x + (side === 'left' ? 0 : words.w - room), y: words.y + words.h - room, w: room, h: room }
    : { x: words.x + words.w - room, y: words.y + (words.h - room) / 2, w: room, h: room };
  const el = ctx.put(carried, wait, 'contain', ctx.layers.top);
  const onFirst = (t: number): { x: number; y: number; size: number } => {
    const v = viewAlong(wideMoves, t);
    const size = first.w * v.k * 0.28;
    return { x: W / 2 + (first.x + first.w * 0.82 - v.cx) * v.k, y: H / 2 + (first.y + first.h * 0.18 - v.cy) * v.k, size };
  };
  ctx.pose(el, (t) => {
    const hop = easeInOut(within(t, ctx.b(2) - whip, ctx.b(2)));
    const from = onFirst(Math.min(t, ctx.b(2) - whip));
    const x = mix(from.x, wait.x + room / 2, hop);
    const y = mix(from.y, wait.y + room / 2, hop);
    const k = mix(from.size / room, 1, hop);
    const spin = 360 * easeInOut(within(t, ctx.b(turnAt), ctx.b(turnAt) + 0.3));
    const lift = Math.sin(within(t, ctx.b(turnAt), ctx.b(turnAt) + 0.3) * Math.PI) * (upright ? 0 : U * 0.02);
    return combine(skipWide ? {} : landing(t, ctx.b(0.5), beat * 0.4, 'pop', room), { x: x - (wait.x + room / 2), y: y - (wait.y + room / 2) - lift, k, r: 6 * (1 - hop) + spin });
  });
}
