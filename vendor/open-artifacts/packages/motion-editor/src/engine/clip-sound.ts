/**
 * The video clips' own sound. The stage says, when it is ready, which clips sound and where on the play clock; their
 * files are decoded here and every sound input given to the player from then on carries the footage with it.
 */

import { videoFlags } from '../host/flags.ts';
import { previewFor, playbackRef, originalFile } from '../footage/files.ts';
import { MOST_FOOTAGE_FILE_BYTES, loadFootage, type FilmSoundInput, type Footage } from '@openartifactsai/motion-audio';
import { localAudio, opusSoundAsWebm } from '@openartifactsai/motion-export';
import type { ReadyMessage } from './stage-controller.ts';
import type { SoundLoad } from './sound.ts';

/**
 * Where the clips' sound stands: `none` (no clip sounds), `coming` (being decoded), `ready` (decoded, or the clips
 * turned out to hold no sound), `lost` (a clip's file could not be read, so its sound is left out).
 */
export type FootageState = 'none' | 'coming' | 'ready' | 'lost';

/**
 * Wraps `give` so the inputs it passes on carry the clips' footage: the input given last is given again once the
 * footage is decoded, and each one after it carries it too. A film whose clips are silent passes inputs as they are.
 * `told` hears where the clips' sound stands, first at once.
 */
export function withClipSound(
  give: (input: FilmSoundInput) => void,
  ready: Pick<ReadyMessage, 'clips'>,
  load: SoundLoad,
  told: (state: FootageState) => void = () => undefined,
): (input: FilmSoundInput) => void {
  const uses = ready.clips ?? [];
  if (uses.length === 0) {
    told('none');
    return give;
  }
  told('coming');
  let last: FilmSoundInput | null = null;
  let footage: Footage | null = null;
  let unread = false;
  const bytesOf = async (name: string): Promise<ArrayBuffer | null> => {
    const asset = load.assets.find((each) => each.name === name);
    return asset === undefined ? null : load.bytes(playbackRef(asset));
  };
  loadFootage(uses, bytesOf, {
    isCurrent: load.isCurrent,
    onUnread: () => void (unread = true),
    rewrap: opusSoundAsWebm,
    sourceKey: (name) => {
      const asset = load.assets.find((a) => a.name === name);
      return asset ? playbackRef(asset) : name;
    },
    readPart: (name, from, seconds) => {
      const asset = load.assets.find((a) => a.name === name);
      const file = asset && originalFile(asset.ref);
      return file && file.size > MOST_FOOTAGE_FILE_BYTES ? localAudio(file, from, seconds, load.isCurrent) : undefined;
    },
    onDecoded: (name, sound, selected, from) => {
      if (!videoFlags().musicCheck) return;
      const asset = load.assets.find((item) => item.name === name);
      if (asset && typeof Worker !== 'undefined' && !globalThis.location?.hash.startsWith('#render')) {
        void import('../music/check.ts').then(({ reviewSound }) => {
          if (load.isCurrent()) reviewSound(asset, sound, selected, from + (previewFor(asset)?.at ?? 0));
        });
      }
    },
  })
    .then((found) => {
      if (!load.isCurrent()) return;
      if (found !== null) {
        footage = found;
        if (last !== null) give({ ...last, footage });
      }
      told(unread ? 'lost' : 'ready');
    })
    .catch((error: unknown) => {
      console.warn("video: the clips' sound could not be prepared", error);
      if (load.isCurrent()) told('lost');
    });
  return (input) => {
    last = input;
    give(footage === null ? input : { ...input, footage });
  };
}
