/** Mod+\ on the page: the side panel and the host's sidebar together ({@link PanelKey}). */

import { maybeSession } from '../host/session.ts';
import { panelShown, showPanel } from '../panels/registry.ts';
import { PanelKey, type PanelKeyStep } from './panel-key.ts';

const key = new PanelKey();
let waiting: ReturnType<typeof setTimeout> | null = null;
let heard = false;

function apply(step: PanelKeyStep): void {
  if (step.panel !== undefined) showPanel(step.panel, true);
  if (step.sidebar !== null) maybeSession()?.shell?.showHostSidebar(step.sidebar);
}

function listen(): void {
  const shell = maybeSession()?.shell;
  if (heard || !shell) return;
  heard = true;
  key.heard(shell.hostSidebar);
  shell.onHello(() => key.heard(shell.hostSidebar));
}

/** A press of Mod+\: done now, or once the host answered the last one; a second press while one waits takes both back. */
export function pressPanelKey(): void {
  listen();
  if (waiting !== null) {
    clearTimeout(waiting);
    waiting = null;
    return;
  }
  const tick = (): void => {
    const wait = key.waitFor(performance.now());
    if (wait > 0) {
      waiting = setTimeout(tick, Math.min(50, wait));
      return;
    }
    waiting = null;
    apply(key.press({ panel: panelShown(), sidebar: maybeSession()?.shell?.hostSidebar ?? null }, performance.now()));
  };
  tick();
}
