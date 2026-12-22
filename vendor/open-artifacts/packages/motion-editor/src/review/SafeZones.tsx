/** The safe zones drawn over the picture while Show safe zones is on, as the film's shape calls for. */

import { createElement, type CSSProperties, type ReactElement } from 'react';
import { safeZonesFor, type SafeBox } from '@openartifactsai/motion-core';
import { isInlineDisplay } from '../host/display-mode.ts';
import { registerStageOverlay, type StageOverlayContext } from '../player/overlays.ts';
import { useUi } from '../stores/ui.ts';
import { useReviewPrefs } from './prefs.ts';

const inset = (box: SafeBox): CSSProperties => ({ top: `${box.top}%`, right: `${box.right}%`, bottom: `${box.bottom}%`, left: `${box.left}%` });

const LINE = 'absolute border border-dashed border-white/80 mix-blend-difference';

function SafeZones({ filmWidth, filmHeight }: StageOverlayContext): ReactElement | null {
  const on = useReviewPrefs((s) => s.safeZones);
  const fullscreen = useUi((s) => s.fullscreen);
  if (!on || fullscreen || isInlineDisplay()) return null;
  const zones = safeZonesFor({ width: filmWidth, height: filmHeight });
  return (
    <div aria-hidden="true" data-safe-zones={zones.kind} className="pointer-events-none absolute inset-0 overflow-hidden">
      {zones.kind === 'tv' ? (
        <>
          <div className={LINE} style={inset(zones.action)} />
          <div className={`${LINE} opacity-70`} style={inset(zones.title)} />
        </>
      ) : (
        <div className={`${LINE} shadow-[0_0_0_9999px_rgb(0_0_0/0.35)]`} style={inset(zones.box)} />
      )}
    </div>
  );
}

export function registerSafeZones(): () => void {
  return registerStageOverlay({ id: 'safe-zones', order: 5, render: (context) => createElement(SafeZones, context) });
}
