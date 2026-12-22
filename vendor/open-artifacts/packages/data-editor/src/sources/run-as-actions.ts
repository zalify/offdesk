/** The share actions behind "Load data using": share, stop sharing, and share again after a save. */

import { uiFormat, uiText } from '../i18n/locale.ts';
import { toast } from '@openartifactsai/ui';
import { DELETE_FIELD, prepareDashboardContent, type Dataset } from '@openartifactsai/data-core';
import { maybeDataEngine } from '../data/engine.ts';
import { ShareRouteError, callsAfterEdit, collectSharedCalls, loadServerShares, useSharedAccess, type ServerShare } from '../data/shared-access.ts';
import { joinSentences } from '../data/util.ts';
import { maybeSession } from '../services/session.ts';
import { useDocument } from '../state/document.ts';
import { useShown } from '../state/shown.ts';
import { SETTING_NOT_SAVED_MESSAGE } from './refresh.ts';
import { writeSettings } from '../sync/index.ts';
import { SETTINGS_ECHO_MS, shareFailedMessage, sharedAsWrittenMessage, track, unshareFailedMessage, waitForDocumentEcho } from './run-as.ts';

/** Writes `dash/settings` and resolves once the document read it back (or after a while). */
export async function writeSettingsRead(patch: Record<string, unknown>, waitMs = SETTINGS_ECHO_MS): Promise<void> {
  const before = useDocument.getState().content;
  await writeSettings(patch);
  await waitForDocumentEcho(before, waitMs);
}

function liveDatasets(): readonly Dataset[] {
  return prepareDashboardContent(useDocument.getState().content).datasets;
}

function shareErrorMessage(connector: string, error: unknown, sharing: boolean): string {
  if (error instanceof ShareRouteError) {
    if (sharing && error.code === 'invalid_argument') return sharedAsWrittenMessage(connector);
    if (error.code === 'share_changed') return uiText('Sharing changed. Check the connector in Sources.');
    if (error.status === 403) return uiText('Only the owner can change live sharing.');
  }
  return sharing ? shareFailedMessage(connector) : unshareFailedMessage(connector);
}

function canPickAccess(): boolean {
  const session = maybeSession();
  const { shown, sourceDirty } = useShown.getState();
  if (sourceDirty) {
    toast.add({ title: uiText('Save or discard your edit to this source first.') });
    return false;
  }
  return !!maybeDataEngine()?.sharedAccess && session?.viewer.role === 'owner' && session.canEdit && useDocument.getState().canWrite && shown.mode === 'live';
}

/** Shares (or reshares) the connector for every source call on it now. */
async function reshare(connector: string): Promise<void> {
  const engine = maybeDataEngine();
  if (!engine?.sharedAccess) throw new Error('No local connector access.');
  const calls = collectSharedCalls(connector, liveDatasets());
  if (calls.length === 0) throw new ShareRouteError(400, 'invalid_argument', sharedAsWrittenMessage(connector));
  await engine.sharedAccess.share(connector, calls);
}

/** "Your access": shares the connector, then marks it shared, then loads its sources again. */
export function shareConnector(connector: string): Promise<void> {
  if (!canPickAccess()) return Promise.resolve();
  return track(
    connector,
    (async () => {
      const viewer = maybeSession()?.viewer;
      if (viewer === undefined) return;
      try {
        await reshare(connector);
      } catch (error) {
        toast.add({ title: shareErrorMessage(connector, error, true) });
        return;
      }
      try {
        await writeSettingsRead({ shared: { [connector]: { id: viewer.id, name: viewer.name, at: Date.now() } } });
      } catch (error) {
        const said = error instanceof Error ? error.message : '';
        toast.add({ title: said === '' ? SETTING_NOT_SAVED_MESSAGE : joinSentences(SETTING_NOT_SAVED_MESSAGE, said), type: 'error' });
        await maybeDataEngine()
          ?.sharedAccess?.share(connector, [])
          .catch(() => {
            toast.add({ title: unshareFailedMessage(connector), type: 'error', timeout: 15_000 });
          });
        return;
      }
      maybeDataEngine()?.retry(connector);
    })(),
  );
}

/** "Their access": stops sharing, then drops the mark, then loads its sources again. */
export function stopSharingConnector(connector: string): Promise<void> {
  const access = maybeDataEngine()?.sharedAccess;
  if (!access || !canPickAccess()) return Promise.resolve();
  return track(
    connector,
    (async () => {
      try {
        await access.share(connector, []);
      } catch (error) {
        toast.add({ title: shareErrorMessage(connector, error, false) });
        return;
      }
      try {
        await writeSettingsRead({ shared: { [connector]: DELETE_FIELD } });
      } catch (error) {
        const said = error instanceof Error ? error.message : '';
        toast.add({ title: said === '' ? SETTING_NOT_SAVED_MESSAGE : joinSentences(SETTING_NOT_SAVED_MESSAGE, said), type: 'error' });
        return;
      }
      maybeDataEngine()?.retry(connector);
    })(),
  );
}

/** A save may change this owner's existing share only. The document mark alone does not grant access. */
export function approvalForEdit(connector: string): ServerShare | undefined {
  const session = maybeSession();
  const approval = useSharedAccess.getState().shares?.get(connector);
  const mark = useDocument.getState().content.shared?.[connector];
  return session?.viewer.role === 'owner' && mark?.id === session.viewer.id && approval?.sharer.id === mark.id ? approval : undefined;
}

/** Keep the file save independent of the approval. A late save must never undo Stop sharing. */
export async function reshareAfterSave(connector: string, approval: ServerShare | undefined, previous: Dataset, edited: Dataset): Promise<void> {
  const engine = maybeDataEngine();
  const viewer = maybeSession()?.viewer;
  const access = engine?.sharedAccess;
  if (!engine || !access || !viewer || !useDocument.getState().content.shared?.[connector]) return;
  const review = (reason = ''): void => {
    const note = uiFormat`Review ${connector} in Sources. Choose Share to approve the saved queries or Their access to stop sharing.`;
    toast.add({ title: [uiText('Saved.'), reason, note].filter(Boolean).join(' '), timeout: 15_000 });
  };
  const calls = approval && callsAfterEdit(previous, edited, liveDatasets(), approval.keys);
  if (!approval || !calls || approvalForEdit(connector)?.at !== approval.at) {
    review(uiText('The updated query hasn\u2019t been shared.'));
    return;
  }
  await track(connector, (async () => {
    try {
      await access.share(connector, calls, approval.at);
    } catch (error) {
      review(shareErrorMessage(connector, error, true));
      await loadServerShares(access);
      return;
    }
    if (approvalForEdit(connector)?.at !== approval.at) return;
    try {
      await writeSettingsRead({ shared: { [connector]: { id: viewer.id, name: viewer.name, at: Date.now() } } });
    } catch {
      review(SETTING_NOT_SAVED_MESSAGE);
      await loadServerShares(access);
    }
  })());
  engine.retry(connector);
}
