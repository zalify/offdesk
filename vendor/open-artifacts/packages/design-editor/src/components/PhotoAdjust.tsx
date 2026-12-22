/**
 * A picture's adjustment sliders (Brightness, Contrast, Saturation, Warmth)
 * and Reset adjustments, shared by the selection bar's Adjust popup and the
 * Properties panel's Photo section. A drag writes as it goes and is one undo
 * step; a filter that can't be read this way turns the sliders off and says
 * why.
 */

import { uiFormat, uiText } from '../i18n/locale.ts';
import { useRef } from 'react';
import { SliderInput, cn, type SliderLook } from '@openartifactsai/ui';
import { ADJUSTMENTS, ADJUST_UNREADABLE, RESET_ADJUSTMENTS, isAdjusted, readAdjustments, writeAdjustments, type Adjustment } from '../lib/photo-adjust.ts';
import { attributeValue, resolveElement } from '@openartifactsai/dc';
import { useDocument } from '../state/document.ts';
import { templateOf, useAgent } from '../services/agent.ts';
import { session } from '../services/session.ts';
import { PICTURE_WORDS, originalOf, type BrushMode } from '../lib/picture-cut.ts';
import { isEditablePicture, removeBackground, removeNoteBackground, resetNoteToOriginal, resetToOriginal, startBrush, usePictureEdit } from '../services/picture-edit.ts';
import { isLockedObject } from '@openartifactsai/design-core';

/** How sliders look here (the Properties panel's slider look). */
const SLIDER: SliderLook = {
  root: 'flex h-6 min-w-0 flex-1 items-center px-1 data-[disabled]:opacity-40',
  track: 'h-[3px] w-full rounded-full bg-chrome-selected',
  indicator: 'rounded-full bg-chrome-accent',
  thumb: 'size-3.5 rounded-full bg-white shadow-[0_0_0_1px_rgb(0_0_0/0.12),0_1px_3px_rgb(0_0_0/0.2)] outline-none focus-visible:outline-2 focus-visible:outline-[#257de0]',
};

let serial = 0;

export function AdjustSliders({
  filter,
  disabled,
  onWrite,
  className,
}: {
  /** The picture's `filter` as written. */
  filter: string | undefined;
  disabled: boolean;
  /** Writes the new filter (null removes it); edits sharing `coalesce` are one undo step. */
  onWrite: (filter: string | null, coalesce?: string) => void;
  className?: string;
}) {
  const read = readAdjustments(filter);
  const off = disabled || read === null;
  const drag = useRef<string | null>(null);
  const write = (key: Adjustment, value: number, coalesce?: string): void => {
    if (!read) return;
    onWrite(writeAdjustments({ ...read.adjust, [key]: Math.round(value) }, read) ?? null, coalesce);
  };
  return (
    <div className={cn('flex flex-col gap-0.5', className)} title={read === null ? ADJUST_UNREADABLE : undefined}>
      {ADJUSTMENTS.map(([key, label]) => (
        <div key={key} className="flex h-7 items-center gap-2">
          <span className="w-[72px] shrink-0 text-[12px] text-chrome-muted">{label}</span>
          <SliderInput
            aria-label={label}
            look={SLIDER}
            min={-100}
            max={100}
            value={read?.adjust[key] ?? 0}
            disabled={off}
            onChange={(value) => {
              drag.current ??= `adjust-${key}-${++serial}`;
              write(key, value, drag.current);
            }}
            onCommit={(value) => {
              write(key, value, drag.current ?? undefined);
              drag.current = null;
            }}
          />
          <span className="w-8 shrink-0 text-right text-[12px] tabular-nums text-chrome-muted">{read?.adjust[key] ?? 0}</span>
        </div>
      ))}
      <button
        type="button"
        disabled={off || !isAdjusted(read!.adjust)}
        className="flex h-7 items-center rounded-[6px] px-1.5 text-left text-[13px] text-chrome-fg hover:bg-chrome-hover disabled:text-chrome-muted disabled:hover:bg-transparent"
        onClick={() => read && onWrite(writeAdjustments({ brightness: 0, contrast: 0, saturation: 0, warmth: 0 }, read) ?? null)}
      >
        {RESET_ADJUSTMENTS}
      </button>
    </div>
  );
}

/** What the picture tools can do for one `<img>`, shared by the selection bar and the Photo section. */
export function usePictureTools(target: { board: string; tid: number; path: number[] }, blocked: boolean) {
  const source = useDocument((s) => s.boards[target.board]?.source ?? null);
  const agent = useAgent((s) => s.status);
  const asked = usePictureEdit((s) => s.asked);
  const brush = usePictureEdit((s) => s.brush);
  const element = source ? resolveElement(templateOf(source), target.tid, target.path) : null;
  const src = element ? attributeValue(element, 'src') : undefined;
  const editable = !blocked && element?.tag === 'img' && isEditablePicture(src);
  const waiting = src !== undefined && src in asked;
  const hasAgent = session().agent !== null && session().agent !== undefined;
  return {
    editable,
    waiting,
    brushing: brush !== null && brush.board === target.board && brush.tid === target.tid,
    original: src ? originalOf(src) : null,
    canAsk: editable && hasAgent && agent.available && !waiting,
    askHint: hasAgent && agent.available ? uiFormat`Asks ${agent.name}` : uiText('No agent is connected'),
    removeBackground: () => void removeBackground(target),
    brush: (mode: BrushMode) => void startBrush(target, mode),
    reset: () => resetToOriginal(target),
  };
}

/** Remove background and Reset to original for a picture placed on the canvas (a note). */
export function useNotePictureTools(id: string, blocked: boolean) {
  const note = useDocument((s) => s.canvas.notes[id]);
  const agent = useAgent((s) => s.status);
  const asked = usePictureEdit((s) => s.asked);
  const src = note?.kind === 'image' && !note.video ? note.src : undefined;
  const editable = !blocked && !isLockedObject(note) && isEditablePicture(src);
  const waiting = src !== undefined && src in asked;
  const hasAgent = session().agent !== null && session().agent !== undefined;
  return {
    editable,
    waiting,
    original: src ? originalOf(src) : null,
    canAsk: editable && hasAgent && agent.available && !waiting,
    askHint: hasAgent && agent.available ? uiFormat`Asks ${agent.name}` : uiText('No agent is connected'),
    removeBackground: () => void removeNoteBackground(id),
    reset: () => resetNoteToOriginal(id),
  };
}

/** The Photo section's tools: Remove background, Erase, Restore and Reset to original. */
export function PictureTools({ target, blocked }: { target: { board: string; tid: number; path: number[] }; blocked: boolean }) {
  const tools = usePictureTools(target, blocked);
  const button = 'flex h-7 items-center gap-1.5 rounded-[6px] border border-chrome-line px-2 text-[12px] text-chrome-fg hover:bg-chrome-hover disabled:opacity-40 disabled:hover:bg-transparent';
  return (
    <div className="flex flex-wrap gap-1.5 px-3 pb-1.5">
      <button type="button" className={button} disabled={!tools.canAsk} title={tools.askHint} onClick={tools.removeBackground}>
        {tools.waiting ? PICTURE_WORDS.removingBackground : PICTURE_WORDS.removeBackground}
      </button>
      <button type="button" className={button} disabled={!tools.editable} aria-pressed={tools.brushing} onClick={() => tools.brush('erase')}>
        {PICTURE_WORDS.erase}
      </button>
      <button type="button" className={button} disabled={!tools.editable} onClick={() => tools.brush('restore')}>
        {PICTURE_WORDS.restore}
      </button>
      {tools.original ? (
        <button type="button" className={button} disabled={!tools.editable} onClick={tools.reset}>
          {PICTURE_WORDS.resetOriginal}
        </button>
      ) : null}
    </div>
  );
}
