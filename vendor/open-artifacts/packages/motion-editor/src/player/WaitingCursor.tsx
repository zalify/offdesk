/**
 * The agent's pointer over the empty picture while it makes a new film: a bubble beside it says what it is doing,
 * then gives a few tips, one line at a time.
 */

import { useEffect, useMemo, useState, type ReactElement } from 'react';
import type { ScenesFile } from '@openartifactsai/motion-core';
import { editingShown, useWorking } from '../stores/working.ts';
import { FIRST_LINE_MS, NEXT_LINE_MS, lineAt, nextLine, waitingLines, type FilmPlan, type LineStep } from './waiting-lines.ts';
import * as words from './words.ts';

const lessMotion = (): boolean => globalThis.matchMedia?.('(prefers-reduced-motion: reduce)').matches === true;
const finePointer = (): boolean => globalThis.matchMedia?.('(pointer: fine)').matches !== false;

/** The scenes `scenes.json` lists, as the pointer counts them. */
export function filmPlan(scenes: ScenesFile | null): FilmPlan | null {
  const first = scenes?.scenes[0];
  return scenes === null || first === undefined ? null : { of: scenes.scenes.length, first: first.name.trim() || first.id };
}

export function WaitingCursor({ plan, waitsOnYou }: { plan: FilmPlan | null; waitsOnYou: boolean }): ReactElement {
  const agent = useWorking((s) => s.name);
  const edits = useWorking(editingShown);
  const lines = useMemo(() => waitingLines(plan, agent, { edits, mouse: finePointer() }), [plan, agent, edits]);
  const [step, setStep] = useState<{ from: string; step: LineStep }>({ from: lines.first, step: { at: -1, shown: 0 } });
  if (step.from !== lines.first) setStep({ from: lines.first, step: { at: -1, shown: step.step.shown } });
  useEffect(() => {
    if (waitsOnYou) return;
    const next = nextLine(step.step, lines, lessMotion());
    if (next === null) return;
    const timer = setTimeout(() => setStep({ from: step.from, step: next }), step.step.at === -1 ? FIRST_LINE_MS : NEXT_LINE_MS);
    return () => clearTimeout(timer);
  }, [step, lines, waitsOnYou]);
  const line = waitsOnYou ? words.WAITING_FOR_YOU : lineAt(step.step, lines);
  return (
    <div aria-hidden="true" data-waiting-cursor="" className="pointer-events-none -ml-3 flex items-start">
      <svg width="16" height="16" viewBox="0 0 18 18" className="shrink-0 drop-shadow">
        <path d="M2 1.5 L15 8.5 L9 10 L6.5 16 Z" className="fill-chrome-accent" stroke="white" strokeWidth="1.2" strokeLinejoin="round" />
      </svg>
      <span data-waiting-line="" className="mt-3 max-w-72 rounded-2xl rounded-tl-sm bg-chrome-accent px-3 py-1.5 text-left text-[13px] font-medium text-white shadow-popup">
        <span className={waitsOnYou ? undefined : 'motion-safe:animate-pulse'}>{line}</span>
      </span>
    </div>
  );
}
