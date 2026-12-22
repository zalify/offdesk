/** Prints the open tab, laid out as its PDF, in this browser's print dialog. */
import { ChromeMenuItem, useExportAllowed } from '@openartifactsai/editor-kit/react';
import { Printer } from 'lucide-react';
import { type ReactNode } from 'react';
import { maybeSession } from '../app/session.ts';
import { useDocs } from '../app/store.ts';
import { mayExportDoc, printBlocked, printDoc } from './export.ts';
import { useTopBar } from './store.ts';
import { PRINT } from './words.ts';

export function PrintItem(): ReactNode {
  const ready = useDocs(state => state.phase.kind === 'ready');
  const busy = useTopBar(state => state.exporting !== null);
  if (!useExportAllowed(maybeSession()?.downloads) || !maybeSession() || !mayExportDoc()) return null;
  const blocked = printBlocked(ready);
  return (
    <ChromeMenuItem
      icon={<Printer className="size-4" strokeWidth={1.5} />}
      disabled={blocked !== null || busy}
      reason={blocked ?? undefined}
      title={blocked ?? undefined}
      onSelect={() => void printDoc()}
    >
      {PRINT}
    </ChromeMenuItem>
  );
}
