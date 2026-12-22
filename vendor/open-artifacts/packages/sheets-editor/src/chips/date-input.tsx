import { DateInput, type DateInputProps } from '../kit/date-input.tsx';
import { UiRoot } from '../kit/theme.tsx';
import { pixelsFromFrame } from '../charts/frame-messages.ts';
import * as React from 'react';
import { useFunctionWords } from '../shell/bottom-insets.ts';
import { Skeleton } from '../kit/skeleton.tsx';
import { MESSAGE_LOCALE, localeForSheetFormatting } from '../i18n/messages.ts';
/** The locale of the host, and how it writes 15 March 2026 in numbers. */
export interface DateInputLocale {
  locale: string;
  march15: string;
}
export function dateOrderOf(formatted: string): string | null {
  let numbers = [...formatted.matchAll(/\d+/g)].map(([digits]) => Number(digits));
  let partOfNumber = new Map([
    [15, 'day'],
    [3, 'month'],
    [2026, 'year'],
  ]);
  let parts = numbers.map((number) => partOfNumber.get(number));
  return new Set(parts).size === 3 && !parts.includes(undefined) ? parts.join(' ') : null;
}
export function regionOfLocale(locale: string): string | undefined {
  try {
    return new Intl.Locale(locale).region;
  } catch {
    return;
  }
}
export function dateInputLocaleFor({ locale, march15 }: DateInputLocale, formatMarch15: (locale: string) => string = march15In): string {
  let dateOrder = dateOrderOf(march15);
  if (dateOrder === null) return MESSAGE_LOCALE;
  let region = regionOfLocale(locale);
  let inRegion = (language: string): string[] => (region === undefined ? [] : [new Intl.Locale(language, { region }).toString()]);
  let candidate = localeForSheetFormatting('DateTimeFormat');
  return (
    [...inRegion(candidate), candidate, ...inRegion(MESSAGE_LOCALE), MESSAGE_LOCALE, 'en-GB', 'en-SE', 'en-CA', 'en-ZA'].find(
      (value) => dateOrderOf(formatMarch15(value)) === dateOrder,
    ) ?? MESSAGE_LOCALE
  );
}
export function SheetDateInput(props: DateInputProps) {
  let localeOfHost = React.use(DateInputLocaleContext),
    locale = React.useMemo(() => dateInputLocaleFor(localeOfHost), [localeOfHost]),
    functionWords = useFunctionWords();
  if (functionWords === null) return <Skeleton className={`h-control ${props.className ?? ''}`} />;
  return <UiRoot locale={locale} className="contents"><functionWords.DateInput {...props} /></UiRoot>;
}
export async function readDateInputShown(drawing: Element | null): Promise<Blob | null> {
  let frame = Array.from(drawing?.querySelectorAll('[data-is-on-show="true"]') ?? []).find(
      (element) => element.closest('.invisible') === null,
    ),
    port = frame === void 0 ? null : (DATE_INPUT_READERS.get(frame)?.() ?? null);
  if (frame === void 0 || port === null) return null;
  let { port1: ownPort, port2: portGiven } = new MessageChannel(),
    answer = new Promise<unknown>((resolve) => {
      (ownPort.addEventListener('message', ({ data }) => resolve(data), {
        once: !0,
      }),
        setTimeout(resolve, DATE_INPUT_READ_WAIT_MS, null));
    });
  (ownPort.start(),
    port.postMessage(
      {
        kind: 'pictureAsked',
      },
      [portGiven],
    ));
  let picture = pixelsFromFrame(await answer);
  if ((ownPort.close(), picture === null)) return null;
  let { width, height, pixels } = picture,
    canvas = Object.assign(frame.ownerDocument.createElement('canvas'), {
      width,
      height,
    });
  return (
    canvas.getContext('2d')?.putImageData(new ImageData(new Uint8ClampedArray(pixels), width, height), 0, 0),
    new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, 'image/png'))
  );
}
export const DateInputLocaleContext = React.createContext<DateInputLocale>({
  locale: MESSAGE_LOCALE,
  march15: '3/15/2026',
});
export const march15In = (locale: string): string =>
  new Intl.DateTimeFormat(locale, {
    year: 'numeric',
    month: 'numeric',
    day: 'numeric',
    timeZone: 'UTC',
  }).format(Date.UTC(2026, 2, 15));

export type DateInputReader = () => MessagePort | null;
export const DATE_INPUT_READERS = new WeakMap<Element, DateInputReader>();
export const setDateInputReader = (frame: Element, reader: DateInputReader): void => void DATE_INPUT_READERS.set(frame, reader);
export const DATE_INPUT_READ_WAIT_MS = 5000;
