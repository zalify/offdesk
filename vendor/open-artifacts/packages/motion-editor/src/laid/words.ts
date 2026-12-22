import { uiText } from '../i18n/labels.ts';
import { isLaidTake, type LaidItem, type LaidShape } from '@openartifactsai/motion-core';

/** Seconds as people read them: up to two decimals, no trailing zeros. */
export const secs = (value: number): string => uiText('{0} s', Math.round(value * 100) / 100);
const pct = (value: number): number => Math.round(value * 100);

export const ADD_SHAPE = uiText('Add shape');
export const ADD_PHOTO = uiText('Photo\u2026');
export const ADD_VIDEO_OVER = uiText('Video over the picture\u2026');
export const SHAPE_NAMES: Record<LaidShape, string> = { rect: uiText('Rectangle'), oval: uiText('Ellipse'), line: uiText('Line'), arrow: uiText('Arrow') };
export const NO_SCENES = uiText('You can add shapes once the animation has scenes on the timeline.');
export const whileWorking = (agent: string): string => uiText('You can change the animation once {0} has finished.', agent);
export const WHILE_COMMENTING = uiText('You can change the animation once you leave comment mode.');
export const NO_ROOM = uiText('No room for more. Delete a shape, video, or photo first.');
export const NOT_A_PICTURE = uiText('That file is not a picture this page can show.');
export const NOT_A_VIDEO = uiText('That file is not a video this page can play (MP4 or WebM, at most 32 MB).');
export const COULDNT_STORE = uiText('The file could not be stored. Try again.');
export const added = (name: string): string => uiText('{0} added', name);
export const undoWhileWorking = (agent: string): string => uiText('Undo is off while {0} is working.', agent);
export const redoWhileWorking = (agent: string): string => uiText('Redo is off while {0} is working.', agent);

export const KIND_NAMES: Record<LaidItem['kind'], string> = { video: uiText('Video'), photo: uiText('Photo'), sound: uiText('Sound'), shape: uiText('Shape') };
export const deleteName = (name: string): string => uiText('Delete {0}', name);
export const deleted = (item: LaidItem): string => uiText('{0} deleted', item.kind === 'shape' ? uiText('Shape') : KIND_NAMES[item.kind]);
/** What an undo of its deletion says. */
export const restored = (item: LaidItem): string =>
  item.kind === 'shape'
    ? uiText('Shape restored')
    : item.kind === 'photo'
      ? uiText('Photo restored')
      : item.kind === 'video'
        ? uiText('Video restored')
        : isLaidTake(item)
          ? uiText('Recording restored')
          : uiText('Sound restored');

export const ADD_LAID = uiText('Add');
export const CHANGE_LAID = uiText('Change');
export const MOVE_LAID = uiText('Move');
export const RESIZE_LAID = uiText('Resize');
export const DELETE_LAID = uiText('Delete');
export const RETIME_LAID = uiText('Retime');
export const DETACH = uiText('Detach from video');
export const RESTORE_AUDIO = uiText('Restore audio');
export const SOUND_DETACHED = uiText('Sound detached');
export const soundDetachedAt = (time: number): string => uiText('Sound detached, starts at {0}', secs(time));
export const AUDIO_RESTORED = uiText('Audio restored');
export const OUT_OF_STEP = uiText('Its scene now plays at another speed, so this sound is out of step with the picture.');

export const onPicture = (name: string): string => uiText('{0} on the picture', name);
export const MOVE_ON_PICTURE = uiText('Move');
export const HANDLES = {
  nw: uiText('Resize from the top left corner'),
  ne: uiText('Resize from the top right corner'),
  sw: uiText('Resize from the bottom left corner'),
  se: uiText('Resize from the bottom right corner'),
} as const;
export const MOVE_START = uiText('Move the start');
export const MOVE_END = uiText('Move the end');
export const movedTo = (x: number, y: number): string => uiText('Moved to {0}% from the left, {1}% from the top', pct(x), pct(y));
export const resizedTo = (w: number, h: number): string => uiText('Resized to {0}% wide, {1}% high', pct(w), pct(h));

export const FRONT_ROW = uiText('Videos and photos in front of titles');
export const BACK_ROW = uiText('Videos and photos behind titles');
export const MIXED_ROW = uiText('Media and shapes');
export const MOVE_UP_ROW = uiText('Move up a row');
export const MOVE_DOWN_ROW = uiText('Move down a row');
export const SOUND_ROW = uiText('Sounds');
export const CLIP_SOUND_ROW = uiText('Video sound');
export const span = (name: string, from: number, to: number): string => uiText('{0}, {1} to {2}', name, secs(from), secs(to));
export const NOT_PLAYING = uiText('not playing');
export const NOT_PLAYING_SHOWN = uiText('Not playing');
export const spanNotPlaying = (name: string, from: number, to: number): string => `${span(name, from, to)}, ${NOT_PLAYING}`;
export const lostScene = (name: string): string => uiText('{0} lost its scene', name);
export const PLACE_AT_PLAYHEAD = uiText('Place at playhead');
export const REMOVE = uiText('Remove');
export const PLACED_AT_PLAYHEAD = uiText('Placed at playhead');
export const REMOVED = uiText('Removed');
export const TRIM_LAID = uiText('Trim');
export const ORDER_LAID = uiText('Order');
export const ROW_KEYS = 'ArrowLeft ArrowRight Shift+ArrowLeft Shift+ArrowRight Alt+ArrowLeft Alt+ArrowRight Alt+Shift+ArrowLeft Alt+Shift+ArrowRight ArrowUp ArrowDown Delete';
export const startsAt = (time: number): string => uiText('Starts at {0}', secs(time));
export const lasts = (time: number): string => uiText('Lasts {0}', secs(time));

export const CLOSE = uiText('Close');
export const EDIT_IN_PANEL = uiText('Edit in panel');
export const DELETE = uiText('Delete');
export const SEPARATE_SOUND = uiText('Separate sound');
export const RECORDED_VOICE = uiText('Recorded voice');
export const EDIT_ON_PICTURE = uiText('Edit on picture');
export const BACK = uiText('Back');
export const NAME = uiText('Name');
export const RENAME = uiText('Rename');
export const renamedTo = (name: string): string => uiText('Renamed to {0}', name);
export const rowOf = (n: number, total: number): string => uiText('Row {0} of {1}', n, total);
export const TIMING = uiText('Timing');
export const START = uiText('Start');
export const LENGTH = uiText('Length');
export const FROM = uiText('From');
export const FROM_HINT = uiText('Where in the file it starts');
export const VOLUME = uiText('Volume');
export const AUDIO = uiText('Audio');
export const FRAME = uiText('Frame');
export const LEFT = uiText('Left');
export const TOP = uiText('Top');
export const WIDTH = uiText('Width');
export const HEIGHT = uiText('Height');
export const SIZING = uiText('Sizing');
export const FILL = uiText('Fill');
export const FIT = uiText('Fit');
export const BRING_TO_FRONT = uiText('Bring to front');
export const SEND_TO_BACK = uiText('Send to back');
export const IN_FRONT_HINT = uiText('In front of titles and other videos');
export const BEHIND_HINT = uiText('Behind titles and other videos');
export const IN_FRONT = uiText('In front');
export const AT_THE_BACK = uiText('At the back');
export const ENDS = uiText('Ends');
export const LINE_ENDS = { start: { x: uiText('Start X'), y: uiText('Start Y') }, end: { x: uiText('End X'), y: uiText('End Y') } } as const;
export const APPEARANCE = uiText('Appearance');
export const COLOR = uiText('Color');
export const STYLE = uiText('Style');
export const FILLED = uiText('Filled');
export const OUTLINED = uiText('Outlined');
export const THICKNESS = uiText('Thickness');
export const CORNERS = uiText('Corners');
export const OPACITY = uiText('Opacity');
export const select = (name: string): string => uiText('Select {0}', name);
export const deleteNamed = (name: string): string => uiText('Delete {0}', name);

export const soundOf = (scene: string): string => uiText('Sound of {0}', scene);
export const soundSays = (name: string, from: number, to: number, detached: boolean): string =>
  uiText('{0}{1}, {2} to {3}', name, detached ? uiText(', detached from its video') : '', secs(from), secs(to));
export const clipSoundSays = (scene: string, from: number, to: number, off: boolean): string =>
  off ? uiText('Sound of {0}, off', scene) : uiText('Sound of {0}, {1} to {2}', scene, secs(from), secs(to));
/** Why a laid video does not play. */
export const TOO_MANY_AT_ONCE = uiText('Too many videos play at the same time here. Move this video, or delete one of the others.');
export const TOO_MANY_VIDEOS = uiText('This animation already plays as many videos as it can. Delete another video to play this one.');
/** Why a clip's sound cannot be muted where it plays. */
export const MUTE_REPEATS = uiText('This sound repeats or runs across scenes, so it stays with its clip. Ask the agent to play the clip once, in one scene.');
export const MUTE_NO_ROOM = uiText('The timeline has no room for another separate sound. Delete a video, photo, or sound laid on it first.');
export const DETACH_BLOCKERS = {
  speed: uiText('Set this scene to 1\u00d7 to detach its sound.'),
  loop: uiText('A looping clip\u2019s sound cannot be detached.'),
  room: uiText('No room for more. Delete a sound, video, or photo first.'),
  detached: uiText('This sound is detached already.'),
} as const;

/** What a press on Replace asks for, and undo's name for it. */
export const replacePrompt = (kind: 'photo' | 'video'): string => (kind === 'video' ? uiText('Replace video') : uiText('Replace the image'));
/** Replace's name for a laid photo or video. */
export const replaceLabel = (kind: 'photo' | 'video'): string => (kind === 'video' ? uiText('Replace video') : uiText('Replace image'));
export const mediaReplaced = (kind: 'photo' | 'video'): string => (kind === 'video' ? uiText('Video replaced') : uiText('Image replaced'));
export const REPLACE_FAILED = uiText('Couldn\u2019t replace it. Try again.');
