import { E, fraction, mix, type View } from './rhythm.ts';
import {
  arrayOf,
  direction,
  lines,
  timeline,
  type Flight,
  type Moment,
  type MoveScene,
  type Point,
  type Scope,
  type Slide,
  type Sprite,
} from './sheet.ts';

export interface Bounds extends Point {
  w: number;
  h: number;
  radius: number;
}
interface Path extends Flight {
  target?: Sprite | null;
  destination?: Bounds;
}
interface Action extends Moment, Slide {}
interface Pose extends Point {
  scale: number;
  turn: number;
}
export const px = (x: number) => `${x.toFixed(3)}px`;
const centered = (rect: DOMRect, r: number, fit: number, origin: DOMRect): Bounds => ({
  x: (rect.left + rect.width / 2 - origin.left) / fit,
  y: (rect.top + rect.height / 2 - origin.top) / fit,
  w: rect.width / fit,
  h: rect.height / fit,
  radius: r,
});

class Actor {
  readonly element: Sprite;
  readonly home: Bounds;
  readonly original: Partial<CSSStyleDeclaration>;
  readonly alpha: number;
  readonly parents: Actor[] = [];
  paths: Path[] = [];
  enter?: Action;
  leave?: Action;
  constructor(element: Sprite, home: Bounds) {
    this.element = element;
    this.home = home;
    const { transform, opacity, visibility, clipPath, filter } = element.style;
    this.original = { transform, opacity, visibility, clipPath, filter };
    this.alpha = +getComputedStyle(element).opacity;
  }
  pose(t: number): Pose {
    let x = 0,
      y = 0,
      turn = 0,
      scale = 1;
    for (const path of this.paths) {
      const u = (E[path.move ?? 'glide'] ?? E.glide)(t - path.t);
      if (!u) continue;
      const goal = this.goal(path);
      const dx = goal ? goal.x + (path.dx ?? 0) - this.home.x - x : path.x == null ? (path.dx ?? 0) : path.x - this.home.x - x;
      const dy = goal ? goal.y + (path.dy ?? 0) - this.home.y - y : path.y == null ? (path.dy ?? 0) : path.y - this.home.y - y;
      const arc = Math.sin(u * Math.PI);
      const perpendicular = (path.arc ?? 0.1) * arc;
      x += u * dx + perpendicular * dy;
      y += u * dy - perpendicular * Math.abs(dx);
      turn = mix(turn, path.turn ?? 0, u) + (path.tilt ?? 0) * arc;
      scale = mix(scale, path.size ?? (goal && path.fill ? goal.w / Math.max(1, this.home.w) : scale), u);
    }
    return { x, y, scale, turn };
  }
  // Set by the scene after all paths are known, including on containers.
  goal: (path: Path) => Bounds | undefined = () => undefined;
  frame(t: number): Bounds {
    const place = { ...this.home };
    for (const holder of [this, ...this.parents]) {
      const pose = holder.pose(t);
      place.x = holder.home.x + pose.x + (place.x - holder.home.x) * pose.scale;
      place.y = holder.home.y + pose.y + (place.y - holder.home.y) * pose.scale;
      place.w *= pose.scale;
      place.h *= pose.scale;
      place.radius *= pose.scale;
    }
    return place;
  }
  place(t: number, down = 0) {
    const p = this.pose(t);
    p.scale *= 1 - down * 0.04;
    let alpha = 1;
    if (this.enter) {
      const { t: start, by = 36, from = 'down', pop } = this.enter;
      const [dx, dy] = direction[from] ?? direction.down;
      const distance = by * (1 - E.come(t - start));
      if (pop) p.scale *= mix(0.6, 1, E.pop(t - start));
      else {
        p.x += dx * distance;
        p.y += dy * distance;
      }
      alpha = fraction((t - start) / 0.14);
    }
    if (this.leave) {
      const { t: start, by = 40, to = 'up' } = this.leave;
      const [dx, dy] = direction[to] ?? direction.up;
      const u = E.go(t - start);
      alpha *= 1 - u;
      p.x += dx * u * by;
      p.y += dy * u * by;
    }
    return { ...p, alpha, clip: this.original.clipPath ?? '' };
  }
}
type Display = ReturnType<Actor['place']>;
type Morph = (positions: Map<Actor, Display>, time: number) => void;

export function cast(scope: Scope, scene: HTMLDivElement, sheet: MoveScene, warn: (what: string) => void) {
  const { kit, all } = scope;
  const actors = new Map<Sprite, Actor>();
  const bounds = scene.getBoundingClientRect();
  const fit = bounds.width / kit.W || 1;
  const measure = (element: Sprite) =>
    centered(element.getBoundingClientRect(), parseFloat(getComputedStyle(element).borderRadius) || 0, fit, bounds);
  const actor = (element: Sprite): Actor => {
    const known = actors.get(element);
    if (known) return known;
    const a = new Actor(element, measure(element));
    actors.set(element, a);
    return a;
  };
  function select(selector: string, moving = true): Actor[] {
    const found = all(selector);
    if (found.length === 0) warn(`No match for ${String(selector).slice(0, 80)}`);
    return found.flatMap((node) => {
      if (moving && node instanceof SVGElement && node.ownerSVGElement) {
        warn(`Use the outer svg for ${selector}`);
        return [];
      }
      if (!node.getClientRects().length) {
        warn(`Give ${selector} a visible layout box at load time`);
        return [];
      }
      if (moving && node instanceof HTMLImageElement) {
        const b = node.getBoundingClientRect();
        const cover = [...(node.parentElement?.children ?? [])].some((el) => {
          if (el === node || !['absolute', 'fixed'].includes(getComputedStyle(el).position)) return false;
          const c = el.getBoundingClientRect();
          return c.left >= b.left - 2 && c.top >= b.top - 2 && c.bottom <= b.bottom + 2 && c.right <= b.right + 2;
        });
        if (cover) warn(`Move ${selector} together with its overlays in one container`);
      }
      return [actor(node)];
    });
  }

  // A wrapper stands in for each layout ancestor to retain inherited styles and descendant selectors.
  const lifted = new Map<Sprite, Sprite>();
  for (const lift of timeline(sheet.lift)) {
    const base = select(lift.el)[0];
    const alias = String(lift.as ?? '').replace(/^\./, '');
    if (!base || !/^[\w-]+$/.test(alias)) {
      warn(`Supply a class name to lift ${lift.el}`);
      continue;
    }
    if (getComputedStyle(base.element).display.startsWith('table-')) {
      warn(`Wrap the contents of ${lift.el} to lift a table cell`);
      continue;
    }
    const copy = base.element.cloneNode(true) as Sprite;
    copy.classList.add(alias);
    copy.dataset.moveLift = alias;
    copy.setAttribute('aria-hidden', 'true');
    const { x, y, w, h } = base.home;
    let layer = copy;
    let fill = getComputedStyle(base.element).backgroundColor;
    for (let parent = base.element.parentElement; parent && parent !== scene && scene.contains(parent); parent = parent.parentElement) {
      if (['rgba(0, 0, 0, 0)', 'transparent'].includes(fill)) fill = getComputedStyle(parent).backgroundColor;
      const shell = parent.cloneNode(false) as HTMLElement;
      shell.removeAttribute('id');
      shell.dataset.moveShell = '';
      shell.style.cssText = 'display:contents!important';
      shell.append(layer);
      layer = shell;
    }
    scene.append(layer);
    Object.assign(copy.style, {
      position: 'absolute',
      boxSizing: 'border-box',
      left: px(x - w / 2),
      top: px(y - h / 2),
      width: px(w),
      height: px(h),
      margin: '0',
      insetInlineEnd: 'auto',
      bottom: 'auto',
      backgroundColor: fill,
      transformOrigin: '50% 50%',
    });
    const twins = [copy, ...copy.querySelectorAll<Sprite>('*')];
    [base.element, ...base.element.querySelectorAll<Sprite>('*')].slice(0, 200).forEach((source, i) => {
      const mirror = twins[i];
      if (mirror) lifted.set(mirror, source);
    });
    const a = actor(copy);
    a.enter = { t: lift.t - 0.26, by: 0 };
    a.paths.push({ ...lift, size: lift.size ?? 2.4, move: 'quick', arc: 0.06 });
    if (lift.back != null) {
      a.paths.push({ el: alias, t: lift.back, x, y, size: 1, move: 'quick', arc: 0.06 });
      a.leave = { t: lift.back + 0.3, by: 0 };
    }
  }

  for (const flight of timeline(sheet.fly)) {
    const selectors = arrayOf(flight.to);
    select(flight.el).forEach((a, i) => {
      const name = selectors[i % selectors.length];
      const target = name ? select(name, false)[0]?.element : null;
      a.paths.push({ ...flight, t: flight.t + i * (flight.gap ?? 0.05), target });
    });
  }
  for (const field of ['enter', 'leave'] as const) {
    const entering = field === 'enter';
    for (const [selector, times, spec] of lines(entering ? sheet.come : sheet.go)) {
      const gap = spec?.gap ?? (entering ? 0.07 : 0.03);
      select(selector).forEach((a, i) => {
        if (a[field]) {
          warn(`Only one ${field} per element (${selector})`);
          return;
        }
        const t = Array.isArray(times) ? (times[i] ?? times.at(-1) ?? 0) : times + gap * i - (entering && times < 0.35 ? 0.45 : 0);
        a[field] = { ...spec, t };
      });
    }
  }

  const morphs: Morph[] = [];
  for (const swap of timeline(sheet.become)) {
    const src = select(swap.from)[0],
      dst = select(swap.to)[0];
    if (!src || !dst) continue;
    morphs.push((poses, t) => {
      const u = (E[swap.move ?? 'quick'] ?? E.quick)(t - swap.t);
      const old = poses.get(src),
        next = poses.get(dst);
      if (!old || !next) return;
      if (u === 0) {
        next.alpha = 0;
        return;
      }
      if (u === 1) {
        if (!swap.stay) old.alpha = 0;
        return;
      }
      const a = src.frame(swap.t - 0.3),
        b = dst.frame(swap.t + 0.5);
      const x = mix(a.x, b.x, u),
        y = mix(a.y, b.y, u);
      const w = mix(a.w, b.w, u),
        h = mix(a.h, b.h, u),
        r = mix(a.radius, b.radius, u);
      const expanding = a.w * a.h <= b.w * b.h;
      function fold(owner: Actor, face: Display, bounds: Bounds) {
        const outer = owner.parents.reduce((v, node) => v * node.pose(t).scale, 1) || 1;
        face.x += (x - bounds.x) / outer;
        face.y += (y - bounds.y) / outer;
        const fit = Math.min(1, Math.max(0.01, w / Math.max(1, bounds.w), h / Math.max(1, bounds.h)));
        face.scale *= fit;
        const z = Math.max(0.01, outer * face.scale);
        face.clip = `inset(${px(Math.max(0, owner.home.h - h / z) / 2)} ${px(Math.max(0, owner.home.w - w / z) / 2)} round ${px(r / z)})`;
      }
      fold(dst, next, b);
      next.alpha *= expanding ? fraction(u * 25) : +(u >= 0.5);
      if (!swap.stay) {
        fold(src, old, a);
        old.alpha *= expanding ? 1 - fraction((u - 0.03) * 22) : +(u < 0.5);
      }
    });
  }

  const text = all('.words .line, .words > h1, .words > h2, .words > p');
  const words = text.map((el) => {
    const range = document.createRange();
    range.selectNodeContents(el);
    return { el, box: centered(range.getBoundingClientRect(), 0, fit, bounds), filter: el.style.filter };
  });
  for (const key of [...timeline(sheet.cam), ...timeline(sheet.cursor)]) {
    for (const s of arrayOf(key.on)) select(s, false);
  }
  for (const a of actors.values()) {
    a.paths.sort((a, b) => a.t - b.t);
    for (let parent = a.element.parentElement; parent && parent !== scene; parent = parent.parentElement) {
      const holder = actors.get(parent);
      if (holder) a.parents.push(holder);
    }
    a.goal = (path) => {
      if (!path.target || path.destination) return path.destination;
      const dest = actor(path.target);
      // A pair of actors may trade places. Break a cycle at the resting position.
      path.destination = dest.home;
      const t = path.t + 0.5;
      const goal = dest.frame(t);
      for (const parent of a.parents.slice().reverse()) {
        const p = parent.pose(t);
        const zoom = p.scale || 1;
        goal.x = parent.home.x + (goal.x - parent.home.x - p.x) / zoom;
        goal.y = parent.home.y + (goal.y - parent.home.y - p.y) / zoom;
        goal.w /= zoom;
      }
      return (path.destination = goal);
    };
  }
  for (const a of actors.values())
    for (const path of a.paths) {
      const p = a.frame(path.t + 1);
      for (let up = a.element.parentElement; up && up !== scene; up = up.parentElement) {
        if (up.hasAttribute('data-move-shell') || getComputedStyle(up).overflow === 'visible') continue;
        const b = actors.get(up)?.frame(path.t + 1) ?? measure(up);
        if (Math.abs(p.x - b.x) * 2 + p.w > b.w + 2 || Math.abs(p.y - b.y) * 2 + p.h > b.h + 2)
          warn(`${path.el} crosses a clipped edge at ${path.t}s. Lift the element first`);
      }
    }
  return {
    box(el: Sprite, t: number) {
      return actor(el).frame(t);
    },
    draw(t: number, view: View, presses: Map<Sprite, number>) {
      const positions = new Map<Actor, Display>();
      for (const a of actors.values()) positions.set(a, a.place(t, presses.get(a.element)));
      for (const morph of morphs) morph(positions, t);
      for (const [a, p] of positions) {
        const style = a.element.style;
        const transform = a.original.transform ?? '';
        style.transform =
          Math.abs(p.x) + Math.abs(p.y) < 0.002 && !p.turn && p.scale === 1
            ? transform
            : `translate(${px(p.x)},${px(p.y)}) rotate(${p.turn}deg) scale(${p.scale}) ${transform}`;
        style.opacity = p.alpha >= 0.999 ? (a.original.opacity ?? '') : String(a.alpha * p.alpha);
        style.visibility = p.alpha <= 0.003 ? 'hidden' : (a.original.visibility ?? '');
        style.clipPath = p.clip;
      }
      for (const { el, box, filter } of words) {
        const dx = (Math.abs(box.x - view.x) + box.w / 2) * view.z - kit.W / 2;
        const dy = (Math.abs(box.y - view.y) + box.h * 0.42) * view.z - kit.H / 2;
        const outside = fraction(Math.max(dx, dy) / 26);
        el.style.filter = outside ? `opacity(${1 - outside}) ${filter}` : filter;
      }
      for (const [copy, source] of lifted) copy.toggleAttribute('data-move-hidden', !!source.closest('[data-film-laid~="hidden"]'));
    },
  };
}
export type Cast = ReturnType<typeof cast>;
