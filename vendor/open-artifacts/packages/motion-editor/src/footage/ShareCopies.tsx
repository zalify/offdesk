import { uiText } from '../i18n/labels.ts';
import { useEffect, type ReactElement } from 'react';
import { Button, Dialog } from '@openartifactsai/ui';
import { useLocalVideos } from '../clips/local-videos.ts';
import { useWorking, editingShown } from '../stores/working.ts';
import { allowCopies, cancelOffer, offerCopies, stopCopies, useCopies } from './copies.ts';

export function ShareCopies(): ReactElement | null {
  const offer = useLocalVideos((s) => s.offer);
  const asking = useCopies((s) => s.asking);
  const canEdit = useWorking(editingShown);
  useEffect(() => {
    if (!offer.length) return;
    useLocalVideos.setState({ offer: [] });
    if (canEdit) offerCopies(offer);
  }, [offer, canEdit]);
  if (!canEdit || !asking?.length) return null;
  return (
    <Dialog
      open
      title={uiText('Share copies of your videos with anyone who can open this?')}
      onOpenChange={(v) => {
        if (!v) cancelOffer();
      }}
      footer={
        <>
          <Button variant="secondary" onClick={cancelOffer}>
            {uiText('Keep on this computer')}
          </Button>
          <Button variant="primary" onClick={allowCopies}>
            {uiText('Share copies')}
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-3 text-sm" data-preview-permission="">
        <p>
          {uiText(
            'Anyone who can open this film will be able to play these excerpts. Each copy includes up to half a second on either side of the part you used.',
          )}
        </p>
        <ul className="max-h-[35dvh] overflow-y-auto rounded-lg border border-line px-3 text-xs">
          {asking.map(({ name, span, audio }) => (
            <li key={name} className="flex items-center gap-2 py-2">
              <span className="min-w-0 flex-1 truncate font-medium">{name}</span>
              <span className="tabular-nums">
                {span.at.toFixed(2)}
                {'\u2013'}
                {(span.at + span.dur).toFixed(2)} s
              </span>
              <span className="text-fg-muted">{audio ? uiText('With available sound') : uiText('Muted')}</span>
            </li>
          ))}
        </ul>
        <p className="text-xs text-fg-muted">{uiText('Original files stay on this computer. You can remove the copies under Local videos.')}</p>
      </div>
    </Dialog>
  );
}

export function CopyControls({ close }: { close: () => void }): ReactElement | null {
  const rows = useLocalVideos((s) => s.rows);
  const { active, progress, failed } = useCopies();
  const editable = useWorking(editingShown);
  if (!editable) return null;
  const connected = rows.filter((row) => row.status === 'ready');
  const shared = rows.filter((row) => row.asset.local?.copies || row.asset.local?.preview);
  const count = shared.filter((r) => r.asset.local?.preview).length;
  const ready = connected.filter((r) => !r.asset.local?.preview);
  return (
    <div className="flex flex-col gap-2 border-t border-line pt-2 text-xs">
      {active ? (
        <div role="status" className="truncate">
          {uiText('Preparing')} {active} {'\u00b7'} {Math.round(progress * 100)}%
        </div>
      ) : count > 0 ? (
        <span role="status">{count === 1 ? uiText('1 smaller copy shared') : uiText('{0} smaller copies shared', count)}</span>
      ) : null}
      {failed.length > 0 && <span role="alert">{uiText('Some copies could not be shared. Reconnect the originals and try again.')}</span>}
      <div className="flex flex-wrap gap-2">
        {ready.length > 0 && !active && (
          <Button
            variant="secondary"
            size="sm"
            onClick={() => {
              close();
              offerCopies(ready.map((row) => row.asset.ref));
            }}
          >
            {uiText('Share smaller copies')}
          </Button>
        )}
        {shared.length > 0 && (
          <Button size="sm" variant="ghost" onClick={() => stopCopies(shared.map((row) => row.asset.ref))}>
            {uiText('Stop sharing')}
          </Button>
        )}
      </div>
    </div>
  );
}
