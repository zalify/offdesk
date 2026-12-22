import type { StageAsset } from '../protocol.ts';
import { addFontAsset } from './fonts.ts';
import { bytesToText, isPlainObject, MOST_SWAPS, readSwap, withCurrentColor, withSwappedColors } from './recolor.ts';
import { stageElement } from './stage-size.ts';

interface HeldAsset {
  offset: number;
  url: string;
  mime: string;
  bytes: ArrayBuffer | null;
  w: number;
  h: number;
}

const assets = new Map<string, HeldAsset>();
const images = new Map<string, Promise<HTMLImageElement>>();
const CHUNK = 0x8000;

export function dataUrl(mime: string, bytes: ArrayBuffer): string {
  const all = new Uint8Array(bytes);
  let text = '';
  for (let i = 0; i < all.length; i += CHUNK) text += String.fromCharCode(...all.subarray(i, Math.min(i + CHUNK, all.length)));
  return 'data:' + mime + ';base64,' + btoa(text);
}

/** Pictures and fonts become data: URLs, which a snapshot can see; a clip keeps its URL and streams. */
const unlinked = new Set<string>();
export const needsOriginal = (name: string): boolean => unlinked.has(name);
export function addAssets(list: readonly StageAsset[], missing: readonly string[] = []): void {
  unlinked.clear();
  for (const name of missing) unlinked.add(name);
  for (const asset of list) {
    const url = asset.media ? URL.createObjectURL(asset.media) : asset.bytes ? dataUrl(asset.mime, asset.bytes) : asset.url;
    if (url === undefined) continue;
    assets.set(asset.name, { url, mime: asset.mime, bytes: asset.bytes ?? null, w: asset.w, h: asset.h, offset: asset.preview?.at ?? 0 });
    if (/^font\//.test(asset.mime)) addFontAsset(asset.name, url);
  }
}

export const mediaOffset = (name: string): number => assets.get(name)?.offset ?? 0;

export const assetUrl = (name: string): string | null => assets.get(name)?.url ?? null;

/** The asset a URL on the stage was made from, or ''. */
export function assetNameOfUrl(url: string): string {
  for (const [name, asset] of assets) if (asset.url === url) return name;
  return '';
}

/** An asset's type and bytes (null for a clip, which streams). */
export function assetData(name: string): { mime: string; bytes: ArrayBuffer | null } | null {
  const asset = assets.get(name);
  return asset ? { mime: asset.mime, bytes: asset.bytes } : null;
}

/** `{ color }` for an SVG's currentColor, `{ swap }` for its own colors. */
export interface RecolorOptions {
  color?: unknown;
  swap?: unknown;
}

/**
 * A CSS color as the stage computes it (the film's var() too), in words safe in an attribute. '' for what the stage
 * cannot read, and for a var() the film never set, which would take the color around it.
 */
function stageColor(css: string): string {
  const stage = stageElement();
  if (!stage) return '';
  const around = stage.appendChild(document.createElement('i'));
  const probe = around.appendChild(document.createElement('i'));
  around.style.color = 'rgb(1, 2, 3)';
  probe.style.color = css;
  const computed = probe.style.color ? getComputedStyle(probe).color : '';
  const inherited = computed === getComputedStyle(around).color;
  around.remove();
  return !inherited && /^[#a-z0-9(),.%\s/-]{1,80}$/i.test(computed) ? computed : '';
}

/** Recolored pictures by name and colors. A film that changes color every frame would make one each frame, so past this many they are made afresh. */
const MOST_TINTS = 64;
const tints = new Map<string, string>();

/** An asset's URL and the key its image is kept under, recolored as asked when it is an SVG. */
function recolored(name: string, asset: HeldAsset, options: RecolorOptions | undefined): { url: string; key: string } {
  const wantColor = options?.color !== undefined && options.color !== null;
  const wantSwap = options?.swap !== undefined && options.swap !== null;
  if (!wantColor && !wantSwap) return { url: asset.url, key: name };
  const svg = asset.mime === 'image/svg+xml' && asset.bytes !== null;
  const color = wantColor && svg ? stageColor(String(options?.color)) : '';
  if (wantColor && !color) console.error('kit.assets: color is for an SVG asset, as a CSS color, so ' + name + ' shows in its own colors');
  const swapGiven = wantSwap && svg && isPlainObject(options?.swap) ? options.swap : null;
  if (wantSwap && !swapGiven) console.error('kit.assets: swap is for an SVG asset, as {"rrggbb": a CSS color or "none"}, so ' + name + ' keeps its own colors');
  let swap: Map<string, string> | null = null;
  if (swapGiven) {
    const read = readSwap(swapGiven, stageColor);
    if (read.refused.length > 0 || read.swap.size === 0)
      console.error(
        `kit.assets: swap on ${name} takes up to ${MOST_SWAPS} of the file's own colors, each as "rrggbb": a CSS color or "none", so these change nothing: ${read.refused.join(', ') || 'none given'}`,
      );
    if (read.swap.size > 0) swap = read.swap;
  }
  if (!color && !swap) return { url: asset.url, key: name };
  const key = [name, color, ...(swap ? [...swap].map(([from, to]) => from + '>' + to) : [])].join(' ');
  let url = tints.get(key);
  if (url === undefined) {
    if (tints.size >= MOST_TINTS) {
      tints.clear();
      for (const kept of [...images.keys()]) if (kept.includes(' ')) images.delete(kept);
    }
    let text = bytesToText(new Uint8Array(asset.bytes ?? new ArrayBuffer(0)));
    if (color) {
      const tinted = withCurrentColor(text, color);
      if (tinted === text) console.warn('kit.assets: ' + name + ' has no currentColor, so color changes nothing: show a one-color icon as a CSS mask in that color instead');
      text = tinted;
    }
    if (swap) {
      const found = new Set<string>();
      text = withSwappedColors(text, swap, found);
      const missed = [...swap.keys()].filter((key) => !found.has(key));
      if (missed.length > 0) console.error('kit.assets: ' + name + ' has no ' + missed.join(', ') + ", so swap changes nothing there: give the file's own colors as they are written in it");
    }
    url = 'data:image/svg+xml;base64,' + btoa(text);
    tints.set(key, url);
  }
  return { url, key };
}

export interface AssetStore {
  has(name: string): boolean;
  list(): string[];
  url(name: string, options?: RecolorOptions): string;
  mime(name: string): string;
  bytes(name: string): Uint8Array | null;
  text(name: string): string | null;
  image(name: string, options?: RecolorOptions): Promise<HTMLImageElement>;
  size(name: string): { w: number; h: number } | null;
}

export const assetStore: AssetStore = {
  has: (name) => assets.has(name),
  list: () => [...assets.keys()],
  url(name, options) {
    const asset = assets.get(name);
    if (asset) return recolored(name, asset, options).url;
    if (!needsOriginal(name)) console.error('kit.assets: no asset ' + name);
    return '';
  },
  mime: (name) => assets.get(name)?.mime ?? '',
  bytes(name) {
    const bytes = assets.get(name)?.bytes;
    return bytes ? new Uint8Array(bytes.slice(0)) : null;
  },
  text(name) {
    const bytes = assets.get(name)?.bytes;
    return bytes ? new TextDecoder().decode(bytes) : null;
  },
  image(name, options) {
    const asset = assets.get(name);
    if (!asset) return Promise.reject(new Error('no asset ' + name));
    const { url, key } = recolored(name, asset, options);
    const cached = images.get(key);
    if (cached) return cached;
    const loading = new Promise<HTMLImageElement>((resolve, reject) => {
      const image = new Image();
      image.onload = () => resolve(image);
      image.onerror = () => reject(new Error('asset ' + name + ' did not decode'));
      image.src = url;
    });
    images.set(key, loading);
    return loading;
  },
  size(name) {
    const asset = assets.get(name);
    return asset && asset.w ? { w: asset.w, h: asset.h } : null;
  },
};
