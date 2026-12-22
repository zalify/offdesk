/** Puts Export on the toolbar, and removes the frames of MOVs that pages now closed left on disk. */

import { createElement } from 'react';
import { sweepDiskFrames } from '@openartifactsai/motion-export';
import { TOOLBAR_ORDER, registerToolbarItem } from '../transport/slots.ts';
import { ExportButton } from './ExportButton.tsx';
import { closeExport } from './run.ts';
import { watchScore } from './score-file.ts';

/** Long enough after the page opens not to slow its start. */
export const SWEEP_AFTER_MS = 10_000;

export function installExport(): () => void {
  const sweep = setTimeout(() => void sweepDiskFrames(), SWEEP_AFTER_MS);
  const stops = [
    () => clearTimeout(sweep),
    registerToolbarItem({ id: 'export', side: 'end', order: TOOLBAR_ORDER.export, render: () => createElement(ExportButton) }),
    watchScore(),
  ];
  return () => {
    closeExport();
    for (const stop of stops) stop();
  };
}
