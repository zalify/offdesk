import { videoFlags } from '../host/flags.ts';
import type { ReactElement } from 'react';
import { ArrowLeftToLine, ArrowRightToLine, RotateCcw, Scissors } from 'lucide-react';
import { ChromeButton, Tip, ToolButton } from '@openartifactsai/editor-kit/react';
import { ScrubNumberField } from '@openartifactsai/ui';
import { useFilm } from '../stores/film.ts';
import { usePlayback } from '../stores/playback.ts';
import { PanelRow } from '../tweaks/PanelSection.tsx';
import { isDrawnPart, partTrim, recutSplitWhy, sayWhy, splitPart, trimPart, trimToPlayhead } from './trims.ts';
import * as words from './words.ts';

const toMs = (value: number): number => Math.round(value * 1000) / 1000;
/** Start and End move a tenth of a second a step, a second with Shift. */
const STEP = 0.1;

/** Puts back what a trim cut from one end; an empty slot of the same size when nothing is cut there. */
function PutBack({ label, cut, off, onPut }: { label: string; cut: boolean; off: boolean; onPut: () => void }): ReactElement {
  if (!cut) return <span className="size-8 shrink-0" />;
  return <ToolButton label={label} tipSide="left" size="md" disabled={off} icon={<RotateCcw />} onClick={onPut} />;
}

/** Split at the playhead: still focusable when it cannot, so a click or Enter says why. */
function SplitButton({ index, off }: { index: number; off: boolean }): ReactElement {
  usePlayback((s) => s.time);
  useFilm((s) => s.revision);
  const why = off ? null : recutSplitWhy(index);
  return (
    <Tip label={words.SPLIT_TIP} side="top">
      <ChromeButton
        aria-disabled={why !== null || undefined}
        aria-description={words.SPLIT_TIP}
        disabled={off}
        className={why !== null ? 'opacity-40' : undefined}
        onClick={() => {
          if (why !== null) sayWhy(words.SPLIT_WHY[why]);
          else splitPart(index);
        }}
      >
        <Scissors className="size-4" aria-hidden />
        {words.SPLIT_AT_PLAYHEAD}
      </ChromeButton>
    </Tip>
  );
}

/** A drawn scene's start and end within it, trims to the playhead, a split at the playhead, and what trimming keeps. */
export function TrimRows({ index, off }: { index: number; off: boolean }): ReactElement | null {
  useFilm((s) => s.records.recut);
  useFilm((s) => s.revision);
  if (!videoFlags().trimScenes || !isDrawnPart(index)) return videoFlags().splitScenes && isDrawnPart(index) ? <SplitOnly index={index} off={off} /> : null;
  const trim = partTrim(index);
  if (trim === null) return null;
  const { from, to, whole, limits } = trim;
  const key = `${index}:${from}:${to}`;
  return (
    <>
      <PanelRow label={words.TRIM_START}>
        <ScrubNumberField
          key={`start:${key}`}
          aria-label={words.TRIM_START}
          aria-description={words.TRIM_NOTE}
          className="min-w-0 flex-1"
          value={toMs(from)}
          unit="s"
          step={STEP}
          largeStep={1}
          precision={2}
          min={toMs(limits.start[0])}
          max={toMs(limits.start[1])}
          disabled={off}
          onCommit={(seconds) => trimPart(index, seconds, to)}
        />
        <PutBack label={words.TRIM_RESET_START} cut={from > limits.start[0]} off={off} onPut={() => trimPart(index, 0, to)} />
      </PanelRow>
      <PanelRow label={words.TRIM_END}>
        <ScrubNumberField
          key={`end:${key}`}
          aria-label={words.TRIM_END}
          aria-description={words.TRIM_NOTE}
          className="min-w-0 flex-1"
          value={toMs(to)}
          unit="s"
          step={STEP}
          largeStep={1}
          precision={2}
          min={toMs(limits.end[0])}
          max={toMs(limits.end[1])}
          disabled={off}
          onCommit={(seconds) => trimPart(index, from, seconds)}
        />
        <PutBack label={words.TRIM_RESET_END} cut={to < limits.end[1] - 0.001} off={off} onPut={() => trimPart(index, from, whole)} />
      </PanelRow>
      <div className="flex flex-wrap justify-end gap-1">
        <ChromeButton disabled={off} onClick={() => trimToPlayhead(index, 'start')}>
          <ArrowLeftToLine className="size-4" aria-hidden />
          {words.TRIM_START_HERE}
        </ChromeButton>
        <ChromeButton disabled={off} onClick={() => trimToPlayhead(index, 'end')}>
          <ArrowRightToLine className="size-4" aria-hidden />
          {words.TRIM_END_HERE}
        </ChromeButton>
        {videoFlags().splitScenes ? <SplitButton index={index} off={off} /> : null}
      </div>
      <p className="text-xs leading-4 text-chrome-muted">{words.TRIM_NOTE}</p>
    </>
  );
}

function SplitOnly({ index, off }: { index: number; off: boolean }): ReactElement {
  return (
    <div className="flex justify-end">
      <SplitButton index={index} off={off} />
    </div>
  );
}
