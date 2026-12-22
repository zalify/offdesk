import { useEffect, useRef, type ReactElement } from 'react';
import { gpuLinking, presenceGpu } from './gpu.ts';
import { accentInk, lessMotion, nextFrame, onDarkGround } from './paint.ts';
import { REVEAL_EDGE_PX } from './shaders.ts';
import { dismiss, landedFor, newSpot, spotGone, stayed, stepSpot, wish, type Spot, type SpotWish } from './spots.ts';
import { dropLanding, nowSeconds, usePresence } from './state.ts';

/** Most pixels a box's canvas is drawn with. */
const MOST_PIXELS = 4_000_000;

/** What a box shows, for whoever reads the page: the old picture held, the reveal, the light of a landed change, the glow, an outline. */
function boxShows(spot: Spot, held: boolean, pictures: number): string {
  if (held) return 'held';
  if (spot.lands !== null) return pictures > 1 ? 'reveal' : 'landed';
  return spot.lit > 0 ? 'lit' : 'line';
}

export interface LitBoxProps {
  /** `stage`, or a scene's id. */
  name: string;
  /** What the light is around, found again each frame. */
  target: () => HTMLElement | null;
  /** What is wanted of the box now, read each frame. */
  wanted: () => Omit<SpotWish, 'lands'>;
  /** The picture on the stage, or a scene's card on the timeline. */
  kind: 'stage' | 'scene';
}

/** The light the agent's work casts on one box, and the reveal when its change lands; drawn on the GPU canvas. */
export function LitBox({ name, target, wanted, kind }: LitBoxProps): ReactElement {
  const canvas = useRef<HTMLCanvasElement>(null);
  const props = useRef({ target, wanted });
  props.current = { target, wanted };

  useEffect(() => {
    const own = canvas.current;
    if (own === null) return;
    let spot: Spot | null = null;
    let cancel: (() => void) | null = null;
    let last = nowSeconds();
    let textures: WebGLTexture[] = [];
    let uploaded: readonly ImageBitmap[] | null = null;
    let placed = '';

    const landing = () => usePresence.getState().landings.find((each) => each.key === name);
    const current = (): SpotWish => {
      const at = landing()?.at ?? null;
      return { ...props.current.wanted(), lands: at, ...(landing() !== undefined && at === null ? { wanted: true, coming: false } : {}) };
    };
    const letGo = (): void => {
      presenceGpu()?.release(textures);
      textures = [];
      uploaded = null;
    };
    const hide = (): void => {
      own.style.display = 'none';
      placed = '';
    };

    const frame = (): void => {
      cancel = null;
      const gpu = presenceGpu();
      const box = props.current.target();
      const now = nowSeconds();
      const dt = gpu?.linking === true ? 0 : Math.min(0.05, now - last);
      last = now;
      const asked = current();
      spot = spot === null ? newSpot(asked) : stepSpot(wish(spot, asked), now, dt);
      if (gpu === null || box === null || !box.isConnected || spotGone(spot, now)) {
        spot = null;
        letGo();
        if (landing() !== undefined) dropLanding(name);
        hide();
        return;
      }
      let held = landing();
      if (held !== undefined && held.at !== null && spot.lands === null) {
        dropLanding(name);
        held = undefined;
      }
      if (held !== undefined && held.pictures !== uploaded) {
        letGo();
        try {
          textures = gpu.upload(held.pictures);
        } catch {
          textures = [];
        }
        uploaded = held.pictures;
      }
      if (held === undefined && uploaded !== null) letGo();
      const layer = own.parentElement;
      if (layer === null) return;
      const from = layer.getBoundingClientRect();
      const rect = box.getBoundingClientRect();
      const style = `display:block;position:absolute;pointer-events:none;left:${rect.left - from.left - REVEAL_EDGE_PX}px;top:${rect.top - from.top - REVEAL_EDGE_PX}px;width:${rect.width + 2 * REVEAL_EDGE_PX}px;height:${rect.height + 2 * REVEAL_EDGE_PX}px`;
      if (style !== placed) own.style.cssText = placed = style;
      const shows = boxShows(spot, held?.at === null, textures.length);
      if (own.dataset.shows !== shows) own.dataset.shows = shows;
      if (!gpuLinking() && rect.width > 0 && rect.height > 0) {
        const scale = Math.min(devicePixelRatio, 2, Math.sqrt(MOST_PIXELS / (rect.width * rect.height)));
        const width = Math.round((rect.width + 2 * REVEAL_EDGE_PX) * scale);
        const height = Math.round((rect.height + 2 * REVEAL_EDGE_PX) * scale);
        if (own.width !== width || own.height !== height) [own.width, own.height] = [width, height];
        const still = lessMotion();
        const keep = stayed(spot, now);
        gpu.reveal(
          own,
          {
            width: rect.width,
            height: rect.height,
            radius: parseFloat(getComputedStyle(box).borderTopLeftRadius) || 0,
            ink: accentInk(),
            dark: onDarkGround(kind === 'stage' ? box : box.parentElement),
            time: now,
            land: still ? -1 : spot.lands === null ? -1 : landedFor(spot, now),
            on: still || spot.litAt === null ? 0 : now - spot.litAt,
            line: spot.line,
            lit: spot.lit,
            cover: keep,
            ahead: spot.ahead,
            plain: false,
          },
          textures,
        );
        if (keep === 0 && held !== undefined) dropLanding(name);
      }
      cancel = nextFrame(frame);
    };
    const wake = (): void => {
      if (cancel === null) {
        last = nowSeconds();
        cancel = nextFrame(frame, true);
      }
    };
    const stillWanted = (): boolean => {
      const asked = current();
      return asked.wanted || asked.coming || landing() !== undefined;
    };
    const check = (): void => {
      if (stillWanted()) wake();
    };
    const leave = (event: Event): void => {
      if (spot === null || landing() === undefined) return;
      const box = props.current.target();
      if (box === null) return;
      if (event instanceof PointerEvent) {
        const rect = box.getBoundingClientRect();
        if (event.clientX < rect.left || event.clientX > rect.right || event.clientY < rect.top || event.clientY > rect.bottom) return;
      }
      spot = dismiss(spot, nowSeconds());
      wake();
    };
    const stopStore = usePresence.subscribe(check);
    const tick = setInterval(check, 500);
    window.addEventListener('pointerdown', leave, { capture: true, passive: true });
    window.addEventListener('keydown', leave, { capture: true, passive: true });
    check();
    return () => {
      stopStore();
      clearInterval(tick);
      window.removeEventListener('pointerdown', leave, true);
      window.removeEventListener('keydown', leave, true);
      cancel?.();
      letGo();
    };
  }, [name, kind]);

  return <canvas ref={canvas} aria-hidden="true" data-presence={kind} data-presence-of={name} style={{ display: 'none' }} />;
}
