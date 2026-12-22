/**
 * What a scene's stills on the strip depend on, as short hashes: everything the scenes share (the film's script, the
 * modules that are not one scene's, the assets, the fonts and the drawing mode), and each scene's own module. A
 * change to one scene changes only its revision (and the next scene's, which a transition can draw into), so the
 * other cards keep their stills. Pure.
 */

import { sceneIdOfModule } from '@openartifactsai/motion-core';
import type { StageFilm } from '@openartifactsai/motion-stage';

/** FNV-1a over the text, as eight hex digits. */
export function hashText(text: string): string {
  let hash = 0x811c9dc5;
  for (let index = 0; index < text.length; index++) {
    hash ^= text.charCodeAt(index);
    hash = Math.imul(hash, 0x01000193) >>> 0;
  }
  return hash.toString(16).padStart(8, '0');
}

export interface StillRevisions {
  shared: string;
  scenes: ReadonlyMap<string, string>;
}

const byName = <T extends { name: string }>(items: readonly T[]): T[] => [...items].sort((one, other) => (one.name === other.name ? 0 : one.name < other.name ? -1 : 1));

const assetSize = (asset: StageFilm['assets'][number]): string => (asset.bytes === undefined ? (asset.url ?? '') : `${asset.bytes.byteLength}`);

export function stillRevisions(film: Pick<StageFilm, 'script' | 'modules' | 'assets' | 'faces' | 'mode'>): StillRevisions {
  const scenes = new Map<string, string>();
  const common = byName(film.modules).flatMap((module) => {
    const owner = sceneIdOfModule(module.name);
    if (owner === null) return [module.name, module.kind, module.text];
    scenes.set(owner, hashText([module.kind, module.text].join('\u0000')));
    return [];
  });
  const assets = byName(film.assets).flatMap((asset) => [asset.name, asset.mime, `${asset.w}`, `${asset.h}`, assetSize(asset)]);
  return { shared: hashText([film.script, film.mode, JSON.stringify(film.faces), ...common, ...assets].join('\u0000')), scenes };
}

/**
 * The revision of the stills of a card: the shared hash, its scene's and the scene's before it, and where it plays
 * (a card that moves or changes length shows other moments of the film).
 */
export function sceneStillRevision(revisions: StillRevisions, scene: { key: string | null; before: string | null; start: number; dur: number }): string {
  const own = (key: string | null): string => (key === null ? '' : (revisions.scenes.get(key) ?? '-'));
  return `${revisions.shared}.${own(scene.key)}.${own(scene.before)}@${Math.round(scene.start * 1000)}+${Math.round(scene.dur * 1000)}`;
}

/** True when every pixel of an RGBA image is within `tolerance` of the first one: a blank or solid still. */
export function uniformPixels(data: ArrayLike<number>, tolerance = 6): boolean {
  if (data.length < 4) return true;
  const r = data[0] ?? 0;
  const g = data[1] ?? 0;
  const b = data[2] ?? 0;
  const a = data[3] ?? 0;
  for (let index = 4; index + 3 < data.length; index += 4) {
    if (Math.abs((data[index] ?? 0) - r) > tolerance || Math.abs((data[index + 1] ?? 0) - g) > tolerance || Math.abs((data[index + 2] ?? 0) - b) > tolerance || Math.abs((data[index + 3] ?? 0) - a) > tolerance) return false;
  }
  return true;
}

/** True when a still `width` by `height` has the film's shape (within 2%): a still of another shape is not shown. */
export function stillFitsFilm(width: number, height: number, filmWidth: number, filmHeight: number): boolean {
  if (!(width > 0 && height > 0 && filmWidth > 0 && filmHeight > 0)) return false;
  const ratio = width / height / (filmWidth / filmHeight);
  return ratio > 0.98 && ratio < 1.02;
}

/** The moments to try, in order, for a card's cover when its stills are blank: across the scene, middle first. */
export function coverTimes(span: { start: number; dur: number }): number[] {
  if (!(span.dur > 0)) return [];
  return [0.5, 0.75, 0.9, 0.25].map((share) => span.start + span.dur * share);
}
