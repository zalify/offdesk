import { px, type Cast } from './actors.ts';
import { mix, type View } from './rhythm.ts';
import { direction, paint, type Join, type Scope, type Sprite } from './sheet.ts';

export interface SetPieces {
  root: HTMLDivElement;
  stage: HTMLDivElement;
  field: HTMLDivElement;
  background: HTMLDivElement;
  fixed: HTMLDivElement;
}

export function frameLayers(scope: Scope, actors: Cast, layers: SetPieces, start: View, depth: number) {
  const { W, H } = scope.kit;
  const { field, background, fixed, root, stage } = layers;
  const reset: (() => void)[] = [];
  return function set(t: number, eye: View, join?: Join, amount = 0, incoming = false) {
    for (const restore of reset.splice(0)) restore();
    let { x, y, z } = eye;
    let shiftX = 0,
      shiftY = 0,
      cover = 1,
      fade = 1,
      clip = '',
      behind = '';
    const selector = incoming ? join?.on : join?.from;
    const subject = selector && scope.q(selector);
    const box = subject && actors.box(subject, t);
    const aim = (u: number) => {
      if (!box) return;
      x = mix(x, box.x, u);
      y = mix(y, box.y, u);
    };
    if (join) {
      switch (join.kind) {
        case 'push':
          if (!incoming) aim(amount * 0.4);
          cover = 1 + amount * (incoming ? -0.2 : 0.3);
          z *= cover;
          break;
        case 'pull':
          cover = 1 + amount * (incoming ? 0.28 : -0.2);
          z *= cover;
          break;
        case 'whip': {
          const [dx, dy] = direction[join.dir ?? 'left'] ?? direction.left;
          shiftX = dx * amount * W * (incoming ? -0.3 : 0.34);
          shiftY = dy * amount * H * (incoming ? -0.36 : 0.4);
          break;
        }
        case 'grow':
        case 'shrink': {
          if (incoming === (join.kind === 'grow')) {
            cover = 1 - 0.3 * amount;
            z *= cover;
            const radius = (join.round ?? (incoming ? 70 : 90)) * Math.min(1, amount * (incoming ? 3 : 1));
            const crop = incoming ? 16 * Math.max(0, amount - 0.06) : 15 * amount;
            clip = `inset(${crop}% round ${px(radius)})`;
            behind = paint(join.ground ?? 'ground');
          } else {
            aim(Math.min(1, amount * (incoming ? 1.3 : 1.5)));
            if (box)
              z *=
                Math.max(
                  1.2,
                  Math.min((W * (incoming ? 0.6 : 0.62)) / Math.max(20, box.w * z), (H * (incoming ? 0.6 : 0.75)) / Math.max(20, box.h * z)),
                ) ** amount;
            fade = 1 - amount;
            if (!incoming) cover += amount;
          }
          break;
        }
        case 'carry': {
          const keep = scope.all(join.keep ?? '');
          const moved = new Set(keep);
          const adjust = (el: Sprite, values: Partial<CSSStyleDeclaration>) => {
            const { opacity, transform, visibility, filter } = el.style;
            reset.push(() => Object.assign(el.style, { opacity, transform, visibility, filter }));
            Object.assign(el.style, values);
          };
          for (const child of [...field.children, ...fixed.children]) {
            if (!(child instanceof HTMLElement || child instanceof SVGElement) || moved.has(child) || keep.some((el) => child.contains(el)))
              continue;
            const opacity = Math.max(0, 1 - amount * (incoming ? 1.6 : 2.2));
            adjust(child, { filter: `opacity(${opacity}) ${child.style.filter}` });
          }
          keep.forEach((el, i) => {
            const pos = actors.box(el, t);
            const padding = i - (keep.length - 1) / 2;
            const fit = (join.w ?? 420) / (z * Math.max(1, pos.w));
            const dx = (x - pos.x + (padding * 30) / z) * amount;
            const dy = (y - pos.y + padding * pos.h * fit * 1.1) * amount;
            adjust(el, {
              transform: `translate(${px(dx)},${px(dy)}) scale(${fit ** amount}) ${el.style.transform}`,
              ...(incoming ? { opacity: '1', visibility: 'visible' } : {}),
            });
          });
          break;
        }
      }
    }
    const translate = (tx: number, ty: number, scale: number) => `translate(${px(tx)},${px(ty)}) scale(${scale})`;
    field.style.transform = translate(W / 2 + shiftX - x * z, H / 2 + shiftY - y * z, z);
    const parallax = (z / start.z) ** (depth * 0.6);
    background.style.transform = translate(
      W / 2 + shiftX * depth - (W / 2 + (x - start.x) * depth * start.z) * parallax,
      H / 2 + shiftY * depth - (H / 2 + (y - start.y) * depth * start.z) * parallax,
      parallax,
    );
    fixed.style.transform = translate(shiftX, shiftY, cover);
    fixed.style.opacity = String(fade);
    stage.style.clipPath = clip;
    root.style.background = behind;
    return { x: x - shiftX / z, y: y - shiftY / z, z };
  };
}
