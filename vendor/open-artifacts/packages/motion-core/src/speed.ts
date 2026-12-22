import { MAX_FILM_SECONDS } from './limits.ts';

/** The speeds a viewer can pick under More, Playback speed. */
export const PLAYBACK_SPEEDS: readonly number[] = [0.5, 0.75, 1, 1.25, 1.5, 1.75, 2];
export const SLOWEST_FILM_SPEED = 0.5;
export const FASTEST_FILM_SPEED = 2;

/**
 * The speed a film plays at: its `speed` when that is a number from 0.5 to 2, raised where needed so that the film,
 * played at it, stays within the longest a film may be; 1 for anything else.
 */
export function readFilmSpeed(given: unknown, duration: number): number {
  if (typeof given !== 'number' || !(given >= SLOWEST_FILM_SPEED && given <= FASTEST_FILM_SPEED)) return 1;
  const least = Number.isFinite(duration) && duration > 0 ? Math.ceil((duration / MAX_FILM_SECONDS) * 100) / 100 : 0;
  return Math.max(given, least);
}

/** A speed as the play bar shows it: `1.5×`. */
export const speedText = (speed: number): string => `${new Intl.NumberFormat(undefined, { maximumFractionDigits: 2 }).format(speed)}×`;

/** A speed as a choice names it: `Normal` for 1. */
export const speedLabel = (speed: number): string => (speed === 1 ? 'Normal' : speedText(speed));

/** The choices offered: the usual speeds and the film's own, slowest first. */
export const speedChoices = (own: number): number[] => [...new Set([...PLAYBACK_SPEEDS, own])].sort((a, b) => a - b);

/**
 * How a viewer's pick is kept for the tab: the speed, and the film's own speed after a slash when it is not 1, so a
 * pick made while the film had another speed of its own no longer applies.
 */
export const speedKey = (speed: number, own: number): string => (own === 1 ? String(speed) : `${speed}/${own}`);

/** The speed to play at: the kept pick when it still applies, else the film's own. */
export const keptSpeed = (kept: string | null, own: number): number => PLAYBACK_SPEEDS.find((speed) => speedKey(speed, own) === kept) ?? own;
