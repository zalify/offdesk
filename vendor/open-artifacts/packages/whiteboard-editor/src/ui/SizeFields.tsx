/**
 * The Size and rotation fields under the selection (`services/size-fields.ts`
 * opens them): Width, Height (when the height can be set), Rotation (Rotate
 * by for several items) and, for a lone table, Which column and Column width.
 * Tab goes round the fields, Return closes them (in Which column it goes on
 * to the width), Escape puts back what was typed and says the value kept.
 * While a picture is cropped they are its Exact crop fields instead: how much
 * each side leaves out and the zoom; Return ends cropping and ⌘Z cancels it.
 */

import { useEffect, useRef, type KeyboardEvent, type ReactNode } from 'react';
import { useShallow } from 'zustand/react/shallow';
import {
  COLUMN_WIDTH_LIMITS,
  DEFAULT_IMAGE_CROP,
  MAX_ELEMENT_SIZE,
  MAX_ARROW_BOW,
  arrowBow,
  columnWidth,
  elementTurn,
  isElementLocked,
  normalizeTurnDegrees,
  rotatableSelection,
  tableColumnIds,
  widenColumnToFit,
  type BoardElement,
} from '@openartifactsai/whiteboard-core';
import { ScrubNumberField, isComposingKey, minusIgnoredMessage, type NumberLimit } from '@openartifactsai/ui';
import { SIZE_FIELD_WORDS as WORDS, shownAngle, sizeFieldsName, unchangedMessage } from '../lib/size-fields.ts';
import { MoveHorizontal } from 'lucide-react';
import { gestureKey } from '../tools/gesture.ts';
import { announce } from '../services/announce.ts';
import { canEditBoard, rotateSelectionBy } from '../services/actions.ts';
import { undo, redo } from '../services/commands.ts';
import { undoKeyCommand } from '../services/keyboard.ts';
import { closeSizeFields, finishCropFromFields, pickSizeColumn, setCurvePercent, setSizeColumnWidth, useSizeFields, type SizeFieldsOpen } from '../services/size-fields.ts';
import { cancelCrop, setCropSide, setCropZoom } from '../services/crop.ts';
import { CROP_FIELD_WORDS, cropFields } from '../lib/crop-fields.ts';
import { canResizeByKeys, resizeSelectionByKeys } from '../selection/key-shape.ts';
import { naturalImageSize, selectionFrame } from '../selection/transform.ts';
import { useAim } from '../state/aim.ts';
import { useBoard } from '../state/board.ts';
import { currentMeasures } from '../state/measures.ts';
import { useSelection } from '../state/selection.ts';
import { useTool } from '../state/tool.ts';
import { ChromePopover } from './chrome.tsx';

/** One number field of the set. */
interface SizeField {
  label: string;
  said: string;
  value: number;
  unit: string;
  min: number;
  max: number;
  step: number;
  /** Return goes on to the next field instead of closing. */
  picks?: boolean;
  set(value: number, coalesce?: string): void;
}

/** Whether the selection can be turned here and now. */
function turnsNow(elements: readonly BoardElement[], ids: readonly string[]): boolean {
  const chosen = new Set(ids);
  const selected = elements.filter((element) => chosen.has(element.id));
  if (selected.length === 0 || selected.every(isElementLocked)) return false;
  const turnables = rotatableSelection(elements, chosen);
  return turnables.items.length > 0 && turnables.upright.length === 0;
}

/** The Exact crop fields of the picture being cropped, or none when it cannot be cropped here. */
function cropFieldsFor(id: string, elements: readonly BoardElement[]): { fields: SizeField[]; name: string } | undefined {
  const image = elements.find((element) => element.id === id);
  if (image?.type !== 'image' || !canEditBoard() || isElementLocked(image) || useSelection.getState().cropping !== id) return undefined;
  const frame = { w: image.w, h: image.h };
  const fields = cropFields(frame, naturalImageSize(id, frame), image.crop ?? DEFAULT_IMAGE_CROP).map(
    ({ key, label, said, value, min, max, step }): SizeField => ({
      label,
      said,
      value,
      unit: '%',
      min,
      max,
      step,
      set: (next) => void (key === 'zoom' ? setCropZoom(id, next) : setCropSide(id, key, next)),
    }),
  );
  return { fields, name: CROP_FIELD_WORDS.name };
}

/** The fields for what is open now, or none when nothing can change. */
function fieldsFor(open: SizeFieldsOpen, elements: readonly BoardElement[], ids: readonly string[]): { fields: SizeField[]; name: string } | undefined {
  if (open.crop !== undefined) return cropFieldsFor(open.crop, elements);
  const editable = canEditBoard();
  if (open.curve) {
    const arrow = elements.find((item) => item.id === open.curve?.id);
    if (!editable || arrow?.type !== 'arrow' || isElementLocked(arrow)) return undefined;
    const bow = arrowBow(arrow);
    if (bow === undefined) return undefined;
    const at = bow ? arrow.bowAt ?? 0.5 : open.curve.at;
    const half = MAX_ARROW_BOW * 50;
    const fields: SizeField[] = [
      { label: WORDS.curve, said: WORDS.curve, value: Math.round(bow * 50) || 0, unit: '%', min: -half, max: half, step: 1,
        set: (value, key) => setCurvePercent('curve', value, key) },
    ];
    if (at !== undefined) fields.push({
      label: WORDS.curveAt, said: WORDS.curveAt, value: Math.round(at * 100) || 0, unit: '%', min: 50 - half, max: 50 + half, step: 1,
      set: (value, key) => setCurvePercent('at', value, key),
    });
    return { fields, name: WORDS.curve };
  }
  const resizes = editable && canResizeByKeys();
  const turns = editable && turnsNow(elements, ids);
  const chosen = new Set(ids);
  const selected = elements.filter((element) => chosen.has(element.id));
  const box = selectionFrame(selected, currentMeasures())?.box;
  if (!box || !(resizes || turns)) return undefined;
  const fields: SizeField[] = [];
  const sizeField = (label: string, value: number, set: (value: number) => void): SizeField => ({ label, said: label, value: Math.round(value), unit: 'px', min: 1, max: Math.max(MAX_ELEMENT_SIZE, Math.round(value)), step: 1, set });
  if (resizes) {
    fields.push(sizeField(WORDS.width, box.w, (w) => resizeSelectionByKeys(w - box.w, 0)));
    if (open.tall) fields.push(sizeField(WORDS.height, box.h, (h) => resizeSelectionByKeys(0, h - box.h)));
  }
  const turning = open.turning && turns ? elements.find((element) => element.id === open.turning?.id) : undefined;
  const several = ids.length !== 1;
  if (turning && open.turning) {
    const shown = shownAngle(elementTurn(turning), open.turning.turn, several);
    fields.push({
      label: several ? WORDS.angleBy : WORDS.angle,
      said: several ? WORDS.angleBySaid : WORDS.angleSaid,
      value: Math.round(shown),
      unit: '°',
      min: -360,
      max: 360,
      step: 15,
      set: (angle) => void rotateSelectionBy(normalizeTurnDegrees(Math.round(angle) - shown)),
    });
  }
  const [only] = selected;
  const column = open.column;
  if (resizes && selected.length === 1 && only?.type === 'table' && column?.table === only.id) {
    const cols = tableColumnIds(only);
    const width = columnWidth(only, column.col);
    fields.push(
      { label: WORDS.whichColumn, said: WORDS.whichColumn, value: cols.indexOf(column.col) + 1, unit: '', min: 1, max: cols.length, step: 1, picks: true, set: pickSizeColumn },
      {
        label: WORDS.columnWidth,
        said: WORDS.columnWidth,
        value: Math.round(width),
        unit: 'px',
        min: columnWidth(widenColumnToFit(only, column.col, COLUMN_WIDTH_LIMITS.min, width), column.col),
        max: COLUMN_WIDTH_LIMITS.max,
        step: 10,
        set: setSizeColumnWidth,
      },
    );
  }
  return { fields, name: sizeFieldsName(resizes, turning !== undefined) };
}

/** The inputs of the fields, in order. */
function inputsOf(root: HTMLElement): HTMLInputElement[] {
  return [...root.querySelectorAll<HTMLInputElement>('input:not([aria-hidden])')];
}

/** Focuses the field `by` places from `from` (going round), its text selected; returns it. */
function stepField(root: HTMLElement, from: HTMLInputElement, by: number): HTMLInputElement {
  const inputs = inputsOf(root);
  const next = inputs.at((inputs.indexOf(from) + by) % inputs.length) ?? from;
  from.blur();
  next.focus();
  next.select();
  return next;
}

export function SizeFields(): ReactNode {
  const open = useSizeFields((state) => state.open);
  const ids = useSelection((state) => state.ids);
  const editing = useSelection((state) => state.editing);
  const elements = useBoard((state) => state.board.content.elements);
  const { tool, commentMode } = useTool(useShallow((state) => ({ tool: state.tool, commentMode: state.commentMode })));
  const aiming = useAim((state) => state.aim !== null);
  const root = useRef<HTMLDivElement>(null);
  /** The field typed in since its value was last set. */
  const typedIn = useRef<EventTarget | null>(null);
  /** The last value set since this render (a field that commits again as it closes sets nothing twice). */
  const lastSet = useRef<string | undefined>(undefined);
  const scrub = useRef<string | undefined>(undefined);
  if (!open?.curve) scrub.current = undefined;
  lastSet.current = undefined;
  /** The field stepped to: its text is selected again once a new value shows in it (until something is typed). */
  const stepped = useRef<HTMLInputElement | null>(null);
  const step = (from: HTMLInputElement, by: number): void => {
    if (!root.current) return;
    const next = stepField(root.current, from, by);
    stepped.current = next;
    // The picked column's width shows after the fields render again.
    setTimeout(() => {
      if (stepped.current === next && document.activeElement === next) next.select();
    });
  };
  const shown = open !== null && open.of === ids && editing === null && tool === 'select' && !commentMode && !aiming ? fieldsFor(open, elements, ids) : undefined;
  const closes = open !== null && shown === undefined;

  useEffect(() => {
    if (closes) closeSizeFields();
  }, [closes]);

  if (open === null || shown === undefined) return null;

  const onKeyDownCapture = (event: KeyboardEvent<HTMLDivElement>): void => {
    const target = event.target;
    if (event.key.length === 1 && !event.metaKey && !event.ctrlKey) typedIn.current = target;
    const history = undoKeyCommand(event.nativeEvent);
    if (history !== undefined && typedIn.current !== target) {
      event.preventDefault();
      event.stopPropagation();
      // While cropping, undo cancels the crop (the picture as it was when cropping began).
      if (open.crop !== undefined) {
        if (history === 'undo') {
          closeSizeFields();
          cancelCrop();
        }
        return;
      }
      if (history === 'undo') undo();
      else redo();
      return;
    }
    if (event.key === 'Tab') {
      typedIn.current = null;
      event.preventDefault();
      event.stopPropagation();
      if (target instanceof HTMLInputElement) step(target, event.shiftKey ? -1 : 1);
      return;
    }
    if (event.key === 'Escape' && !event.repeat && typedIn.current === target && target instanceof HTMLInputElement) {
      typedIn.current = null;
      // Said once the field has put its value back.
      setTimeout(() => announce(unchangedMessage(target.value)));
    }
  };

  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>): void => {
    if (event.key !== 'Enter' || event.repeat || isComposingKey(event.nativeEvent)) return;
    const target = event.target;
    if (target instanceof HTMLInputElement && target.closest('[data-wb-picks]')) step(target, 1);
    else if (open.crop !== undefined) finishCropFromFields();
    else closeSizeFields();
  };

  return (
    <ChromePopover
      open
      onOpenChange={(next) => {
        if (!next) closeSizeFields();
      }}
      trigger={<button type="button" tabIndex={-1} aria-hidden="true" className="pointer-events-none fixed size-0 opacity-0" style={{ left: open.at.x, top: open.at.y }} />}
      side="bottom"
      align="start"
      gap={0}
      label={shown.name}
      className="p-2"
    >
      <div ref={root} data-wb-size-fields="" className="flex flex-col gap-1 ps-1.5" onKeyDownCapture={onKeyDownCapture} onInputCapture={(event) => {
          typedIn.current = event.target;
          stepped.current = null;
        }} onKeyDown={onKeyDown}>
        {shown.fields.map((field) => (
          <label key={field.label} data-wb-picks={field.picks ? '' : undefined} className="flex items-center justify-between gap-3 text-[13px]">
            {field.label}
            <ScrubNumberField
              aria-label={field.said}
              value={field.value}
              unit={field.unit === '' ? undefined : field.unit}
              min={field.min}
              max={field.max}
              step={field.step}
              {...(open.curve ? {
                label: <MoveHorizontal className="size-3.5" aria-hidden="true" />,
                onChange: (next: number) => {
                  const key = scrub.current ??= gestureKey('curve', field.label);
                  field.set(next, key);
                },
              } : {})}
              smallStep={1}
              className="w-28"
              {...(field.picks ? { onLimit: (limits: readonly NumberLimit[]) => limits.some((limit) => limit.reason === 'no-minus') && announce(minusIgnoredMessage()) } : {})}
              onCommit={(value) => {
                typedIn.current = null;
                if (lastSet.current === field.label + String(value)) return;
                lastSet.current = field.label + String(value);
                field.set(value, scrub.current);
                scrub.current = undefined;
              }}
            />
          </label>
        ))}
      </div>
    </ChromePopover>
  );
}
