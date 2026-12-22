/**
 * The bar at the top while an aim lasts (see `services/aim.ts`): what is
 * being chosen, how (from the keyboard, or "Tap a place." for a place on the
 * board), and Cancel — Done when selecting more — with Escape. It also holds
 * the hidden hint texts the item the keyboard is on is described by, and sets
 * the board's cursor.
 */

import { useEffect, type ReactNode } from 'react';
import { Check, X } from 'lucide-react';
import { aimHintId, aimHintTexts, aimWords, type AimHintKey } from '../lib/aim.ts';
import { aimTitle, cancelAim } from '../services/aim.ts';
import { aimKind, useAim, type AimState } from '../state/aim.ts';
import { Card, ChromeButton, Tip } from './chrome.tsx';

/** The line under the title: how to choose. */
function aimHow(aim: AimState): string | undefined {
  const words = aimWords();
  if (aim.carry || aim.bend) return !aim.keyboard ? words.tapToPlace : aim.bend ? words.howToSpot : words.howToPlace;
  return aim.keyboard ? words.how : undefined;
}

/** The board's cursor while aiming. */
function aimCursor(aim: AimState): string {
  return aim.carry ? 'grabbing' : aim.gather ? 'pointer' : 'crosshair';
}

export function AimBar(): ReactNode {
  const aim = useAim((state) => state.aim);
  const cursor = aim === null ? undefined : aimCursor(aim);

  useEffect(() => {
    const surface = document.querySelector<HTMLElement>('.wb-surface');
    if (!surface || cursor === undefined) return;
    surface.dataset.wbAimCursor = cursor;
    return () => {
      delete surface.dataset.wbAimCursor;
    };
  }, [cursor]);

  if (aim === null) return null;
  const hints = aimHintTexts();
  return (
    <div className="pointer-events-none absolute inset-0 z-30" data-wb-aim="">
      {(Object.keys(hints) as AimHintKey[]).map((key) => (
        <span key={key} hidden id={aimHintId(key)}>
          {hints[key]}
        </span>
      ))}
      <AimBarCard title={aimTitle(aim)} how={aimHow(aim)} done={aimKind(aim) === 'gather'} onCancel={cancelAim} />
    </div>
  );
}

/** The bar itself: what is being chosen, how, and Cancel (or Done) with Escape. */
export function AimBarCard({ title, how, done = false, onCancel }: { title: string; how: string | undefined; done?: boolean; onCancel: () => void }): ReactNode {
  const words = aimWords();
  return (
    <div className="absolute inset-x-0 top-[calc(12px+env(safe-area-inset-top,0px))] flex justify-center px-3">
      <Card role="group" aria-label={title} data-wb-aim-bar="" className="pointer-events-auto flex max-w-full items-center gap-2 py-1 pl-3 pr-1 text-[13px]">
        <span className="flex min-w-0 flex-wrap gap-x-2 py-1">
          <span>{title}</span>
          {how !== undefined && <span className="text-chrome-muted">{how}</span>}
        </span>
        <Tip label={done ? words.done : words.cancel} shortcut="esc" side="bottom">
          <ChromeButton onClick={() => onCancel()}>
            {done ? <Check aria-hidden="true" /> : <X aria-hidden="true" />}
            {done ? words.done : words.cancel}
          </ChromeButton>
        </Tip>
      </Card>
    </div>
  );
}
