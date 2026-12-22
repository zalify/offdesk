import type { ReactElement } from 'react';
import { Captions } from 'lucide-react';
import { MenuItem } from '@openartifactsai/ui';
import type { SceneMenuContext } from '../timeline/scene-menu.ts';
import { openSceneCaptions } from './open.ts';
import { useSceneCaptions } from './scene-captions.ts';
import { visibleCaptionIndices } from '@openartifactsai/motion-core';
import * as words from './words.ts';

/** In a video scene's menu: go to its captions in Tweaks ("Add captions" while it has none). */
export function CaptionsMenuItem({ span }: SceneMenuContext): ReactElement | null {
  const scene = useSceneCaptions(span.key);
  if (scene === null || span.key === null) return null;
  const sceneId = span.key;
  const shown = visibleCaptionIndices(scene.lines, scene.clock.span);
  return (
    <MenuItem
      icon={<Captions className="size-4" />}
      onSelect={() => openSceneCaptions(sceneId, scene)}
    >
      {shown.length > 0 ? words.EDIT_CAPTIONS : words.ADD_CAPTIONS}
    </MenuItem>
  );
}
