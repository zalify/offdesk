/**
 * How an installed design system's copy compares with the system it came from (Design, Slides): asked of the host
 * when the copy is shown, again whenever the window comes back to the front, and refreshed by `sync`. Anyone who can
 * open the artifact sees the answer; only its owner and editors sync (the host refuses the others).
 */

import { useCallback, useEffect, useState } from 'react';
import type { ArtifactCapability, SystemCopyStatus } from '@openartifactsai/runtime';

export interface SystemCopy {
  /** Null while the first answer is on its way. */
  status: SystemCopyStatus | null;
  /** The last ask or sync failed. */
  failed: 'status' | 'sync' | null;
  busy: boolean;
  /** Copies the changed files again (after `beforeSync`, e.g. saving what the page holds). */
  sync(): Promise<void>;
}

/**
 * The copy status of system `namespace`, or null where the host compares no copies. `copiedAt` re-asks after a new
 * copy was made.
 */
export function useSystemCopy(artifact: Pick<ArtifactCapability, 'systemCopy'>, namespace: string, copiedAt?: string, beforeSync?: () => Promise<unknown>): SystemCopy | null {
  const copy = artifact.systemCopy;
  const [status, setStatus] = useState<SystemCopyStatus | null>(null);
  const [failed, setFailed] = useState<SystemCopy['failed']>(null);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    if (!copy) return;
    let active = true;
    const refresh = (): void => {
      copy(namespace, 'status').then(
        (value) => {
          if (!active) return;
          setStatus(value);
          setFailed(null);
        },
        () => active && setFailed('status'),
      );
    };
    refresh();
    window.addEventListener('focus', refresh);
    return () => {
      active = false;
      window.removeEventListener('focus', refresh);
    };
  }, [copy, namespace, copiedAt]);
  const sync = useCallback(async () => {
    if (!copy) return;
    setBusy(true);
    try {
      await beforeSync?.();
      setStatus(await copy(namespace, 'sync'));
      setFailed(null);
    } catch {
      setFailed('sync');
    } finally {
      setBusy(false);
    }
  }, [copy, namespace, beforeSync]);
  return copy ? { status, failed, busy, sync } : null;
}
