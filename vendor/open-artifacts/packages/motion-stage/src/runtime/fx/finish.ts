import type { Kit } from '../kit/index.ts';
import { hash, rng } from './numbers.ts';
import { buffer, clampTo } from './light/buffer.ts';

interface Finish {
  grain?: number;
  vignette?: number;
  color?: string;
  moving?: boolean;
  into?: HTMLElement;
  label?: string;
}
let texture = '';
function speckle() {
  if (texture) return texture;
  const random = rng(5);
  const c = buffer(128, 128);
  const image = c.createImageData(128, 128);
  const dots = image.data;
  for (let alpha = 3; alpha < dots.length; alpha += 4) {
    const offset = random() + random() - 1;
    if (offset > 0) dots.fill(255, alpha - 3, alpha);
    dots[alpha] = 17 * Math.round(15 * Math.abs(offset));
  }
  c.putImageData(image, 0, 0);
  return (texture = c.canvas.toDataURL());
}
export function finish(kit: Kit, time: () => number, options: Finish = {}) {
  const el = document.createElement('div'),
    grain = document.createElement('div'),
    shade = document.createElement('div');
  el.dataset.label = options.label || 'Finish';
  el.style.cssText = 'position:absolute;inset:0;overflow:hidden;pointer-events:none';
  grain.style.cssText = `position:absolute;inset:-192px;background:url(${speckle()}) 0 0 / 192px`;
  shade.style.cssText = 'position:absolute;inset:0';
  el.append(shade, grain);
  (options.into ?? kit.stage).append(el);
  const set = (next: Finish = {}) => {
    const o = { ...options, ...next };
    const frame = o.moving ? Math.floor(time() * 24) : 0;
    shade.style.background = `radial-gradient(circle ${Math.round(Math.hypot(kit.W, kit.H) * 0.54)}px,transparent 41%,${o.color ?? '#000'})`;
    shade.style.opacity = String(clampTo(o.vignette, 0, 1, 0.3));
    grain.style.opacity = String(0.25 * clampTo(o.grain, 0, 1, 0.3));
    grain.style.transform = `translate(${Math.floor(hash(frame) * 192)}px,${Math.floor(hash(frame + 0.5) * 192)}px)`;
  };
  set();
  return Object.assign(set, { el });
}
