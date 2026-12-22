import { useEffect, useEffectEvent } from 'react';
import { useSharedAccess } from '../data/shared-access.ts';
import { hasOpenOverlay } from '../edit/marks.tsx';
import { maybeSession } from '../services/session.ts';
import { onShellCommand, setShellReport, useShellDraws } from '../services/shell.ts';
import { shareNotice, useSharingSupported } from '../sources/sharing.ts';
import { useDocument } from '../state/document.ts';
import { useShown } from '../state/shown.ts';
import { openSources } from '../state/sources-ui.ts';
import type { DashboardData } from './data-view.ts';

/** A shortcut from the host takes the same path as the page's own buttons, including confirmation. */
export function useShareNotice(data: DashboardData, draft: boolean, publish: () => void): void {
  const framed = useShellDraws((state) => state.framed);
  const canWrite = useDocument((state) => state.canWrite);
  const shared = useDocument((state) => state.content.shared);
  const approvals = useSharedAccess((state) => state.shares);
  const live = useShown((state) => state.shown.mode === 'live' && !state.commenting && !state.editing && !state.sourceDirty);
  const session = maybeSession();
  const owner = session?.viewer.role === 'owner';
  const supported = useSharingSupported(framed && owner && data.hasLiveQueries);
  const notice = framed && session ? shareNotice({
    used: data.used,
    runOf: data.runOf,
    viewer: session.viewer.id,
    draft: draft && canWrite && session.canEdit,
    canOffer: owner && canWrite && live && supported === true,
    shared: supported === false ? undefined : shared,
    approvals,
  }) : undefined;
  const act = useEffectEvent((id: 'publish' | 'sources') => {
    if (notice?.action?.id !== id || hasOpenOverlay()) return;
    if (id === 'publish') publish();
    else openSources();
  });
  useEffect(() => {
    setShellReport({ shareNotice: notice });
  }, [notice]);
  useEffect(() => {
    const stop = onShellCommand((command) => {
      if (command.cmd === 'share_notice') act(command.action);
    });
    return () => {
      stop();
      setShellReport({ shareNotice: undefined });
    };
  }, []);
}
