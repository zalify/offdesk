import { useEffect } from 'react';
import type { ConnectorShareMark, Dataset, GetRun } from '@openartifactsai/data-core';
import type { ChromeReport } from '@openartifactsai/runtime';
import { maybeDataEngine } from '../data/engine.ts';
import { getSharedSourceCall, loadServerShares, useSharedAccess, type ServerShare } from '../data/shared-access.ts';
import { formatConjunctionList } from '../data/util.ts';
import { PUBLISH_LABEL } from '../drafts/words.ts';
import { uiFormat, uiText } from '../i18n/locale.ts';
import { getUnavailableConnectors } from './grouping.ts';
import { shortPersonName } from './run-as.ts';

/** Whether the page's server shares connectors (asked once); a cloud host doesn't. */
export function useSharingSupported(needed = true): boolean | null {
  const supported = useSharedAccess((state) => state.supported);
  useEffect(() => {
    const engine = maybeDataEngine();
    if (needed && supported === null && engine?.sharedAccess) void loadServerShares(engine.sharedAccess);
  }, [needed, supported]);
  return supported;
}

interface SharingContext {
  viewer: string;
  draft: boolean;
  canOffer: boolean;
  used: readonly Dataset[];
  runOf: GetRun;
  approvals: ReadonlyMap<string, ServerShare> | null;
  shared: Readonly<Record<string, ConnectorShareMark>> | undefined;
}

/** A draft comes first. Warn about existing shares even for queries on a different page.
 * Offer an access shortcut only for connectors the current page uses and the owner can share. */
export function shareNotice({ viewer, draft, canOffer, used, runOf, approvals, shared }: SharingContext): ChromeReport['shareNotice'] {
  if (draft) return {
    tone: 'warning',
    text: uiText('This artifact has unpublished changes.'),
    action: { id: 'publish', label: PUBLISH_LABEL },
  };
  const names = new Set<string>();
  const active = new Set<string>();
  for (const [connector, mark] of Object.entries(shared ?? {})) {
    const approval = approvals?.get(connector);
    if (approvals && !approval?.keys.size) continue;
    active.add(connector);
    const person = approval?.sharer ?? mark;
    names.add(person.id === viewer ? uiText('you') : (shortPersonName(person.name) || uiText('someone else')));
  }
  const down = getUnavailableConnectors(used, runOf);
  const missing = canOffer && approvals !== null && used.some((ds) => {
    const call = getSharedSourceCall(ds);
    return call !== null && !active.has(call.connector) && !down.has(call.connector);
  });
  const lines: string[] = [];
  if (names.size) lines.push(uiFormat`Anyone with access to this artifact can see the full results of connector calls shared by ${formatConjunctionList([...names])}.`);
  if (missing) lines.push(uiText('Some viewers may be missing a connector. You can share your access in Sources.'));
  if (!lines.length) return undefined;
  return {
    text: lines.join(' '),
    tone: 'warning',
    ...(missing ? { action: { id: 'sources' as const, label: uiText('See sources') } } : {}),
  };
}
