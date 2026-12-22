import { videoFlags } from '../host/flags.ts';
import { uiText } from '../i18n/labels.ts';
import { createElement } from 'react';
import { registerPanel } from '../panels/registry.ts';
import { installRecut } from '../recut/install.ts';
import { installText } from '../text/install.ts';
import { registerSceneMenuItem, SCENE_MENU_ORDER } from '../timeline/scene-menu.ts';
import { registerToolbarItem, TOOLBAR_ORDER } from '../transport/slots.ts';
import { TWEAKS_PANEL } from './panel-id.ts';
import { SceneLengthItems, SceneNameItems, ScenePropertiesItem, SceneSpeedItems } from './SceneMenuItems.tsx';
import { TweaksButton } from './TweaksButton.tsx';
import { ControlsPanel, TweaksPanel } from './TweaksPanel.tsx';
import { PROPERTIES } from './words.ts';

/** The Properties panel (once Tweaks) and its toolbar button, the scene menu's name, length and speed, and the text editing and scene recut they drive. */
export function installTweaks(): () => void {
  const stops = [
    registerPanel({ id: TWEAKS_PANEL, label: PROPERTIES, order: TOOLBAR_ORDER.tweaks, render: () => createElement(TweaksPanel) }),
    registerPanel({ id: 'controls', label: uiText('Tweaks'), order: TOOLBAR_ORDER.tweaks + 1, when: (state) => videoFlags().controls && !!state.scenes, render: () => createElement(ControlsPanel) }),
    registerToolbarItem({ id: TWEAKS_PANEL, side: 'last', order: TOOLBAR_ORDER.tweaks, render: () => createElement(TweaksButton) }),
    registerSceneMenuItem({ id: 'scene-properties', order: SCENE_MENU_ORDER.properties, render: (context) => createElement(ScenePropertiesItem, context) }),
    registerSceneMenuItem({ id: 'scene-name', order: SCENE_MENU_ORDER.name, writes: true, render: (context) => createElement(SceneNameItems, context) }),
    registerSceneMenuItem({ id: 'scene-length', order: SCENE_MENU_ORDER.length, writes: true, render: (context) => createElement(SceneLengthItems, context) }),
    registerSceneMenuItem({ id: 'scene-speed', order: SCENE_MENU_ORDER.speed, writes: true, render: (context) => createElement(SceneSpeedItems, context) }),
    installText(),
    installRecut(),
  ];
  return () => {
    for (const stop of stops.reverse()) stop();
  };
}
