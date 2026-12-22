import { AlertDialog } from '../kit/dialog.tsx';
import { Layers, type LayerFinalFocus } from '../ui/repeated-key-guards.tsx';
import { Button } from '../kit/button.tsx';
import * as React from 'react';
import { importReviewMessages } from './csv-file.tsx';
export interface DiscardImportDialogProps {
  isAsked: boolean;
  whatHasCaretAfter: LayerFinalFocus;
  onKept: () => void;
  onDropped: () => void;
}
export function DiscardImportDialog({
  isAsked,
  whatHasCaretAfter,
  onKept,
  onDropped,
}: DiscardImportDialogProps) {
  let keepButtonRef = React.useRef<HTMLButtonElement>(null);
  return <AlertDialog.Root open={isAsked} onOpenChange={(isOpen) => {
      if (!isOpen) onKept();
    }}><Layers.AlertDialog size="sm" className="text-balance" {...{
        [INITIAL_FOCUS_IS_SAFE_ATTRIBUTE]: '',
      }} initialFocus={keepButtonRef} finalFocus={whatHasCaretAfter} onKeyDown={(event) => {
        if (event.repeat && (event.key === 'Enter' || event.key === ' ')) event.preventDefault();
      }}><AlertDialog.Header showClose={false}>{importReviewMessages.discardAsked()}</AlertDialog.Header><AlertDialog.Description>{importReviewMessages.whatDiscardCosts()}</AlertDialog.Description><AlertDialog.Footer align="end"><AlertDialog.Close render={<Button ref={keepButtonRef} data-initial-focus variant="secondary">{importReviewMessages.keepEditing()}</Button>} /><Button variant="danger" onClick={onDropped}>{importReviewMessages.discard()}</Button></AlertDialog.Footer></Layers.AlertDialog></AlertDialog.Root>;
}
export const INITIAL_FOCUS_IS_SAFE_ATTRIBUTE = 'data-initial-focus-is-safe';
