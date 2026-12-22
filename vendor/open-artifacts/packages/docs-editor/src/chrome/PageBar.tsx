/** On a phone, the bar under the top bar: which tab is open. Elsewhere the page shows its cards (PageCards.tsx). */
import { type ReactNode } from 'react';
import { useDocShell } from '../app/shell.ts';
import { DocTitle, AccessBadge } from '../topbar/DocTitle.tsx';
import { useTopBar } from '../topbar/store.ts';
import { PHONE_QUERY, useMedia } from '../app/media.ts';
import { slotViews } from '../app/slots.ts';
import { Slot } from './Slot.tsx';

const ON_PHONE = ['tabs-picker'];

export function PageBar(): ReactNode {
  const framed = useDocShell(state => state.draws.has('formats'));
  const renaming = useTopBar(state => state.renaming);
  const phone = useMedia(PHONE_QUERY);
  if (!phone || !slotViews('pageBar').some(({ key }) => ON_PHONE.includes(key))) return null;
  return (
    <div inert={framed && !renaming} data-doc-phone-bar={(framed && !renaming) || undefined} className="flex h-10 flex-none items-center gap-1 overflow-x-auto bg-ground px-3" role="toolbar" aria-label="Page">
      <Slot name="pageBar" only={ON_PHONE} />
      {framed && <>
        <div className="flex-1" />
        {renaming ? <DocTitle /> : <AccessBadge />}
      </>}
    </div>
  );
}
