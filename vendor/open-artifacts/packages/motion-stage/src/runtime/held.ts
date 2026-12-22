import type { FilmSeconds } from '@openartifactsai/motion-core';
import { realNow, setFilmTime } from './determinism.ts';
import { film, isThenable } from './film.ts';
import { fxFrameBegins, fxPaintAt } from './fx/index.ts';
import { animationsFrameBegins, drawAnimations } from './anim/index.ts';
import { HeldStore, heldKey } from './held-store.ts';
import type { HeldLook } from './held-store.ts';
import { syncClips } from './render.ts';
import type { HeldNeed, SceneEntrances } from './scenes/install.ts';
import { rasterXml } from './snapshot/plate.ts';
import { serializeForRaster } from './snapshot/serialize.ts';
import { builtStage } from './stage.ts';
import { warnOnce } from './video-sync.ts';

/** Time the load gives every picture of a scene's end together. */
const HELD_BUDGET_MS = 1500;
/** Time a frame gives the picture it is drawn over; less for one that only inspects the picture or smooths it. */
const HELD_PULL_MS = 4000;
const HELD_SMALL_MS = 1500;
const JPEG_QUALITY = 0.92;
/** A snapshot past this is not drawn: the browser would take too long or fail. */
const MOST_XML_CHARS = 32 * 1024 * 1024;

const store = new HeldStore<HTMLImageElement>();
let shown: SceneEntrances | null = null;

const messageOf = (error: unknown): string => String(error instanceof Error ? error.message : error).slice(0, 200);

/** A picture's scale: the stage as it is shown on this screen, a quarter step up, between half and full size. */
export function heldScale(width: number, height: number, viewWidth: number, viewHeight: number, ratio: number): number {
  const fit = width > 0 && height > 0 && viewWidth > 0 && viewHeight > 0 ? Math.min(viewWidth / width, viewHeight / height) : 1;
  return Math.max(0.5, Math.min(1, Math.ceil(fit * (ratio > 0 ? ratio : 1) * 4) / 4));
}

/** Pixels apart, across and down, that the cover test looks at. */
const COVER_STEP = 8;

/** Whether the picture covers the stage: one that lets it through anywhere would show that part twice. */
function coversStage(canvas: HTMLCanvasElement): boolean {
  const g = canvas.getContext('2d');
  if (g === null) return true;
  const { data, width, height } = g.getImageData(0, 0, canvas.width, canvas.height);
  for (let y = 0; y < height; y += COVER_STEP) {
    for (let x = 0; x < width; x += COVER_STEP) {
      const alpha = data[(y * width + x) * 4 + 3] ?? 255;
      if (alpha < 250) return false;
    }
  }
  return true;
}

/** The stage's own looks a snapshot leaves out: they apply to the picture again where it is laid. */
const OWN_LOOKS = ['filter', 'opacity', 'clip-path', 'mask'];

/**
 * Serializes the stage with the captions hidden (they are drawn over the picture) and none of the stage's own
 * filter, opacity, clip or mask. All of it is put back before anything can paint.
 */
function plainStage<T>(take: (stage: HTMLElement) => T): T {
  const { stage } = builtStage();
  const kept: Array<[HTMLElement, string, string, string]> = [];
  const set = (node: HTMLElement, name: string, value: string): void => {
    kept.push([node, name, node.style.getPropertyValue(name), node.style.getPropertyPriority(name)]);
    node.style.setProperty(name, value, 'important');
  };
  for (const name of OWN_LOOKS) set(stage, name, name === 'opacity' ? '1' : 'none');
  for (const child of Array.from(stage.children)) if (child instanceof HTMLElement && (child.classList.contains('film-caption') || child.hasAttribute('data-film-title') || child.hasAttribute('data-film-placed'))) set(child, 'visibility', 'hidden');
  try {
    return take(stage);
  } finally {
    for (const [node, name, value, priority] of kept.reverse()) {
      if (value) node.style.setProperty(name, value, priority);
      else node.style.removeProperty(name);
    }
  }
}

/** The picture laid over the stage: as large as the stage, whatever size it was drawn at. */
function heldImage(src: string): HTMLImageElement {
  const image = new Image();
  image.setAttribute('data-film-held', '');
  image.setAttribute('aria-hidden', 'true');
  image.alt = '';
  image.style.cssText =
    'position:absolute !important;left:0 !important;top:0 !important;width:100% !important;height:100% !important;margin:0 !important;padding:0 !important;border:0 !important;max-width:none !important;transform:none !important;filter:none !important;pointer-events:none !important;z-index:2147483647 !important;object-fit:fill !important';
  image.src = src;
  return image;
}

/**
 * Draws the moment of `need` and takes the stage as it shows then, at `scale`, the way `look` says a frame is
 * taken. null: the wait for it ended first, and nothing it made is kept.
 */
async function pictureAt(need: HeldNeed, scale: number, look: HeldLook, gone: () => boolean): Promise<HTMLImageElement | null> {
  const cut = film.cut;
  const kit = film.kit;
  if (!cut || !kit) throw new Error('the film is not loaded');
  const t = need.t as FilmSeconds;
  setFilmTime(t);
  fxFrameBegins();
  animationsFrameBegins();
  const drawn = cut.render(t, kit);
  if (isThenable(drawn)) await drawn;
  if (gone()) return null;
  drawAnimations(t);
  const clips = syncClips('frame', look.smallMedia === true);
  if (clips) await clips;
  if (gone()) return null;
  fxPaintAt(scale);
  const parts = builtStage();
  const { width, height } = cut;
  let missing = false;
  const xml = plainStage((stage) =>
    serializeForRaster(stage, {
      width,
      height,
      mediaScale: look.smallMedia === true ? scale : 1,
      fx: look.readFx === true ? null : parts.fxWatch,
      blank: parts.fxWatch.blank() ? parts.fxCanvas : null,
      smoothAt: look.smooth === true ? scale : 0,
      warn: (video, key, message) => {
        missing = true;
        warnOnce(video, key, message);
      },
    }),
  );
  if (missing) throw new Error('a clip had no frame to show');
  if (xml.length > MOST_XML_CHARS) throw new Error('its snapshot is ' + xml.length + ' characters, too many to draw');
  const canvas = await rasterXml(xml, width, height, scale);
  if (gone()) return null;
  if (!coversStage(canvas)) throw new Error('the scene does not cover the whole stage');
  const image = heldImage(canvas.toDataURL('image/jpeg', JPEG_QUALITY));
  await image.decode();
  return gone() ? null : image;
}

/** Makes the picture of `need` within `ms`, and keeps it. Gives back why it could not, or null. */
async function make(need: HeldNeed, scale: number, look: HeldLook, ms: number): Promise<string | null> {
  let over = false;
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    const image = await Promise.race([
      pictureAt(need, scale, look, () => over),
      new Promise<never>((_, no) => {
        timer = setTimeout(() => no(new Error('it took more than ' + (ms / 1000).toFixed(1) + ' s')), ms);
      }),
    ]);
    if (!image) return 'it was stopped';
    store.put(need.from, heldKey(look), scale, image);
    return null;
  } catch (error) {
    return messageOf(error);
  } finally {
    over = true;
    clearTimeout(timer);
  }
}

/**
 * Makes the picture of each scene's last moment that the scene after it comes on over, at the scale the film is
 * shown at, while the film is hidden. A picture that cannot be made in time costs its entrance alone in play: that
 * scene cuts in, and the console says why. A frame taken later tries again, with its own time.
 */
export async function holdEntrances(entrances: SceneEntrances): Promise<void> {
  shown = entrances;
  entrances.use((from) => store.pick(from));
  const needs = entrances.needs();
  const cut = film.cut;
  if (needs.length === 0 || !cut) return;
  const scale = heldScale(cut.width, cut.height, window.innerWidth, window.innerHeight, window.devicePixelRatio);
  const { root } = builtStage();
  const hid = root.style.getPropertyValue('opacity');
  const hidPriority = root.style.getPropertyPriority('opacity');
  root.style.setProperty('opacity', '0', 'important');
  const began = realNow();
  try {
    for (const need of needs) {
      const after = entrances.all().find((entrance) => entrance.from === need.from);
      const to = after ? after.to : 'after ' + need.from;
      const left = HELD_BUDGET_MS - (realNow() - began);
      if (left < 100) {
        console.warn('Scene ' + to + ' cuts in when the film plays, because there was no time to make a picture of scene ' + need.from + ' at its end.');
        continue;
      }
      const why = await make(need, scale, {}, left);
      if (why !== null) console.warn('Scene ' + to + ' cuts in when the film plays, because no picture of scene ' + need.from + ' at its end could be made: ' + why);
    }
  } finally {
    setFilmTime(0 as FilmSeconds);
    if (hid) root.style.setProperty('opacity', hid, hidPriority);
    else root.style.removeProperty('opacity');
  }
}

/**
 * Before a frame at film time `t` is drawn at `scale`: when a scene is coming on there, makes the picture it comes
 * on over at this scale and this frame's way, unless one is there already, and lays only pictures taken this way
 * until `heldPulled()`. A picture that cannot be made is not tried again at this scale; the console says what the
 * frame shows instead.
 */
export async function heldForPull(t: number, scale: number, look: HeldLook): Promise<void> {
  const entrances = shown;
  if (!entrances) return;
  const key = heldKey(look);
  const need = entrances.needAt(t);
  if (need && store.due(need.from, key, scale)) {
    const why = await make(need, scale, look, look.smallMedia === true || look.smooth === true ? HELD_SMALL_MS : HELD_PULL_MS);
    if (why !== null) {
      store.fail(need.from, key, scale);
      const to = entrances.at(t)?.to ?? 'after ' + need.from;
      console.warn(
        store.has(need.from, key)
          ? 'Scene ' + to + ' enters over a smaller picture of scene ' + need.from + ', since a larger one could not be made: ' + why
          : 'Scene ' + to + ' cuts in here, because no picture of scene ' + need.from + ' at its end could be made: ' + why,
      );
    }
  }
  store.pull(key);
}

/** The frame is taken: the stage lays the pictures play uses again. */
export function heldPulled(): void {
  store.pull(null);
}
