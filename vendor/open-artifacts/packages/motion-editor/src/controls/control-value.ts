import type { SliderField } from '@openartifactsai/motion-core';
import { uiText } from '../i18n/labels.ts';

export function roundedValue(field: SliderField, n: number): number {
  const { min, max, step } = field;
  const stepped = min + Math.round((n - min) / step) * step;
  return Math.max(min, Math.min(max, Number(stepped.toPrecision(12))));
}

/** Drag durations in frames. Returning to the initial frame restores the exact authored value. */
export function sliderScale(field: SliderField, value: number, fps: number, exact: boolean) {
  const frames = !exact && (field.lengthens || field.unit === 's');
  const scale = frames ? fps : 1;
  const { min, max, step } = field;
  const low = frames ? Math.ceil(min * fps - 1e-6) : min;
  const high = frames ? Math.floor(max * fps + 1e-6) : max;
  const convert = (amount: number, pointer: boolean): number => {
    const n = amount / scale;
    if (pointer && !exact && Math.abs(n - field.value) < 0.02 * (max - min)) return field.value;
    if (frames && Math.round(amount) === Math.round(field.value * fps)) return field.value;
    return Math.min(max, Math.max(min, n));
  };
  return {
    frames,
    min: low,
    max: high,
    step: frames ? Math.max(1, Math.round(step * fps)) : step,
    value: frames ? Math.round(value * fps) : value,
    convert,
  };
}

/** A length rounded to the nearest frame, as whole seconds and the frames left over. */
function secondsAndFrames(seconds: number, fps: number): { whole: number; frames: number; minus: boolean } {
  const total = Math.round(Math.abs(seconds) * fps);
  return { whole: Math.floor(total / fps), frames: total % fps, minus: seconds < 0 && total > 0 };
}

export function durationLabel(seconds: number, fps: number): string {
  const { whole, frames, minus } = secondsAndFrames(seconds, fps);
  return minus ? uiText('-{0}s {1}f', whole, frames) : uiText('{0}s {1}f', whole, frames);
}

/** The same length in words, for a screen reader. */
export function durationSpoken(seconds: number, fps: number): string {
  const { whole, frames, minus } = secondsAndFrames(seconds, fps);
  const both = uiText('{0} {1}', whole === 1 ? uiText('1 second') : uiText('{0} seconds', whole), frames === 1 ? uiText('1 frame') : uiText('{0} frames', frames));
  return minus ? uiText('minus {0}', both) : both;
}
