import { uiText } from '../i18n/labels.ts';
export const NO_ANIMATION = uiText('No animation yet');
export const PLAYS_HERE_YOURS = uiText('Your animation plays here when it\u2019s ready.');
export const PLAYS_HERE = uiText('It plays here when it\u2019s ready.');
export const NOTHING_TO_PLAY = uiText('Nothing to play yet. Your animation will show up here.');
export const LOADING = uiText('Loading the animation\u2026');
export const STOPPED_WITH_ERROR = uiText('The animation stopped with an error');
export const IN_LOADING = uiText('It happened while loading the code.');
export const IN_RENDERING = uiText('It happened while rendering a frame.');
export const failedAt = (time: string): string => uiText('The animation\u2019s code failed at {0}:', time);
export const askToFix = (agent: string): string => uiText('Ask {0} to fix it', agent);
export const STOPPED_ASK = (agent: string): string => uiText('The animation has stopped with an error. Ask {0} to fix it.', agent);
export const COMING_UP = uiText('Coming up');
export const NOT_MADE_YET = uiText('Not made yet');
export const gettingStarted = (agent: string): string => uiText('{0} is getting started', agent);
export const makingYourAnimation = (agent: string): string => uiText('{0} is making your animation', agent);
export const makingIt = (agent: string): string => uiText('{0} is making your animation', agent);
export const seemsStopped = (agent: string): string => uiText('{0} seems to have stopped', agent);
export const LIVE_SYNC_UNAVAILABLE = uiText('Live sync is unavailable here. Reload to retry.');
export const RELOAD = uiText('Reload');
export const WAITING_FOR_YOU = uiText('Waiting for you');
export const waitsForYou = (agent: string): string => uiText('{0} is waiting for you.', agent);
export const ROUGH_CUT = uiText('Rough cut');
export const SCENES = uiText('Scenes');
export const NOT_FINISHED = uiText('Not finished yet');
export const FINISHING_UP = uiText('Finishing up');
export const CONTINUE = 'Continue';
export const FINALIZE = 'Finalize';
export const scenesMade = (done: number, total: number): string => uiText('{0} of {1} scenes', done, total);
export const scenesFinalized = (done: number, total: number): string => uiText('{0} of {1} finalized', done, total);
export const scenesMissing = (count: number): string => (count === 1 ? uiText('1 scene missing') : uiText('{0} scenes missing', count));
export const PLAY_AGAIN = uiText('Play again');
export const ANOTHER_SHAPE = uiText('Make it in another shape');
export const shapeLabel = (ratio: string, name: string): string => `${name} (${ratio})`;
/** A film's shape while it is made: its name, when it has one, and its ratio (`Wide 16:9`). */
export const filmShape = (name: string | null, ratio: string): string => (name === null ? ratio : `${name} ${ratio}`);
export const SHAPE_NAMES: Readonly<Record<'wide' | 'vertical' | 'square' | 'portrait', string>> = {
  wide: uiText('Wide'),
  vertical: uiText('Vertical'),
  square: uiText('Square'),
  portrait: uiText('Portrait'),
};
export const ANIMATION_READY = uiText('The animation is ready');
export const ANIMATION_UPDATED = uiText('Animation updated');
export const DISMISS = uiText('Dismiss');
