import type { DownloadsCapability } from '@openartifactsai/runtime';
import { useSyncExternalStore } from 'react';

const noop = (): void => {};

/** Hide controls when the site disallows export. Local editors keep their own choice of destination. */
export function useExportAllowed(downloads: DownloadsCapability | null | undefined): boolean {
  return useSyncExternalStore(
    (notify) => downloads?.onPermission?.(notify) ?? noop,
    () => downloads?.allowed !== false,
    () => downloads?.allowed !== false,
  );
}
