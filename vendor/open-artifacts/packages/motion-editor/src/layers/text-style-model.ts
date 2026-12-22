/**
 * What the text style controls of a line of words offer and do, read once for the two places that show them: the
 * Text styles group under Layers, and the bar that floats over the words in full screen. The styles are asked of the
 * stage (`look`); a style every word of the line sets for itself (the stage's `own`) is offered by neither.
 */

import { useMemo } from 'react';
import type { ColorSwatch } from '@openartifactsai/ui';
import {
  clampLoadedFontWeight,
  filmTextSizes,
  getLoadedFontCapabilities,
  getLoadedFontVariants,
  isEquivalentLoadedFontWeight,
  isFontSlot,
  LINE_FONT_WORDS,
  lineFontChoices,
  type BuiltinFont,
  type LineFontOption,
  type LineFontRefusal,
  type RetouchProperty,
  type TextAlign,
  type TextSizeName,
  type TextSizeStyle,
} from '@openartifactsai/motion-core';
import type { AskedLook, LayerRow, OwnTextStyle } from '@openartifactsai/motion-stage/protocol';
import { useFilmSize } from '../player/StageView.tsx';
import { useFilm } from '../stores/film.ts';
import { countsIn, isSetByHand, useFilmSwatches, useRetouchState } from './AppearanceGroup.tsx';
import { opaqueHexColor, pickedColor } from './entry.ts';
import { useLineFonts } from './line-fonts.ts';
import { commitLive, previewLayerProperties, rowEntry, setLayerProperties, shownValue, type LayerChange } from './retouch.ts';
import { useLayers, type AskedStyles } from './store.ts';
import { sizeStyleChanges, sizeStyleRows, wornSizeStyle, type SizeFaces } from './text-size-styles.ts';
import { TYPE_STEPS, boldToggle, isClearInk, ownsStyle, roundTo, spacingSize, trackingPx, typeRange, type BoldToggle } from './type-style.ts';
import * as words from './words.ts';

export const TEXT_KEYS = ['weight', 'italic', 'px', 'leading', 'tracking', 'align', 'ink', 'face'] as const satisfies readonly RetouchProperty[];

/** Whether the stage gave anything of a line's style a person could change; its typeface only where lines are offered one (`faces`). */
export const hasEditableTextStyle = (look: AskedLook | null, faces = false): boolean =>
  look !== null && TEXT_KEYS.some((key) => look[key] !== null && (faces || key !== 'face'));

/** Whether the text styles will show the line's color, or its stand-in where the words set their own (so Appearance leaves it out). */
export const textStylesShowInk = (look: AskedLook | null): boolean => look !== null && ((look.ink !== null && !isClearInk(look.ink)) || ownsStyle(look, 'ink'));

/** A number control: what it shows, its range and step, and what a drag, a typed value and Reset do. */
export interface TypeNumberControl {
  mixed?: boolean;
  value: number | null;
  min: number;
  max: number;
  step: number;
  live(value: number): void;
  /** null: the field was emptied. */
  commit(value: number | null): void;
  reset: (() => void) | null;
}

export interface TextStyleModel {
  row: LayerRow;
  look: AskedLook;
  owns(key: OwnTextStyle): boolean;
  /** Something of the line is set by hand: Reset all is offered. */
  anySet: boolean;
  /** Reset of the given styles, or null where none of them is set by hand. */
  reset(...properties: RetouchProperty[]): (() => void) | null;
  /** The weights the line's font has, lightest first. */
  weights: readonly number[];
  /** The weight on show (null: the stage gave none). */
  weight: number | null;
  mixedWeight: boolean;
  setWeight(weight: number): void;
  bold: BoldToggle | null;
  /** Whether the line is italic (null: the stage gave no italics). */
  italic: boolean | null;
  setItalic(on: boolean): void;
  px: TypeNumberControl | null;
  leading: TypeNumberControl | null;
  tracking: TypeNumberControl | null;
  /** The line's color as an opaque hex (null: no color control). */
  ink: { value: string; mixed: string[]; live(picked: string): void; commit(picked: string): void; reset: (() => void) | null } | null;
  swatches: readonly ColorSwatch[];
  align: TextAlign | null;
  setAlign(align: TextAlign): void;
  /** The film's own text sizes the line may take, two or more; null where it has none to offer. */
  sizes: TextSizeChoices | null;
  /** The line's typeface; null where none is offered. */
  font: LineFontControl | null;
  /** Why the film offers lines no typeface, where this line has one to show. */
  fontWhy: LineFontRefusal | null;
}

/** A line's Font: the choice on show (null: none of them), the choices, what to show in place of a choice, and a pick. */
export interface LineFontControl {
  value: string | null;
  options: readonly LineFontOption[];
  says?: string;
  set(value: string): void;
}

/** A text size offered on a line, with the built-in typeface it sets words in, if any. */
export type TextSizeRow = TextSizeStyle & { drawn: BuiltinFont | null };

/** The film's text sizes offered on a line, and the one it wears. */
export interface TextSizeChoices {
  rows: readonly TextSizeRow[];
  worn: TextSizeName | null;
  pick(name: TextSizeName): void;
}

/** The text styles asked for a row: the stage's answer as it stands, and the model once there is something to offer. */
export interface TextStyles {
  styles: AskedStyles | null;
  model: TextStyleModel | null;
}

/** The text styles of a row, re-read as changes by hand are made, dragged or read again. */
export function useTextStyles(row: LayerRow): TextStyles {
  useRetouchState();
  const styles = useLayers((s) => (s.styles !== null && s.styles.id === row.id ? s.styles : null));
  const modules = useFilm((s) => s.film?.modules ?? null);
  const script = useFilm((s) => s.film?.script ?? '');
  const filmSizes = useMemo(() => (modules === null ? [] : filmTextSizes({ script, modules })), [script, modules]);
  const { height } = useFilmSize();
  const swatches = useFilmSwatches();
  const faces = useFilm((s) => s.faces);
  const fonts = useMemo(() => getLoadedFontCapabilities(modules === null ? null : { modules, faces }), [modules, faces]);
  const lineFonts = useLineFonts();
  const look = styles?.look ?? null;
  const entry = look === null ? null : rowEntry(row, look);
  // A line in a typeface picked by hand offers that typeface's weights.
  const picked = entry?.face?.v;
  const family = look === null ? '' : picked === undefined ? look.family : (fonts.named.get(picked) ?? look.family);
  const weights = useMemo(() => (look === null ? [] : [...new Set(getLoadedFontVariants(family, fonts).map((variant) => variant.weight))].sort((a, b) => a - b)), [look, family, fonts]);
  const offersFaces = lineFonts !== null && lineFonts.ground !== null;
  const own = look?.own?.filter((key) => key !== 'face' || offersFaces) ?? [];
  if (look === null || (!hasEditableTextStyle(look, offersFaces) && own.length === 0) || look.kin === null) return { styles, model: null };

  const shown = (property: RetouchProperty) => shownValue(row, look, property, countsIn(look, property));
  const byHand = (property: RetouchProperty): boolean => isSetByHand(row, look, property);
  const change = (property: RetouchProperty, v: string | number | null): LayerChange => ({ row, look, property, v });
  const set = (changes: LayerChange[], what: string): void => void setLayerProperties(changes, words.undoLabel(what));
  const reset = (...properties: RetouchProperty[]): (() => void) | null =>
    properties.some(byHand) ? () => void setLayerProperties(properties.filter(byHand).map((property) => change(property, null)), words.UNDO_RESET) : null;

  // A committed edit reaches all eligible words, even when its value equals the parent style.
  const variants = look.variants;
  const relative = (key: OwnTextStyle): boolean => entry?.[key]?.all !== 1 && variants?.relative.includes(key) === true;
  const otherWeights = entry?.weight?.all === 1 ? [] : (variants?.weight ?? []);
  const otherItalic = entry?.italic?.all === 1 ? [] : (variants?.italic ?? []);
  const italic = look.italic === null ? null : (shown('italic') as number | null) === 1 && !otherItalic.includes(0);
  const mixedWeight =
    relative('weight') ||
    relative('italic') ||
    otherWeights.some((value) => value !== shown('weight')) ||
    otherItalic.some((value) => value !== shown('italic'));
  // Weight, bold and italic.
  const weight = look.weight === null ? null : clampLoadedFontWeight(family, fonts, (shown('weight') as number | null) ?? look.weight);
  const filmWeight = look.weight === null ? null : clampLoadedFontWeight(family, fonts, look.weight);
  const setWeight = (to: number): void => {
    if (look.weight === null) return;
    const v = isEquivalentLoadedFontWeight(family, fonts, to, look.weight) ? look.weight : to;
    set([change('weight', v)], words.WEIGHT);
  };

  // Sizes. A number the control gives is kept as the record keeps it, held to its range.
  const number = (property: 'px' | 'leading' | 'tracking', what: string, value: number | null, range: ReturnType<typeof typeRange>, onEmpty: () => void): TypeNumberControl => ({
    value,
    min: range.min,
    max: range.max,
    step: TYPE_STEPS[property],
    live: (next) => previewLayerProperties([change(property, range.keep(next))], words.undoLabel(what)),
    commit: (next) => (next === null ? onEmpty() : set([change(property, range.keep(next))], what)),
    reset: reset(property),
  });
  const pxValue = look.px === null ? null : roundTo((shown('px') as number | null) ?? look.px, 10);
  const leadingShown = shown('leading');
  // Letter spacing counts by the line's size, which the stage still tells where the words set their own.
  const mixedSize =
    relative('px') ||
    (pxValue !== null && entry?.px?.all !== 1 && variants?.px.some((value) => Math.round(value) !== Math.round(pxValue)) === true);
  const spacingPx = spacingSize(pxValue, look.linePx, look.px === null ? (shown('px') as number | null) : null);
  const trackingValue = look.tracking === null || spacingPx === null ? null : trackingPx((shown('tracking') as number | null) ?? look.tracking, spacingPx);

  // Typeface.
  const choices =
    lineFonts === null || lineFonts.ground === null || look.face === null
      ? null
      : lineFontChoices(lineFonts.ground, {
          was: look.shows ?? look.face,
          named: look.face,
          face: picked,
          others: lineFonts.layers.filter((layer) => layer.id !== (entry?.id ?? look.entry)),
          most: lineFonts.most,
          families: lineFonts.families,
        });
  const font: LineFontControl | null =
    choices === null
      ? null
      : {
          ...choices,
          set: (value) => {
            if (choices.options.some((option) => option.value === value && option.off === undefined)) set([change('face', value === '' ? null : value)], LINE_FONT_WORDS.label);
          },
        };
  const fontWhy = font === null && lineFonts?.why != null && (look.face !== null || ownsStyle(look, 'face')) ? lineFonts.why : null;

  // The film's own sizes.
  const pxRange = look.px === null ? null : typeRange('px', look.px, height);
  const sizeRows = sizeStyleRows(filmSizes, row.id, pxRange);
  // Where lines may take a typeface, a size sets the line in its stack's.
  const ground = lineFonts?.ground ?? null;
  const fillOf = (typeface: string): BuiltinFont | string => (ground !== null && isFontSlot(typeface) ? ground.fills[typeface] : null) ?? (typeface === 'display' ? 'sans' : typeface);
  const sizeFaces: SizeFaces | null = choices === null || look.face === null ? null : { shows: fillOf, named: look.face, was: look.shows ?? look.face, picked };
  const drawnOf = (size: TextSizeStyle): BuiltinFont | null => {
    const fill = size.face === undefined ? null : fillOf(size.face);
    return fill === null || typeof fill === 'string' ? null : fill;
  };
  const wornName =
    sizeRows === null || mixedSize
      ? null
      : wornSizeStyle(
          sizeRows,
          { px: pxValue, leading: look.leading === null ? null : (leadingShown as number | 'normal' | null) },
          ownsStyle(look, 'px'),
          sizeFaces,
        );
  const sizes: TextSizeChoices | null =
    sizeRows === null
      ? null
      : {
          rows: sizeRows.map((size) => ({ ...size, drawn: drawnOf(size) })),
          worn: wornName,
          pick: (name) => {
            const style = sizeRows.find((size) => size.name === name);
            if (style === undefined) return;
            const keep = {
              weight,
              italic: look.italic === null ? null : (shown('italic') as number | null) === 1,
              boldFrom: weights.length === 0 ? 600 : Math.max(600, Math.min(...weights) + 1),
              weightOf: (to: number) => clampLoadedFontWeight(family, fonts, to),
              worn: sizeRows.find((size) => size.name === wornName) ?? null,
            };
            set(sizeStyleChanges(style, look, keep, sizeFaces).map(([property, v]) => change(property, v)), words.TEXT_STYLE);
          },
        };

  // Color.
  const inkShown = opaqueHexColor(shown('ink') as string | null) ?? null;
  const colors = [
    ...new Set([inkShown, ...(entry?.ink?.all === 1 ? [] : (variants?.ink ?? []).map(opaqueHexColor))].filter((v): v is string => !!v)),
  ];
  const inkValue = (picked: string): string | null => pickedColor(picked, look.ink, true);

  return {
    styles,
    model: {
      row,
      look,
      owns: (key) => own.includes(key),
      anySet: TEXT_KEYS.some(byHand),
      reset,
      weights,
      weight,
      setWeight,
      mixedWeight,
      bold: boldToggle(weight, filmWeight, weights, otherWeights),
      italic,
      setItalic: (on) => set([change('italic', on ? 1 : 0)], words.ITALIC),
      px: pxValue === null || pxRange === null ? null : { ...number('px', words.FONT_SIZE, pxValue, pxRange, commitLive), mixed: mixedSize },
      leading:
        look.leading === null
          ? null
          : number('leading', words.LINE_HEIGHT, typeof leadingShown === 'number' ? roundTo(leadingShown, 100) : null, typeRange('leading', look.leading, height), () => {
              if (look.leading === 'normal') reset('leading')?.();
            }),
      tracking: trackingValue === null ? null : number('tracking', words.LETTER_SPACING, trackingValue, typeRange('tracking', look.tracking, height, spacingPx ?? 1), commitLive),
      ink:
        look.ink === null || isClearInk(look.ink) || inkShown === null
          ? null
          : {
              value: inkShown,
              mixed: colors.length > 1 ? colors : [],
              live: (picked) => {
                const v = inkValue(picked);
                if (v !== null) previewLayerProperties([change('ink', v)], words.undoLabel(words.TEXT_COLOR));
              },
              commit: (picked) => {
                const v = inkValue(picked);
                if (v !== null) set([change('ink', v)], words.TEXT_COLOR);
              },
              reset: reset('ink'),
            },
      swatches,
      align: look.align === null ? null : ((shown('align') as TextAlign | null) ?? look.align),
      setAlign: (align) => set([change('align', align)], words.ALIGNMENT),
      sizes,
      font,
      fontWhy,
    },
  };
}
