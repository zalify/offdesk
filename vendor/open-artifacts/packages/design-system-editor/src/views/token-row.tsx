/** Row commands for colors, lengths, shadows and text styles. */
import { rowMenu } from './row-menu.ts';
import { Button, Dialog, IconButton, Menu, MenuItem, TextInput, isComposingKey, toast } from '@openartifactsai/ui';
import { ArrowRight, Copy, MoreHorizontal, Pencil, Trash2 } from 'lucide-react';
import { useRef, useState } from 'react';
import { uiFormat, uiText } from '../i18n/locale.ts';
import { tokenInputName } from '../lib/token-edits.ts';
import { copyText } from '../services/downloads.ts';
import { changeTokens } from '../services/token-actions.ts';
import { anchorId, useView } from '../state/view.ts';

/** Follow a reference even when it points into another group. A removed destination is actionable feedback. */
export function goToColor(name: string): void {
  const id = anchorId('token', name);
  const target = document.getElementById(id);
  if (!target?.closest('[data-system-section="colors"]')) {
    toast.add({ title: uiFormat`${name} is not in this file` });
    return;
  }
  const view = useView.getState();
  view.go('colors', id);
  view.setFocus({ kind: 'token', family: 'color', name });
  target.querySelector<HTMLElement>('[data-token-options]')?.focus({ preventScroll: true });
}

/** Remember the neighboring actions before the menu closes. Never override a new destination. */
function landingAfterRemoval(row: HTMLElement | null) {
  const section = row?.closest('[data-system-section]');
  const buttons = [...section?.querySelectorAll<HTMLElement>('[data-token-options]') ?? []];
  const position = buttons.findIndex((button) => row?.contains(button));
  return () => {
    if (!row || position === -1) return;
    requestAnimationFrame(() => {
      if (row.isConnected || document.activeElement !== document.body) return;
      const button = [buttons[position + 1], buttons[position - 1]].find((item) => item?.isConnected);
      (button ?? section?.querySelector<HTMLElement>('button:not(:disabled)'))?.focus();
    });
  };
}

interface ValueCell { value: string; alias?: string | null }
interface Opening { x: number; y: number; theme?: string }

/** The row button uses the first theme. A context menu uses the theme under the pointer or keyboard. */
export function useTokenRow(family: string, name: string, editable: boolean, cell: (theme?: string) => ValueCell) {
  const ref = useRef<HTMLDivElement>(null);
  const [open, setOpen] = useState(false);
  const [point, setPoint] = useState<Opening>();
  const [renaming, setRenaming] = useState(false);
  const [draft, setDraft] = useState(name);
  const row = {
    ref, 'data-token-row': '',
    ...rowMenu((at, target) => {
      setPoint({ ...at, theme: target.closest<HTMLElement>('[data-token-cell]')?.dataset.tokenCell });
      setOpen(true);
    }),
  };
  const rename = async () => {
    if (await changeTokens(family, [{ name, rename: tokenInputName(draft) }])) setRenaming(false);
  };
  const remove = async () => {
    const land = landingAfterRemoval(ref.current);
    if (await changeTokens(family, [{ name }])) land();
  };
  const { value, alias } = cell(point?.theme);
  const menu = <>
    <Menu
      trigger={<IconButton data-token-options="" size="sm" label={uiFormat`${name} options`} icon={<MoreHorizontal className="size-3.5" />} />}
      open={open}
      onOpenChange={(next) => {
        setOpen(next);
        if (!next) setPoint(undefined);
      }}
      at={point}
      align={point ? 'start' : 'end'}
    >
      {alias && <MenuItem icon={<ArrowRight className="size-3.5" />} onSelect={() => requestAnimationFrame(() => goToColor(alias))}>
        {uiFormat`Go to ${alias}`}
      </MenuItem>}
      {editable && <MenuItem icon={<Pencil className="size-3.5" />} onSelect={() => {
        setDraft(name);
        setRenaming(true);
      }}>{uiText('Rename')}</MenuItem>}
      {value && <MenuItem icon={<Copy className="size-3.5" />} onSelect={() => void copyText(value, value)}>
        {uiText('Copy value')}
      </MenuItem>}
      {editable && <MenuItem danger icon={<Trash2 className="size-3.5" />} onSelect={() => void remove()}>
        {uiText('Delete')}
      </MenuItem>}
    </Menu>
    {editable && renaming && <Dialog
      open
      onOpenChange={setRenaming}
      title={uiFormat`Rename ${name}`}
      description={uiText('The README and component variables follow the new name. Update any other projects using the old name.')}
      footer={<>
        <Button onClick={() => setRenaming(false)}>{uiText('Cancel')}</Button>
        <Button variant="primary" onClick={() => void rename()}>{uiText('Rename')}</Button>
      </>}
    >
      <TextInput autoFocus value={draft} onChange={(event) => setDraft(event.target.value)} onKeyDown={(event) => {
        if (event.key === 'Enter' && !isComposingKey(event.nativeEvent)) void rename();
      }} />
    </Dialog>}
  </>;
  return { row, menu, remove };
}
