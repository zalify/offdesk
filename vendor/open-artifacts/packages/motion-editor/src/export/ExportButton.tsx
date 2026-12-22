/** The toolbar's Export button, with the dialog it opens. */

import { useExportAllowed, ToolButton } from '@openartifactsai/editor-kit/react';
import { Download } from 'lucide-react';
import type { ReactNode } from 'react';
import { useFilm } from '../stores/film.ts';
import { usePopupSide } from '../transport/placement.ts';
import { ExportDialog } from './ExportDialog.tsx';
import { useEffect } from 'react';
import { maybeSession } from '../host/session.ts';
import { closeExport, openExport } from './run.ts';
import * as words from './words.ts';

export function ExportButton(): ReactNode {
  const ready = useFilm((state) => state.stage === 'ready' && state.meta !== null);
  const tipSide = usePopupSide();
  const allowed = useExportAllowed(maybeSession()?.downloads);
  useEffect(() => {
    if (!allowed) closeExport();
  }, [allowed]);
  if (!allowed) return null;
  return (
    <>
      <ToolButton label={words.EXPORT} tip={ready ? words.EXPORT : words.EXPORT_UNAVAILABLE} size="lg" tipSide={tipSide} disabled={!ready} icon={<Download />} onClick={openExport} />
      <ExportDialog />
    </>
  );
}
