/** Where the motifs' script leaves its maker for the stage to take; the stage removes it once taken. */
export const MOTIFS_GLOBAL = '__stageMotifs';

/** The motifs a film can call, also when their script is missing (each then says so). */
export const MOTIF_NAMES = ['section', 'draw', 'join', 'logo', 'movingGround', 'burst', 'calendarStrip', 'paperShutter', 'blockTransition'] as const;

/** The film's code draws with `kit.motifs`: its page then sends the motifs' script along with the film. */
const MOTIFS_USE = /\bmotifs\b/;

export const namesMotifs = (texts: readonly string[]): boolean => texts.some((text) => MOTIFS_USE.test(text));
