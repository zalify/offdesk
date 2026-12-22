import { CURSOR_ARROW } from '../kit/cursor.ts';
import { px, type Cast } from './actors.ts';
import type { Cues } from './cues.ts';
import { E, fraction, mix, sweep, type View } from './rhythm.ts';
import { clickTime, paint, style, type Point, type Scope, type Sprite } from './sheet.ts';

interface Stop extends Point {
  reach: number;
  node: Sprite | null;
  distance: number;
  hide?: boolean;
  t: number;
  click: number | null;
  hold?: number;
}

function trace(keys: Stop[], time: number) {
  let x = keys[0]?.x ?? 0,
    y = keys[0]?.y ?? 0,
    visible = keys[0]?.hide ? 0 : 1;
  for (const [i, k] of keys.entries()) {
    const prev = keys[i - 1];
    if (!prev) continue;
    if (k.hide !== undefined) visible = mix(visible, +!k.hide, fraction(1 + (time - k.t) * 5));
    const u = 1 + (time - k.t) / k.reach;
    if (u <= 0 || !k.distance) continue;
    const amount = fraction(k.distance / 500);
    const past = style().firm ? 0 : 0.035 * amount;
    const v =
      u >= 1
        ? 1 + past * (1 - E.pop(time - k.t))
        : u < 0.24
          ? -0.05 * amount * Math.sin((u / 0.48) * Math.PI)
          : mix(-0.05 * amount, 1 + past, sweep((u - 0.24) / 0.76, 0.5, 0.1));
    const bend = Math.sin(Math.PI * fraction(v)) * (i % 2 ? 0.13 : -0.13);
    x = mix(prev.x, k.x, v) - (k.y - prev.y) * bend;
    y = mix(prev.y, k.y, v) + (k.x - prev.x) * bend;
  }
  return { x, y, visible };
}

export function pointer(scope: Scope, root: HTMLElement, actors: Cast, { sheet, clicks }: Cues) {
  const { W, H } = scope.kit;
  const track: Stop[] = [];
  const icon = document.createElement('div');
  const ring = document.createElement('div');
  for (const key of clicks) {
    const node = key.on ? scope.q(key.on) : null;
    const target = node && actors.box(node, key.t);
    const prev = track.at(-1);
    const x = target ? target.x + (key.dx ?? Math.min(target.w * 0.18, 40)) : (key.x ?? prev?.x ?? W * 0.8);
    const y = target ? target.y + (key.dy ?? Math.min(target.h * 0.22, 16)) : (key.y ?? prev?.y ?? H * 1.1);
    const distance = prev ? Math.hypot(x - prev.x, y - prev.y) : 0;
    const reach = Math.max(0.05, Math.min(0.8, 0.4 + distance / 2600, prev ? key.t - prev.t - 0.04 : 1));
    track.push({ t: key.t, x, y, reach, distance, node, hide: key.hide, hold: key.hold, click: clickTime(key) });
  }
  if (track.length) {
    const base = 'position:absolute;box-sizing:border-box;pointer-events:none;color:' + paint(sheet.pointer ?? '#111') + ';';
    icon.style.cssText =
      base +
      (sheet.touch
        ? 'left:-30px;top:-30px;width:60px;height:60px;border:3px solid white;border-radius:50%;background:color-mix(in srgb,currentColor 32%,transparent)'
        : 'left:0;top:0;transform-origin:0 0');
    if (!sheet.touch)
      icon.innerHTML = CURSOR_ARROW.replace('fill="#111"', 'fill="currentColor"').replace(
        '<svg',
        '<svg style="position:absolute;left:-10px;top:-5px;width:48px;height:48px"',
      );
    ring.style.cssText =
      base + 'left:-36px;top:-36px;width:72px;height:72px;border:3px solid currentColor;border-radius:' + (sheet.square ? '0' : '50%');
    icon.dataset.movePointer = '';
    ring.dataset.moveRing = '';
    root.append(ring, icon);
  }
  return (t: number, view: View) => {
    const presses = new Map<Sprite, number>();
    if (!track.length) return presses;
    let press = 0,
      ripple = 1;
    const hover = new Set<Sprite>();
    for (const [i, k] of track.entries()) {
      const after = track[i + 1];
      if (k.node && t >= k.t - 0.08 && (!after || t < after.t - (k.node === after.node ? 0 : 0.7 * after.reach))) hover.add(k.node);
      if (k.click != null) {
        const age = t - k.click;
        if (age > -0.1 && age < 0.16) {
          press = 1 - Math.abs(age) / 0.16;
          if (k.node) presses.set(k.node, press);
        }
        if (age >= 0 && age < 0.4) ripple = age / 0.4;
      }
      if (k.hold && t > k.t && t < k.t + k.hold) press = 1;
    }
    for (const { node } of track) if (node) node.toggleAttribute('data-hover', hover.has(node));
    const pos = trace(track, t);
    const prev = trace(track, t - 1 / 30);
    const dx = pos.x - prev.x,
      dy = pos.y - prev.y;
    const fast = fraction((Math.hypot(dx, dy) * view.z - 8) / 70);
    const angle = (Math.atan2(dy, dx) * 180) / Math.PI;
    const tip = sheet.touch ? 0 : fast * (((angle + 652.5) % 360) - 180);
    const size = (Math.min(2.6, 1.3 * view.z ** 0.55) * Math.min(W, H)) / 1080;
    const place = `translate(${px(W / 2 + (pos.x - view.x) * view.z)},${px(H / 2 + (pos.y - view.y) * view.z)})`;
    icon.style.transform = `${place} rotate(${angle}deg) scale(${1 + fast * 0.75},${1 - fast * 0.35}) rotate(${tip - angle}deg) scale(${size * (1 - 0.16 * press)})`;
    icon.style.opacity = String(pos.visible);
    ring.style.transform = `${place} scale(${size * (0.3 + E.come(ripple * 0.5))})`;
    ring.style.opacity = String((1 - ripple) * 0.55 * pos.visible);
    return presses;
  };
}
