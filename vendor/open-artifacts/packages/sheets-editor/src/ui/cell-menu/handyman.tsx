import { isNonNullObject } from '../../utils/objects.ts';
import type { SheetId } from '@openartifactsai/sheets-core';
/** A refresh the agent asked for while it worked: which sheet, and at which revision. */
export interface RefreshAsked {
  sheetId: SheetId;
  revision: number;
}
/** Hears the refreshes the agent asks for on its stream, keeping the latest ones until a listener starts. */
export function makeRefreshesHeard() {
  let heardEarly: RefreshAsked[] = [],
    onHeard: ((refresh: RefreshAsked) => void) | null = null;
  return {
    heardOnStream(message: unknown) {
      if (!isNonNullObject(message) || message.phase !== 'refreshAsked') return;
      let { sheetId, revision } = message;
      if (typeof sheetId !== 'string' || typeof revision !== 'number') return;
      if (onHeard === null)
        heardEarly = [
          ...heardEarly,
          {
            sheetId,
            revision,
          },
        ].slice(-HANDYMAN_ICON_SIZE);
      else
        onHeard({
          sheetId,
          revision,
        });
    },
    start(onRefresh: (refresh: RefreshAsked) => void) {
      return (
        (onHeard = onRefresh),
        heardEarly.splice(0).forEach(onRefresh),
        () => {
          onHeard = null;
        }
      );
    },
  };
}
export const nowMs = () => performance.now();
export const HANDYMAN_ICON_SIZE = 16;
export const HANDYMAN_GAP = 16;
export const HANDYMAN_SPARK_SIZE = 16;
