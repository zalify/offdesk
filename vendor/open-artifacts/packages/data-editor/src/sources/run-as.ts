/**
 * Whose connector access a connector's sources load with ("Load data using"): its words, busy state and settings echo.
 *
 * Each viewer: every viewer's own connectors (the owner's page alone has any). Your access: the owner shares the
 * connector for the exact source calls the dashboard makes, so everyone who opens it sees those results. The choice
 * is kept in `dash/settings.shared`; the approvals are kept on the owner's computer. The actions are in
 * `run-as-actions.ts`.
 */

import { uiFormat, uiText } from '../i18n/locale.ts';
import { create } from 'zustand';
import { plural } from './words.ts';
import type { ConnectorShareMark } from '@openartifactsai/data-core';
import { useDocument } from '../state/document.ts';

/* ---- words ------------------------------------------------------------------------------------------------------- */

export const LOAD_DATA_USING_LABEL = uiText('Load data using');
export const THEIR_ACCESS_LABEL = uiText('Their access');
export const EACH_VIEWER_LABEL = uiText('Each viewer');
export const EACH_VIEWER_DESCRIPTION = uiText('Viewers use their own connections. Local network guests have no connectors.');
export const YOUR_ACCESS_LABEL = uiText('Your access');
export const YOUR_ACCESS_DESCRIPTION = uiText('This artifact lets everyone use your connector access.');
export const FULL_RESULTS_NOTE = uiText('Anyone who opens this dashboard can see the full results, including data outside the charts.');
export const YOU_SHORT_LABEL = uiText('You');
export const SOMEONE_ELSE_LABEL = uiText('Someone else');
export const BETA_LABEL = uiText('Beta');
export const YOUR_ACCESS_NOTE = uiText('With Your access, permission is granted only to the exact queries needed.');
export const CANT_PICK_OTHERS_MESSAGE = uiText('You can\u2019t pick someone else\u2019s access.');
export const NOTHING_SHAREABLE_MESSAGE = uiText('None of these queries can be shared as written.');
export const LOCKED_IN_VIEW_MESSAGE = uiText('Whose access it uses can\u2019t be changed in this view.');
export const EDITORS_ONLY_MESSAGE = uiText('Only editors can change this, and not while viewing a draft.');
export const SHARE_LABEL = uiText('Share');

export const othersAccessLabel = (name: string): string => (name === '' ? uiText('Someone else\u2019s access') : uiFormat`${name}\u2019s access`);
export const replacesAccessDescription = (name: string): string => uiFormat`Replaces ${name === '' ? uiText('someone else') : name}\u2019s access with yours.`;
export const usesSharedAccessDescription = (name: string): string =>
  uiFormat`Uses ${name === '' ? uiText('someone else') : name}\u2019s connector access for the exact queries they shared.`;
export const runAsTriggerLabel = (connector: string, access: string): string => `${connector}: ${LOAD_DATA_USING_LABEL} ${access}`;

const queries = (count: number): string => plural(count, 'query', 'queries');

/** "You’re sharing access to 3 queries." and the like. */
export function describeSharingLine(mark: ConnectorShareMark, mine: boolean, count: number): string {
  if (mine) return uiFormat`You\u2019re sharing access to ${queries(count)}.`;
  return uiFormat`${mark.name === '' ? SOMEONE_ELSE_LABEL : mark.name} is sharing access to ${queries(count)}.`;
}

export const shareFailedMessage = (connector: string): string => uiFormat`Couldn\u2019t share ${connector} access. Try again, or reload the whole page.`;
export const unshareFailedMessage = (connector: string): string => uiFormat`Couldn\u2019t stop sharing ${connector} access. Try again, or reload the whole page.`;
export const sharedAsWrittenMessage = (connector: string): string =>
  uiFormat`${connector} access can\u2019t be shared with its queries as written. Ask the agent to check them.`;

/* ---- who --------------------------------------------------------------------------------------------------------- */

/** A person's first name, for the short trigger label. */
export function shortPersonName(name: string): string {
  return name.trim().split(/\s+/)[0] ?? '';
}

/** The trigger's short text: Each viewer, You, the sharer's first name, or Someone else. */
export function runAsShortLabel(mark: ConnectorShareMark | undefined, viewerId: string | null): string {
  if (mark === undefined) return EACH_VIEWER_LABEL;
  if (mark.id === viewerId) return YOU_SHORT_LABEL;
  return shortPersonName(mark.name) || SOMEONE_ELSE_LABEL;
}

/* ---- busy -------------------------------------------------------------------------------------------------------- */

interface RunAsBusyState {
  /** Connectors whose pick is saving, with the share mark's time when it began (`null`: none). */
  saving: Readonly<Record<string, number | null>>;
}

export const useRunAsBusy = create<RunAsBusyState>(() => ({ saving: {} }));

/** Keeps a connector's control busy until the work settles. */
export function track<T>(connector: string, work: Promise<T>): Promise<T> {
  const at = useDocument.getState().content.shared?.[connector]?.at ?? null;
  useRunAsBusy.setState((state) => ({ saving: { ...state.saving, [connector]: at } }));
  const done = (): void =>
    useRunAsBusy.setState((state) => {
      const { [connector]: _done, ...rest } = state.saving;
      return { saving: rest };
    });
  work.then(done, done);
  return work;
}

/** Whether the control shows busy: a pick is saving and nobody changed the share meanwhile. */
export function isRunAsBusy(saving: RunAsBusyState['saving'], connector: string, mark: ConnectorShareMark | undefined): boolean {
  return Object.hasOwn(saving, connector) && (saving[connector] ?? null) === (mark?.at ?? null);
}

/* ---- settings echo ----------------------------------------------------------------------------------------------- */

/** How long a settings write waits to read itself back. */
export const SETTINGS_ECHO_MS = 5000;

/** Resolves once the document's content is no longer `before` (or after `waitMs`). */
export function waitForDocumentEcho(before: unknown, waitMs = SETTINGS_ECHO_MS): Promise<void> {
  if (useDocument.getState().content !== before) return Promise.resolve();
  return new Promise<void>((resolve) => {
    const timer = setTimeout(finish, waitMs);
    const stop = useDocument.subscribe((state) => {
      if (state.content !== before) finish();
    });
    function finish(): void {
      clearTimeout(timer);
      stop();
      resolve();
    }
  });
}
