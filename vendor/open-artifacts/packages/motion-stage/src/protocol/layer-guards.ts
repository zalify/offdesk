import { MAX_RETOUCHED_LAYERS, RETOUCH_PROPERTIES, TEXT_ALIGNS, isRetouchParts, parseRetouchLayer } from '@openartifactsai/motion-core';
import type { RetouchedRecord } from '@openartifactsai/motion-core';
import type { AskedLook, LayerBox, LayerLook, LayerMotion, LayerOutline, LayerOutlinePoint, LayerRow, LayersReport, OwnTextStyle } from './layers.ts';

type Fields = Record<string, unknown>;

const isFields = (value: unknown): value is Fields => value !== null && typeof value === 'object' && !Array.isArray(value);
const isNumber = (value: unknown): value is number => typeof value === 'number' && Number.isFinite(value);
const isString = (value: unknown): value is string => typeof value === 'string';
const isBoolean = (value: unknown): value is boolean => typeof value === 'boolean';
const isNullable = <T>(value: unknown, is: (inner: unknown) => inner is T): boolean => value === null || is(value);
const isListOf = <T>(value: unknown, is: (inner: unknown) => inner is T): value is T[] => Array.isArray(value) && value.every(is);
const isNumberPair = (value: unknown): value is [number, number] => Array.isArray(value) && value.length === 2 && value.every(isNumber);
const isBox = (value: unknown): value is LayerBox => Array.isArray(value) && value.length === 4 && value.every(isNumber);
const COLOR = /^#[0-9a-f]{6}([0-9a-f]{2})?$/;
const isColor = (value: unknown): value is string => isString(value) && COLOR.test(value);
const isOneOf =
  (all: readonly string[]) =>
  (value: unknown): value is string =>
    isString(value) && all.includes(value);

const LAYER_KINDS: readonly string[] = ['ground', 'group', 'shape', 'image', 'text'];
const LAYER_DRAWN: readonly string[] = ['', 'graphic', 'drawing', 'group', 'line', 'path', 'polygon'];
const LAYER_EFFECTS: readonly string[] = ['fade', 'grow', 'left', 'right', 'top', 'bottom'];
const PROPERTIES: readonly string[] = RETOUCH_PROPERTIES;
const ALIGNS: readonly string[] = TEXT_ALIGNS;
const OWN_TEXT_STYLES: readonly string[] = ['weight', 'italic', 'px', 'tracking', 'ink', 'face'] satisfies OwnTextStyle[];

function isMotion(value: unknown): value is LayerMotion {
  return isFields(value) && isNullable(value['how'], (how: unknown): how is string[] => isListOf(how, isOneOf(LAYER_EFFECTS))) && isNumber(value['from']) && isNumber(value['to']);
}

/** Most outlines a look offers, and most points in one. */
const MOST_OUTLINES = 300;
const MOST_OUTLINE_POINTS = 120;

const isOutlinePoint = (value: unknown): value is LayerOutlinePoint => isFields(value) && isNumber(value['x']) && isNumber(value['y']) && Number.isInteger(value['of']) && (value['of'] as number) >= -2;

function isOutline(value: unknown): value is LayerOutline {
  if (!isFields(value) || !isString(value['key']) || !isString(value['d']) || value['d'].length > 6000) return false;
  const m = value['m'];
  const pts = value['pts'];
  return (
    Array.isArray(m) &&
    m.length === 6 &&
    m.every(isNumber) &&
    m[0] * m[3] !== m[1] * m[2] &&
    isListOf(pts, isOutlinePoint) &&
    pts.length >= 2 &&
    pts.length <= MOST_OUTLINE_POINTS &&
    pts.every((point) => point.of < pts.length)
  );
}

const isOutlines = (value: unknown): value is LayerOutline[] => isListOf(value, isOutline) && value.length > 0 && value.length <= MOST_OUTLINES;

function isLayerLook(value: unknown): value is LayerLook {
  return (
    isFields(value) &&
    isString(value['cls']) &&
    isNullable(value['kin'], isString) &&
    (value['parts'] === undefined || isRetouchParts(value['parts'])) &&
    isNumber(value['at']) &&
    ['fill', 'ink', 'svgfill', 'svgstroke'].every((key) => isNullable(value[key], isColor)) &&
    isNullable(value['radius'], isNumber) &&
    isNumber(value['most']) &&
    isNullable(value['size'], isNumber) &&
    (value['hidden'] === 0 || value['hidden'] === null) &&
    (value['filled'] === undefined || value['filled'] === true) &&
    isNullable(value['entry'], isString) &&
    isBoolean(value['loose']) &&
    isBoolean(value['home']) &&
    isListOf(value['lapsed'], isOneOf(PROPERTIES)) &&
    (value['points'] === undefined || isNullable(value['points'], isString)) &&
    (value['outlines'] === undefined || isOutlines(value['outlines']))
  );
}

export function isLayerRow(value: unknown): value is LayerRow {
  return (
    isFields(value) &&
    isString(value['id']) &&
    isOneOf(LAYER_KINDS)(value['kind']) &&
    isBoolean(value['round']) &&
    isString(value['name']) &&
    (value['coded'] === undefined || isBoolean(value['coded'])) &&
    (value['hidden'] === 'held' || value['hidden'] === 'own' || value['hidden'] === false) &&
    isNullable(value['under'], isString) &&
    isBoolean(value['own']) &&
    isNumber(value['many']) &&
    isListOf(value['texts'], isString) &&
    isListOf(value['spans'], isNumberPair) &&
    isNumber(value['at']) &&
    isMotion(value['enter']) &&
    isMotion(value['leave']) &&
    isNullable(value['box'], isBox) &&
    isNullable(value['wordsBox'], isBox) &&
    isNullable(value['look'], isLayerLook) &&
    isListOf(value['kids'], isLayerRow) &&
    isNullable(value['sole'], isLayerRow) &&
    isBoolean(value['whole']) &&
    isOneOf(LAYER_DRAWN)(value['drawn']) &&
    isBoolean(value['full'])
  );
}

export function isLayersReport(value: unknown): value is LayersReport {
  return (
    isFields(value) &&
    isNumber(value['seq']) &&
    isNumber(value['from']) &&
    isNumber(value['to']) &&
    isNumber(value['at']) &&
    isListOf(value['lost'], isString) &&
    isListOf(value['underHide'], isString) &&
    isNullable(value['rows'], (rows: unknown): rows is LayerRow[] => isListOf(rows, isLayerRow))
  );
}

export function isAskedLook(value: unknown): value is AskedLook {
  return (
    isFields(value) &&
    isNullable(value['weight'], isNumber) &&
    (value['italic'] === 0 || value['italic'] === 1 || value['italic'] === null) &&
    isNullable(value['px'], isNumber) &&
    (value['leading'] === 'normal' || isNullable(value['leading'], isNumber)) &&
    isNullable(value['tracking'], isNumber) &&
    isNullable(value['align'], isOneOf(ALIGNS)) &&
    isNullable(value['face'], isString) &&
    isString(value['cls']) &&
    isNullable(value['kin'], isString) &&
    isNumber(value['at']) &&
    isNullable(value['fill'], isColor) &&
    isNullable(value['ink'], isColor) &&
    isNullable(value['radius'], isNumber) &&
    isNumber(value['most']) &&
    isNullable(value['size'], isNumber) &&
    (value['hidden'] === 0 || value['hidden'] === null) &&
    isNullable(value['entry'], isString) &&
    isBoolean(value['home']) &&
    isListOf(value['lapsed'], isOneOf(PROPERTIES)) &&
    isString(value['family']) &&
    (value['variants'] === undefined ||
      (isFields(value['variants']) &&
        isListOf(value['variants']['ink'], isColor) && value['variants']['ink'].length <= 4 &&
        isListOf(value['variants']['px'], isNumber) && value['variants']['px'].length <= 4 &&
        isListOf(value['variants']['weight'], isNumber) && value['variants']['weight'].length <= 4 &&
        isListOf(value['variants']['italic'], (v): v is number => v === 0 || v === 1) && value['variants']['italic'].length <= 2 &&
        isListOf(value['variants']['relative'], isOneOf(OWN_TEXT_STYLES)))) &&
    (value['own'] === undefined || isListOf(value['own'], isOneOf(OWN_TEXT_STYLES))) &&
    (value['linePx'] === undefined || (isNumber(value['linePx']) && value['linePx'] > 0)) &&
    (value['shows'] === undefined || isNullable(value['shows'], isString))
  );
}

/** A record as `parseRetouchedRecord` gives it: each entry one the player would keep. The frame parses it again. */
export function isRetouchedRecord(value: unknown): value is RetouchedRecord {
  return isFields(value) && Array.isArray(value['layers']) && value['layers'].length <= MAX_RETOUCHED_LAYERS && value['layers'].every((layer: unknown) => parseRetouchLayer(layer) !== null);
}
