import { FILM_SCHEMA_VERSION, MAX_ASSETS, MAX_FILM_SECONDS, MAX_MODULES, MAX_SCENES } from '../limits.ts';
import { isMediaSceneId } from '../media-names.ts';
import { isSceneId } from '../names.ts';
import { FILM_PROMPT } from '../scenes-file.ts';
import { SCENES_CUT, VIDEO_FILM_BACKGROUND, VIDEO_FILM_FPS, videoFilmSize, type AddVideoFilm } from './add.ts';
import { readRawScenes, writeRawScenes } from './film.ts';
import { MIN_CLIP_SCENE_SECONDS } from './trim.ts';

/** Scenes added from a photo are called `photo-` and six letters or digits. */
export const PHOTO_SCENE_PREFIX = 'photo-';
/** How long a photo shows unless set otherwise. */
export const PHOTO_DEFAULT_SECONDS = 4;
/** The longest a photo scene is made, in seconds. */
export const PHOTO_LONGEST_SECONDS = 60;
/** The most characters of a photo's description. */
export const PHOTO_DESC_MAX = 200;
/** What an added photo scene is called until someone renames it. */
export const PHOTO_SCENE_NAME = 'Photo';
/** The grounds a see-through picture may be shown on. */
export const PHOTO_PLATES: readonly string[] = ['#ffffff', '#000000'];
/** How far in from each edge a see-through picture sits, in percent. */
export const LOGO_INSET_PERCENT = 20;

const EXTENSIONS: Readonly<Record<string, string>> = { 'image/webp': 'webp', 'image/png': 'png', 'image/jpeg': 'jpg' };
const ID_CHARS = 'abcdefghijklmnopqrstuvwxyz0123456789';

export const isPhotoSceneId = (id: string): boolean => new RegExp(`^${PHOTO_SCENE_PREFIX}[a-z0-9]{6}$`).test(id);
export const isPhotoMime = (mime: string): boolean => Object.hasOwn(EXTENSIONS, mime);

/** The asset a photo scene shows. */
export const photoAssetName = (sceneId: string, mime: string): string => `${sceneId}.${EXTENSIONS[mime] ?? 'webp'}`;

/** A fresh `photo-` id nothing uses; `null` if a few tries all collide. */
export function newPhotoSceneId(taken: (id: string) => boolean, random: () => number = Math.random): string | null {
  for (let attempt = 0; attempt < 32; attempt++) {
    let tail = '';
    for (let index = 0; index < 6; index++) tail += ID_CHARS[Math.floor(random() * ID_CHARS.length) % ID_CHARS.length];
    const id = PHOTO_SCENE_PREFIX + tail;
    if (isSceneId(id) && !taken(id)) return id;
  }
  return null;
}

export interface PhotoSceneLook {
  mime: string;
  /** See-through: shown inset, on a plate when the film's ground would hide it. */
  logo: boolean;
  plate: string | null;
}

/** A photo scene's module: its picture filling the frame (a see-through one inset), nothing else. */
export function photoSceneModule(sceneId: string, look: PhotoSceneLook): string {
  const name = JSON.stringify;
  const [edge, size] = look.logo ? [`${LOGO_INSET_PERCENT}%`, `${100 - 2 * LOGO_INSET_PERCENT}%`] : ['0', '100%'];
  const style = `position:absolute;left:${edge};top:${edge};width:${size};height:${size};object-fit:contain`;
  return [
    `kit.scene(${name(sceneId)}, {`,
    '  init(kit) {',
    ...(look.plate === null ? [] : [`    kit.stage.style.background = ${name(look.plate)};`]),
    `    kit.stage.append(kit.el('img', { src: kit.assets.url(${name(photoAssetName(sceneId, look.mime))}), alt: '', style: '${style}' }));`,
    '  },',
    '  render() {},',
    '});',
    '',
  ].join('\n');
}

/** The scene and its picture when `text` is a photo scene module as the page writes them; else `null`. */
export function parsePhotoSceneModule(text: string): { sceneId: string; asset: string } | null {
  const head = 'kit.scene("' + PHOTO_SCENE_PREFIX;
  if (!text.startsWith(head)) return null;
  const sceneId = text.slice('kit.scene("'.length, text.indexOf('"', head.length));
  if (!isPhotoSceneId(sceneId)) return null;
  const looks = Object.keys(EXTENSIONS).flatMap((mime) => [false, true].flatMap((logo) => [null, ...PHOTO_PLATES].map((plate) => ({ mime, logo, plate }))));
  const look = looks.find((candidate) => photoSceneModule(sceneId, candidate) === text);
  return look === undefined ? null : { sceneId, asset: photoAssetName(sceneId, look.mime) };
}

/** A description as kept: control characters gone, at most 200 characters; '' when nothing readable is left. */
export function cleanPhotoDesc(text: string, most: number = PHOTO_DESC_MAX): string {
  const clean = text
    .replace(/[\p{Cc}\u2028\u2029]/gu, ' ')
    .replace(/[\p{Cf}⠀￼]/gu, '')
    .replace(/\s+/gu, ' ')
    .trim();
  let kept = '';
  for (const character of clean) {
    if (kept.length + character.length > most) break;
    kept += character;
  }
  return /[\p{L}\p{N}\p{S}\p{P}]/u.test(kept) ? kept.trim() : '';
}

/** The picture type of some bytes, from how they start; `null` for anything else. */
export function sniffImageMime(bytes: Uint8Array): string | null {
  const starts = (offset: number, values: readonly number[]): boolean => values.every((value, index) => bytes[offset + index] === value);
  const ascii = (text: string): number[] => [...text].map((character) => character.charCodeAt(0));
  if (starts(0, [0xff, 0xd8, 0xff])) return 'image/jpeg';
  if (starts(0, [0x89, ...ascii('PNG\r\n'), 0x1a, 0x0a])) return 'image/png';
  if (starts(0, ascii('GIF87a')) || starts(0, ascii('GIF89a'))) return 'image/gif';
  if (starts(0, ascii('RIFF')) && starts(8, ascii('WEBP'))) return 'image/webp';
  if (starts(4, ascii('ftyp'))) {
    const brand = String.fromCharCode(...bytes.subarray(8, 12));
    if (/^(?:avif|avis)$/.test(brand)) return 'image/avif';
    if (/^(?:heic|heix|heim|heis|hevc|hevx)$/.test(brand)) return 'image/heic';
    if (/^(?:mif1|mif2|msf1)$/.test(brand)) return 'image/heif';
    return null;
  }
  const head = new TextDecoder().decode(bytes.subarray(0, 4096));
  return /^\s*(?:<\?xml[^>]*>\s*|<!--[\s\S]*?-->\s*|<!doctype\s+svg[^>]*>\s*)*<svg[\s>]/i.test(head) ? 'image/svg+xml' : null;
}

/** Relative luminance of an sRGB color (0–255 each). */
export function photoLuminance(rgb: readonly number[]): number {
  const weights = [0.2126, 0.7152, 0.0722];
  return rgb.slice(0, 3).reduce((sum, value, index) => {
    const unit = value / 255;
    return sum + weights[index]! * (unit <= 0.04045 ? unit / 12.92 : ((unit + 0.055) / 1.055) ** 2.4);
  }, 0);
}

const contrast = (a: number, b: number): number => (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);

/** From RGBA pixels: whether enough is see-through to show it inset, and how light what shows is. */
export function readPhotoPixels(pixels: ArrayLike<number>): { logo: boolean; light: number } {
  let clear = 0;
  let lit = 0;
  let weight = 0;
  const total = Math.floor(pixels.length / 4);
  for (let index = 0; index < total; index++) {
    const alpha = pixels[index * 4 + 3]! / 255;
    if (alpha < 0.5) clear++;
    lit += alpha * photoLuminance([pixels[index * 4]!, pixels[index * 4 + 1]!, pixels[index * 4 + 2]!]);
    weight += alpha;
  }
  return { logo: total > 0 && clear > 0.05 * total, light: weight === 0 ? 0 : lit / weight };
}

/** The plate to show a see-through picture of luminance `light` on, or `null` when the film's ground sets it off. */
export function photoPlateFor(light: number, ground: readonly number[]): string | null {
  if (contrast(light, photoLuminance(ground)) >= 2.5) return null;
  return contrast(light, 1) >= contrast(light, 0) ? PHOTO_PLATES[0]! : PHOTO_PLATES[1]!;
}

export type AddPhotoBlock = 'files' | 'scenes' | 'length' | 'form';
export type AddPhotoRoom = { ok: true; longest: number; blank: boolean } | { ok: false; reason: AddPhotoBlock };

/** Whether a photo can be added, and the longest it may show: a scene and a file, but none of the room for videos. */
export function addPhotoRoom(film: AddVideoFilm): AddPhotoRoom {
  const blank = film.script.trim() === '';
  const raw = film.scenes === null ? null : readRawScenes(film.scenes);
  if (!blank && raw === null) return { ok: false, reason: 'form' };
  if (film.moduleCount + 1 > MAX_MODULES || film.assetCount + 1 > MAX_ASSETS) return { ok: false, reason: 'files' };
  const scenes = raw?.scenes ?? [];
  if (scenes.length >= MAX_SCENES) return { ok: false, reason: 'scenes' };
  const used = scenes.reduce((sum, scene) => sum + (typeof scene.dur === 'number' && Number.isFinite(scene.dur) ? scene.dur : 0), 0);
  const longest = Math.round(Math.min(PHOTO_LONGEST_SECONDS, MAX_FILM_SECONDS - used) * 1000) / 1000;
  if (longest < MIN_CLIP_SCENE_SECONDS) return { ok: false, reason: 'length' };
  return { ok: true, longest, blank: blank && raw === null };
}

export interface AddedPhotoScene {
  id: string;
  dur: number;
  look: PhotoSceneLook;
  /** Said to screen readers; '' for none. */
  desc: string;
  width: number;
  height: number;
  after: string | null;
}

/** The film with the photo's scene added (a film with no cut yet starts as a film of scenes); `null` when it cannot be. */
export function addPhotoScene(
  film: AddVideoFilm,
  scene: AddedPhotoScene,
): { script: string | null; scenes: string; module: string; index: number } | null {
  const room = addPhotoRoom(film);
  if (!room.ok || !isPhotoSceneId(scene.id) || !(scene.dur >= MIN_CLIP_SCENE_SECONDS) || scene.dur > room.longest + 1e-9) return null;
  const desc = cleanPhotoDesc(scene.desc);
  const entry = { id: scene.id, name: PHOTO_SCENE_NAME, dur: Math.round(scene.dur * 1000) / 1000, ...(desc ? { desc } : {}) };
  const module = photoSceneModule(scene.id, scene.look);
  const raw = film.scenes === null ? null : readRawScenes(film.scenes);
  if (raw === null) {
    // A see-through logo says nothing about the film's shape: it starts a wide one.
    const size = scene.look.logo ? videoFilmSize(16, 9) : videoFilmSize(scene.width, scene.height);
    const record = { v: FILM_SCHEMA_VERSION, stage: 'final', prompt: FILM_PROMPT, ...size, fps: VIDEO_FILM_FPS, background: VIDEO_FILM_BACKGROUND, scenes: [entry] };
    return { script: SCENES_CUT, scenes: `${JSON.stringify(record, null, 2)}\n`, module, index: 0 };
  }
  const ids = raw.scenes.map((item) => item.id);
  if (ids.includes(scene.id)) return null;
  const index = scene.after !== null && ids.includes(scene.after) ? ids.indexOf(scene.after) + 1 : ids.length;
  const scenes: typeof raw.scenes = [...raw.scenes];
  scenes.splice(index, 0, entry);
  return { script: film.script.trim() === '' ? SCENES_CUT : null, scenes: writeRawScenes(raw, scenes), module, index };
}

/** A photo scene's description in `scenes.json` ('' for none); `null` when the film has no such photo scene. */
export function photoSceneDesc(scenesText: string, sceneId: string): string | null {
  if (!isPhotoSceneId(sceneId)) return null;
  const scene = readRawScenes(scenesText)?.scenes.find((entry) => entry.id === sceneId);
  if (scene === undefined) return null;
  return typeof scene.desc === 'string' ? cleanPhotoDesc(scene.desc) : '';
}

/**
 * Any added scene's description (a video, a photo or a recording, a copy's too): `''` when it has none, `null` when
 * the film has no such scene or it was not added by hand.
 */
export function mediaSceneDesc(scenesText: string, sceneId: string): string | null {
  if (!isMediaSceneId(sceneId, true)) return null;
  const scene = readRawScenes(scenesText)?.scenes.find((entry) => entry.id === sceneId);
  if (scene === undefined) return null;
  return typeof scene.desc === 'string' ? cleanPhotoDesc(scene.desc) : '';
}

/** `scenes.json` with an added scene's description set (an empty one taken out); `null` without that scene. */
export function withMediaSceneDesc(scenesText: string, sceneId: string, desc: string): string | null {
  const raw = isMediaSceneId(sceneId, true) ? readRawScenes(scenesText) : null;
  if (raw === null || !raw.scenes.some((entry) => entry.id === sceneId)) return null;
  const kept = cleanPhotoDesc(desc);
  return writeRawScenes(
    raw,
    raw.scenes.map((entry) => {
      if (entry.id !== sceneId) return entry;
      const { desc: _old, ...rest } = entry;
      return kept === '' ? rest : { ...rest, desc: kept };
    }),
  );
}

/** `scenes.json` with the photo scene's description set (an empty one taken out); `null` when it has no such scene. */
export function withPhotoSceneDesc(scenesText: string, sceneId: string, desc: string): string | null {
  const raw = isPhotoSceneId(sceneId) ? readRawScenes(scenesText) : null;
  if (raw === null || !raw.scenes.some((entry) => entry.id === sceneId)) return null;
  const kept = cleanPhotoDesc(desc);
  const scenes = raw.scenes.map((entry) => {
    if (entry.id !== sceneId) return entry;
    const { desc: _old, ...rest } = entry;
    return kept === '' ? rest : { ...rest, desc: kept };
  });
  return writeRawScenes(raw, scenes);
}
