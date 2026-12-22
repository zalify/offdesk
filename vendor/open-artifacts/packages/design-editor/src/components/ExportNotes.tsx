/** Every note of the last export, listed; Done or Escape closes it. */

import { uiText } from '../i18n/locale.ts';
import { Button, Dialog } from '@openartifactsai/ui';
import type { ReactNode } from 'react';
import { useExportNotes } from '../state/export-notes.ts';

export function ExportNotesDialog(): ReactNode {
  const notes = useExportNotes((s) => s.notes);
  const close = useExportNotes((s) => s.close);
  return (
    <Dialog
      open={notes !== null}
      onOpenChange={(open) => {
        if (!open) close();
      }}
      title={uiText("Export notes")}
      className="w-[min(26rem,calc(100vw-2rem))]"
      footer={
        <Button variant="primary" onClick={close}>
          {uiText("Done")}
        </Button>
      }
    >
      <ul data-export-notes="" className="flex list-disc flex-col gap-1 pl-5 text-[13px]">
        {(notes ?? []).map((text, index) => (
          <li key={index}>{text}</li>
        ))}
      </ul>
    </Dialog>
  );
}
