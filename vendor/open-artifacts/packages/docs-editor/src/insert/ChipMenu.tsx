import { ChromeMenuItem, ChromeMenuSeparator } from '@openartifactsai/editor-kit/react';
import { Copy, CopyPlus, Trash2 } from 'lucide-react';
import type { ReactNode } from 'react';
import { useEditor } from '../editor/format.ts';
import { AnchoredMenu } from '../tables/AnchoredMenu.tsx';
import { CHIP_WORDS, copyChip, deleteChipAt, duplicateChipAt, useChipMenu } from './chip-menu.ts';

/** A chip's own menu, where it was right-clicked. */
export function ChipMenu(): ReactNode {
  const open = useChipMenu(state => state.open);
  const view = useEditor(state => state.view);
  if (!open || !view) return null;
  const close = () => useChipMenu.setState({ open: null });
  const run = (act: typeof copyChip) => () => {
    close();
    act(view, open);
  };
  return (
    <AnchoredMenu left={open.left} top={open.top} open onClose={close} mark="data-chip-menu">
      <ChromeMenuItem icon={<Copy className="size-4" />} onSelect={run(copyChip)}>
        {CHIP_WORDS.copy}
      </ChromeMenuItem>
      <ChromeMenuItem icon={<CopyPlus className="size-4" />} onSelect={run(duplicateChipAt)}>
        {CHIP_WORDS.duplicate}
      </ChromeMenuItem>
      <ChromeMenuSeparator />
      <ChromeMenuItem danger icon={<Trash2 className="size-4" />} onSelect={run(deleteChipAt)}>
        {CHIP_WORDS.remove}
      </ChromeMenuItem>
    </AnchoredMenu>
  );
}
