import type { PlanCamera } from '../plan.ts';
import { adjustment } from './controls.ts';
import type { Kit } from './index.ts';
import { clamp01 } from './math.ts';
import { sceneSeed, vnoise } from './random.ts';

interface LensFrame {
  scene: string;
  source: string;
  duration: number;
  room: number;
  lenses: Set<string>;
}
const frames = new WeakMap<Kit, LensFrame>();
const horizontal = vnoise(7),
  vertical = vnoise(19);

export function cameraMotion(scene: string, t: number, duration: number, room: number, push: number, shake: number) {
  const k = clamp01(room / 0.6);
  const weight = k * k * (3 - 2 * k);
  const progress = duration > 0 ? clamp01(t / duration) : 0;
  const close = weight * push * Math.sin((progress * Math.PI) / 2) ** 2;
  const pan = weight * shake;
  const phase = (sceneSeed(scene, 0) % 65536) / 256;
  const wobble = (noise: (n: number) => number, slow: number, quick: number, offset: number): number =>
    noise(phase + t * slow) + 0.35 * noise(phase + offset + t * quick);
  return {
    weight,
    zoom: (1 + close * 0.24) * (1 + pan * 0.08),
    x: pan ? pan * 26 * wobble(horizontal, 2.1, 6.3, 40) : 0,
    y: pan ? pan * 20 * wobble(vertical, 1.8, 5.7, 70) : 0,
  };
}

function motion(kit: Kit, frame: LensFrame, t: number) {
  const push = adjustment(kit, '_push', frame.scene);
  const shake = adjustment(kit, '_shake', frame.scene);
  if ((!push && !shake) || frame.room <= 0) return null;
  return cameraMotion(frame.scene, t, frame.duration, frame.room, push, shake);
}

/** A scene that draws its own background with W.cam moves every painted layer through the same lens.
 * The internal camera read in W.run alone leaves framing to the scene box. */
export function adjustLens(kit: Kit, id: unknown, t: number, view: PlanCamera, explicit: boolean): PlanCamera {
  const frame = frames.get(kit);
  if (!frame || frame.source !== id) return view;
  if (explicit) frame.lenses.add(frame.scene);
  if (!frame.lenses.has(frame.scene)) return view;
  const change = motion(kit, frame, t);
  if (!change || !Number.isFinite(view.zoom) || view.zoom <= 0) return view;
  const zoom = view.zoom * change.zoom;
  return { x: view.x + change.x / zoom, y: view.y + change.y / zoom, zoom };
}

export function cameraEffects(kit: Kit) {
  const frame: LensFrame = { scene: '', source: '', duration: 0, room: 0, lenses: new Set() };
  frames.set(kit, frame);
  const changed = new Map<HTMLElement, string>();
  return {
    clear() {
      for (const [target, value] of changed) {
        if (target.style.transform === value) target.style.removeProperty('transform');
      }
      changed.clear();
    },
    begin(scene: string, source: string, duration: number, room: number) {
      Object.assign(frame, { scene, source, duration, room });
    },
    apply(box: HTMLElement, t: number) {
      if (frame.lenses.has(frame.scene) || box.style.transform) return;
      const change = motion(kit, frame, t);
      if (!change) return;
      // A small overscan avoids revealing the wall around a tilted, moving screen.
      const zoom = change.zoom * (1 + 0.004 * change.weight);
      const value = `translate(${change.x.toFixed(2)}px,${change.y.toFixed(2)}px) rotate(${(0.06 * change.weight).toFixed(4)}deg) scale(${zoom.toFixed(5)})`;
      const screen = box.querySelector(':scope > video[data-label="Face"]') && box.querySelector<HTMLElement>(':scope > div');
      for (const target of [screen || box, kit.fxCanvas]) {
        if (!target || target.style.transform) continue;
        target.style.transform = value;
        changed.set(target, target.style.transform);
      }
    },
  };
}
