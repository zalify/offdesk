import type { ReactElement } from 'react';
import { isApplePlatform } from '@openartifactsai/editor-kit';
import { ShortcutsSheet } from '@openartifactsai/editor-kit/react';
import { SwitchInput } from '@openartifactsai/ui';
import { KEYBOARD_SHORTCUTS, SINGLE_KEY_SHORTCUTS, shownGroups } from '../lib/shortcut-sheet.ts';
import { canEditBoard } from '../services/actions.ts';
import { pageZoomOffered } from '../services/page-zoom.ts';
import { maybeSession } from '../services/session.ts';
import { returnSheetFocus, setShortcutSheet, useShortcutSheet } from '../services/shortcut-sheet.ts';
import { usePreferences } from '../state/preferences.ts';

/** The keyboard shortcuts sheet (⌘/), with the single-key switch under it. */
export function ShortcutSheet(): ReactElement {
  const open = useShortcutSheet((state) => state.open);
  const singleKeys = usePreferences((state) => state.letterKeys);
  const pageZoom = usePreferences((state) => state.pageZoom);
  const session = maybeSession();
  const groups = shownGroups({
    editable: canEditBoard(),
    comments: session?.comments != null && session.canComment,
    singleKeys,
    browserZooms: pageZoom && pageZoomOffered(),
    apple: isApplePlatform(),
  });
  return (
    <ShortcutsSheet
      open={open}
      onOpenChange={setShortcutSheet}
      title={KEYBOARD_SHORTCUTS}
      groups={groups}
      finalFocus={returnSheetFocus}
      footer={
        <label className="mt-4 flex items-center justify-between gap-3 border-t border-line pt-3 text-[13px]" data-single-keys-switch="">
          <span>{SINGLE_KEY_SHORTCUTS}</span>
          <SwitchInput checked={singleKeys} onChange={(on) => usePreferences.getState().setLetterKeys(on)} aria-label={SINGLE_KEY_SHORTCUTS} />
        </label>
      }
    />
  );
}
