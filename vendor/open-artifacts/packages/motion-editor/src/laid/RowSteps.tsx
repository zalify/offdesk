import type { ReactElement } from 'react';
import { Button } from '@openartifactsai/ui';
import { useTimelineSeams } from '../timeline/lanes.ts';
import { LAID_ROWS_LANE, canRowMove, moveRow } from './rows.ts';
import { useLaidRecord, useLaidUi } from './state.ts';
import * as words from './words.ts';

/**
 * Move up a row and Move down a row for `of` (a laid item's id or a title's stack key), while the timeline shows the
 * rows. `before` runs first (to write what is still on show).
 */
export function RowSteps({ of, off, variant, before }: { of: string; off: boolean; variant?: 'secondary' | 'ghost'; before?: () => void }): ReactElement | null {
  const shown = useTimelineSeams((s) => s.lanes.some((lane) => lane.id === LAID_ROWS_LANE));
  useTimelineSeams((s) => s.rowTitles);
  useLaidUi((s) => s.least);
  useLaidRecord();
  if (!shown) return null;
  return (
    <>
      {[-1, 1].map((step) => {
        const no = off || !canRowMove(of, step);
        return (
          <Button
            key={step}
            size="sm"
            variant={variant}
            data-row-step={step}
            aria-disabled={no || undefined}
            onClick={() => {
              if (no) return;
              before?.();
              moveRow(of, step);
            }}
          >
            <span className={no ? 'opacity-40' : undefined}>{step < 0 ? words.MOVE_UP_ROW : words.MOVE_DOWN_ROW}</span>
          </Button>
        );
      })}
    </>
  );
}
