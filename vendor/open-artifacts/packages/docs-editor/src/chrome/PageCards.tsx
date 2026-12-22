/**
 * The cards at the top of the page, over the text: the tabs at the left, and at the right how the page shows (Editing
 * or Suggesting, the zoom). On a phone, PageBar.tsx.
 */
import { ChromeDivider } from '@openartifactsai/editor-kit/react';
import { type ReactNode } from 'react';
import { PHONE_QUERY, useMedia } from '../app/media.ts';
import { useDocShell } from '../app/shell.ts';
import { slotViews } from '../app/slots.ts';
import { DocTitle } from '../topbar/DocTitle.tsx';
import { useTopBar } from '../topbar/store.ts';
import { Slot } from './Slot.tsx';

const TABS = ['tabs-picker'];
const MODE = 'suggest-mode';

/** Over the page's top left corner, above the tabs when they show beside the text. */
export function TabsCard(): ReactNode {
  const phone = useMedia(PHONE_QUERY);
  if (phone) return null;
  return (
    <div className="absolute left-2 top-[3px] z-30 flex max-w-[calc(100%-12rem)] empty:hidden" data-doc-page-card="tabs">
      <Slot name="pageBar" only={TABS} />
    </div>
  );
}

/** Over the page's top right corner, left of the panels beside it: Editing or Suggesting, then the zoom. */
export function ViewCard(): ReactNode {
  const framed = useDocShell(state => state.draws.has('formats'));
  const renaming = useTopBar(state => state.renaming);
  const phone = useMedia(PHONE_QUERY);
  if (phone) return null;
  const keys = slotViews('pageBar')
    .map(({ key }) => key)
    .filter(key => !TABS.includes(key) && key !== MODE);
  return (
    <div className="absolute right-2 top-[3px] z-30 flex items-center gap-0.5 empty:hidden" data-doc-page-card="view">
      {/* Rename from the Shell's menu edits the name here; the rest of the doc's bar is the Shell's. */}
      {framed && renaming ? <DocTitle /> : null}
      <Slot name="pageBar" only={[MODE]} />
      <ChromeDivider className="first:hidden" />
      <Slot name="pageBar" only={keys} />
    </div>
  );
}
