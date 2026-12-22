import { MAX_FILM_SECONDS, type FacePlace, type FrameSize } from '@openartifactsai/motion-core';
import { uiText } from '../i18n/labels.ts';
import { movedTo, resizedTo } from '../laid/words.ts';
export const RECORD = uiText('Record');
export const RECORD_SCREEN_OR_CAMERA = uiText('Record your screen or camera, with your voice');
export const RECORD_SCREEN = uiText('Record your screen and voice');
export const RECORD_CAMERA = uiText('Record your camera and voice');
export const RECORD_AFTER_SCENE = uiText('Record after this scene');
export const ADD_RECORDING = uiText('Add recording');
export const PREPARING = uiText('Preparing the recording\u2026');
export const SAVING = uiText('Saving\u2026');
export const WAITING_FOR_AGENT = uiText('Waiting for the agent to finish\u2026');
export const recordAfterAgent = (agent: string): string => uiText('You can record once {0} has finished.', agent);
export const UNAVAILABLE = uiText('Recording isn\u2019t available here.');
export const DIDNT_START = uiText('Recording didn\u2019t start. Try again.');
export const WAIT_A_MOMENT = uiText('Wait a moment, then try recording again.');
export const CANT_PREPARE = uiText('This browser can\u2019t prepare recordings, so this one wasn\u2019t added. Record in Chrome, Edge, or Safari.');
export const TOO_LONG_TO_STORE = uiText('This recording is too long to store, so it wasn\u2019t added. Record a shorter one.');
export const NO_RECORDING_ADDED = uiText('No recording added');
export const PREPARE_FAILED = uiText('The recording couldn\u2019t be prepared. Try again, or discard it.');
export const UNREADABLE = uiText('The recording couldn\u2019t be read, so it wasn\u2019t added. Record it again.');
export const TOO_SHORT = uiText('The recording is too short to add. Record for at least a second.');
export const makeRoom = (why: string): string => uiText('{0} Make room, then try again.', why);
export const LONGER_THAN_ROOM = uiText('This recording is longer than the time left in this edit. Make room, then try again.');
export const NO_LONGER_FITS = uiText('The recording doesn\u2019t fit in this edit any more. Make room, then try again.');
export const SAVE_FAILED = uiText('The recording couldn\u2019t be saved. Try again, or discard it.');
export const NO_ROOM_TO_RESTORE = uiText('There\u2019s no room in this edit to put the recording back.');
export const restoreBusy = (agent: string): string => uiText('{0} started working, so the recording wasn\u2019t put back. Try again once {1} has finished.', agent, agent);
export const CHANGED_SINCE = uiText('This recording has been changed since, so it stays in the edit.');
export const RESTORE_REDO = uiText('The recording couldn\u2019t be put back. Press Redo, then Undo, to try again.');
export const RESTORE_UNDO = uiText('The recording couldn\u2019t be put back. Press Undo, then Redo, to try again.');
export const BLOCKED: Record<'form' | 'scenes' | 'files' | 'length', string> = {
  form: uiText('This edit isn\u2019t made of scenes now, so the recording can\u2019t be added.'),
  scenes: uiText('This edit has as many scenes as it can hold.'),
  files: uiText('This edit has too many files to add a recording.'),
  length: uiText('This edit has reached the {0}-hour limit.', MAX_FILM_SECONDS / 3600),
};
export const STOP_RECORDING = uiText('Stop recording');
export const RECORDING_NOW = uiText('Recording');
export const CANCEL = uiText('Cancel');
export const DISCARD = uiText('Discard');
export const TRY_AGAIN = uiText('Try again');
export const DONE = uiText('Done');
export const CLOSE = uiText('Close');
export const FIRST_SCENE = uiText('Your recording is the first scene.');
export const addedAsScene = (number: number): string => uiText('Added as scene {0}.', number);
export const recordingAdded = (number: number): string => uiText('Recording added as scene {0}', number);
export const SILENT = uiText('Sound is off for videos here, so it was added without sound.');
export const VOICE_LOST = uiText('It was added without sound, because this browser or app can\u2019t prepare it.');
export const askMakeAround = (agent: string): string => uiText('Ask {0} to make an animation', agent);
export const askFitIn = (agent: string): string => uiText('Ask {0} to fit it in', agent);
export const MOVE_FACE = uiText('Move face');
export const HIDE_FACE = uiText('Hide face');
export const SHOW_FACE = uiText('Show face');
export const FACE_HIDDEN = uiText('Face hidden');
export const FACE_SHOWN = uiText('Face shown');
export const REMOVE_RECORDING = uiText('Remove recording');
export const removeBusy = (agent: string): string => uiText('You can remove it once {0} has finished.', agent);
export const RECORDING_REMOVED = uiText('Recording removed');
export const FACE = uiText('Face');
export const MOVE_THE_FACE = uiText('Move the face');
export const RESIZE_THE_FACE = uiText('Resize the face');
export const TOP_LEFT = uiText('Top left');
export const TOP_RIGHT = uiText('Top right');
export const BOTTOM_LEFT = uiText('Bottom left');
export const BOTTOM_RIGHT = uiText('Bottom right');
export const LARGER = uiText('Larger');
export const SMALLER = uiText('Smaller');
export const HIDE_IN_THIS_SCENE = uiText('Hide in this scene');
export const HIDE_IN_ALL_SCENES = uiText('Hide in all scenes');
export const CIRCLE = uiText('Circle');
export const SQUARE = uiText('Square');
export const CHANGE_FACE_SHAPE = uiText('Change face shape');
export const faceShapeLabel = (shape: 'circle' | 'square'): string => (shape === 'square' ? SQUARE : CIRCLE);

export const ADDED_ON_ROW = uiText('Added on its own row at the playhead.');

/** What a move of the face did, for a screen reader: its new size when that changed, else where its top left corner is now. */
export function faceMoved(to: FacePlace, from: FacePlace, frame: FrameSize): string {
  const down = to.w * (frame.width / frame.height);
  return Math.abs(to.w - from.w) > 0.001 ? resizedTo(to.w, down) : movedTo(to.x - to.w / 2, to.y - down / 2);
}
