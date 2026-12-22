import { MAX_FILM_SECONDS } from '@openartifactsai/motion-core';
import { uiText } from '../i18n/labels.ts';
const seconds = (value: number): string => String(Math.round(value * 10) / 10);

export const sceneLasts = (number: number, length: number): string => uiText('Scene {0} now lasts {1} seconds', number, seconds(length));
export const sceneLastsWhy = (number: number, length: number, why: string): string => `${sceneLasts(number, length)}. ${why}`;
export const FLASH_SHORTER = uiText('Any shorter could flash too fast.');
export const VOICE_SHORTER = uiText('Any shorter would cut into the voiceover.');
export const VOICE_AT_SPEED = uiText('At this speed, the scene would be too short for its voiceover.');
export const FLASH_AT_DOUBLE = uiText('At double speed, this scene could flash too fast.');
export const UNCHECKED_AT_DOUBLE = uiText('This scene couldn\u2019t be checked for flashing, so it can\u2019t play at double speed.');
export const CHECKING_FLASH = uiText('Checking for flashing\u2026');
export const STILL_CHECKING = uiText('Still checking this scene for flashing. Try again in a moment.');
export const voiceNeedsAt = (scene: string, minimum: number): string =>
  uiText('{0} can\u2019t be shorter than {1}. Its voiceover needs the time.', scene, seconds(minimum) === '1' ? uiText('1 second') : uiText('{0} seconds', seconds(minimum)));
/** A scene's length, with the speed it plays at when that is one of the offered speeds. */
export const lengthAtSpeed = (length: string, speed: number | null): string => (speed === null ? length : uiText('{0}, {1}\u00d7 speed', length, new Intl.NumberFormat().format(speed)));
export const VOICE_NO_LONGER_FITS = uiText('The voiceover no longer fits. You can undo or move a line.');
export const sceneRenamed = (number: number): string => uiText('Scene {0} renamed', number);
export const LENGTH_CHANGE = uiText('Length change');
export const NAME_CHANGE = uiText('Name change');
export const tooShortAt = (scene: string, minimum: number): string =>
  uiText('{0} can\u2019t be shorter than {1} seconds. Any shorter could flash too fast.', scene, seconds(minimum));
export const tooShortNow = (scene: string): string => uiText('{0} can\u2019t be shorter. At this length, it could already flash too fast. Make it longer.', scene);
export const uncheckedAt = (scene: string, minimum: number): string =>
  uiText('{0} can\u2019t be shorter than {1} seconds, because it couldn\u2019t be checked for flashing.', scene, seconds(minimum));
export const UNCHECKED_NOW = uiText('This scene couldn\u2019t be checked for flashing, so it can\u2019t be any shorter.');
export const PAUSE_TO_SHORTEN = uiText('Pause the animation to make this scene shorter.');
export const lengthLapsed = (agent: string, scene: string): string =>
  uiText('{0} changed the length of {1}, so the one set by hand no longer applies.', agent, scene === '' ? uiText('a scene') : scene);
export const overLimit = (agent: string): string =>
  uiText('The edited durations exceed {0} hours. Using the lengths set by {1}.', MAX_FILM_SECONDS / 3600, agent);
export const DRAG_LENGTH = uiText('Drag, or press the arrow keys, to change its length');
export const sceneLength = (number: number): string => uiText('Length of scene {0}', number);
export const sceneLengthHint = (length: number): string => uiText('{0} s', seconds(length));

export const TRANSITION = uiText('Transition');
export const TRANSITION_CHANGE = uiText('Transition change');
export const TRANSITION_UNDONE = uiText('Transition change undone');
export const TRANSITION_REDONE = uiText('Transition change redone');
export const agentsPick = (agent: string): string => uiText('{0}\u2019s pick', agent);
export const ENTER_NAMES = { cut: uiText('Cut'), fade: uiText('Fade'), push: uiText('Push'), wipe: uiText('Wipe'), iris: uiText('Iris') } as const;
const over = (dur: number): string => seconds(dur) === '1' ? uiText('over 1 second') : uiText('over {0} seconds', seconds(dur));
const ENTER_SAYS = {
  fade: (scene: string, dur: number) => uiText('{0} fades in {1}', scene, over(dur)),
  push: (scene: string, dur: number) => uiText('{0} pushes in {1}', scene, over(dur)),
  wipe: (scene: string, dur: number) => uiText('{0} wipes in {1}', scene, over(dur)),
  iris: (scene: string, dur: number) => uiText('{0} opens from a circle {1}', scene, over(dur)),
} as const;
/** What a scene's entrance does, said: "Noon fades in over 0.6 seconds". */
export const enterSays = (scene: string, kind: keyof typeof ENTER_SAYS, dur: number): string => ENTER_SAYS[kind](scene, dur);
export const lostTransitions = (agent: string): string => uiText('Transitions for scenes {0} changed or removed didn\u2019t come back.', agent);

export const HIDE_SCENE = uiText('Hide scene');
export const SHOW_SCENE = uiText('Show scene');
export const sceneHidden = (name: string): string => uiText('{0} hidden', name);
export const sceneShown = (name: string): string => uiText('{0} shown', name);
export const UNDO = uiText('Undo');
export const HIDDEN_SCENES = uiText('Hidden scenes');
export const SHOW = uiText('Show');
export const showNamed = (name: string): string => uiText('Show {0}', name);
export const showsAgain = (agent: string, name: string): string => uiText('{0} changed the edit, so {1} shows again.', agent, name);
export const CANT_HIDE = uiText('This scene can\u2019t be hidden.');
export const STILL_UPDATING = uiText('Still updating the edit. Try again in a moment.');

export const SPLIT_REJOINED = (agent: string): string => uiText('{0} changed the length of a scene you split, so it plays as one scene again.', agent);
export const TRIM_START = uiText('Start');
export const TRIM_END = uiText('End');
export const TRIM_RESET_START = uiText('Reset Start');
export const TRIM_RESET_END = uiText('Reset End');
export const TRIM_NOTE = uiText('Trimmed parts stay in the animation\u2019s files. Anyone who can open it, or a copy of it, can still get them.');
export const TRIM_NOTE_SHORT = uiText('Trimmed parts stay in the animation\u2019s files.');
export const CANT_TRIM = uiText('This scene can\u2019t be trimmed that far.');
export const TRIM = uiText('Trim');
export const TRIM_UNDONE = uiText('Trim undone');
export const TRIM_REDONE = uiText('Trim redone');
export const SPLIT_AT_PLAYHEAD = uiText('Split at playhead');
export const SPLIT_TIP = uiText('Cuts this scene in two at the playhead.');
export const SPLIT = uiText('Split');
export const SPLIT_WHY = {
  layers: uiText('This scene has titles, video, pictures or sound on other rows. Move them first to split it.'),
  controls: uiText('This scene has controls you changed, so it can\u2019t be split. Reset them to split it.'),
  place: uiText('Put the playhead in this scene, at least half a second from either end.'),
  wait: uiText('Still updating the edit. Try again in a moment.'),
  other: uiText('This scene can\u2019t be split.'),
  near: uiText('Move the playhead further from this scene\u2019s start or end.'),
  short: uiText('This scene is too short to split.'),
} as const;
export type SplitWhy = keyof typeof SPLIT_WHY;
export const SCENE_SPLIT = uiText('Scene split in two');
export const SPLIT_UNDONE = uiText('Split undone');
export const SPLIT_REDONE = uiText('Split redone');
export const SPLIT_STALE = uiText('This scene was edited after that split, so nothing changed.');
export const JOIN_PREVIOUS = uiText('Join with previous part');
export const JOIN_NEXT = uiText('Join with next part');
export const CANT_JOIN = uiText('These parts can\u2019t be joined.');
export const JOIN_LATER = uiText('You can join parts once the agent has finished.');
export const JOIN = uiText('Join');
export const PARTS_JOINED = uiText('Parts joined');
export const JOIN_UNDONE = uiText('Join undone');
export const JOIN_REDONE = uiText('Join redone');
export const TRIM_START_HERE = uiText('Trim start to playhead');
export const TRIM_END_HERE = uiText('Trim end to playhead');
export const TRIM_HERE_WHY = uiText('Move the playhead inside this scene, away from its start and end.');
export const secondsIn = (value: number): string => uiText('{0} seconds into the scene', seconds(value));
export const trimmedTo = (length: number): string => uiText('Trimmed to {0} seconds', seconds(length));
export const TRIM_STALE = uiText('This scene was edited after that trim, so nothing changed.');
export const JOIN_STALE = uiText('These parts were edited after that join, so nothing changed.');

export const foldStart = (length: string, scene: string): string => uiText('{0} cut from the start of {1}', length, scene);
export const foldEnd = (length: string, scene: string): string => uiText('{0} cut from the end of {1}', length, scene);
export const foldCut = (length: string): string => uiText('{0} cut', length);
export const foldFromStart = (scene: string): string => uiText('From the start of {0}', scene);
export const foldFromEnd = (scene: string): string => uiText('From the end of {0}', scene);
export const PUT_BACK = uiText('Put back');
export const FOLD_TOO_LONG = uiText('This would put the film over 10 hours. Shorten another scene before putting it back.');
export const foldAgentBusy = (agent: string): string => uiText('You can put it back once {0} has finished.', agent);
export const CLOSE = uiText('Close');
