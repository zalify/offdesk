/** The toolbar at the foot of the page, for someone who may edit: fonts, inserts, More, and asking the agent. Not on a phone. */
import { getToolbarKeyTarget, isTextField } from '@openartifactsai/editor-kit';
import { Card } from '@openartifactsai/editor-kit/react';
import { isComposingKey } from '@openartifactsai/ui';
import { type KeyboardEvent, type ReactNode } from 'react';
import { PHONE_QUERY, useMedia } from '../app/media.ts';
import { slotViews } from '../app/slots.ts';
import { useDocs } from '../app/store.ts';
import { docComments } from '../comments/store.ts';
import { Slot } from './Slot.tsx';

/** Room the toolbar takes at the foot of the page, which what else sits there keeps clear of. */
export const FOOT_ROOM = '56px';

export function useFootShown(): boolean {
  const writable = useDocs(state => state.writable);
  const ready = useDocs(state => state.phase.kind === 'ready');
  const phone = useMedia(PHONE_QUERY);
  return writable && ready && !phone && slotViews('foot').length > 0;
}

/** The arrow keys, Home and End move between the toolbar's buttons. */
function moveAlong(event: KeyboardEvent<HTMLDivElement>): void {
  if (isComposingKey(event.nativeEvent) || event.metaKey || event.ctrlKey || event.altKey) return;
  if (isTextField(event.target)) return;
  if (document.querySelector('[role="menu"], [role="listbox"]')) return;
  const buttons = [...event.currentTarget.querySelectorAll<HTMLButtonElement>('button:not([disabled])')];
  const active = document.activeElement;
  const index = active instanceof HTMLButtonElement ? buttons.indexOf(active) : -1;
  const next = getToolbarKeyTarget(event.key, index, buttons.length);
  if (next === null) return;
  event.preventDefault();
  buttons[next]?.focus();
}

export function FootBar(): ReactNode {
  const shown = useFootShown();
  // In comment mode the annotation tools' toolbar takes its place.
  const marking = docComments.store(state => state.on);
  if (!shown || marking) return null;
  return (
    <div className="pointer-events-none absolute inset-x-0 bottom-4 z-30 flex justify-center px-4">
      <Card role="toolbar" aria-label="Page" className="max-w-full gap-0.5 overflow-x-auto p-1" data-doc-foot="" onKeyDown={moveAlong}>
        <Slot name="foot" />
      </Card>
    </div>
  );
}
