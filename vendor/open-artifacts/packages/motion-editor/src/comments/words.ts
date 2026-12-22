import { uiText } from '../i18n/labels.ts';
export const WHOLE_ANIMATION = uiText('The whole animation');
export const YOU = uiText('You');
export const COMMENTS_HINT = uiText('Click the picture to comment on that moment. R marks a stretch, Enter comments on it.');
export const RANGE_TOO_SHORT = uiText('That stretch is too short to comment on, so the comment is on this moment.');
export const rangeFrom = (time: string): string => uiText('Stretch from {0}: Enter to comment on it', time);
export const LEAVE_COMMENT_MODE = uiText('Leave comment mode');
export const MARK_STRETCH = uiText('Mark the start of a stretch to comment on');
export const COMMENT_HERE = uiText('Comment on this moment (or the marked stretch)');
export const TOGGLE_COMMENT_MODE = uiText('Comment mode');
export const COMMENTS_ON_TIMELINE = uiText('Comments');
export const commentNumberAt = (number: number, time: string, scene: string, resolved: boolean, drawn = false): string =>
  uiText('Comment {0} at {1}{2}{3}{4}', number, time, scene.trim() === '' ? '' : `, ${scene}`,
    drawn ? uiText(', with a drawing') : '', resolved ? uiText(', resolved') : '');
export const commentOnStretch = (number: number, start: string, end: string, resolved: boolean): string =>
  uiText('Comment {0} on {1}\u2013{2}{3}', number, start, end, resolved ? uiText(', resolved') : '');
export const plusCount = (count: number): string => `+${count}`;
export const moreCommentsNear = (count: number, time: string): string => (count === 1 ? uiText('+1 comment near {0}', time) : uiText('+{0} comments near {1}', count, time));
export const firstCommentsNear = (time: string): string => uiText('Back to the first comments near {0}', time);
export const commentPictureAt = (time: string): string => uiText('Comment on the picture at {0}', time);
export const COMMENT_PICTURE_NOW = uiText('Comment on the picture at the current moment');
export const commentPictureFrom = (start: string, end: string): string => uiText('Comment on the picture from {0} to {1}', start, end);
export const MARKED_HELP = uiText('Return comments on this stretch of time; Left and Right arrow move its end; Escape or R goes back to one moment');
export const MARKED_HELP_NO_ESCAPE = uiText('Return comments on this stretch of time; Left and Right arrow move its end; R goes back to one moment');
export const RETURN_OR_SPACE = uiText('Return or Space comments here');
export const ARROWS_CHANGE_MOMENT = uiText('Left and Right arrow change the moment');
export const R_MARKS_STRETCH = uiText('R marks the start of a stretch of time');
export const MARKS_HOLD_FRAME = uiText('Your marks are on this frame. Write the comment or clear the marks to move the film.');
export const CLEAR_MARKS = uiText('Clear marks');
export const P_PICKS_SPOT_OR_AREA = uiText('P picks a spot or an area of the picture');
export const SPOT_HELP = uiText('Return comments here; arrow keys move it; Shift with the arrow keys draws an area; Escape or P goes back to the whole picture');
export const SPOT_HELP_NO_ESCAPE = uiText('Return comments here; arrow keys move it; Shift with the arrow keys draws an area; P goes back to the whole picture');
export const BACK_TO_WHOLE_PICTURE = uiText('Back to the whole picture');
export const commentOnAreaAt = (time: string): string => uiText('Comment on an area of the picture at {0}', time);
export const commentOnSpotAt = (time: string): string => uiText('Comment on a spot of the picture at {0}', time);
export const describeArea = (wide: number, tall: number, across: number, down: number): string =>
  uiText('Area {0}% wide and {1}% tall, from {2}% across and {3}% down', wide, tall, across, down);
export const describeSpotAt = (across: number, down: number): string => uiText('Spot {0}% across and {1}% down', across, down);
/** The keyboard chip on the picture. */
export const CHIP_ON_AREA = uiText('Return to comment on this area');
export const CHIP_ON_SPOT = uiText('Return to comment on this spot');
export const CHIP_ARROWS = uiText('Arrows move it');
export const CHIP_SHIFT = uiText('Shift draws an area');
export const CHIP_P_AGAIN = uiText('P again for the whole picture');
export const CHIP_ESC_WHOLE = uiText('Esc goes back to the whole picture');
export const CHIP_ON_MOMENT = uiText('Return to comment on this moment');
export const chipAt = (time: string): string => uiText('Return to comment at {0}', time);
export const chipOnStretch = (stretch: string): string => uiText('Return to comment on {0}', stretch);
export const CHIP_MOVE_END = uiText('\u2190 \u2192 move the end');
export const CHIP_GIVE_LENGTH = uiText('\u2190 \u2192 give the stretch a length');
export const CHIP_R_AGAIN = uiText('R again for one moment');
export const CHIP_ESC_MOMENT = uiText('Esc goes back to one moment');
export const CHIP_R_MARKS = uiText('R marks a stretch');
export const CHIP_P_PICKS = uiText('P picks a spot');
export const commentOn = (what: string): string => uiText('Comment on {0}', what);
