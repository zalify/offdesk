/**
 * The "Scroll to zoom" menu row the canvases share (see wheel-zoom.ts), and
 * a hook for views that word their hints by it.
 */

import { useSyncExternalStore, type ReactNode } from 'react';
import { useControlLabels } from '@openartifactsai/ui';
import { ChromeMenuItem } from './chrome.tsx';
import { MOD } from './keys.ts';
import { onWheelZoomsChange, setWheelZooms, wheelZooms } from './wheel-zoom.ts';

/** Whether a plain wheel zooms, kept current. */
export function useWheelZooms(): boolean {
  return useSyncExternalStore(onWheelZoomsChange, wheelZooms, () => false);
}

/** A checked row that turns "Scroll to zoom" on and off. */
export function WheelZoomMenuItem({ disabled, closeOnClick }: { disabled?: boolean; closeOnClick?: boolean }): ReactNode {
  const { uiText, uiFormat } = useControlLabels();
  const on = useWheelZooms();
  return (
    <ChromeMenuItem
      checked={on}
      disabled={disabled}
      closeOnClick={closeOnClick}
      title={uiFormat`The wheel zooms at the pointer without ${MOD.replace(/\+$/, '')}. Made for a mouse: two-finger scrolling on a trackpad zooms too.`}
      description={uiText('Drag with the right button to pan')}
      onSelect={() => setWheelZooms(!on)}
    >
      {uiText('Scroll to zoom')}
    </ChromeMenuItem>
  );
}
