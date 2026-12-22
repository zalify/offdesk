import { belt } from './belt.ts';
import { free } from './free.ts';
import { hold } from './hold.ts';
import { many } from './many.ts';
import { photos } from './photos.ts';
import { place } from './place.ts';
import { pull } from './pull.ts';
import type { SectionName } from './reel.ts';
import type { Ctx } from './shell.ts';
import { slam } from './slam.ts';
import { taps } from './taps.ts';

/** Each section's own part, given the shell's context. */
export const SECTIONS: Record<SectionName, (ctx: Ctx) => void> = { place, slam, many, pull, taps, hold, photos, free, belt };
