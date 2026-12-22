/**
 * What the Media tab lists: every picture and video file of the film (a recording's pieces as one), what it is called,
 * and where the film uses it: scenes whose code names it and laid items that show it, by when they start.
 */

import { playbackRef } from '../footage/files.ts';
import { SCENES_MODULE, isLaidTake, isPageAddedFile, isUnsplitModule, namesFile, recordingPiece, laidFilmEnd, laidStart, type ClockPart, type FilmAsset, type FilmModule, type LaidItem, type LaidPart } from '@openartifactsai/motion-core';

export type MediaKind = 'image' | 'video' | 'voice';

export interface MediaUse {
  /** When it starts on the timeline, and for how long, in seconds as played. */
  at: number;
  dur: number;
  /** 1-based, when the use is a scene. */
  scene?: number;
}

export interface MediaItem {
  asset: FilmAsset;
  kind: MediaKind;
  /** A recording made on the page: its numbered pieces count as one. */
  recorded: boolean;
  /** Its own file name, or for a file the page named, the scene or laid item it went in; `''` for neither. */
  name: string;
  uses: MediaUse[];
  /** The film's code names it somewhere other than a scene on the timeline. */
  elsewhere: boolean;
  /** The pieces whose lengths add up to how long it plays (one, or a recording's numbered pieces). */
  pieces: FilmAsset[];
  /** It can be laid over the film from the tab. */
  lays: boolean;
}

const moduleNames = (module: FilmModule, name: string): boolean => namesFile(module.text, name, !module.name.endsWith('.json'));

/** The scene a part plays from (a piece of a split scene: the one it is cut from), or `null` for a chapter. */
const sceneOf = (part: ClockPart): string | null => part.piece?.of ?? part.key;

export interface MediaFilm {
  script: string;
  modules: readonly FilmModule[];
  assets: readonly FilmAsset[];
  /** The scene ids `scenes.json` lists. */
  sceneIds: readonly string[];
}

/** The film's pictures and videos, used ones first by when they first show, then those the code names elsewhere. */
export function mediaItems(film: MediaFilm, parts: readonly ClockPart[], laidParts: readonly LaidPart[], laid: readonly LaidItem[], fetchable: (ref: string) => boolean = () => true): MediaItem[] {
  const listed = new Set(film.sceneIds.map((id) => `scene-${id}.js`));
  const others = film.modules.filter((module) => (/^scene-.+\.js$/.test(module.name) ? !listed.has(module.name) : module.name !== SCENES_MODULE && !isUnsplitModule(module.name)));
  const sceneModules = parts.map((part) => {
    const id = sceneOf(part);
    return id === null ? undefined : film.modules.find((module) => module.name === `scene-${id}.js`);
  });
  const end = laidFilmEnd(laidParts, laid, (name) => film.assets.find((asset) => asset.name === name)?.mime.startsWith('video/') === true);
  const items: MediaItem[] = [];
  for (const asset of film.assets) {
    if (asset.name.endsWith('.sound.mp4')) continue;
    const image = asset.mime.startsWith('image/');
    const piece = recordingPiece(asset.name);
    if ((!image && !asset.mime.startsWith('video/')) || (piece !== null && piece.piece !== '1')) continue;
    const files = piece === null ? [asset] : film.assets.filter((other) => recordingPiece(other.name)?.recording === piece.recording);
    const inScenes: MediaUse[] = [];
    parts.forEach((part, index) => {
      const module = sceneModules[index];
      if (module !== undefined && files.some((file) => moduleNames(module, file.name))) inScenes.push({ at: part.playStart, dur: part.playDur, scene: index + 1 });
    });
    const onTop = laid
      .filter((item) => item.asset === asset.name)
      .flatMap((item) => {
        const at = laidStart(item, laidParts, end);
        return at === null ? [] : [{ item, at }];
      })
      .sort((a, b) => a.at - b.at);
    const voice = isLaidTake({ kind: 'sound', asset: asset.name });
    const firstLaid = onTop.find((use) => use.item.kind !== 'sound') ?? onTop[0];
    const name = !isPageAddedFile(asset.name)
      ? asset.name
      : inScenes[0] !== undefined
        ? (parts[(inScenes[0].scene ?? 1) - 1]?.label ?? '')
        : (firstLaid?.item.name ?? '');
    items.push({
      asset,
      kind: image ? 'image' : voice ? 'voice' : 'video',
      recorded: piece !== null,
      name,
      uses: [...inScenes, ...onTop.map((use) => ({ at: use.at, dur: use.item.dur }))].sort((a, b) => a.at - b.at),
      elsewhere: namesFile(film.script, asset.name) || others.some((module) => moduleNames(module, asset.name)) || (parts.length === 0 && laid.some((item) => item.asset === asset.name)),
      pieces: files.filter((file) => recordingPiece(file.name)?.piece !== 'face'),
      lays: piece === null && !voice && fetchable(playbackRef(asset)),
    });
  }
  const order = (item: MediaItem): number => item.uses[0]?.at ?? (item.elsewhere ? Number.MAX_SAFE_INTEGER - 1 : Number.MAX_SAFE_INTEGER);
  return items.sort((a, b) => order(a) - order(b));
}

/** The use after the one playing at `t` (round to the first after the last); `undefined` with none. */
export function nextUseAfter(uses: readonly MediaUse[], t: number): MediaUse | undefined {
  const playing = uses.findLastIndex((use) => t >= use.at && t < use.at + use.dur);
  return uses[(playing + 1) % uses.length];
}

/** Where a press on the tile goes: the next use, a little into a scene showing a picture. */
export const useTime = (use: MediaUse, kind: MediaKind): number => use.at + (use.scene !== undefined && kind === 'image' ? 0.6 * use.dur : 0);
