/**
 * The tray above the tool bar while the arrow is in hand: its shape, its
 * colors laid out (the palette, the board's colors, one's own recent ones)
 * with Any color, and its thickness. The pen has the drawing tools
 * (`PencilCase.tsx`).
 */

import { useAlone } from '../state/alone.ts';
import { uiText } from '../i18n/locale.ts';
import { Trash2 } from 'lucide-react';
import { useMemo } from 'react';
import { ARROW_ROUTES, ARROW_STROKE, MAX_ARROW_WEIGHT, isCustomInkColor, themedInkColor, toneInkFor, type ArrowRoute, type HexColor, type InkColor } from '@openartifactsai/whiteboard-core';
import { ScrubNumberField } from '@openartifactsai/ui';
import { inkCode } from '../lib/color-rows.ts';
import { ANY_COLOR_LABEL, INK_COLOR_LABEL, REMOVE_INK_IDLE_LABEL, REMOVE_INK_IDLE_TIP, arrowInkOptions, removeInkLabel, removedInkMessage } from '../lib/draw-tray.ts';
import { ARROW_ROUTE_LABELS, LINE_THICKNESS_LABEL } from '../services/actions.ts';
import { announce } from '../services/announce.ts';
import { removeBoardInk } from '../services/commands.ts';
import { useBoard } from '../state/board.ts';
import { useColorScheme } from '../state/theme.ts';
import { useTool } from '../state/tool.ts';
import { AnyColor } from './AnyColor.tsx';
import { ArrowRouteIcon } from './ArrowRouteIcon.tsx';
import { ColorChip } from './ColorPopover.tsx';
import { ChromeDivider, ChromePopover, ToolButton } from './chrome.tsx';
import { LineWeightIcon } from './icons.tsx';
import { RadioOptions, type RadioOption } from './RadioOptions.tsx';
import { Tray } from './Tray.tsx';

/** A thickness field, px. */
function ThicknessInput({ value, max, onValue }: { value: number; max: number; onValue: (px: number) => void }) {
  return (
    <div className="w-28">
      <ScrubNumberField
        aria-label={LINE_THICKNESS_LABEL}
        title={LINE_THICKNESS_LABEL}
        label={<LineWeightIcon />}
        unit="px"
        value={value}
        min={1}
        max={max}
        step={1}
        precision={1}
        onChange={onValue}
        onCommit={onValue}
      />
    </div>
  );
}

/** A button opening a thickness field over the tray's end. */
function ThicknessButton({ value, max, onValue }: { value: number; max: number; onValue: (px: number) => void }) {
  return (
    <ChromePopover
      side="top"
      align="end"
      label={LINE_THICKNESS_LABEL}
      className="min-w-0 p-2"
      anchor={() => document.querySelector('.wb-tray')}
      trigger={<ToolButton size="lg" label={LINE_THICKNESS_LABEL} icon={<LineWeightIcon />} />}
    >
      <ThicknessInput value={value} max={max} onValue={onValue} />
    </ChromePopover>
  );
}

/** The arrow's weight, after its colors. */
function ArrowWeight() {
  const weight = useTool((state) => state.arrowWeight);
  return (
    <>
      <ChromeDivider />
      <ThicknessButton value={weight ?? ARROW_STROKE.width} max={MAX_ARROW_WEIGHT} onValue={(px) => useTool.getState().setArrowWeight(px)} />
    </>
  );
}

const ROUTE_OPTIONS: readonly RadioOption[] = ARROW_ROUTES.map((route) => ({ value: route, label: ARROW_ROUTE_LABELS[route], icon: <ArrowRouteIcon route={route} /> }));

/** The shape new arrows take. */
function ArrowShapes() {
  const route = useTool((state) => state.arrowRoute);
  return <RadioOptions label={uiText("Arrow shape")} testid="wb-arrow-shape" options={ROUTE_OPTIONS} value={route} onChange={(next) => useTool.getState().setArrowRoute(next as ArrowRoute)} />;
}

/** Takes one of the board's colors off it, for everyone: the pens and the arrow holding it go back to their own colors. */
function removeArrowInk(hex: HexColor): void {
  const held = useTool.getState().arrowInk === hex;
  removeBoardInk(hex);
  useTool.getState().forgetInk(hex);
  announce(removedInkMessage(hex, held ? 'arrow' : undefined));
}

/** The arrow's colors laid out, then Any color. */
function ArrowInks() {
  const ink = useTool((state) => state.arrowInk);
  const own = useTool((state) => state.ownInks);
  const inks = useBoard((state) => state.board.content.inks);
  const scheme = useColorScheme();
  const added = useMemo(() => (inks ?? []).map((entry) => entry.color), [inks]);
  const options = useMemo(
    () => arrowInkOptions(ink, added, own, (name) => themedInkColor(name, scheme)).map((option): RadioOption => ({ ...option, value: option.name, icon: <ColorChip paint={option.value} /> })),
    [ink, added, own, scheme],
  );
  const removable = isCustomInkColor(ink) && added.includes(ink) ? ink : undefined;
  const alone = useAlone((state) => state.alone);
  return (
    <>
      <RadioOptions
        label={INK_COLOR_LABEL}
        testid="wb-arrow-inks"
        options={options}
        value={ink}
        onChange={(name) => useTool.getState().setArrowInk(toneInkFor(name) as InkColor)}
        onRemove={(name) => {
          if (isCustomInkColor(name)) removeArrowInk(name);
        }}
      />
      {added.length > 0 ? (
        <ToolButton
          size="lg"
          data-touch-remove=""
          className="not-pointer-coarse:hidden"
          label={removable !== undefined ? removeInkLabel(removable, alone) : REMOVE_INK_IDLE_LABEL}
          tip={removable !== undefined ? removeInkLabel(removable, alone) : REMOVE_INK_IDLE_TIP}
          icon={<Trash2 aria-hidden="true" />}
          disabled={removable === undefined}
          onClick={() => {
            if (removable !== undefined) removeArrowInk(removable);
          }}
        />
      ) : null}
      <AnyColor
        label={ANY_COLOR_LABEL}
        value={inkCode(ink)}
        onPick={(hex) => {
          useTool.getState().setArrowInk(hex);
          useTool.getState().keepOwnInk(hex);
        }}
      />
    </>
  );
}

/** The arrow's tray. */
export function DrawTray() {
  return (
    <Tray label={uiText("Arrow")} opener="shapes">
      <ArrowShapes />
      <ChromeDivider />
      <ArrowInks />
      <ArrowWeight />
    </Tray>
  );
}
