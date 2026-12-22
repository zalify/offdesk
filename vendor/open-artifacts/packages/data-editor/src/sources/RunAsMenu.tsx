import { uiText } from '../i18n/locale.ts';
import { useMemo, type ReactElement } from 'react';
import { ChevronDown, Loader2 } from 'lucide-react';
import { Button, Menu, MenuRadioGroup, MenuRadioItem, MenuLabel, MenuSeparator } from '@openartifactsai/ui';
import type { Dataset } from '@openartifactsai/data-core';
import { useSharingSupported } from './sharing.ts';
import { collectSharedCalls, describeUnsharedQueries, sharedCallKey, useSharedAccess } from '../data/shared-access.ts';
import { maybeSession } from '../services/session.ts';
import { useDocument } from '../state/document.ts';
import { useShown } from '../state/shown.ts';
import {
  BETA_LABEL,
  CANT_PICK_OTHERS_MESSAGE,
  EACH_VIEWER_DESCRIPTION,
  THEIR_ACCESS_LABEL,
  EDITORS_ONLY_MESSAGE,
  LOAD_DATA_USING_LABEL,
  LOCKED_IN_VIEW_MESSAGE,
  NOTHING_SHAREABLE_MESSAGE,
  SHARE_LABEL,
  YOUR_ACCESS_DESCRIPTION,
  YOUR_ACCESS_LABEL,
  YOUR_ACCESS_NOTE,
  FULL_RESULTS_NOTE,
  describeSharingLine,
  isRunAsBusy,
  othersAccessLabel,
  replacesAccessDescription,
  runAsShortLabel,
  runAsTriggerLabel,
  useRunAsBusy,
  usesSharedAccessDescription,
} from './run-as.ts';
import { shareConnector, stopSharingConnector } from './run-as-actions.ts';

function Choice({ label, description, badge }: { label: string; description: string; badge?: string }): ReactElement {
  return (
    <span className="flex max-w-64 min-w-0 flex-col">
      <span className="flex items-center gap-1.5">
        {label}
        {badge === undefined ? null : <span className="rounded-sm border border-line px-1 text-[10px] leading-4 text-fg-muted">{badge}</span>}
      </span>
      <span className="text-xs whitespace-normal text-fg-muted">{description}</span>
    </span>
  );
}

export interface ConnectorAccessProps {
  connector: string;
  datasets: readonly Dataset[];
}

/** "Load data using": whose access a connector's sources load with, in its group header. */
export function RunAsMenu({ connector, datasets }: ConnectorAccessProps): ReactElement | null {
  const supported = useSharingSupported();
  const mark = useDocument((state) => state.content.shared?.[connector]);
  const canWrite = useDocument((state) => state.canWrite);
  const mode = useShown((state) => state.shown.mode);
  const sourceDirty = useShown((state) => state.sourceDirty);
  const saving = useRunAsBusy((state) => state.saving);
  const session = maybeSession();
  const viewer = session?.viewer ?? null;
  const owner = viewer?.role === 'owner';
  const shareable = useMemo(() => collectSharedCalls(connector, datasets).length > 0, [connector, datasets]);
  const mine = mark !== undefined && viewer !== null && mark.id === viewer.id;
  const others = mark !== undefined && !mine;
  const busy = isRunAsBusy(saving, connector, mark);
  const short = runAsShortLabel(mark, viewer?.id ?? null);
  const access = mark === undefined ? THEIR_ACCESS_LABEL : mine ? YOUR_ACCESS_LABEL : othersAccessLabel(mark.name);
  // Only the owner's page has connectors to share; drafts and versions don't change the live dashboard.
  const reason = !owner ? LOCKED_IN_VIEW_MESSAGE
    : sourceDirty ? uiText('Save or discard your edit to this source first.')
    : !canWrite || !session?.canEdit || mode !== 'live' ? EDITORS_ONLY_MESSAGE
    : null;
  const yourReason = reason ?? (shareable ? null : NOTHING_SHAREABLE_MESSAGE);

  // Where connector access can't be shared (a cloud host), there is nothing to pick.
  if (supported === false) return null;
  const who = mine ? 'mine' : others ? 'other' : 'each';
  const choose = (next: 'mine' | 'other' | 'each'): void => {
    if (next === 'each' && !reason && mark) void stopSharingConnector(connector);
    if (next === 'mine' && !yourReason && !mine) void shareConnector(connector);
  };

  return (
    <Menu
      align="end"
      trigger={
        <Button variant="ghost" size="sm" aria-label={runAsTriggerLabel(connector, access)} aria-busy={busy || undefined} disabled={busy} data-run-as={connector}>
          {busy ? <Loader2 className="size-3.5 animate-spin" aria-hidden /> : short}
          <ChevronDown className="size-3.5" aria-hidden />
        </Button>
      }
    >
      <MenuLabel>{LOAD_DATA_USING_LABEL}</MenuLabel>
      <MenuRadioGroup label={LOAD_DATA_USING_LABEL} value={who} onValueChange={choose}>
        <MenuRadioItem wrap value="each" disabled={reason !== null} disabledReason={reason ?? undefined}>
          <Choice label={THEIR_ACCESS_LABEL} description={EACH_VIEWER_DESCRIPTION} />
        </MenuRadioItem>
        {others ? (
          <MenuRadioItem wrap value="other" disabled disabledReason={CANT_PICK_OTHERS_MESSAGE}>
            <Choice label={othersAccessLabel(mark.name)} description={usesSharedAccessDescription(mark.name)} />
          </MenuRadioItem>
        ) : null}
        <MenuRadioItem wrap value="mine" disabled={yourReason !== null} disabledReason={yourReason ?? undefined}>
          <Choice label={YOUR_ACCESS_LABEL} badge={BETA_LABEL} description={others ? replacesAccessDescription(mark.name) : YOUR_ACCESS_DESCRIPTION} />
        </MenuRadioItem>
      </MenuRadioGroup>
      {!mine && yourReason === null ? (
        <>
          <MenuSeparator />
          <MenuLabel><span className="block max-w-64 whitespace-normal">{YOUR_ACCESS_NOTE} {FULL_RESULTS_NOTE}</span></MenuLabel>
        </>
      ) : null}
    </Menu>
  );
}

/** Under a shared connector's name: who shares it, for how many queries, and on the sharer's page what isn't shared yet. */
export function ConnectorShareNotes({ connector, datasets }: ConnectorAccessProps): ReactElement | null {
  const mark = useDocument((state) => state.content.shared?.[connector]);
  const approval = useSharedAccess((state) => state.shares?.get(connector));
  const writable = useDocument((state) => state.canWrite);
  const live = useShown((state) => state.shown.mode === 'live' && !state.sourceDirty);
  const saving = useRunAsBusy((state) => state.saving);
  const viewer = maybeSession()?.viewer ?? null;
  const calls = useMemo(() => collectSharedCalls(connector, datasets), [connector, datasets]);
  const supported = useSharingSupported();
  if (mark === undefined || supported === false) return null;
  const mine = viewer !== null && mark.id === viewer.id;
  const busy = isRunAsBusy(saving, connector, mark);
  const pending = calls.some((call) => !approval?.keys.has(sharedCallKey(call)));
  const showShare = mine && viewer?.role === 'owner' && live && writable && maybeSession()?.canEdit;
  return (
    <div className="flex flex-col gap-1 pr-1 pl-2 text-xs text-fg-muted">
      <span data-share-line="">{approval ? describeSharingLine(mark, mine, approval.keys.size) : uiText('Live sharing is paused.')}</span>
      {showShare && pending ? (
        <span role="note" className="flex items-center gap-2 text-fg">
          <span className="min-w-0 flex-1">{describeUnsharedQueries(connector)}</span>
          <Button variant="secondary" size="sm" disabled={busy} aria-busy={busy || undefined} onClick={() => void shareConnector(connector)}>
            {busy ? <Loader2 className="size-3.5 animate-spin" aria-hidden /> : null}
            {SHARE_LABEL}
          </Button>
        </span>
      ) : null}
    </div>
  );
}
