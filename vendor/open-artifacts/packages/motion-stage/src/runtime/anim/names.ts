/** Where the player script leaves the player for the stage to take; the stage removes it once taken. */
export const ANIMATION_PLAYER_GLOBAL = '__stageAnimationPlayer';

/** The film's code uses an animation file: its page then sends the player along with the film. */
export const ANIM_FILE_USE = /\banimFile\b/;

export const namesAnimFile = (texts: readonly string[]): boolean => texts.some((text) => ANIM_FILE_USE.test(text));
