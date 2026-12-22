/**
 * What the toolbar reads out to screen readers (through the page's
 * `Announcer` live region): its problem when it changes, "Loading…" when a
 * load starts on an empty page and "Data updated" when a load ends without
 * a problem.
 */

import { uiText } from '../i18n/locale.ts';
import { useEffect, useRef } from 'react';
import { announce } from '@openartifactsai/editor-kit';

/** `announced` holds the last problem read out, so a remount does not repeat it. */
export function useToolbarAnnouncements(problem: string | null, loading: boolean, firstLoad: boolean, announced: { current: string | null }): void {
  const wasLoading = useRef(false);
  useEffect(() => {
    const previous = wasLoading.current;
    wasLoading.current = loading;
    if (loading) {
      if (!previous && firstLoad) {
        // A retry can end with the same problem. It must replace "Loading…" too.
        announced.current = null;
        announce(uiText('Loading\u2026'));
      }
      return;
    }
    if (problem !== null) {
      if (problem !== announced.current) announce(problem);
    } else if (previous) announce(uiText('Data updated'));
    announced.current = problem;
  }, [loading, firstLoad, problem, announced]);
}
