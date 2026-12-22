import { uiText } from '../../i18n/locale.ts';
import { useLayoutEffect, type ReactNode } from 'react';
import { Maximize, Minus, Plus } from 'lucide-react';
import { Card, ChromeButton, ChromeDivider, ChromeMenu, ChromeMenuItem, MOD, Tip, useWheelZooms } from '@openartifactsai/editor-kit/react';
import { watchCanvasZoom, type CanvasZoom } from '../../lib/canvas-zoom.ts';
import { useSingleKeys } from '../../state/single-keys.ts';
import { useView } from '../../state/view.ts';
import { toolKeys } from '../tool-keys.ts';
import { canvasNavTip } from './shared.tsx';

/** Both renderers use the same controls and keyboard commands. */
export function CanvasControls({ zoom, children }: { zoom: (action: CanvasZoom) => void; children: ReactNode }): ReactNode {
  const single = useSingleKeys((s) => s.on);
  const selection = useView((s) => s.slideSelection.length > 0);
  const wheelZooms = useWheelZooms();
  useLayoutEffect(() => watchCanvasZoom(zoom), [zoom]);
  return (
    <Card ref={toolKeys} data-canvas-controls role="toolbar" aria-label={uiText('Canvas zoom')} className="absolute bottom-3 right-3 h-9 max-w-full px-1 py-px" onPointerDown={(event) => event.stopPropagation()}>
      <Tip label={uiText('Zoom out')} side="top" shortcut={`${MOD}\u2212`}>
        <ChromeButton square aria-label={uiText('Zoom out')} onClick={() => zoom(-1)}>
          <Minus className="size-4" strokeWidth={1.5} />
        </ChromeButton>
      </Tip>
      <ChromeMenu side="top" tip={{ label: canvasNavTip(wheelZooms), side: 'top' }} trigger={
        <ChromeButton aria-label={uiText('Canvas zoom options')} className="min-w-11 px-1 text-[13px] tabular-nums text-chrome-secondary">
          {children}
        </ChromeButton>
      }>
        <ChromeMenuItem keys={{ mod: true, key: '0' }} onSelect={() => zoom('fit')}>{uiText('Fit all slides')}</ChromeMenuItem>
        <ChromeMenuItem keys={single ? { shift: true, key: '0' } : undefined} onSelect={() => zoom('actual')}>100%</ChromeMenuItem>
        <ChromeMenuItem keys={single ? { shift: true, key: '2' } : undefined} disabled={!selection} reason={selection ? undefined : uiText('Select a slide first.')} onSelect={() => zoom('selection')}>{uiText('Zoom to selection')}</ChromeMenuItem>
      </ChromeMenu>
      <Tip label={uiText('Zoom in')} side="top" shortcut={`${MOD}+`}>
        <ChromeButton square aria-label={uiText('Zoom in')} onClick={() => zoom(1)}>
          <Plus className="size-4" strokeWidth={1.5} />
        </ChromeButton>
      </Tip>
      <ChromeDivider />
      <Tip label={uiText('Fit all slides')} side="top" shortcut={`${MOD}0`}>
        <ChromeButton className="pl-1.5 pr-2" onClick={() => zoom('fit')}>
          <Maximize className="size-4" strokeWidth={1.5} />
          {uiText('Fit all slides')}
        </ChromeButton>
      </Tip>
    </Card>
  );
}
