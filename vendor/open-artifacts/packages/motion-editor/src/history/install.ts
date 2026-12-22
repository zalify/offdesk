import { uiText } from '../i18n/labels.ts';
import { createElement } from 'react';
import { create } from 'zustand';
import { wireVersionHistory } from '@openartifactsai/editor-kit';
import { MenuItem } from '@openartifactsai/ui';
import { pause } from '../engine/actions.ts';
import { session } from '../host/session.ts';
import { onShellCommand, setShellReport } from '../host/shell.ts';
import { MORE_GROUP, registerMoreItem } from '../transport/more.ts';

const closed = { open: false, canRestore: false };
export const useFilmHistory = create(() => closed);

function toggle(): void {
  const open = !useFilmHistory.getState().open;
  if (open) pause();
  useFilmHistory.setState({ open });
}

export function startFilmHistory(): () => void {
  const { history, inline, shell, canRestore } = session();
  if (inline || !history) return () => undefined;
  const stop = wireVersionHistory({
    history,
    roleMayRestore: canRestore,
    report: setShellReport,
    onCommand: onShellCommand,
    toggle,
    setCanRestore: (can) => useFilmHistory.setState({ canRestore: can }),
  });
  // A standalone page has no Shell button.
  const removeRow = shell ? null : registerMoreItem({
    id: 'history',
    group: MORE_GROUP.undo,
    order: 1,
    render: () => createElement(MenuItem, { onSelect: toggle, children: uiText('Version history') }),
  });
  return () => {
    stop();
    removeRow?.();
    useFilmHistory.setState(closed);
  };
}
