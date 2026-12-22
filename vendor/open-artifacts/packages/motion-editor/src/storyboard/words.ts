import { uiText } from '../i18n/labels.ts';
export const STORYBOARD = uiText('Storyboard');
export const STORYBOARD_UNAVAILABLE = uiText('Storyboard isn\u2019t available right now');
export const STORYBOARD_KEYS =
  uiText('Use the arrow keys to choose a scene. To go back to the animation there, press Enter or Escape, or select the scene again.');
export const NOT_READY_YET = uiText('Not ready yet');
/** What a screen reader hears for a scene: its number, name and length. */
export const sceneOption = (number: number, name: string, length: string): string => `${number} ${name} ${length}`;
/** A scene's name when it has none of its own. */
export const sceneNumbered = (number: number): string => uiText('Scene {0}', number);
