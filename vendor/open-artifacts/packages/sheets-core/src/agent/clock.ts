/**
 * The clock as the engine is told it, for TODAY() and NOW(). The server tells a page the time once, when the page's
 * stream opens, and again when the workbook's time zone changes; the page carries that reading on by itself
 * (`clockReadingLater`), so an idle page needs no word from the server.
 */

/** A clock reading for the engine (TODAY() and NOW()), in the workbook's time zone. */
export interface ClockReading {
  unixMilliseconds: number;
  utcOffsetInMinutes: number;
  timeZone: string | null;
}

/** A time zone's offset from UTC at a moment (null: this computer's own zone); null for a zone it does not know. */
function utcOffsetIn(timeZone: string | null, at: Date): number | null {
  if (timeZone === null) return -at.getTimezoneOffset();
  try {
    // "GMT-06:00", "GMT+05:45", or "GMT" for UTC.
    const name = new Intl.DateTimeFormat('en-US', { timeZone, timeZoneName: 'longOffset' }).formatToParts(at).find((p) => p.type === 'timeZoneName')?.value ?? '';
    const m = /^GMT(?:([+-])(\d{1,2}):?(\d{2})?)?$/.exec(name);
    if (!m) return null;
    return m[1] ? (m[1] === '-' ? -1 : 1) * (Number(m[2]) * 60 + Number(m[3] ?? 0)) : 0;
  } catch {
    return null;
  }
}

/**
 * Now, in the workbook's time zone: the engine works out TODAY() and NOW() only from a reading that names the
 * workbook's own zone (null for a workbook with none, the offset then being this computer's); a reading in another zone
 * leaves them #N/A. An unknown zone takes this computer's offset.
 */
export function clockReading(timeZone: string | null, now = new Date()): ClockReading {
  return { unixMilliseconds: now.getTime(), utcOffsetInMinutes: utcOffsetIn(timeZone, now) ?? -now.getTimezoneOffset(), timeZone };
}

/**
 * A reading told `elapsedMs` ago, as it stands now. Its offset follows the zone into and out of daylight saving time
 * when this computer reads the zone as whoever told the time did; otherwise it stays as told.
 */
export function clockReadingLater(told: ClockReading, elapsedMs: number): ClockReading {
  const unixMilliseconds = told.unixMilliseconds + Math.max(0, Math.round(elapsedMs));
  const readsTheSame = utcOffsetIn(told.timeZone, new Date(told.unixMilliseconds)) === told.utcOffsetInMinutes;
  const offset = readsTheSame ? utcOffsetIn(told.timeZone, new Date(unixMilliseconds)) : null;
  return { ...told, unixMilliseconds, utcOffsetInMinutes: offset ?? told.utcOffsetInMinutes };
}
