import { uiText } from '../i18n/labels.ts';
import { formatPlaybackTime } from '../transport/time-format.ts';

export const READ_AS_TEXT = uiText('Read as text');
export const DESCRIBE_SCENES_ALOUD = uiText('Describe scenes aloud');
export const WHAT_IT_SHOWS = uiText('What this animation shows');
export const ON_SCREEN = uiText('On screen');
export const SPOKEN = uiText('Spoken');
export const SOUND = uiText('Sound');
const MUSIC_LINES = { begins: uiText('Music begins'), ends: uiText('Music ends'), 'begins-ends': uiText('Music begins and ends'), plays: uiText('Music') } as const;
export const musicLine = (how: keyof typeof MUSIC_LINES): string => MUSIC_LINES[how];
const soundNames: ReadonlyMap<string, string> = new Map([
  ['tick', uiText('Tick')],
  ['click', uiText('Click')],
  ['pop', uiText('Pop')],
  ['ding', uiText('Ding')],
  ['chime', uiText('Chime')],
  ['whoosh', uiText('Whoosh')],
  ['boing', uiText('Boing')],
  ['thud', uiText('Thud')],
  ['sparkle', uiText('Sparkle')],
  ['swell', uiText('Swell')],
  ['rain', uiText('Rain')],
  ['bell', uiText('Bell')],
  ['thump', uiText('Thump')],
  ['ping', uiText('Ping')],
  ['squeak', uiText('Squeak')],
  ['buzz', uiText('Buzz')],
  ['whistle', uiText('Whistle')],
  ['foghorn', uiText('Foghorn')],
  ['thunder', uiText('Thunder')],
  ['puff', uiText('Puff')],
  ['creak', uiText('Creak')],
  ['twang', uiText('Twang')],
  ['slurp', uiText('Slurp')],
  ['shimmer', uiText('Shimmer')],
  ['boom', uiText('Boom')],
  ['impact', uiText('Impact')],
  ['coins', uiText('Coins')],
  ['bedrain', uiText('Rain')],
  ['bedwind', uiText('Wind')],
  ['bedsea', uiText('Sea')],
  ['bedstream', uiText('Stream')],
  ['bedcrowd', uiText('Crowd')],
  ['bedcicadas', uiText('Cicadas')],
  ['bedhum', uiText('Hum')],
  ['doubleclick', uiText('Double click')],
  ['typing', uiText('Keyboard taps')],
  ['toggle', uiText('Switch click')],
  ['swipe', uiText('Swipe')],
  ['page', uiText('Page turning')],
  ['notify', uiText('Notification')],
  ['success', uiText('Confirmation chime')],
  ['error', uiText('Error tone')],
  ['revswell', uiText('Rising swell')],
  ['roll', uiText('Drum roll')],
  ['portal', uiText('Whoosh')],
  ['surf', uiText('Waves')],
  ['glass', uiText('Glass clink')],
  ['drop', uiText('Drip')],
  ['bubble', uiText('Bubbles')],
  ['drain', uiText('Draining water')],
  ['wind', uiText('Ratchet')],
  ['snore', uiText('Snoring')],
  ['bird', uiText('Bird call')],
  ['metal', uiText('Metal clang')],
  ['china', uiText('Cymbal crash')],
  ['cloth', uiText('Rustle')],
  ['gull', uiText('Seagull')],
  ['step', uiText('Footsteps')],
  ['riser', uiText('Rising sound')],
  ['fall', uiText('Falling sound')],
  ['reverse', uiText('Reversed sound')],
  ['bedroom', uiText('Quiet room sound')],
  ['bedcity', uiText('City noise')],
  ['bedbirds', uiText('Birdsong')],
  ['bednight', uiText('Night sounds')],
  ['bedfire', uiText('Crackling fire')],
]);
export function effectName(name: string): string {
  return soundNames.get(name) ?? uiText('Sound effect');
}
export const CURRENT = uiText('current');
export const sceneName = (name: string, index: number): string => (name.trim() === '' ? uiText('Scene {0}', index + 1) : name);
export const startsAt = (seconds: number): string => uiText('from {0}', formatPlaybackTime(seconds));
export const goToScene = (name: string, at: string): string => uiText('Go to {0}, {1}', name, at);
export const TRIMMED_NOTE = uiText('Described before the scene was trimmed.');
/** The text file's words. */
export const TEXT_FILE_WORDS = {
  scene: (index: number): string => uiText('Scene {0}', index + 1),
  length: uiText('Length'),
  shows: uiText('Shows'),
  trimmed: uiText('(described before the scene was trimmed)'),
  alsoShows: uiText('Also shows'),
  onScreen: uiText('On screen'),
  unread: uiText('(could not be read)'),
  spoken: uiText('Spoken'),
  sound: uiText('Sound'),
} as const;
export const WORDS_UNREAD = uiText('The words in this scene couldn\u2019t be read.');
export const WORDS_READING = uiText('Reading the words on screen\u2026');
export const PAUSE_TO_READ = uiText('Pause to read the rest of the words.');
export const PICTURE_WORDS = uiText('Words inside pictures aren\u2019t listed.');
export const notesBy = (agent: string): string => uiText('{0} wrote the scene descriptions.', agent);
export const SAVE_TEXT = uiText('Save text');
export const SAVE_SUBTITLES = uiText('Save subtitles');
export const UNTITLED = uiText('Untitled');
export const savedFile = (name: string): string => uiText('Saved {0}', name);
export const SAVE_FAILED = uiText('The file wasn\u2019t saved. Try again.');
export const SAVE_WHEN_DONE = uiText('The text can be saved once every scene is read.');
export const NOTHING_TO_READ = uiText('No animation to read yet.');
export const TEXT_NOT_SAVED_BUSY = uiText('The text wasn\u2019t saved, because the animation was still loading or a video of it was still being made. Try again.');
