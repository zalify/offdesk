import type { ReactElement } from 'react';
import { useWorking } from '../stores/working.ts';
import { Settings2 } from 'lucide-react';
import { ToolButton } from '@openartifactsai/editor-kit/react';
import { togglePanel, usePanels } from '../panels/registry.ts';
import { usePopupSide } from '../transport/placement.ts';
import { useUi } from '../stores/ui.ts';
import { HIDE_PANEL, PROPERTIES, SHOW_PANEL } from './words.ts';

/** The toolbar's panel toggle: opens the side panel (Properties, and Theme for films of scenes) on the tab last used, or closes it. */
export function TweaksButton(): ReactElement | null {
  const open = useUi((s) => s.panel);
  const fromMenu = usePanels((s) => s.panels.some((entry) => entry.id === open && entry.fromMenu === true));
  const pressed = open !== null && !fromMenu;
  if (useWorking((s) => s.watching)) return null;
  return <ToolButton label={PROPERTIES} tip={pressed ? HIDE_PANEL : SHOW_PANEL} shortcut="Mod+\" size="lg" tipSide={usePopupSide()} pressed={pressed} icon={<Settings2 />} onClick={(event) => togglePanel(undefined, event.detail === 0)} />;
}
