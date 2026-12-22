/** "Restore your unsaved changes to X?": offered once after a visit that closed before saving. */

import { uiFormat, uiText } from '../i18n/locale.ts';
import { History } from 'lucide-react';
import { useRef } from 'react';
import { Button } from '@openartifactsai/ui';
import { useDocument } from '../state/document.ts';
import { retrySave } from '../services/sync.ts';
import { discardRecovery, restoreRecovery, useRecovery, recoveryDays } from '../services/recovery.ts';
import { Card } from '@openartifactsai/editor-kit/react';
import { landFocusAfterDismiss } from '../services/focus-landing.ts';

export function RecoveryBanner() {
  const offer = useRecovery((s) => s.offer);
  const card = useRef<HTMLDivElement>(null);
  const problem = useRecovery(s => s.problem);
  const blocked = useDocument(s => !!s.canvasError);
  const saving = useDocument(s => s.save === 'saving');
  if (blocked) return null;
  if (problem) {
    const lost = problem.reason === 'access';
    return (
      <Card role="alert" className="pointer-events-auto absolute right-3 top-0 max-w-[min(29rem,calc(100vw-24px))] gap-3 py-2 pl-3 pr-2">
        <div className="min-w-0 text-[13px] leading-5 text-chrome-fg">
          <div className="font-medium">{lost ? uiText('You can no longer edit this design') : uiText('Not saved yet: the server couldn\u2019t be reached.')}</div>
          <div className="text-chrome-muted">
            {problem.kept ? uiFormat`Your edit is kept in this browser for up to ${recoveryDays} days.` : uiText('Your edit is kept only while this tab stays open: copy what you need before you reload.')}
          </div>
        </div>
        {!lost && <Button size="sm" disabled={saving} onClick={retrySave}>{uiText("Try now")}</Button>}
      </Card>
    );
  }
  if (!offer) return null;
  // The banner goes away with the button that has focus: keep the keyboard's place near it.
  const answer = (run: () => void) => () => {
    if (card.current?.contains(document.activeElement)) landFocusAfterDismiss();
    run();
  };
  const when = new Date(offer.stash.at);
  return (
    <Card ref={card} role="alertdialog" aria-label={uiText("Unsaved changes found")} className="pointer-events-auto max-w-[min(36rem,calc(100vw-24px))] gap-2 py-1.5 pl-3 pr-1.5">
      <History className="size-4 shrink-0 text-chrome-muted" strokeWidth={1.5} />
      <span className="min-w-0 text-[13px] leading-5 text-chrome-fg">
        {offer.prompt}
        <span className="ml-1 text-chrome-muted">
          {uiFormat`From ${when.toLocaleDateString(document.documentElement.lang, { month: 'short', day: 'numeric' })} ${when.toLocaleTimeString(document.documentElement.lang, { hour: 'numeric', minute: '2-digit' })}.`}
        </span>
      </span>
      <Button size="sm" onClick={answer(discardRecovery)}>
        {uiText("Discard")}
      </Button>
      <Button size="sm" variant="primary" onClick={answer(restoreRecovery)}>
        {uiText("Restore")}
      </Button>
    </Card>
  );
}
