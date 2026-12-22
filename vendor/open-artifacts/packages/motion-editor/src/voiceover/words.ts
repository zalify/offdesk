import { uiText } from '../i18n/labels.ts';
export const VOICEOVER = uiText('Voiceover');
export const RECORD_CHANGES = uiText('Record changes');
export const recordCount = (count: number): string => (count === 1 ? uiText('Record 1 change') : uiText('Record {0} changes', count));
export const moreWithNextPress = (count: number): string =>
  count === 1 ? uiText('1 more change goes with the next press.') : uiText('{0} more changes go with the next press.', count);
export const recordTip = (agent: string): string => uiText('Sends your changes to {0} in the chat. The voiceover and captions won\u2019t change until {1} has made them.', agent, agent);
export const waitForAgent = (agent: string): string => uiText('{0} is working. Record your changes when it\u2019s done.', agent);
export const READ_ONLY = uiText('Only people who can edit this video can change its voiceover.');
export const LINE_GOING = uiText('This line will be taken out');
export const RESET = uiText('Reset');
export const lineLabel = (number: number): string => uiText('Line {0}', number);
export const goToLine = (number: number, time: string): string => uiText('Go to line {0} at {1}', number, time);
export const resetLine = (number: number): string => uiText('Reset Line {0}', number);
export const laneLineLabel = (number: number, time: string, words: string): string => uiText('Line {0} at {1}: {2}', number, time, words);
export const VOICEOVER_LANE = uiText('Voiceover lines');
export const MOVE_UNDO_LABEL = uiText('Voiceover');
export const MOVE_NOT_WRITTEN = uiText('The voiceover line could not be moved.');
export const MOVE_UNDONE = uiText('Line move undone');
export const MOVE_REDONE = uiText('Line move redone');
export const MOVE_STALE = uiText('This line was edited after that move, so nothing changed. You can move it again from its Start field.');
export const moveUndoOff = (agent: string): string => uiText('Undo is off while {0} is working.', agent);
export const moveRedoOff = (agent: string): string => uiText('Redo is off while {0} is working.', agent);

/** How far a line moved, as said: "0.4 s earlier", "1.25 s later". */
export function shiftText(shift: number): string {
  const shown = Number(Math.abs(shift).toFixed(2)).toLocaleString();
  return shift < 0 ? uiText('{0} s earlier', shown) : uiText('{0} s later', shown);
}
export const WHAT_THE_VOICEOVER_SAYS = uiText('What the voiceover says');
export const START = uiText('Start');
export const SECONDS_UNIT = 's';
export const startOfLine = (number: number): string => uiText('Start of line {0}, in seconds', number);
export const MOVE_TO_PLAYHEAD = uiText('Move to playhead');
export const moveLineToPlayhead = (number: number): string => uiText('Move to playhead, line {0}', number);
export const lineStartsAt = (number: number, seconds: number): string => uiText('Line {0} starts at {1} s', number, Number(seconds.toFixed(2)).toLocaleString());
export const RECORD_THIS_LINE = uiText('Record this line');
export const recordingLine = (number: number): string => uiText('Recording line {0}…', number);
export const lineRecorded = (number: number): string => uiText('Line {0} recorded again', number);
export const lineNotRecorded = (number: number): string => uiText('Line {0} could not be recorded', number);
export const RECORDING_UNDONE = uiText('Recording undone');
export const RECORDING_REDONE = uiText('Recording redone');
