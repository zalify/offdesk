import { startAgentUndo } from '../agent-undo/install.ts';
import { disposeWarmView } from '../ratios/warm.ts';
import { startVersions } from './lens.ts';
import { disposeViewStills } from './stills.ts';

/** Versions, aspect ratios and the agent's undo, while the page runs. */
export function installVersions(): () => void {
  const stops = [startVersions(), startAgentUndo()];
  return () => {
    for (const stop of stops.reverse()) stop();
    disposeWarmView();
    disposeViewStills();
  };
}
