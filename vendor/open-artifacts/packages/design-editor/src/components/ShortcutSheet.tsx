import { useMemo, type ReactElement } from 'react';
import { SwitchInput } from '@openartifactsai/ui';
import { isApplePlatform } from '@openartifactsai/editor-kit';
import { ShortcutsSheet } from '@openartifactsai/editor-kit/react';
import { steppableArtboards } from '../lib/artboard-steps.ts';
import { KEYBOARD_SHORTCUTS, SINGLE_KEY_SHORTCUTS, shownGroups } from '../lib/shortcut-sheet.ts';
import { canComment, useComments } from '../services/comments.ts';
import { setShortcutSheet, setSingleKeys, useShortcutSheet, useSingleKeys } from '../services/single-keys.ts';
import { useDocument } from '../state/document.ts';
import { useView } from '../state/view.ts';

/** The keyboard shortcuts sheet (⌘/, or Keyboard shortcuts in the zoom menu), with the single-key switch under it. */
export function ShortcutSheet(): ReactElement {
  const open = useShortcutSheet((s) => s.open);
  const singleKeys = useSingleKeys((s) => s.on);
  const readOnly = useDocument((s) => s.readOnly);
  const canvas = useDocument((s) => s.canvas);
  const page = useView((s) => s.page);
  const comments = useComments((s) => s.available) && canComment();
  const steps = useMemo(() => steppableArtboards(canvas, page).length > 1, [canvas, page]);
  return (
    <ShortcutsSheet
      open={open}
      onOpenChange={setShortcutSheet}
      title={KEYBOARD_SHORTCUTS}
      groups={shownGroups({ editable: !readOnly, comments, steps, tables: true }, singleKeys, isApplePlatform())}
      footer={
        <label className="mt-4 flex items-center justify-between gap-3 border-t border-line pt-3 text-[13px]" data-single-keys-switch="">
          <span>{SINGLE_KEY_SHORTCUTS}</span>
          <SwitchInput checked={singleKeys} onChange={setSingleKeys} aria-label={SINGLE_KEY_SHORTCUTS} />
        </label>
      }
    />
  );
}
