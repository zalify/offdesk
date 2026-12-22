/** Use local calendar dates for the thread and elapsed time for the compact list. */
function label(iso: string, clock: Date, lang: string | undefined, compact: boolean): string {
  const stamp = Date.parse(iso);
  if (!Number.isFinite(stamp)) return '';
  const translated = lang && !/^en\b/i.test(lang);
  const relative = (unit: Intl.RelativeTimeFormatUnit, n: number, fallback: string) => translated
    ? new Intl.RelativeTimeFormat(lang, { style: 'short', numeric: 'auto' }).format(-n, unit)
    : fallback;
  const seconds = (clock.valueOf() - stamp) / 1000;
  if (seconds < 60) return relative('second', 0, 'now');
  if (compact) {
    for (const [unit, size, limit] of [['minute', 60, 60], ['hour', 3600, 24], ['day', 86400, 7]] as const) {
      const count = Math.floor(seconds / size);
      if (count < limit) return relative(unit, count, count + unit[0]!);
    }
  }

  const at = new Date(stamp);
  const language = lang || 'en-US';
  const date = () => new Intl.DateTimeFormat(language, {
    day: 'numeric', month: 'short', year: clock.getFullYear() === at.getFullYear() ? undefined : 'numeric',
  }).format(at);
  if (compact) return date();

  const time = new Intl.DateTimeFormat(language, { hour: 'numeric', minute: '2-digit' }).format(at);
  const day = at.toDateString();
  if (day === clock.toDateString()) return time;
  const previous = new Date(clock);
  previous.setDate(clock.getDate() - 1);
  const prefix = day === previous.toDateString() ? relative('day', 1, 'Yesterday') : date();
  return `${prefix}, ${time}`;
}

export function commentTime(iso: string, now = new Date(), lang?: string): string {
  return label(iso, now, lang, false);
}

export function commentAgo(iso: string, now = new Date(), lang?: string): string {
  return label(iso, now, lang, true);
}
