import * as React from 'react';
import { isComposingKey } from '@openartifactsai/ui/keys';
import { cn } from './cn.ts';
import { TextInput, type TextInputProps, type TextInputSize } from './text-input.tsx';
import { useLabel } from './fallback-label.ts';

/** A color as hue (degrees), saturation and value (0 to 1), and alpha (0 to 255). */
export interface HsvColor {
  h: number;
  s: number;
  v: number;
  a: number;
}
/** A hex color read from text: `#RRGGBB`, and its alpha (0 to 255) when the text gave one. */
export interface HexColorRead {
  rgb: string;
  alpha: number | null;
}
/** What the browser's eyedropper gives back. */
export interface EyeDropperPick {
  sRGBHex: string;
}
/** The browser's eyedropper, where it has one. */
export interface EyeDropperLike {
  open: () => Promise<EyeDropperPick>;
}
/** A page's window, with the eyedropper the browser may offer. */
export type OwnerWindow = Window & typeof globalThis & { EyeDropper?: new () => EyeDropperLike };
/** A timer that can be cancelled before it runs. */
export interface OwnerWindowTimer {
  cancel: () => void;
}

const HEX_COLOR_PATTERN = /^#?([0-9a-f]{3,4}|[0-9a-f]{6}|[0-9a-f]{8})$/i;
const WHOLE_HEX_PATTERN = /^#?([0-9a-f]{6}|[0-9a-f]{8})$/i;
const HEX_BEING_TYPED_WITH_ALPHA = /^#?[0-9a-f]{0,8}$/i;
const HEX_BEING_TYPED = /^#?[0-9a-f]{0,6}$/i;
const PERCENT_PATTERN = /^(\d+(?:\.\d*)?|\.\d+)\s*%?$/;
/** Where each hue name ends, in degrees. */
const HUE_NAME_ENDS: ReadonlyArray<readonly [number, HueName]> = [
  [15, 'red'],
  [45, 'orange'],
  [80, 'yellow'],
  [165, 'green'],
  [195, 'cyan'],
  [265, 'blue'],
  [290, 'purple'],
  [320, 'magenta'],
  [345, 'pink'],
  [361, 'red'],
];
/** The names a hue is told by. */
export type HueName = 'red' | 'orange' | 'yellow' | 'green' | 'cyan' | 'blue' | 'purple' | 'magenta' | 'pink';

/** Reads `#rgb`, `#rgba`, `#rrggbb` or `#rrggbbaa`, with or without the `#`. */
export function parseHexColor(text: string): HexColorRead | null {
  let digits = HEX_COLOR_PATTERN.exec(text.trim())?.[1];
  if (digits === undefined) return null;
  let whole = (digits.length <= 4 ? digits.replace(/./g, '$&$&') : digits).toUpperCase();
  return {
    rgb: `#${whole.slice(0, 6)}`,
    alpha: whole.length === 8 ? parseInt(whole.slice(6), 16) : null,
  };
}
/** `#RRGGBB`, with the alpha written after it when the color is not opaque. */
export function hexWithAlpha(rgb: string, alpha: number): string {
  return alpha >= 255 ? rgb : `${rgb}${Math.round(alpha).toString(16).padStart(2, '0').toUpperCase()}`;
}
export function alphaToPercent(alpha: number): number {
  return Math.round((alpha / 255) * 100);
}
export function percentToAlpha(percent: number): number {
  return Math.round((Math.min(100, Math.max(0, percent)) / 100) * 255);
}
export function hexOfHsv({ h, s, v }: HsvColor): string {
  let channel = (offset: number) => {
    let k = (offset + h / 60) % 6,
      value = v - v * s * Math.max(0, Math.min(k, 4 - k, 1));
    return Math.round(value * 255)
      .toString(16)
      .padStart(2, '0')
      .toUpperCase();
  };
  return `#${channel(5)}${channel(3)}${channel(1)}`;
}
export function hexWithAlphaOfHsv(color: HsvColor): string {
  return hexWithAlpha(hexOfHsv(color), color.a);
}
/** The color a typed hex stands for, keeping the hue and saturation of `before` where the hex has none of its own. */
export function colorWithTypedHex(text: string, before: HsvColor): HsvColor {
  const read = parseHexColor(text);
  if (read === null) return before;
  if (read.rgb === hexOfHsv(before))
    return {
      ...before,
      a: read.alpha ?? 255,
    };
  let channel = (index: number) => parseInt(read.rgb.slice(1 + index * 2, 3 + index * 2), 16) / 255;
  let red = channel(0),
    green = channel(1),
    blue = channel(2),
    most = Math.max(red, green, blue),
    spread = most - Math.min(red, green, blue),
    hue = before.h;
  if (spread > 0) {
    if (most === red) hue = ((green - blue) / spread + 6) % 6;
    else if (most === green) hue = (blue - red) / spread + 2;
    else hue = (red - green) / spread + 4;
    hue *= 60;
  }
  return {
    h: hue,
    s: most === 0 ? before.s : spread / most,
    v: most,
    a: read.alpha ?? 255,
  };
}
export function hueNameOf(degrees: number): HueName {
  return HUE_NAME_ENDS.find(([end]) => degrees < end)?.[1] ?? 'red';
}

/** The page's window an element is in, while the element is in the page. */
export function getConnectedOwnerWindow(element: Element | undefined): OwnerWindow | undefined {
  if (element === undefined || !element.isConnected) return undefined;
  let win = element.ownerDocument.defaultView;
  return win === null ? undefined : (win as OwnerWindow);
}
/** Runs `run` after `ms` in the window of `element`, or of this page when it has none. */
export function setOwnerWindowTimeout(element: Element | undefined, run: () => void, ms: number): OwnerWindowTimer {
  let win = getConnectedOwnerWindow(element) ?? window;
  let timer = win.setTimeout(run, ms);
  return {
    cancel: () => win.clearTimeout(timer),
  };
}
/** A callback that keeps one identity across renders and always runs the latest `callback`. */
export function useOptionalStableCallback<Args extends unknown[], Result>(callback: (...args: Args) => Result): (...args: Args) => Result {
  let latest = React.useRef(callback);
  React.useLayoutEffect(() => {
    latest.current = callback;
  });
  return React.useCallback((...args: Args) => latest.current(...args), []);
}

export const COLOR_FIELD_LABELS = {
  opacityPercent: 'Opacity percent',
  colorInputDropped: 'Not a color, so it went back to {value}.',
  colorInputDroppedToEmpty: 'Not a color, so the field stayed empty.',
  colorInputUnreadable: 'Not a color. Enter a hex code, such as #336699.',
};
/** Whether a color field sits in a bar of controls, where it takes a hex with alpha even when it shows none. */
export const ColorFieldInBarContext = React.createContext(false);

export interface ColorFieldInputProps
  extends Omit<TextInputProps, 'size' | 'value' | 'defaultValue' | 'onChange' | 'slotEnd' | 'pattern'> {
  size?: TextInputSize | 'xs';
  /** The color, `#RRGGBB` or `#RRGGBBAA`; null when the field is empty. */
  value?: string | null;
  defaultValue?: string | null;
  /** The color the alpha is read against while the field is empty. */
  seed?: string;
  /** Whether the field also takes an opacity, in a percent field after the hex. */
  alpha?: boolean;
  alphaLabel?: string;
  alphaInputRef?: React.Ref<HTMLInputElement>;
  /** The field draws nothing before the hex. */
  slotStart?: null;
  onValueChange?: (color: string | null) => void;
  onValueCommitted?: (color: string | null) => void;
}
/** Text typed into a field and not yet taken, with the color the field held when typing began. */
interface TypedColor {
  text: string;
  start: string | null;
  /** Whether a color read from the typing was already sent as a change. */
  isSent: boolean;
}

/** A field for a hex color: a color read while typing is sent at once; one not read goes back to the color before. */
export const ColorFieldInput = React.forwardRef<HTMLInputElement, ColorFieldInputProps>(function ColorFieldInput(
  {
    value,
    defaultValue = null,
    seed,
    alpha = false,
    alphaLabel,
    alphaInputRef,
    slotStart,
    size,
    required = false,
    className,
    onValueChange,
    onValueCommitted,
    onBlur,
    onKeyDown,
    'aria-invalid': ariaInvalid,
    ...inputProps
  },
  ref,
) {
  let [valueOwn, setValueOwn] = React.useState(defaultValue),
    isControlled = value !== undefined,
    current = (isControlled ? value : valueOwn) || null,
    read = current === null ? null : parseHexColor(current),
    isInBar = React.useContext(ColorFieldInBarContext),
    takesAlpha = alpha || isInBar,
    readOrSeed = read ?? (current === null && seed !== undefined ? parseHexColor(seed) : null),
    alphaShown = alpha ? (readOrSeed?.alpha ?? 255) : 255,
    [typed, setTyped] = React.useState<TypedColor | null>(null),
    [typedPercent, setTypedPercent] = React.useState<string | null>(null),
    [dropped, setDropped] = React.useState<string | null>(null),
    [timesDropped, setTimesDropped] = React.useState(0),
    opacityPercentLabel = useLabel('opacityPercent', COLOR_FIELD_LABELS.opacityPercent),
    droppedWords = useLabel('colorInputDropped', COLOR_FIELD_LABELS.colorInputDropped, {
      value: dropped ?? '',
    }),
    droppedToEmptyWords = useLabel('colorInputDroppedToEmpty', COLOR_FIELD_LABELS.colorInputDroppedToEmpty),
    opacityId = React.useId();
  let asTaken = (color: string | null) => {
    let colorRead = color === null ? null : parseHexColor(color);
    return colorRead === null ? color : hexWithAlpha(colorRead.rgb, alpha ? (colorRead.alpha ?? 255) : 255);
  };
  let change = (color: string | null) => {
    let taken = asTaken(color);
    if (!isControlled) setValueOwn(taken);
    onValueChange?.(taken);
  };
  let commit = (color: string | null) => onValueCommitted?.(asTaken(color));
  let readTyped = (text: string, isFinished: boolean, alphaBefore: number | null): string | null | undefined => {
    if (text.trim() === '') return required ? undefined : null;
    let typedRead = isFinished || WHOLE_HEX_PATTERN.test(text.trim()) ? parseHexColor(text) : null;
    return typedRead === null || (typedRead.alpha !== null && !takesAlpha)
      ? undefined
      : hexWithAlpha(typedRead.rgb, alpha ? (typedRead.alpha ?? alphaBefore ?? 255) : 255);
  };
  let shown = read?.rgb ?? current ?? '';
  let drop = (text: string, start: string | null) => {
    let backTo = start === null ? '' : (parseHexColor(start)?.rgb ?? start);
    if (text !== backTo) (setDropped(backTo), setTimesDropped((times) => times + 1));
  };
  let finish = () => {
    if (typed === null) return;
    setTyped(null);
    let taken = readTyped(typed.text, true, readOrSeed?.alpha ?? null);
    if (taken === undefined) {
      if (typed.isSent) (change(typed.start), commit(typed.start));
      drop(typed.text, typed.start);
      return;
    }
    if (asTaken(taken) === asTaken(typed.start) && !typed.isSent) return;
    if (asTaken(taken) !== asTaken(current)) change(taken);
    commit(taken);
  };
  let putBack = () => {
    if (typed === null) return;
    setTyped(null);
    if (typed.isSent) (change(typed.start), commit(typed.start));
  };
  let finishPercent = () => {
    if (typedPercent === null) return;
    setTypedPercent(null);
    let percent = PERCENT_PATTERN.exec(typedPercent.trim())?.[1];
    if (percent === undefined || readOrSeed === null || parseFloat(percent) === alphaToPercent(alphaShown)) return;
    let taken = hexWithAlpha(readOrSeed.rgb, percentToAlpha(parseFloat(percent)));
    (change(taken), commit(taken));
  };
  let isTypedUnread = typed !== null && !(takesAlpha ? HEX_BEING_TYPED_WITH_ALPHA : HEX_BEING_TYPED).test(typed.text.trim());
  return <><TextInput {...inputProps} ref={ref} data-ui="ColorInput" dir="ltr" size={size === 'xs' ? 'sm' : size} spellCheck={false} autoComplete="off" autoCapitalize="off" autoCorrect="off" aria-invalid={isTypedUnread || ariaInvalid} aria-required={required || undefined} className={cn('font-mono', className)} value={typed?.text ?? shown} onChange={(event) => {
        let text = event.target.value,
          start = typed === null ? current : typed.start,
          taken = readTyped(text, false, readOrSeed?.alpha ?? null);
        setDropped(null);
        if (taken !== undefined && taken !== null) change(taken);
        setTyped({
          text,
          start,
          isSent: (typed?.isSent ?? false) || (taken !== undefined && taken !== null),
        });
      }} onBlur={(event) => {
        let doc = event.currentTarget.ownerDocument;
        if (doc.hasFocus() || doc.activeElement !== event.currentTarget) finish();
        onBlur?.(event);
      }} onKeyDown={(event) => {
        onKeyDown?.(event);
        if (event.defaultPrevented || isComposingKey(event.nativeEvent)) return;
        if (event.key === 'Enter') {
          if (typed !== null && readTyped(typed.text, true, readOrSeed?.alpha ?? null) === undefined) event.preventDefault();
          finish();
        } else if (event.key === 'Escape' && !(event.metaKey || event.ctrlKey || event.altKey || event.shiftKey) && typed !== null) {
          event.preventDefault();
          event.stopPropagation();
          putBack();
          event.currentTarget.select();
        }
      }} slotEnd={alpha
        ? <><span aria-hidden="true" className="h-4 w-px self-center bg-[var(--ui-border)]" />{alphaLabel === undefined
            ? <span id={opacityId} hidden>{inputProps['aria-label']} {opacityPercentLabel}</span>
            : null}<label className="flex h-full items-center"><input ref={alphaInputRef} dir="ltr" inputMode="decimal" autoComplete="off" aria-label={alphaLabel} aria-labelledby={alphaLabel === undefined ? opacityId : undefined} aria-describedby={inputProps['aria-describedby']} disabled={inputProps.disabled === true || readOrSeed === null} readOnly={inputProps.readOnly === true || typed !== null} className="ui-input-bare h-full w-[3ch] flex-none py-0 text-end" value={typedPercent ?? (readOrSeed === null ? '' : String(alphaToPercent(alphaShown)))} onChange={(event) => setTypedPercent(event.target.value)} onBlur={finishPercent} onKeyDown={(event) => {
                if (isComposingKey(event.nativeEvent)) return;
                if (event.key === 'Enter') finishPercent();
                else if (event.key === 'Escape' && typedPercent !== null) (event.preventDefault(), event.stopPropagation(), setTypedPercent(null));
              }} />%</label></>
        : undefined} /><output aria-live="polite" className="sr-only">{dropped === null ? null : <span key={timesDropped}>{dropped === '' ? droppedToEmptyWords : droppedWords}</span>}</output></>;
});
