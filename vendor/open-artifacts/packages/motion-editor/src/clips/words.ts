import { uiText } from '../i18n/labels.ts';
import { MAX_FILM_SECONDS } from '@openartifactsai/motion-core';

const seconds = (value: number): string => String(Math.round(value * 10) / 10);

// Trimming and splitting a video scene.
export const TRIM = uiText('Trim');
export const SPLIT = uiText('Split');
export const START = uiText('Start');
export const END = uiText('End');
export const SECONDS_UNIT = 's';
export const trimStartOf = (name: string, number: number): string => (name === '' ? uiText('Start of scene {0}', number) : uiText('Start of {0}, scene {1}', name, number));
export const trimEndOf = (name: string, number: number): string => (name === '' ? uiText('End of scene {0}', number) : uiText('End of {0}, scene {1}', name, number));
export const intoVideo = (second: number): string => uiText('{0} seconds into the video', seconds(second));
export const tipSeconds = (second: number): string => uiText('{0} s', seconds(second));
export const DRAG_TO_TRIM = uiText('Drag, or press the arrow keys, to trim the scene');
export const TRIMMED_STAYS = uiText('Trimmed parts stay in the video file.');
export const TRIM_NOTE = uiText('Trimmed parts stay in the video file. Anyone who can open this animation, or a copy of it, can download that file.');
export const trimStartField = uiText('Start in the video');
export const trimEndField = uiText('End in the video');
export const sceneTrimmed = (number: number): string => uiText('Scene {0} trimmed', number);
export const TRIM_STALE = uiText('This scene was edited after that trim, so nothing changed. You can drag its ends to trim it again.');
export const SPLIT_STALE = uiText('This scene was edited after that split, so nothing changed.');
export const UNDO_WHILE_WORKING = (agent: string): string => uiText('Undo is off while {0} is working.', agent);
export const REDO_WHILE_WORKING = (agent: string): string => uiText('Redo is off while {0} is working.', agent);
export const TRIM_TOO_LONG = uiText('That would take the animation past its longest length.');
export const TRIM_PAST_END = uiText('The video ends before that.');
export const NOT_WRITTEN = uiText('Couldn\u2019t save that change. Try again.');
export const SPLIT_AT_PLAYHEAD = uiText('Split at playhead');
export const SPLIT_HINT = uiText('Cuts this scene in two at the playhead. You can also press S when a trim handle has focus.');
export const SPLIT_DONE = uiText('Scene split in two');
export const SPLIT_PLACE = uiText('Put the playhead in this scene, at least half a second from either end.');
export const SPLIT_WAIT = uiText('Still updating the edit. Try again in a moment.');
export const SPLIT_LOOKS = uiText('This scene has colors, sizes, or text styles you set yourself, so it can\u2019t be split.');
export const SPLIT_BARE = uiText('This scene shows more than its video, so it can\u2019t be split.');
export const SPLIT_OTHER = uiText('This scene can\u2019t be split.');

// Adding a video from a file.
export const ADD_VIDEO = uiText('Add video');
export const ADD_VIDEO_AFTER = uiText('Add video after this scene');
export const ADD = uiText('Add');
export const CANCEL = uiText('Cancel');
export const DONE = uiText('Done');
export const CHOOSE_FILE = uiText('Choose a video file');
export const DROP_HERE = uiText('Drop a video here, or choose a file.');
export const READING = uiText('Reading the video\u2026');
export const PREPARING = uiText('Preparing the video\u2026');
export const SAVING = uiText('Saving\u2026');
export const PLAY_PART = uiText('Play the part');
export const PAUSE_PART = uiText('Pause');
export const PART_START = uiText('Start of the part');
export const PART_END = uiText('End of the part');
export const PART_STRIP = uiText('The video, with the part to add');
export const partNote = (part: number, total: number, longest: number): string =>
  uiText('This part is {0} s of the video\u2019s {1} s. You can use up to {2} s.', seconds(part), seconds(total), seconds(longest));
export const RIGHTS_NOTE = uiText('Only add video you have the rights to.');
export const addedAs = (scene: number): string => uiText('Added as scene {0}.', scene);
export const addedToBlank = (agent: string): string => uiText('Your video is in. Ask {0} to make an animation around it, or add more.', agent);
export const videoAddedAs = (scene: number): string => uiText('Video added as scene {0}', scene);
export const askFit = (agent: string): string => uiText('Ask {0} to fit it in', agent);
export const ADD_VIDEO_STALE = uiText('The animation changed after that video was added, so nothing changed.');
export const NOT_A_VIDEO = uiText('That file isn\u2019t a video this page can read. Try an MP4 or a MOV.');
export const CANT_READ = uiText('This browser can\u2019t read that video. You can convert it to MP4 or try another browser.');
export const CANT_PREPARE = uiText('This browser can\u2019t prepare videos for an animation. Try another browser.');
export const TOO_LONG_TO_STORE = uiText('That part is too long to store. Pick a shorter part.');
export const COULDNT_ADD = uiText('Couldn\u2019t add the video. Try again.');
export const AGENT_WORKING = (agent: string): string => uiText('You can add a video once {0} has finished.', agent);
export const NO_ROOM_FILES = uiText('This animation has as many files as it can hold, so no video can be added.');
export const NO_ROOM_SCENES = uiText('This animation has as many scenes as it can hold, so no video can be added.');
export const NO_ROOM_LENGTH = uiText('This animation is as long as it can be, so no video can be added.');
export const NO_ROOM_VIDEOS = uiText('This animation has as many added videos as it can hold.');
export const NOT_SCENES = uiText('Videos can be added only to an animation made of scenes.');

// Taking an added video back out.
export const REMOVE_VIDEO = uiText('Remove video');
export const VIDEO_REMOVED = uiText('Video removed');
export const REMOVE_STALE = uiText('That scene changed since, so nothing changed.');
export const REMOVE_WHILE_ADDING = uiText('A video is still being added. Try again once it\u2019s in.');

// Adding photos, and several files at once.
export const ADD_PHOTO = uiText('Add photo');
export const ADD_PHOTO_AFTER = uiText('Add photo after this scene');
export const ADD_VIDEO_OR_PHOTO = uiText('Add video or photo');
export const UPLOAD_VIDEO = uiText('Upload a video');
export const UPLOAD_PHOTO = uiText('Upload a photo');
export const REMOVE_PHOTO = uiText('Remove photo');
export const PHOTO_REMOVED = uiText('Photo removed');
export const CHOOSE_PHOTO = uiText('Choose a photo');
export const CHOOSE_MEDIA = uiText('Choose files');
export const DROP_PHOTO_HERE = uiText('Drop a photo here, or choose a file.');
export const DROP_MEDIA_HERE = uiText('Drop videos or photos here, or choose files.');
export const LENGTH = uiText('Length');
export const DESCRIPTION = uiText('Description');
export const DESCRIPTION_PLACEHOLDER = uiText('For screen readers: \u201cOur shop at night\u201d');
export const IN_SECONDS = uiText('In seconds');
export const ADD_ON_ROW = uiText('Add on its own row');
export const ADDED_ON_ROW = uiText('Added on its own row at the playhead.');
export const VIDEO_ADDED_ON_ROW = uiText('Video added on its own row');
export const PHOTO_ADDED_ON_ROW = uiText('Photo added on its own row');
export const ADDED_IN_TURN = uiText('Added on their own rows, one after another from the playhead.');
export const addedOnRows = (count: number): string => (count === 1 ? uiText('Added on its own row.') : uiText('Added on their own rows, one after another.'));
export const DESCRIPTION_FULL = uiText('Description is full');
export const DESCRIPTION_SAVED = uiText('Description saved');
export const DESCRIPTION_HELD = uiText('The agent started working, so your words weren\u2019t saved. Try again once it\u2019s done.');
export const DESCRIPTION_OFF = uiText('You can change the words once the agent has finished.');
export const DESCRIPTION_STALE = uiText('This scene was edited after that change, so its description stays as it is.');
export const DESCRIPTION_STEP_SAYS = { undo: uiText('Description undone'), redo: uiText('Description redone') } as const;
export const RIGHTS_NOTE_MEDIA = uiText('Only add what you have the rights to.');
export const NOT_MEDIA = uiText('That file isn\u2019t a photo or video this page can read. Try a JPEG, PNG, MP4, or MOV.');
export const NOT_MEDIA_SHORT = uiText('Not a photo or video');
export const NOT_A_PICTURE = uiText('That file isn\u2019t a photo this page can read. Try a JPEG or PNG.');
export const NOTHING_PASTED = uiText('Nothing was pasted. To use this file, attach it in a chat and ask the agent to add it.');
export const CANT_READ_PICTURE = uiText('Couldn\u2019t read that image. Try a JPEG or PNG.');
export const PICTURE_TOO_LARGE = uiText('That image is too large. Try a smaller one.');
export const SVG_REFUSED = uiText('Can\u2019t add this SVG. Try a PNG.');
export const TOO_LARGE = uiText('Too large');
export const NO_ROOM_SHORT = uiText('No room left');
export const LEFT_OUT = uiText('Left out');
export const FILES_TO_ADD = uiText('Files to add');
export const READING_FILE = uiText('Reading the file\u2026');
export const AGENT_WORKING_MEDIA = (agent: string): string => uiText('You can add photos and videos once {0} has finished.', agent);
export const photoAddedAs = (scene: number): string => uiText('Photo added as scene {0}', scene);
export const addedPhotoToBlank = (agent: string): string => uiText('Your photo is in. Ask {0} to make an animation around it, or add more.', agent);
export const addedFilesToBlank = (agent: string): string => uiText('Your files are in. Ask {0} to make an animation around them, or add more.', agent);
export const addedScenes = (first: number, last: number): string => uiText('Added as scenes {0} to {1}.', first, last);
const mediaCount = (count: number, kind: 'scene' | 'video' | 'file'): string => {
  switch (kind) {
    case 'scene': return count === 1 ? uiText('1 scene') : uiText('{0} scenes', count);
    case 'video': return count === 1 ? uiText('1 video') : uiText('{0} videos', count);
    case 'file': return count === 1 ? uiText('1 file') : uiText('{0} files', count);
  }
};
/** What adding several files at once came to, read out: `silent` added without their sound, `skipped` not added. */
export const scenesAdded = (count: number, first: number, skipped = 0, silent = 0, videosOnly = false): string => {
  if (count === 1 && skipped === 0 && silent === 0 && !videosOnly) return uiText('Added as scene {0}', first);
  const tail = [silent > 0 ? uiText('{0} without sound', silent) : '', skipped > 0 ? uiText('{0} skipped', skipped) : ''].filter((part) => part !== '');
  return [uiText('{0} added from scene {1}', mediaCount(count, videosOnly ? 'video' : 'scene'), first), ...tail].join(', ');
};
/** Several files laid on rows: how many, and how many went without sound or were skipped. */
export const rowsAdded = (count: number, skipped = 0, silent = 0, videosOnly = false): string => {
  const files = mediaCount(count, videosOnly ? 'video' : 'file');
  const head = count === 1 ? uiText('{0} added on its own row', files) : uiText('{0} added on their own rows', files);
  return [head, silent > 0 ? uiText('{0} without sound', silent) : '', skipped > 0 ? uiText('{0} skipped', skipped) : ''].filter((part) => part !== '').join(', ');
};
export const NO_VIDEOS_ADDED = uiText('No videos were added.');
export const NOTHING_ADDED = uiText('Nothing was added.');
export const ADDED_WITHOUT_SOUND = uiText('Added without sound');
export const EDIT = uiText('Edit');
export const editNamed = (name: string): string => uiText('Edit {0}', name);
export const trimNamed = (name: string): string => uiText('Trim {0}', name);
export const NO_DESCRIPTION = uiText('No description');
export const moveUp = (name: string): string => uiText('Move up {0}', name);
export const movedTo = (name: string, number: number, total: number): string => uiText('{0} moved to {1} of {2}', name, number, total);
export const leftOutNamed = (name: string): string => uiText('Left out {0}', name);
export const nowSeconds = (name: string, value: number): string =>
  uiText('{0} is now {1}', name, value === 1 ? uiText('1 second') : uiText('{0} seconds', value));
export const partOfWhole = (part: number, whole: number): string => uiText('{0} s of {1} s', seconds(part), seconds(whole));
/** A film's longest length as said in a note: "5-minute", "10-hour". */
export const limitSpan = (limit: number): string =>
  limit % 3600 === 0 ? uiText('{0}-hour', limit / 3600) : limit % 60 === 0 ? uiText('{0}-minute', limit / 60) : uiText('{0}-second', seconds(limit));
/** Why one file of several was not added, said on its row. */
export const ROW_NOTES = {
  'not-video': uiText('Not a video'),
  unread: uiText('Couldn\u2019t read this file'),
  unreadable: uiText('This browser can\u2019t read it'),
  'cant-make': uiText('This browser can\u2019t prepare it'),
  'too-long': uiText('Too long to store'),
  failed: uiText('Couldn\u2019t add it. Try again.'),
  scenes: uiText('No room for more scenes'),
  videos: uiText('No room for more videos'),
  files: uiText('No room for more files'),
  length: uiText('Over the {0} limit', limitSpan(MAX_FILM_SECONDS)),
} as const;
export type RowNote = keyof typeof ROW_NOTES;
export const askFitThem = (agent: string): string => uiText('Ask {0} to fit them in', agent);
export const ADD_FILES = uiText('Add files');
export const addCount = (count: number): string => uiText('Add {0}', count);
export const filesReady = (ready: number, skipped: number): string =>
  [uiText('{0} ready', mediaCount(ready, 'file')), ...(skipped ? [uiText('{0} skipped', skipped)] : [])].join(', ');
export const preparingFile = (number: number, total: number): string => uiText('Preparing file {0} of {1}\u2026', number, total);
export const savingFile = (number: number, total: number): string => uiText('Saving file {0} of {1}\u2026', number, total);
export const leftOut = (count: number, most: number): string =>
  count === 1 ? uiText('1 more file left out. You can add {0} at a time.', most) : uiText('{0} more files left out. You can add {1} at a time.', count, most);
export const leaveOut = (name: string): string => uiText('Leave out {0}', name);
export const putBackIn = (name: string): string => uiText('Add {0} after all', name);
export const fileSeconds = (value: number): string => uiText('{0} s', seconds(value));
export const SAY_ADDED_VIDEO = 'Fit in the video I added';
export const SAY_ADDED_PHOTO = 'Fit in the photo I added';
export const SAY_ADDED_FILES = 'Fit in the photos and videos I added';

// Videos kept on another computer.
export const localVideosTitle = (count: number): string =>
  count === 1 ? uiText('A video in this animation is kept on another computer') : uiText('{0} videos in this animation are kept on another computer', count);
export const localVideosDetail = (names: readonly string[]): string =>
  names.length === 1
    ? uiText('{0} can\u2019t play here, so its scene shows nothing in its place. Add it again from a file to see it here.', names[0]!)
    : uiText('{0} can\u2019t play here, so their scenes show nothing in their place. Add them again from a file to see them here.', names.join(', '));
export const WHATS_SAID = uiText('What\u2019s said');
export const WHATS_SAID_HINT = uiText('Optional. Shown as captions.');
export const SAID_TOO_LONG = uiText('Your words are too long for this scene\u2019s captions, so they weren\u2019t saved. Shorten them to save.');
export const REPLACED_SILENT = uiText('Video replaced. Its sound couldn\u2019t be kept, so it\u2019s silent.');
export const REPLACE = uiText('Replace');
export const SOUND_NOT_KEPT = uiText('This browser couldn\u2019t keep the video\u2019s sound, so the scene is silent.');
export const addedVideosToBlank = (agent: string): string => uiText('Your videos are in. Ask {0} to make an animation around them, or add more.', agent);
export const USE_CAPTION_FILE = uiText('Use SRT or VTT');
export const REMOVE = uiText('Remove');
export const REMOVE_CAPTION_FILE = uiText('Remove caption file');
export const CAPTION_FILE_REMOVED = uiText('Caption file removed');
export const CAPTION_FILE_UNREAD = uiText('Couldn\u2019t read captions from that file. Use an SRT or VTT file under 1 MB.');
export const captionsFromFile = (count: number): string =>
  count === 0 ? uiText('No captions from your file in this part') : count === 1 ? uiText('1 caption from your file') : uiText('{0} captions from your file', count);
export const lastDidNotFit = (count: number): string => (count === 1 ? uiText('The last caption didn\u2019t fit.') : uiText('The last {0} captions didn\u2019t fit.', count));
/** Why a removed video or photo can't go back in now: what has run out, and what to ask the agent for. */
export const noRoomToPutBack = (kind: 'video' | 'photo', block: 'scenes' | 'length' | 'files', agent: string): string =>
  uiText('There\u2019s no room to put the {0} back. Ask {1} to {2}, then undo again.',
    kind === 'photo' ? uiText('photo') : uiText('video'), agent,
    block === 'scenes' ? uiText('remove a scene') : block === 'length' ? uiText('shorten the animation') : uiText('remove files it no longer uses'));
/** A removed video or photo whose place has gone. */
export const putBackGone = (kind: 'video' | 'photo'): string =>
  kind === 'photo' ? uiText('Couldn\u2019t put the photo back. You can add it again.') : uiText('The animation has changed since, so the video can\u2019t be put back. You can add it again.');
export const MEDIA_MENU = uiText('Media');
export const IMAGE = uiText('Image');
export const VIDEO = uiText('Video');
export const titlesTrimmedOff = (count: number): string =>
  count === 1
    ? uiText('A title over the part you trimmed off was removed. Undo the trim to bring it back.')
    : uiText('{0} titles over the part you trimmed off were removed. Undo the trim to bring them back.', count);
