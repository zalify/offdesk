import { createHoverOpenTimer, MOUSE_STILL_SLOP } from '../comments/mouse-around.ts';
import { useUiWindow } from '../kit/theme.tsx';
import * as React from 'react';
import { DirectionProvider } from '@base-ui/react/direction-provider';
import { Button } from '../kit/button.tsx';
import { FieldRootContext, useFieldRootContext } from '@base-ui/react/internals/field-root-context';
import { LabelableProvider } from '@base-ui/react/internals/labelable-provider';
import { cn } from '../kit/cn.ts';
import { useMergedRefs } from '../kit/popup-frame.tsx';
import { useIsomorphicLayoutEffect } from '../kit/virtual-rows.ts';
import { SliderControl, SliderRoot, SliderThumb, SliderTrack } from '../kit/slider.tsx';
import {
  alphaToPercent,
  COLOR_FIELD_LABELS,
  ColorFieldInBarContext,
  ColorFieldInput,
  colorWithTypedHex,
  getConnectedOwnerWindow,
  hexOfHsv,
  hexWithAlpha,
  hexWithAlphaOfHsv,
  hueNameOf,
  parseHexColor,
  percentToAlpha,
  setOwnerWindowTimeout,
  useOptionalStableCallback,
  type HsvColor,
  type HueName,
  type OwnerWindowTimer,
} from '../kit/color-field.tsx';
import { useLabel } from '../kit/fallback-label.ts';
/** The two pickers of the border pen: its color and its line style. */
export type PenPicker = 'color' | 'style';
/** The pen picker that is open, and whether it is held open (pressed, focused or opened by a key) rather than open while the pointer rests. */
export interface OpenPenPicker {
  picker: PenPicker;
  isHeld: boolean;
}
/** A timer that can be cancelled before it runs. */
export interface CancelableTimer {
  cancel: () => void;
}
/** Runs `run` after `ms` milliseconds. */
export type RunAfter = (ms: number, run: () => void) => CancelableTimer;
/** How a pen row is about to open its picker. */
export type PenRowOpenedBy = 'pressOrClick' | 'arrowKey';
export interface PenPickerHoverHandlers {
  onChanged: (open: OpenPenPicker | null) => void;
  after: RunAfter;
}
/** A step of a key on the color square: which of saturation (`s`) and brightness (`v`) it moves, and by how many percent. */
interface SquareKeyStep {
  axis: 's' | 'v';
  by: number;
}
interface ColorFieldOwnControlProps {
  children: React.ReactNode;
}
export interface ColorPickerProps
  extends Omit<React.HTMLAttributes<HTMLDivElement>, 'defaultValue' | 'children' | 'className' | 'aria-describedby'> {
  /** The color, `#RRGGBB` or `#RRGGBBAA`; null when none is chosen. */
  value?: string | null;
  defaultValue?: string | null;
  /** The color shown while there is none. */
  seed?: string;
  onValueChange?: (color: string | null) => void;
  /** Called once a change is done: the pointer let go, a key let go, or a hex taken. */
  onValueCommitted?: (color: string) => void;
  /** Whether the color takes an opacity. */
  alpha?: boolean;
  hexInputRef?: React.Ref<HTMLInputElement>;
  alphaInputRef?: React.Ref<HTMLInputElement>;
  opacityPercentLabel?: string;
  children?: React.ReactNode;
  hexLabel?: string;
  squareLabel?: string;
  hueLabel?: string;
  opacityLabel?: string;
  eyedropperLabel?: string;
  className?: string;
  'aria-describedby'?: string;
}
interface PointerPlace {
  x: number;
  y: number;
}
export function createPenPickerHoverIntent(handlers: PenPickerHoverHandlers) {
  let current: OpenPenPicker | null = null;
  let rowUnderPointer: PenPicker | null = null;
  let rowShutByPress: PenPicker | null = null;
  let firstPointerPlace: PointerPlace | 'hasMoved' | null = null;
  let nearestDistance: number | null = null;
  let wasHeldBefore = false;
  let setCurrent = (open: OpenPenPicker | null) => {
    current = open;
    if (open !== null) wasHeldBefore = open.isHeld;
    handlers.onChanged(open);
  };
  let createPickerTimer = (picker: PenPicker) =>
    createHoverOpenTimer({
      open() {
        if (current?.isHeld === true) return;
        stopTimers();
        nearestDistance = null;
        setCurrent({
          picker,
          isHeld: false,
        });
      },
      shut: () => (current?.picker === picker && !current.isHeld ? setCurrent(null) : undefined),
      restMs: PEN_PICKER_REST_MS,
      leaveMs: PEN_PICKER_LEAVE_MS,
      after: handlers.after,
    });
  let timers = {
    color: createPickerTimer('color'),
    style: createPickerTimer('style'),
  };
  let stopTimers = () => {
    timers.color.stop();
    timers.style.stop();
  };
  let hasPointerMoved = (clientX: number, clientY: number) => {
    if (firstPointerPlace === 'hasMoved') return true;
    if (firstPointerPlace !== null && (firstPointerPlace.x !== clientX || firstPointerPlace.y !== clientY)) {
      firstPointerPlace = 'hasMoved';
      return true;
    }
    firstPointerPlace = {
      x: clientX,
      y: clientY,
    };
    return false;
  };
  let pointerOnPicker = (picker: PenPicker, isOnPicker: boolean) => {
    nearestDistance = isOnPicker ? null : 1 / 0;
    if (isOnPicker) timers[picker].entered();
    else timers[picker].left();
  };
  let shutPicker = (picker: PenPicker) => {
    stopTimers();
    if (rowUnderPointer === picker) rowShutByPress = picker;
    if (current !== null) setCurrent(null);
  };
  return {
    pointerOnRow(picker: PenPicker, clientX: number, clientY: number) {
      rowUnderPointer = picker;
      if (!hasPointerMoved(clientX, clientY) || rowShutByPress === picker) return;
      if (current?.picker === picker) pointerOnPicker(picker, true);
      else timers[picker].restedOn(clientX, clientY);
    },
    pointerOffRow(picker: PenPicker) {
      rowUnderPointer = null;
      rowShutByPress = null;
      if (current?.picker === picker) pointerOnPicker(picker, false);
      else timers[picker].movedOff();
    },
    pointerOnPicker: (picker: PenPicker) => (current?.picker === picker ? pointerOnPicker(picker, true) : undefined),
    pointerOffPicker: (picker: PenPicker) => (current?.picker === picker ? pointerOnPicker(picker, false) : undefined),
    pointerDistanceFromPicker(distanceAway: number) {
      if (current === null || current.isHeld || nearestDistance === null) return;
      if (distanceAway > nearestDistance - MOUSE_STILL_SLOP) return;
      nearestDistance = distanceAway;
      timers[current.picker].entered();
      timers[current.picker].left();
    },
    held(picker: PenPicker) {
      if (current?.picker === picker && !current.isHeld)
        setCurrent({
          picker,
          isHeld: true,
        });
    },
    openedByPressOrKey(picker: PenPicker) {
      stopTimers();
      setCurrent({
        picker,
        isHeld: true,
      });
    },
    shutByDesignSystem(picker: PenPicker) {
      if (current?.picker === picker) shutPicker(picker);
    },
    rowAboutToOpenIt(picker: PenPicker, openedBy: PenRowOpenedBy) {
      if (openedBy === 'arrowKey' || current?.isHeld !== true) shutPicker(picker);
    },
    wasHeld: () => wasHeldBefore,
    stop: stopTimers,
  };
}

export function useHasEyeDropper() {
  let win = useUiWindow();
  return React.useSyncExternalStore(
    subscribeNever,
    () => win !== void 0 && 'EyeDropper' in win,
    () => !1,
  );
}
export function clampValueToRange(value: number, min: number, max: number) {
  return Math.min(max, Math.max(min, value));
}
export function ColorFieldOwnControl({ children }: ColorFieldOwnControlProps) {
  let field = useFieldRootContext(),
    inputRef = React.useRef<HTMLInputElement>(null),
    ownField = React.useMemo(
      (): FieldRootContext => ({
        ...field,
        registerFieldControl: () => {
          return;
        },
        validation: {
          ...field.validation,
          inputRef,
          registerInput: () => () => {
            return;
          },
          commit: () => Promise.resolve(),
          change: () => {
            let input = field.validation.inputRef.current;
            if (input && !input.validity.patternMismatch) field.validation.change(input.value);
          },
        },
      }),
      [field],
    );
  return <FieldRootContext.Provider value={ownField}>{children}</FieldRootContext.Provider>;
}
export const PEN_PICKER_REST_MS = 100;
export const PEN_PICKER_LEAVE_MS = 300;
export const COLOR_PICKER_WORDS = {
  colorHex: 'Hex color',
  colorSquare: 'Saturation and brightness',
  colorSquareValue: 'Saturation {saturation}%, brightness {brightness}%',
  colorSquareKeys: 'Left and Right arrows change saturation. Up and Down arrows change brightness.',
  colorHue: 'Hue',
  colorOpacity: 'Opacity',
  colorFromScreen: 'Pick color from screen',
  colorHueValue: '{degrees}°, {hue}',
  colorOpacityValue: '{percent}% opaque',
  colorHueRed: 'red',
  colorHueOrange: 'orange',
  colorHueYellow: 'yellow',
  colorHueGreen: 'green',
  colorHueCyan: 'cyan',
  colorHueBlue: 'blue',
  colorHuePurple: 'purple',
  colorHueMagenta: 'magenta',
  colorHuePink: 'pink',
};
export const COLOR_HUE_WORD_KEYS: Record<HueName, keyof typeof COLOR_PICKER_WORDS> = {
  red: 'colorHueRed',
  orange: 'colorHueOrange',
  yellow: 'colorHueYellow',
  green: 'colorHueGreen',
  cyan: 'colorHueCyan',
  blue: 'colorHueBlue',
  purple: 'colorHuePurple',
  magenta: 'colorHueMagenta',
  pink: 'colorHuePink',
};
export const COLOR_SQUARE_KEY_STEPS: Readonly<Record<string, SquareKeyStep>> = {
  ArrowRight: {
    axis: 's',
    by: 1,
  },
  ArrowLeft: {
    axis: 's',
    by: -1,
  },
  ArrowUp: {
    axis: 'v',
    by: 1,
  },
  ArrowDown: {
    axis: 'v',
    by: -1,
  },
  PageUp: {
    axis: 'v',
    by: 10,
  },
  PageDown: {
    axis: 'v',
    by: -10,
  },
  Home: {
    axis: 's',
    by: -100,
  },
  End: {
    axis: 's',
    by: 100,
  },
};
export const COLOR_SQUARE_KEYS = new Set([
  'ArrowLeft',
  'ArrowRight',
  'ArrowUp',
  'ArrowDown',
  'PageUp',
  'PageDown',
  'Home',
  'End',
]);
export const COLOR_SQUARE_PAGE_STEP = 7;
export const COLOR_THUMB_CLASS = 'size-3 rounded-full border-2 border-[var(--ui-surface-0)] forced-color-adjust-none';
export const COLOR_SLIDER_ROW_CLASS = 'flex cursor-interactive touch-none items-center touch:py-3.5';
export const COLOR_SLIDER_TRACK_CLASS =
  'h-3 w-full rounded-md forced-color-adjust-none has-[:focus-visible]:shadow-focus forced-colors:has-[:focus-visible]:shadow-[0_0_0_2px_Canvas,0_0_0_4px_Highlight]';
export const TOUCH_CONTROL_HEIGHT_CLASS = 'touch:[--ui-h-control--xs:var(--ui-h-control)]';
export const COLOR_THUMB_RING_CLASS = cn(COLOR_THUMB_CLASS, 'shadow-[0_0_0_1px_rgba(0,0,0,0.3)]');
export const EYE_DROPPER_WAIT_MS = 500;
export const HUE_GRADIENT = 'linear-gradient(to right,#f00 0%,#ff0 17%,#0f0 33%,#0ff 50%,#00f 67%,#f0f 83%,#f00 100%)';
export const ALPHA_CHECKERS_CLASS =
  'bg-[repeating-conic-gradient(var(--ui-alpha-3)_0_25%,transparent_0_50%)] bg-[length:8px_8px]';
export const subscribeNever = () => () => {
  return;
};
export const BLACK_HSVA: HsvColor = {
  h: 0,
  s: 0,
  v: 0,
  a: 255,
};
export const ColorPickerBody = React.forwardRef<HTMLDivElement, ColorPickerProps>(function (
  {
    value,
    defaultValue = null,
    seed = '#000000',
    onValueChange,
    onValueCommitted,
    alpha = !1,
    hexInputRef,
    alphaInputRef,
    opacityPercentLabel,
    children,
    hexLabel,
    squareLabel,
    hueLabel,
    opacityLabel,
    eyedropperLabel,
    className,
    'aria-describedby': describedBy,
    ...divProps
  },
  ref,
) {
  const [valueOwn, setValueOwn] = React.useState(defaultValue),
    isControlled = value !== void 0,
    valueNow = isControlled ? value : valueOwn,
    isColorRead = valueNow !== null && parseHexColor(valueNow) !== null,
    withAlphaKept = (color: HsvColor): HsvColor =>
      alpha
        ? color
        : {
            ...color,
            a: 255,
          },
    [color, setColor] = React.useState(() => withAlphaKept(colorWithTypedHex(isColorRead ? valueNow : seed, BLACK_HSVA))),
    hexShown = hexWithAlphaOfHsv(color),
    rootRef = React.useRef<HTMLDivElement>(null),
    colorRef = React.useRef(color);
  useIsomorphicLayoutEffect(() => {
    colorRef.current = color;
  }, [color]);
  let isChangingRef = React.useRef(!1),
    isKeyHeldRef = React.useRef(!1),
    pointersDownRef = React.useRef(new Set<number>()),
    squarePointerRef = React.useRef<number | null>(null),
    sentRef = React.useRef(new Set<string>()),
    hexBeforeRef = React.useRef(hexWithAlphaOfHsv(color)),
    [timesSettled, setTimesSettled] = React.useState(0),
    settleTimerRef = React.useRef<OwnerWindowTimer | null>(null),
    followValue = useOptionalStableCallback(() => {
      if (isChangingRef.current || pointersDownRef.current.size > 0) return;
      let sent = sentRef.current,
        hexOfValue = isColorRead ? hexWithAlphaOfHsv(colorWithTypedHex(valueNow, BLACK_HSVA)) : null;
      if (settleTimerRef.current !== null && hexOfValue !== null && (hexOfValue === hexBeforeRef.current || (sent.has(hexOfValue) && [...sent].at(-1) !== hexOfValue))) return;
      sent.clear();
      let followed = withAlphaKept(colorWithTypedHex(isColorRead ? valueNow : seed, colorRef.current));
      if (hexWithAlphaOfHsv(followed) !== hexWithAlphaOfHsv(colorRef.current)) ((colorRef.current = followed), setColor(followed));
    });
  useIsomorphicLayoutEffect(() => {
    followValue?.();
  }, [valueNow, seed, timesSettled, alpha, followValue]);
  let sendChange = (hex: string) => {
      if ((sentRef.current.delete(hex), sentRef.current.add(hex), !isControlled)) setValueOwn(hex);
      onValueChange?.(hex);
    },
    commitChange = () => {
      if (isChangingRef.current)
        ((isChangingRef.current = !1),
          setTimesSettled((times) => times + 1),
          onValueCommitted?.(hexWithAlphaOfHsv(colorRef.current)),
          settleTimerRef.current?.cancel(),
          (settleTimerRef.current = setOwnerWindowTimeout(
            rootRef.current ?? void 0,
            () => {
              if (((settleTimerRef.current = null), !isChangingRef.current && pointersDownRef.current.size === 0)) (sentRef.current.clear(), setTimesSettled((times) => times + 1));
            },
            EYE_DROPPER_WAIT_MS,
          )));
    },
    changeColor = (changed: HsvColor) => {
      let kept = withAlphaKept(changed),
        hexBefore = hexWithAlphaOfHsv(colorRef.current);
      ((colorRef.current = kept), setColor(kept));
      let hex = hexWithAlphaOfHsv(kept);
      if (hex !== hexBefore || (!isColorRead && !isChangingRef.current)) {
        if (!isChangingRef.current) (sentRef.current.clear(), (hexBeforeRef.current = hexBefore));
        ((isChangingRef.current = !0), sendChange(hex));
      }
      if (pointersDownRef.current.size === 0 && !isKeyHeldRef.current) commitChange();
    },
    changeColorNow = useOptionalStableCallback(changeColor),
    commitChangeNow = useOptionalStableCallback(commitChange);
  React.useEffect(
    () => () => {
      (commitChangeNow?.(), settleTimerRef.current?.cancel());
    },
    [commitChangeNow],
  );
  let pointerWatchRef = React.useRef<AbortController | null>(null);
  React.useEffect(() => () => pointerWatchRef.current?.abort(), []);
  let watchPointers = (event: React.PointerEvent<HTMLDivElement>) => {
      let win = getConnectedOwnerWindow(event.currentTarget);
      if (event.button !== 0 || win === void 0) return;
      let pointersDown = pointersDownRef.current;
      if (pointersDown.size === 0) commitChange();
      if ((pointersDown.add(event.pointerId), pointersDown.size > 1)) return;
      let watch = new win.AbortController();
      pointerWatchRef.current = watch;
      let allUp = () => {
          (watch.abort(), (squarePointerRef.current = null), commitChangeNow?.(), setTimesSettled((times) => times + 1));
        },
        pointerUp = ({ pointerId }: PointerEvent) => {
          if ((pointersDown.delete(pointerId), pointersDown.size === 0)) allUp();
        },
        listenerOptions = {
          capture: !0,
          signal: watch.signal,
        };
      (win.addEventListener('pointerup', pointerUp, listenerOptions),
        win.addEventListener('pointercancel', pointerUp, listenerOptions),
        win.addEventListener(
          'pointermove',
          (moved) => {
            if (moved.buttons === 0 && pointersDown.has(moved.pointerId)) pointerUp(moved);
          },
          listenerOptions,
        ),
        win.addEventListener(
          'blur',
          () => {
            (pointersDown.clear(), allUp());
          },
          {
            signal: watch.signal,
          },
        ));
    },
    rootRefs = useMergedRefs(ref, rootRef),
    squareRef = React.useRef<HTMLDivElement>(null),
    squareKeysId = React.useId(),
    colorAtFieldFocusRef = React.useRef(color),
    onSquareKeyDown = (event: React.KeyboardEvent<HTMLDivElement>) => {
      let step = COLOR_SQUARE_KEY_STEPS[event.key];
      if (step === void 0 || event.altKey || event.ctrlKey || event.metaKey) return;
      event.preventDefault();
      let percent = Math.round(colorRef.current[step.axis] * 100),
        by = step.by * (event.shiftKey && event.key.startsWith('Arrow') ? 10 : 1);
      changeColor({
        ...colorRef.current,
        [step.axis]: clampValueToRange(percent + by, 0, 100) / 100,
      });
    },
    moveOnSquare = (event: React.PointerEvent<HTMLDivElement>) => {
      let box = event.currentTarget.getBoundingClientRect(),
        partAlong = (point: number, start: number, size: number) => clampValueToRange((point - start - COLOR_SQUARE_PAGE_STEP) / (size - 14), 0, 1);
      changeColor({
        ...colorRef.current,
        s: partAlong(event.clientX, box.left, box.width),
        v: 1 - partAlong(event.clientY, box.top, box.height),
      });
    },
    pickFromScreen = async (): Promise<void> => {
      let EyeDropper = getConnectedOwnerWindow(rootRef.current ?? void 0)?.EyeDropper;
      if (EyeDropper === void 0) return;
      let picked = await new EyeDropper().open().catch(() => null);
      if (picked !== null)
        (changeColorNow?.({
          ...colorWithTypedHex(picked.sRGBHex, colorRef.current),
          a: colorRef.current.a,
        }),
          commitChangeNow?.());
    },
    opacityPercent = alphaToPercent(color.a),
    hueDegrees = Math.round(color.h),
    hasEyeDropper = useHasEyeDropper(),
    labels = {
      hex: useLabel('colorHex', COLOR_PICKER_WORDS.colorHex),
      square: useLabel('colorSquare', COLOR_PICKER_WORDS.colorSquare),
      squareKeys: useLabel('colorSquareKeys', COLOR_PICKER_WORDS.colorSquareKeys),
      hue: useLabel('colorHue', COLOR_PICKER_WORDS.colorHue),
      opacity: useLabel('colorOpacity', COLOR_PICKER_WORDS.colorOpacity),
      eyedropper: useLabel('colorFromScreen', COLOR_PICKER_WORDS.colorFromScreen),
    },
    opacityPercentWords = useLabel('opacityPercent', COLOR_FIELD_LABELS.opacityPercent),
    saturationPercent = Math.round(color.s * 100),
    squareValueText = useLabel('colorSquareValue', COLOR_PICKER_WORDS.colorSquareValue, {
      saturation: String(saturationPercent),
      brightness: String(Math.round(color.v * 100)),
    }),
    hueWordKey = COLOR_HUE_WORD_KEYS[hueNameOf(hueDegrees)],
    hueWord = useLabel(hueWordKey, COLOR_PICKER_WORDS[hueWordKey]),
    hueValueText = useLabel('colorHueValue', COLOR_PICKER_WORDS.colorHueValue, {
      degrees: String(hueDegrees),
      hue: hueWord,
    }),
    opacityValueText = useLabel('colorOpacityValue', COLOR_PICKER_WORDS.colorOpacityValue, {
      percent: String(opacityPercent),
    });
  return <div {...divProps} ref={rootRefs} data-ui="ColorPicker" className={cn('flex w-full flex-col', className)}><DirectionProvider direction="ltr"><div dir="ltr" onPointerDownCapture={watchPointers} onKeyDownCapture={(event) => {
            if (!COLOR_SQUARE_KEYS.has(event.key)) return;
            if (((isKeyHeldRef.current = !0), pointersDownRef.current.size > 0)) (event.preventDefault(), event.stopPropagation());
          }} onKeyDown={(event) => {
            if (event.key === ' ') event.preventDefault();
            else if (COLOR_SQUARE_KEYS.has(event.key) && !(event.altKey || event.ctrlKey || event.metaKey)) event.stopPropagation();
            else if ((event.key === 'Control' || event.key === 'Meta') && pointersDownRef.current.size === 0) commitChange();
          }} onKeyUp={(event) => {
            if (COLOR_SQUARE_KEYS.has(event.key)) {
              if (((isKeyHeldRef.current = !1), pointersDownRef.current.size === 0)) commitChange();
            }
          }} onBlur={() => {
            if (((isKeyHeldRef.current = !1), pointersDownRef.current.size === 0)) commitChange();
          }}><div ref={squareRef} role="slider" tabIndex={0} aria-label={squareLabel ?? labels.square} aria-orientation="horizontal" aria-valuemin={0} aria-valuemax={100} aria-valuenow={saturationPercent} aria-valuetext={squareValueText} aria-describedby={describedBy === void 0 ? squareKeysId : `${squareKeysId} ${describedBy}`} className="relative aspect-[3/2] w-full cursor-interactive touch-none rounded-md outline-none forced-color-adjust-none focus-visible:outline-hidden focus-visible:shadow-focus forced-colors:focus-visible:-outline-offset-2 forced-colors:focus-visible:outline-[color:Highlight] forced-colors:focus-visible:shadow-none" style={{
                background: `linear-gradient(to top,#000,transparent),linear-gradient(to right,#fff,hsl(${color.h} 100% 50%))`,
              }} onPointerDown={(event) => {
                if (event.button !== 0 || squarePointerRef.current !== null) return;
                (event.preventDefault(), (squarePointerRef.current = event.pointerId));
                try {
                  event.currentTarget.setPointerCapture(event.pointerId);
                } catch {}
                (squareRef.current?.focus({
                  preventScroll: !0,
                  focusVisible: !1,
                }),
                  moveOnSquare(event));
              }} onPointerMove={(event) => {
                if (squarePointerRef.current === event.pointerId) moveOnSquare(event);
              }} onKeyDown={onSquareKeyDown}><span aria-hidden="true" className={cn(
                  COLOR_THUMB_CLASS,
                  'pointer-events-none absolute -translate-x-1/2 -translate-y-1/2 shadow-[0_0_0_1px_rgba(0,0,0,0.3)]',
                )} style={{
                  left: `calc(${color.s} * (100% - 14px) + ${COLOR_SQUARE_PAGE_STEP}px)`,
                  top: `calc(${1 - color.v} * (100% - 14px) + ${COLOR_SQUARE_PAGE_STEP}px)`,
                  background: hexOfHsv(color),
                }} /></div><span id={squareKeysId} hidden={!0}>{labels.squareKeys}</span><LabelableProvider><SliderRoot value={Math.round(color.h)} min={0} max={360} largeStep={10} thumbAlignment="edge" onValueChange={(hue) =>
                  changeColor({
                    ...colorRef.current,
                    h: hue,
                  })} className="touch:mt-1"><SliderControl className={cn(COLOR_SLIDER_ROW_CLASS, alpha ? 'pt-2 pb-1' : 'py-2')}><SliderTrack className={COLOR_SLIDER_TRACK_CLASS} style={{
                      background: HUE_GRADIENT,
                    }}><SliderThumb aria-label={hueLabel ?? labels.hue} aria-describedby={describedBy} aria-valuetext={hueValueText} className={COLOR_THUMB_RING_CLASS} style={{
                        visibility: 'inherit',
                        background: `hsl(${color.h} 100% 50%)`,
                      }} /></SliderTrack></SliderControl></SliderRoot></LabelableProvider>{alpha
              ? (<LabelableProvider><SliderRoot value={opacityPercent} min={0} max={100} largeStep={10} thumbAlignment="edge" onValueChange={(percent) =>
                      changeColor({
                        ...colorRef.current,
                        a: percentToAlpha(percent),
                      })}><SliderControl className={cn(COLOR_SLIDER_ROW_CLASS, 'pt-1 pb-2')}><SliderTrack className={cn(COLOR_SLIDER_TRACK_CLASS, ALPHA_CHECKERS_CLASS)}><span aria-hidden="true" className="absolute inset-0 rounded-md" style={{
                              background: `linear-gradient(to right,transparent,${hexOfHsv(color)})`,
                            }} /><SliderThumb aria-label={opacityLabel ?? labels.opacity} aria-describedby={describedBy} aria-valuetext={opacityValueText} className={COLOR_THUMB_RING_CLASS} style={{
                              visibility: 'inherit',
                              background: hexWithAlpha(hexOfHsv(color), color.a),
                            }} /></SliderTrack></SliderControl></SliderRoot></LabelableProvider>)
              : null}</div></DirectionProvider><div dir="ltr" className={cn('flex items-center gap-xs touch:pt-1', TOUCH_CONTROL_HEIGHT_CLASS)} onFocus={() => {
          colorAtFieldFocusRef.current = colorRef.current;
        }}>{hasEyeDropper
            ? <Button variant="ghost" size="xs" iconOnly={!0} icon="EyeDropper" className="text-secondary hover:text-primary" aria-label={eyedropperLabel ?? labels.eyedropper} onClick={() => void pickFromScreen()} />
            : null}<LabelableProvider><ColorFieldInBarContext.Provider value={!0}><ColorFieldInput ref={hexInputRef} size="xs" required={!0} alpha={alpha} alphaLabel={opacityPercentLabel ?? opacityPercentWords} alphaInputRef={alphaInputRef} slotStart={null} aria-label={hexLabel ?? labels.hex} aria-describedby={describedBy} value={isColorRead ? hexShown : null} placeholder={hexOfHsv(color)} seed={hexWithAlphaOfHsv(color)} onValueChange={(hex) => {
                  let atFocus = colorAtFieldFocusRef.current,
                    typedColor =
                      hex === null || hex === hexWithAlphaOfHsv(atFocus) ? atFocus : withAlphaKept(colorWithTypedHex(hex, colorRef.current));
                  if (((colorRef.current = typedColor), setColor(typedColor), hex === null)) {
                    if (!isControlled) setValueOwn(null);
                    onValueChange?.(null);
                  } else sendChange(hex);
                }} onValueCommitted={(hex) => {
                  if ((setTimesSettled((times) => times + 1), hex !== null)) onValueCommitted?.(hex);
                }} /></ColorFieldInBarContext.Provider></LabelableProvider></div>{children}</div>;
});
export const ColorPickerPanel = React.forwardRef<HTMLDivElement, ColorPickerProps>(function (props, ref) {
  return <ColorFieldOwnControl><ColorPickerBody {...props} ref={ref} /></ColorFieldOwnControl>;
});
