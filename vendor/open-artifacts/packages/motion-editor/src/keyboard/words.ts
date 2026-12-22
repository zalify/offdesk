import { uiText } from '../i18n/labels.ts';
export const PLAY_PAUSE = uiText('Play or pause');
export const PAUSE = uiText('Pause');
export const PLAY_FASTER = uiText('Play, then faster');
export const FULL_SCREEN = uiText('Full screen');
export const MUTE = uiText('Mute or unmute');
export const backSeconds = (seconds: number): string => uiText('Back {0} s', seconds);
export const forwardSeconds = (seconds: number): string => uiText('Forward {0} s', seconds);
export const FRAME_BACK = uiText('Back one frame');
export const FRAME_FORWARD = uiText('Forward one frame');
export const TO_START = uiText('Back to the start');
export const TO_END = uiText('To the end');
export const NEXT_CHAPTER = uiText('Next chapter');
export const PREVIOUS_CHAPTER = uiText('Previous chapter');
export const TOGGLE_PANEL = uiText('Show or hide the panel');
export const SINGLE_KEY_SHORTCUTS = uiText('Single-key shortcuts');
/** What the single keys do, for the More menu's row: with the editing tools, T adds text; otherwise J, K and L play. */
export function letterKeysDescription(comments: boolean, text = false, shuttles = false): string {
  if (text) return uiText('F for full screen, T for text, and more');
  if (shuttles) return comments ? uiText('F for full screen, C for comments, J, K, and L to play') : uiText('F for full screen, J, K, and L to play');
  return comments ? uiText('F for full screen, C for comments') : uiText('F for full screen');
}
