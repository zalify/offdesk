/**
 * The band of `S.scene`: the instruments its tracks name. Each name is one instrument with a sound of its own; a track
 * looks a name up among its own sort first (an air track among the beds only), then among the others. A pitched track
 * that names nothing it knows plays its usual instrument; a drum, effect or air track that does stays quiet. `stop` and
 * `filter` are moves on a track, not sounds. Shared by what plays the score and by what counts it (stills), so both agree
 * on which notes sound.
 */

import { BAND_MOVES, type BandTrack } from './score.ts';

/** Instruments with a pitch: struck, plucked, keyboards, basses, strings, winds and brass, synthesizers, a voice. */
export const BAND_PITCHED = [
  'piano',
  'rhodes',
  'organ',
  'harpsi',
  'accordion',
  'celesta',
  'box',
  'vibes',
  'glock',
  'marimba',
  'pan',
  'bell',
  'chime',
  'glass',
  'timpani',
  'guitar',
  'uke',
  'harp',
  'koto',
  'pizz',
  'upright',
  'strings',
  'pad',
  'flute',
  'clarinet',
  'bassoon',
  'horn',
  'brass',
  'tuba',
  'kazoo',
  'wow',
  'saw',
  'sub',
  'supersaw',
  'pluck',
  'synbass',
  'chip',
  'fm',
  'ebass',
  'eguitar',
  'mute',
  'felt',
  'ooh',
] as const;
export type BandPitchedName = (typeof BAND_PITCHED)[number];

/** The drum kit and hand percussion. */
export const BAND_DRUMS = [
  'kick',
  'punch',
  'big',
  'tom',
  'snare',
  'smack',
  'brush',
  'rim',
  'clap',
  'snap',
  'hat',
  'pedal',
  'open',
  'ride',
  'crash',
  'shaker',
  'tamb',
  'sleigh',
  'tri',
  'tick',
  'tock',
  'chuff',
] as const;
export type BandDrumName = (typeof BAND_DRUMS)[number];

/** Short sounds for interactions, tuned as a set for the current score. */
export const INTERFACE_SOUNDS = ['typing', 'toggle', 'swipe', 'page', 'notify', 'success', 'error'] as const;
const interfaceSounds = new Set<string>(INTERFACE_SOUNDS);
export const isInterfaceSound = (name: string): boolean => interfaceSounds.has(name.trim().toLowerCase());

/** Effects: transitions, foley, nature, cartoon sounds. */
export const BAND_EFFECTS = [
  'portal',
  'swell',
  'riser',
  'fall',
  'reverse',
  'whoosh',
  'impact',
  'boom',
  'thump',
  'thunder',
  'rain',
  'surf',
  'wind',
  'drain',
  'bell',
  'chime',
  'glass',
  'ping',
  'shimmer',
  'drop',
  'bubble',
  'slurp',
  'squeak',
  'boing',
  'twang',
  'metal',
  'china',
  'coins',
  'click',
  'step',
  'creak',
  'cloth',
  'puff',
  'snore',
  'roll',
  'bird',
  'gull',
  'buzz',
  'whistle',
  'foghorn',
  ...INTERFACE_SOUNDS,
] as const;
export type BandEffectName = (typeof BAND_EFFECTS)[number];

/** Beds of sound the air track lays under a stretch: weather, places, creatures, a hum. */
export const BAND_AIR = ['rain', 'wind', 'sea', 'stream', 'room', 'city', 'crowd', 'birds', 'cicadas', 'night', 'fire', 'hum'] as const;
export type BandAirName = (typeof BAND_AIR)[number];

/** Other names for instruments, read before the lists. */
export const BAND_ALIASES: Readonly<Record<string, string>> = {
  ep: 'rhodes',
  bass: 'upright',
  keys: 'piano',
  sidestick: 'rim',
  openhat: 'open',
  woodblock: 'tock',
  pop: 'bubble',
  ding: 'ping',
  thud: 'thump',
  sparkle: 'shimmer',
  revswell: 'swell',
};

export type BandPitchedTrack = 'lead' | 'keys' | 'pad' | 'bass';

/** What a pitched track plays when its note names no instrument it knows. */
export const BAND_USUAL: Readonly<Record<BandPitchedTrack, BandPitchedName>> = { lead: 'piano', keys: 'rhodes', pad: 'strings', bass: 'upright' };

/** One instrument of the band, by its sort. */
export type BandInstrument =
  | { readonly sort: 'pitched'; readonly name: BandPitchedName }
  | { readonly sort: 'drum'; readonly name: BandDrumName }
  | { readonly sort: 'effect'; readonly name: BandEffectName }
  | { readonly sort: 'air'; readonly name: BandAirName };
export type BandSort = BandInstrument['sort'];

/** A move on a track: `stop` halts it like a tape, `filter` sweeps its tone. */
export type BandMove = (typeof BAND_MOVES)[number];

const nameOf = (instrument: string): string => String(instrument).trim().toLowerCase();

/** The move a note names, or null when it names an instrument. */
export function bandMove(instrument: string): BandMove | null {
  const name = nameOf(instrument);
  return BAND_MOVES.find((move) => move === name) ?? null;
}

/** Whether a band note is a move: it changes its track and makes no sound itself. */
export function isQuietBandNote(_track: BandTrack, instrument: string): boolean {
  return bandMove(instrument) !== null;
}

export const isBandPitchedTrack = (track: BandTrack): track is BandPitchedTrack => track === 'lead' || track === 'keys' || track === 'pad' || track === 'bass';

function find(sort: BandSort, name: string): BandInstrument | null {
  switch (sort) {
    case 'pitched': {
      const found = BAND_PITCHED.find((each) => each === name);
      return found === undefined ? null : { sort, name: found };
    }
    case 'drum': {
      const found = BAND_DRUMS.find((each) => each === name);
      return found === undefined ? null : { sort, name: found };
    }
    case 'effect': {
      const found = BAND_EFFECTS.find((each) => each === name);
      return found === undefined ? null : { sort, name: found };
    }
    case 'air': {
      const found = BAND_AIR.find((each) => each === name);
      return found === undefined ? null : { sort, name: found };
    }
    default: {
      const never: never = sort;
      return never;
    }
  }
}

/** The sorts a track looks a name up in, in order. */
const LOOKUP: Readonly<Record<BandTrack, readonly BandSort[]>> = {
  lead: ['pitched', 'effect', 'drum'],
  keys: ['pitched', 'effect', 'drum'],
  pad: ['pitched', 'effect', 'drum'],
  bass: ['pitched', 'effect', 'drum'],
  drums: ['drum', 'effect', 'pitched'],
  fx: ['effect', 'drum', 'pitched'],
  air: ['air'],
};

/**
 * The instrument a band note plays, or null when it plays none: a move, or a name a drum, effect or air track does not
 * know. A pitched track plays its usual instrument for a name it does not know.
 */
export function bandInstrument(track: BandTrack, instrument: string): BandInstrument | null {
  if (bandMove(instrument) !== null) return null;
  const written = nameOf(instrument);
  const name = Object.hasOwn(BAND_ALIASES, written) ? BAND_ALIASES[written]! : written;
  for (const sort of LOOKUP[track]) {
    const found = find(sort, name);
    if (found !== null) return found;
  }
  return isBandPitchedTrack(track) ? { sort: 'pitched', name: BAND_USUAL[track] } : null;
}

/** Whether a track knows the name it was given, so it plays that instrument and not its usual one or nothing. */
export function isKnownBandName(track: BandTrack, instrument: string): boolean {
  if (bandMove(instrument) !== null) return true;
  const written = nameOf(instrument);
  const name = Object.hasOwn(BAND_ALIASES, written) ? BAND_ALIASES[written]! : written;
  return LOOKUP[track].some((sort) => find(sort, name) !== null);
}
