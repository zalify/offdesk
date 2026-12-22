import type { VideoAgentRequest } from './common.ts';

/**
 * Go on making a film whose scenes are not all drawn yet; `left` names the ones still to make (or that failed), and
 * `faults` (from {@link continueFaultsText}) says why those that failed did.
 */
export function continueRequest(left: readonly string[] = [], faults = ''): VideoAgentRequest {
  return { title: 'Continue', text: `Continue the animation.${left.length > 0 ? ` Scenes left: ${left.join(', ')}.` : ''}${faults}` };
}

/** Turn a rough film into its final one. */
export function finalizeRequest(): VideoAgentRequest {
  return { title: 'Finalize', text: 'Finalize the animation.' };
}

/**
 * Work a video added on the page into the film: scene `scene` (from 1) of a film that had more, or `blank`, the
 * film's only scene, to build an animation around.
 */
export function addedVideoRequest(scene: number, blank: boolean): VideoAgentRequest {
  return {
    title: 'Added video',
    text: blank ? 'Make an animation around the video I added.' : `Fit the video I added into the animation. It is scene ${scene}.`,
    context: { scene },
  };
}

/** A photo the person added as scene `scene` (from 1); `blank`: it is all the film has. */
export function addedPhotoRequest(scene: number, blank: boolean): VideoAgentRequest {
  return {
    title: 'Added photo',
    text: blank ? 'Make an animation around the photo I added.' : `Fit the photo I added into the animation. It is scene ${scene}.`,
    context: { scene },
  };
}

/** Photos and videos the person added at once, as scenes `first` to `last` (from 1); `blank`: they are all the film has. */
export function addedScenesRequest(first: number, last: number, blank: boolean): VideoAgentRequest {
  return {
    title: 'Added scenes',
    text: blank
      ? 'Make an animation around the photos and videos I added.'
      : `Fit the photos and videos I added into the animation. They are scenes ${first} to ${last}.`,
    context: { scene: first, last },
  };
}

/** What one add put in: one video or photo, or several of one kind, or both kinds. */
export type AddedMediaKind = 'video' | 'videos' | 'photo' | 'photos' | 'both';

const ADDED_MEDIA_NOUN: Record<AddedMediaKind, string> = {
  video: 'video',
  videos: 'videos',
  photo: 'photo',
  photos: 'photos',
  both: 'photos and videos',
};

/** The short words for an add: around them when the film was blank, else into it (what the chat shows). */
export function addedMediaWords(kind: AddedMediaKind, blank: boolean): string {
  const noun = ADDED_MEDIA_NOUN[kind];
  return blank ? `Make an animation around the ${noun} I added` : `Fit the ${noun} I added into the animation`;
}

/** {@link addedScenesRequest} for any add: scenes `first` to `last` (from 1), named by what they are. */
export function addedMediaRequest(kind: AddedMediaKind, first: number, last: number, blank: boolean): VideoAgentRequest {
  const one = kind === 'video' || kind === 'photo';
  const where = blank ? '' : one || first === last ? ` It is scene ${first}.` : ` They are scenes ${first} to ${last}.`;
  return {
    title: `Added ${ADDED_MEDIA_NOUN[kind]}`,
    text: `${addedMediaWords(kind, blank)}.${where}`,
    context: one || first === last ? { scene: first } : { scene: first, last },
  };
}

/** Take scene `scene` (from 1) out of a film of `count` scenes. */
export function deleteSceneRequest(scene: number, count: number): VideoAgentRequest {
  return {
    title: `Delete scene ${scene}`,
    text: `Delete scene ${scene} of ${count} from the animation; if its list of scenes no longer has ${count}, change nothing and ask me which one. If there is a score, fit it to the shorter animation: nothing may still be timed to the deleted scene.`,
  };
}

/** A frame shape a film can be made again in. */
export interface FilmShape {
  /** `16:9`. */
  ratio: string;
  width: number;
  height: number;
}

export const FILM_SHAPE_IDS = ['wide', 'vertical', 'square', 'portrait'] as const;
export type FilmShapeId = (typeof FILM_SHAPE_IDS)[number];

export const FILM_SHAPES: Readonly<Record<FilmShapeId, FilmShape>> = {
  wide: { ratio: '16:9', width: 1920, height: 1080 },
  vertical: { ratio: '9:16', width: 1080, height: 1920 },
  square: { ratio: '1:1', width: 1080, height: 1080 },
  portrait: { ratio: '4:5', width: 1080, height: 1350 },
};

/** Make the film again in another frame shape. */
export function shapeRequest(shape: FilmShape): VideoAgentRequest {
  return {
    title: `Make this again in ${shape.ratio}`,
    text: `Make this animation again in another aspect ratio: ${shape.ratio}, ${shape.width} by ${shape.height} pixels. Read it as it is now first, and keep what was changed by hand.`,
  };
}

/** After a recording was added on the page: build the film around it (it is all there is), or fit it in. */
export function addedRecordingRequest(blank: boolean, scene: number): VideoAgentRequest {
  return {
    title: 'Added recording',
    text: blank ? 'Make an animation around the recording I added.' : 'Fit the recording I added into the animation.',
    context: { scene },
  };
}
