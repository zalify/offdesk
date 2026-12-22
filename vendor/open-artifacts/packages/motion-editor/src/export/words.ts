import { uiText } from '../i18n/labels.ts';
import type { FilmShapeId } from '@openartifactsai/motion-core';
import type { ExportPhase } from '@openartifactsai/motion-export';

export const EXPORT = uiText('Export');
export const EXPORT_UNAVAILABLE = uiText('Export is available once the animation has loaded');
export const CANCEL = uiText('Cancel');
export const CLOSE = uiText('Close');
export const DONE = uiText('Done');
export const TRY_AGAIN = uiText('Try again');
export const RELOAD = uiText('Reload');
export const RELOAD_TO_EXPORT = uiText('The editor was updated after this page opened. Reload the page, then export again.');
export const USE_SMALLER = uiText('Use smaller settings');

export const FORMAT = uiText('Format');
export const FORMAT_LABELS = { video: 'MP4', gif: 'GIF', mov: 'MOV', zip: uiText('Code'), html: uiText('Page') } as const;
export const FORMAT_TIPS = {
  video: uiText('An MP4 video with its sound'),
  gif: uiText('A GIF: no sound, plays in a loop'),
  mov: uiText('A MOV that keeps the transparent background, for a video editor'),
  zip: uiText('A ZIP of the animation\u2019s code, its pictures and fonts, with a page that plays it'),
  html: uiText('One HTML file that plays the animation offline'),
} as const;
export const GIF_DESCRIPTION = uiText('A GIF has no sound and plays in a loop.');
export const MOV_FORMAT_DESCRIPTION = uiText('Keeps the transparent background, to lay over footage in a video editor. QuickTime Player might not open the file.');
export const OPAQUE_EXPORT_DESCRIPTION = uiText('The transparent background comes out black. MOV keeps it.');
export const ZIP_DESCRIPTION =
  uiText('The animation\u2019s code, pictures, clips and fonts with their licences, a README, and index.html, a page that plays it offline.');
export const HTML_DESCRIPTION = uiText('One HTML file that plays the animation in any browser, offline, with its sound.');

export const RESOLUTION = uiText('Resolution');
export const FRAME_RATE = uiText('Frame rate');
export const fpsLabel = (rate: number): string => `${rate} fps`;
export const FRAME_RATE_TIPS = { full: uiText('The animation\u2019s own rate'), half: uiText('About half the export time'), quarter: uiText('About a quarter of the export time') } as const;
export const QUALITY = uiText('Quality');
export const QUALITY_LABELS = { high: uiText('High'), medium: uiText('Medium'), low: uiText('Low') } as const;
export const QUALITY_TIPS = { high: uiText('The sharpest picture'), medium: uiText('A smaller file'), low: uiText('The smallest file') } as const;
export const SUPERSAMPLE = uiText('Sharper text (renders at 2\u00d7, slower)');
export const SIZE = uiText('Size');
export const GIF_SIZES = { standard: uiText('Standard'), small: uiText('Small') } as const;

export const SHAPE = uiText('Shape');
export const RATIO = uiText('Ratio');
export const SHAPE_NAMES: Readonly<Record<FilmShapeId | 'custom', string>> = {
  wide: uiText('Wide'),
  vertical: uiText('Vertical'),
  square: uiText('Square'),
  portrait: uiText('Portrait'),
  custom: uiText('Custom'),
};
/** A shape as its menu shows it: its name (none for a size of no named shape) and its ratio. */
export interface ShapeWords {
  name: string | null;
  detail: string;
}
/** The name and the ratio, the ratio marked `<quiet>` to show in a quieter colour. */
export const shapeNamed = (name: string, ratio: string): string => uiText('{0} <quiet>{1}</quiet>', name, ratio);
export const shapeWords = ({ name, detail }: ShapeWords): string => (name === null ? detail : uiText('{0} {1}', name, detail));
export const shapeMenuLabel = (shape: string): string => uiText('{0}: {1}', SHAPE, shape);
export const ANOTHER_SHAPE = uiText('Make it in another shape');
export const makeShapeLabel = (id: FilmShapeId | null, ratio: string): string =>
  id === null ? uiText('Make {0} animation', ratio) : uiText('Make {0} animation', SHAPE_NAMES[id].toLowerCase());
export const shapeSecondAnimation = (agent: string): string =>
  uiText('{0} will make a second animation in this shape, which takes a few minutes. This one won\u2019t change.', agent);
export const RATIO_ACROSS = uiText('Width part of the ratio');
export const RATIO_DOWN = uiText('Height part of the ratio');
export const RATIO_HELP = uiText('Enter a ratio in whole numbers, from 1:3 to 3:1.');
export const SAME_SHAPE =uiText('That is this animation\u2019s own shape.');

export const ESTIMATING = uiText('Estimating\u2026');
export const upTo = (size: string): string => uiText('Up to {0}', size);
export const about = (size: string): string => uiText('about {0}', size);
export const atLeast = (size: string): string => uiText('at least {0}, maybe far more', size);
export const halfRateTip = (rate: number): string => uiText('{0} fps takes about half as long.', rate);
export const UNDER_A_MINUTE = uiText('under a minute');
export const aboutMinutes = (minutes: number): string => (minutes === 1 ? uiText('about 1 minute') : uiText('about {0} minutes', minutes));
export const ESTIMATE_FAILED = uiText('Couldn\u2019t render the sample frames, so the export may fail too.');
export const ESTIMATE_FILM_FAILED = uiText('The animation\u2019s code is failing on the frames sampled; an export will repeat or stop at those frames.');
export const ESTIMATE_SLOW = uiText('The sample frames took too long, so there\u2019s no estimate. Keep this page open and in front until the export is done.');
export const NO_VIDEO_HERE = uiText('This browser can\u2019t export video. Try Chrome on a computer, or export a GIF.');
export const NO_MP4_HERE = uiText('This browser can\u2019t export MP4 video. Try GIF or MOV.');
export const CHECKING_BROWSER = uiText('Checking this browser\u2026');

export const GIF_LARGE = uiText('This GIF will be large.');
export const gifOverLimit = (mb: number): string => uiText('This GIF would be over the {0} MB limit.', mb);
export const TRY_SMALL = uiText('Try Small, or export a video instead.');
export const TRY_SMALL_ONLY = uiText('Try Small.');
export const TRY_VIDEO = uiText('Try exporting a video instead.');
export const movPerSecond = (size: string, whole: boolean): string => (whole ? uiText('About {0} per second', size) : uiText('About {0} per second of movement', size));
export const MOV_SMALLER_720_OR_RATE = uiText('Try 720p, a lower frame rate, or a shorter animation.');
export const MOV_SMALLER_720 = uiText('Try 720p or a shorter animation.');
export const MOV_SMALLER_RATE = uiText('Try a lower frame rate or a shorter animation.');
export const MOV_SMALLER_SHORT = uiText('Try a shorter animation.');
export const overHostLimit = (mb: number): string => uiText('Over {0} MB: your browser saves it instead of the host.', mb);

export const scenesMissing = (count: number): string =>
  count === 1 ? uiText('1 scene is missing. Only its name will show.') : uiText('{0} scenes are missing. Only their names will show.', count);
export const ROUGH_CUT = uiText('This is a rough cut.');

export const STARTING = uiText('Starting\u2026');
export const PHASES: Readonly<Record<ExportPhase | 'files' | 'save', string>> = {
  probe: uiText('Measuring\u2026'),
  audio: uiText('Rendering sound\u2026'),
  frames: uiText('Rendering frames\u2026'),
  mux: uiText('Writing the file\u2026'),
  files: uiText('Gathering files\u2026'),
  save: uiText('Saving\u2026'),
};
export const FINISHING_FILE = uiText('Finishing the file\u2026');
export const renderingFrames = (percent: number): string => uiText('Rendering frames, {0}%', percent);
export const SAVE_WINDOW_FAILED = uiText('The save window couldn\u2019t open. Try again in a moment.');
export const DISK_WRITE_FAILED = uiText('The video couldn\u2019t be written to the file.');
export const SAVES_AS_MADE = uiText('Saves as it\u2019s made');
export const PICKED_FIRST = uiText('You choose where to save the video before it\u2019s made.');
export const flashesNear = (time: string): string => uiText('It flashes quickly near {0}, which can trigger seizures.', time);
export const FLASH_FIX = uiText('To fix it, make that part of the animation longer, then export again.');
export const framesProgress = (done: number, total: number, percent: number, fps: string | null = null): string =>
  uiText('{0} / {1} frames \u00b7 {2}%{3}', done, total, percent, fps === null ? '' : ` \u00b7 ${fps} fps`);
export const percent = (value: number): string => `${value}%`;
export const KEEP_OPEN = uiText('Keep this page open and in front until the export is done.');
export const RESTARTED_ANOTHER_WAY = uiText('Export restarted to try another way of making the video.');

export const exported = (name: string): string => uiText('Exported {0}', name);
export const exportedTo = (path: string): string => uiText('Exported to {0}', path);
export const notSavedYet = (kind: 'video' | 'gif' | 'mov' | 'zip' | 'html'): string =>
  kind === 'gif' ? uiText('The GIF is made, but it isn\u2019t saved yet.') : kind === 'video' || kind === 'mov' ? uiText('The video is made, but it isn\u2019t saved yet.') : uiText('The file is made, but it isn\u2019t saved yet.');
export const SAVE_DIDNT_GO_THROUGH = uiText('The save didn\u2019t go through, so it is kept here until you close this.');
export const saveAgainHelp = (kind: 'video' | 'gif' | 'mov' | 'zip' | 'html'): string =>
  uiText('Press {0} to try again, or Download to save it with your browser. If the save keeps failing, reload the page and export again.', saveAgainLabel(kind));
export const saveAgainLabel = (kind: 'video' | 'gif' | 'mov' | 'zip' | 'html'): string =>
  kind === 'gif' ? uiText('Save GIF') : kind === 'video' || kind === 'mov' ? uiText('Save video') : uiText('Save file');
export const discardLabel = (kind: 'video' | 'gif' | 'mov' | 'zip' | 'html'): string =>
  kind === 'gif' ? uiText('Discard GIF') : kind === 'video' || kind === 'mov' ? uiText('Discard video') : uiText('Discard file');
export const DOWNLOAD = uiText('Download');
export const SAVING = uiText('Saving\u2026');
export const savedTo = (path: string): string => uiText('Saved to {0}', path);
export const SAVED_BY_BROWSER = uiText('Your browser saves it to its downloads.');
export const heldFrames = (count: number, total: number, where: string, kind: 'video' | 'gif', clearAtStart = false): string =>
  uiText('{0} of {1} frames ({2}) hit an error in the animation\u2019s code, so the {3} repeats the previous frame there{4}.',
    count, total, where, kind === 'gif' ? 'GIF' : uiText('video'), clearAtStart ? ` (${uiText('transparent at the very start')})` : '');
export const heldAt = (time: string): string => uiText('at {0}', time);
export const heldBetween = (from: string, to: string): string => uiText('between {0} and {1}', from, to);
export const askToFix = (agent: string): string => uiText('Ask {0} to fix', agent);
export const askToFixThen = (agent: string): string => uiText('Ask {0} to fix it, then make the video again.', agent);
export const EXPORT_INCOMPLETE = uiText('The export didn\u2019t finish.');
export const frameFailedAt = (time: string): string => uiText('A frame at {0} could not be rendered.', time);
export const askForFix = (agent: string): string => uiText('Ask {0} for a fix, or try again.', agent);
export const notSaved = (kind: 'video' | 'gif' | 'mov' | 'zip' | 'html'): string =>
  kind === 'gif' ? uiText('The GIF wasn\u2019t saved.') : kind === 'video' || kind === 'mov' ? uiText('The video wasn\u2019t saved.') : uiText('The file wasn\u2019t saved.');
export const REDUCE_HELP = uiText('Try a lower quality, frame rate or resolution.');
export const DOWNLOAD_INSTEAD = uiText('Download instead');
export const fontsLeftOut = (families: readonly string[]): string =>
  uiText('Left out for their licences: {0}. The README says why.', families.join(', '));
export const NOT_READY = uiText('The animation didn\u2019t finish loading in time. Try again.');
export const filesLeftOut = (files: readonly string[]): string => uiText('Left out, too large to carry: {0}.', files.join(', '));
export const EXPORT_FAILED = uiText('The export failed.');

/** Said, in a toast that stays, when a file was made without the sound of an added video. */
export const FOOTAGE_SOUND_LOST = uiText('The sound of an added video couldn\u2019t be loaded, so the file won\u2019t include it.');
