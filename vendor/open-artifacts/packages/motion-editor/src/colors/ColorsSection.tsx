import { useEffect, useId, useMemo, useRef, type ReactElement } from 'react';
import { ColorPicker, ContrastBadge, Section } from '@openartifactsai/ui';
import { baseColorLabels, baseColorRows, baseColorsShown, type BaseColor, type BaseColorRow, type RecoloredColor } from '@openartifactsai/motion-core';
import { useCameUp } from '../engine/came-up.ts';
import { ResetButton } from '../layers/AppearanceGroup.tsx';
import { paintColor, setColorContext, settleColor, useColorEdit } from './actions.ts';
import * as words from './words.ts';

/** Whether the focus is on a slider the keyboard moves: its steps are written after a pause. */
const sliding = (): boolean => document.activeElement?.matches('input[type="range"], [role="slider"]') === true;

function ColorRowControl({ color, label, against, disabled }: { color: BaseColorRow; label: string; against: string | null; disabled: boolean }): ReactElement {
  const pointer = useRef(false);
  return (
    <div
      className="contents"
      data-animation-color={color.name}
      onPointerDownCapture={() => {
        pointer.current = true;
      }}
      onKeyDownCapture={() => {
        pointer.current = false;
      }}
    >
      <div className="flex items-center gap-2">
        <span className="w-[84px] shrink-0 break-words text-[13px] leading-4 text-chrome-muted">{label}</span>
        <div className="min-w-0 flex-1">
          <ColorPicker
            aria-label={label}
            value={color.v}
            alpha={false}
            disabled={disabled}
            contrastAgainst={against}
            onChange={(value) => paintColor(color.was, value, label, 'live')}
            onCommit={(value) => {
              const when = !pointer.current && sliding() ? 'soon' : 'now';
              pointer.current = false;
              paintColor(color.was, value, label, when);
            }}
            onOpenChange={(open) => {
              if (!open) settleColor();
            }}
          />
        </div>
        <ResetButton what={label} onReset={color.changed && !disabled ? () => paintColor(color.was, null, label, 'now') : null} />
      </div>
    </div>
  );
}

/**
 * Theme, Colors: a row for each color the film's `base.css` names. The ones with a part (background, text, main…)
 * show; the rest are under More colors (all of them when none has a part). The text is checked against the background.
 */
export function ColorsSection({
  named,
  pairs,
  written,
  canEdit,
}: {
  named: readonly BaseColor[];
  pairs: readonly RecoloredColor[];
  written: ReadonlySet<string>;
  canEdit: boolean;
}): ReactElement | null {
  const headingId = useId();
  const live = useColorEdit((s) => s.live);
  const fell = useCameUp((s) => s.fell);
  const original = useCameUp((s) => s.original);
  const rows = useMemo(() => baseColorRows(named, pairs, { live, fell, original }), [named, pairs, live, fell, original]);
  const labels = useMemo(() => baseColorLabels(named), [named]);

  useEffect(() => setColorContext({ written, rows: named.map((color) => color.was), rough: named.length === 0 }), [written, named]);
  // A change on its way is written when the section goes (another film, or the tab closed).
  useEffect(() => () => settleColor(), []);

  if (rows.length === 0) return null;
  const groundAt = rows.findIndex((row) => row.part === 'ground');
  const textAt = rows.findIndex((row) => row.part === 'text');
  const against = (index: number): string | null => {
    if (groundAt < 0 || textAt < 0) return null;
    return index === textAt ? rows[groundAt]!.v : index === groundAt ? rows[textAt]!.v : null;
  };
  const shown = baseColorsShown(rows);
  const row = (color: BaseColorRow, index: number): ReactElement => (
    <ColorRowControl key={color.name} color={color} label={labels[index] ?? color.name} against={against(index)} disabled={!canEdit} />
  );
  return (
    <section aria-labelledby={headingId} className="flex flex-col gap-2" data-animation-colors="">
      <h3 id={headingId} className="text-[13px] leading-4 font-[520] text-chrome-fg">
        {words.COLORS}
      </h3>
      {rows.slice(0, shown).map(row)}
      {groundAt >= 0 && textAt >= 0 ? <ContrastBadge color={rows[textAt]!.v} against={rows[groundAt]!.v} /> : null}
      {rows.length > shown ? (
        <div className="-mx-3" data-animation-more-colors="">
          <Section title={words.MORE_COLORS} defaultOpen={rows.slice(shown).some((color) => color.changed)}>
            {rows.slice(shown).map((color, index) => row(color, shown + index))}
          </Section>
        </div>
      ) : null}
    </section>
  );
}
