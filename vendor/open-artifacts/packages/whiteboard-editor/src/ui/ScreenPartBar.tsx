/**
 * The controls of a screen sketch's parts: the Layers menu of a selected
 * screen (every part, in reading order, those inside another indented and
 * named by it), and the bar shown while one part is picked (its name opens
 * the same menu; hide). See `services/screen-parts.ts`.
 */

import type { ReactNode } from 'react';
import { EyeOff, Layers } from 'lucide-react';
import type { ScreenPart } from '@openartifactsai/whiteboard-core';
import { drawnImagePen, drawnImageSrcForPen } from '../export/drawn-svg.ts';
import { LAYER_MESSAGES, layerLabel, layerNameLabel } from '../lib/layer-picking.ts';
import { SCREEN_LAYER_MESSAGES, screenPartDepth, screenPartName, screenPartRowName } from '../lib/screen-parts.ts';
import { chooseScreenPart, hidePartRefusal, hidePickedPart, type PickedScreenPart, type ScreenScene } from '../services/screen-parts.ts';
import { useColorScheme } from '../state/theme.ts';
import { SelectionCaret } from './SelectionIcon.tsx';
import { ChromeButton, ChromeDivider, ChromeMenu, ChromeMenuItem, ToolButton, type ChromeSide } from './chrome.tsx';
import { LayerThumb } from './LayerBar.tsx';

/** Rows for parts, as given: each with a picture of where it is, the picked one checked; a hidden one dimmed with an eye, offering to show it. */
export function ScreenPartRows({ scene, parts, picked, why, nested = false }: { scene: ScreenScene; parts: readonly ScreenPart[]; picked: number | undefined; why: string | undefined; nested?: boolean }): ReactNode {
  const pen = drawnImagePen(useColorScheme());
  const src = drawnImageSrcForPen(scene.element.src, pen);
  return parts.map((part) => {
    const depth = nested ? screenPartDepth(scene.screen, part) : 0;
    return (
      <ChromeMenuItem
        key={`${String(part.n)}:${part.key}`}
        checked={part.n === picked}
        icon={part.hidden ? <EyeOff aria-hidden="true" /> : <LayerThumb src={src} size={scene.size} box={part.box} />}
        disabled={why !== undefined}
        {...(why !== undefined ? { title: why } : {})}
        {...(part.hidden ? { shortcut: LAYER_MESSAGES.show } : {})}
        onSelect={() => chooseScreenPart({ n: part.n, key: part.key }, scene.element)}
      >
        <span dir="auto" className={part.hidden ? 'text-chrome-muted' : undefined} style={depth > 0 ? { paddingInlineStart: depth * 12 } : undefined}>
          {layerLabel(nested ? screenPartRowName(scene.screen, part) : screenPartName(part))}
        </span>
      </ChromeMenuItem>
    );
  });
}

/** The Layers button of a selected screen sketch: a menu of its parts. */
export function ScreenLayersMenuButton({ scene, side, why }: { scene: ScreenScene; side: ChromeSide; why: string | undefined }): ReactNode {
  if (why !== undefined) return <ToolButton label={LAYER_MESSAGES.layers} tip={why} tipSide={side} icon={<Layers aria-hidden="true" />} disabled data-wb-layers="" />;
  return (
    <ChromeMenu
      side={side}
      align="center"
      tip={{ label: LAYER_MESSAGES.layers, side }}
      className="min-w-52"
      trigger={
        <ChromeButton square size="xl" aria-label={LAYER_MESSAGES.layers} data-wb-layers="">
          <Layers aria-hidden="true" />
        </ChromeButton>
      }
    >
      <div role="group" aria-label={SCREEN_LAYER_MESSAGES.list}>
        <ScreenPartRows scene={scene} parts={scene.listed} picked={undefined} why={undefined} nested />
      </div>
    </ChromeMenu>
  );
}

/** The bar's controls while one part is picked: its name (a menu of every part) and Hide. */
export function ScreenPartToolbar({ picked, side }: { picked: PickedScreenPart; side: ChromeSide }): ReactNode {
  const name = screenPartName(picked.part);
  const hideWhy = hidePartRefusal(picked);
  return (
    <>
      <ChromeMenu
        side={side}
        align="start"
        tip={{ label: layerNameLabel(name), side }}
        className="min-w-52"
        trigger={
          <ChromeButton size="xl" aria-label={layerNameLabel(name)} data-wb-layer-name="" className="px-2">
            <span dir="auto" className="inline-block w-24 truncate text-start">
              {layerLabel(name)}
            </span>
            <SelectionCaret />
          </ChromeButton>
        }
      >
        <div role="group" aria-label={SCREEN_LAYER_MESSAGES.list}>
          <ScreenPartRows scene={picked.scene} parts={picked.scene.listed} picked={picked.part.n} why={undefined} nested />
        </div>
      </ChromeMenu>
      <ChromeDivider />
      <ToolButton
        label={LAYER_MESSAGES.hide}
        tip={hideWhy ?? LAYER_MESSAGES.hide}
        tipSide={side}
        icon={<EyeOff aria-hidden="true" />}
        disabled={hideWhy !== undefined}
        data-wb-layer-action="hide"
        onClick={() => hidePickedPart()}
      />
    </>
  );
}
