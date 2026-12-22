import type { DialogPopupProps } from '../kit/dialog.tsx';
import type { CallToConfirmShown } from './connected-table-view.ts';

export interface CallConfirmDialogProps {
  /** The call that waits to be confirmed, or `null` when none does. */
  shown: CallToConfirmShown | null;
  whatHasCaretAfter: DialogPopupProps['finalFocus'];
  onAnswered: (nth: number, isToRun: boolean) => void;
}
