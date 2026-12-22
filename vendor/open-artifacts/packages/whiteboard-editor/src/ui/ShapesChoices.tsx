/**
 * The Shapes button and what it offers: every shape kind, the arrow and the
 * table (and on a phone the section). The button shows the last choice (the
 * arrow as the shape new arrows take). On a touch screen it is one button
 * with a tray above the bar; with a mouse it is split, its caret opening a
 * grid of the choices.
 */

import { uiFormat, uiText } from '../i18n/locale.ts';
import { useState, type KeyboardEvent, type MouseEvent, type ReactNode } from 'react';
import { SHAPE_KIND_LABELS } from '@openartifactsai/whiteboard-core';
import { SHAPE_MENU_KINDS, gridStep, samePick, shapesButtonTools, shownShapeKind, toolShortcutKey, toolShortcutOf, type ToolName, type ToolPick } from '../lib/tools.ts';
import { announce, toolNameMessage } from '../services/announce.ts';
import { maybeSession } from '../services/session.ts';
import { usePreferences } from '../state/preferences.ts';
import { useTool } from '../state/tool.ts';
import { ChromePopover, SplitToolButton, ToolButton } from './chrome.tsx';
import { ArrowRouteIcon } from './ArrowRouteIcon.tsx';
import { ShapeKindIcon, TOOL_ICONS, ToolPickIcon, toolPickLabel } from './icons.tsx';
import { Tray, focusTrayOnOpen } from './Tray.tsx';

/** Columns of the shapes grid and tray. */
const SHAPE_COLUMNS = 5;

/** One choice of the Shapes button. */
interface ShapesChoice {
  pick: ToolPick;
  label: string;
  icon: ReactNode;
}

function shapeChoice(kind: (typeof SHAPE_MENU_KINDS)[number]): ShapesChoice {
  return { pick: { tool: 'shape', kind }, label: uiText(SHAPE_KIND_LABELS[kind]), icon: <ShapeKindIcon kind={kind} /> };
}

function toolChoice(tool: Exclude<ToolName, 'shape'>, label: string): ShapesChoice {
  const Icon = TOOL_ICONS[tool];
  return { pick: { tool }, label, icon: <Icon aria-hidden="true" /> };
}

/** What the Shapes button offers, in order (the section only on a phone), the arrow drawn as `arrowIcon` when given. */
function shapesChoices(phone: boolean, arrowIcon?: ReactNode): ShapesChoice[] {
  const arrow = toolChoice('arrow', uiText('Arrow'));
  return [...SHAPE_MENU_KINDS.map(shapeChoice), arrowIcon === undefined ? arrow : { ...arrow, icon: arrowIcon }, ...(phone ? [toolChoice('container', uiText('Section'))] : []), toolChoice('table', uiText('Table'))];
}

/** The Shapes button's last choice: the arrow, a section (phone only) or the table, else the shape kind in hand. */
export function useShapesButtonPick(phone: boolean): ToolPick {
  const shapesPick = useTool((state) => state.shapesPick);
  const shapeKind = useTool((state) => state.shapeKind);
  if (shapesPick.tool === 'arrow' || shapesPick.tool === 'table' || (phone && shapesPick.tool === 'container')) return { tool: shapesPick.tool };
  return { tool: 'shape', kind: shownShapeKind(shapeKind) };
}

/** The key that picks a choice (single keys on). */
function choiceKey(pick: ToolPick, keysOn: boolean): string | undefined {
  return toolShortcutKey(pick.tool, keysOn, pick.tool === 'shape' ? pick.kind : undefined);
}

/** Picks a choice from the grid or the tray; the arrow picked from the keyboard sends the focus into its tray. */
function pickChoice(pick: ToolPick, byKey: boolean): void {
  const state = useTool.getState();
  if (byKey && pick.tool === 'arrow' && state.tool !== 'arrow') focusTrayOnOpen();
  state.pick(pick);
}

/** Arrow keys move through a grid of choices; a choice's single key picks it. */
function gridKeys(event: KeyboardEvent<HTMLElement>, choices: readonly ShapesChoice[], onPicked: (pick: ToolPick, byKey: boolean) => void): void {
  if (event.altKey || event.metaKey || event.ctrlKey) return;
  const items = [...event.currentTarget.querySelectorAll<HTMLButtonElement>('button')];
  const next = event.shiftKey ? undefined : gridStep(items.indexOf(event.target as HTMLButtonElement), items.length, SHAPE_COLUMNS, event.key, getComputedStyle(event.currentTarget).direction === 'rtl');
  if (next !== undefined) {
    event.preventDefault();
    items[next]?.focus();
    return;
  }
  if (event.repeat) return;
  const shortcut = toolShortcutOf(event, { enabled: usePreferences.getState().letterKeys, readOnly: !(maybeSession()?.canEdit ?? false) });
  const choice = shortcut === undefined ? undefined : choices.find((entry) => samePick(entry.pick, shortcut));
  if (shortcut === undefined || choice === undefined) return;
  event.preventDefault();
  onPicked(choice.pick, true);
  announce(toolNameMessage(shortcut.label));
}

/** A grid of choices, `current` pressed; in a tray the first row's tips open above it, the rest below. */
function ChoiceGrid({ choices, current, inTray, onPicked }: { choices: readonly ShapesChoice[]; current: ToolPick | undefined; inTray: boolean; onPicked: (pick: ToolPick, byKey: boolean) => void }) {
  const keysOn = usePreferences((state) => state.letterKeys);
  return (
    <div role="group" aria-label={uiText("Shapes")} className="grid grid-cols-5 gap-0.5" onKeyDown={(event) => gridKeys(event, choices, onPicked)}>
      {choices.map((choice, index) => (
        <ToolButton
          key={choice.label}
          size="lg"
          label={choice.label}
          icon={choice.icon}
          tipSide={inTray && index >= SHAPE_COLUMNS ? 'bottom' : 'top'}
          shortcut={choiceKey(choice.pick, keysOn)}
          pressed={current !== undefined && samePick(choice.pick, current)}
          onClick={(event) => onPicked(choice.pick, event.detail === 0)}
        />
      ))}
    </div>
  );
}

/** The Shapes button: split with a mouse (its caret opens the grid), one button on a touch screen; `phone` (a narrow touch screen) adds the section. */
export function ShapesButton({ touch, phone, shown, onToggle }: { touch: boolean; phone: boolean; shown: ToolName; onToggle: (pick: ToolPick) => void }) {
  const keysOn = usePreferences((state) => state.letterKeys);
  const pick = useShapesButtonPick(phone);
  const route = useTool((state) => state.arrowRoute);
  const arrowIcon = <ArrowRouteIcon route={route} />;
  const [open, setOpen] = useState(false);
  const pressed = shapesButtonTools(phone).includes(shown) || shown === 'arrow';
  const main = {
    label: uiText('Shapes'),
    tip: uiFormat`Shapes: ${toolPickLabel(pick)}`,
    icon: pick.tool === 'arrow' ? arrowIcon : <ToolPickIcon pick={pick} />,
    shortcut: choiceKey(pick, keysOn),
    pressed,
    'aria-description': phone ? uiText('Shows all the shapes, Arrow, Section, and Table') : uiText('Shows all the shapes, Arrow, and Table'),
    onClick: (event: MouseEvent<HTMLButtonElement>) => {
      if (event.detail === 0 && !pressed && (touch || pick.tool === 'arrow')) focusTrayOnOpen();
      onToggle(pick);
    },
  };
  const drags: Record<`data-${string}`, string> = pick.tool === 'arrow' ? {} : { 'data-wb-drags': pick.tool };
  if (touch) return <ToolButton data-wb-opener="shapes" {...drags} {...main} />;
  const choices = shapesChoices(false, arrowIcon);
  return (
    <SplitToolButton
      {...main}
      seat={{ 'data-wb-opener': 'shapes', ...drags }}
      caretLabel={uiText("More shapes")}
      menu={(caret) => (
        <ChromePopover open={open} onOpenChange={setOpen} side="top" align="start" label={uiText("Shapes")} className="p-1.5" anchor={() => document.querySelector('.wb-fbar [data-wb-opener="shapes"]')} trigger={caret}>
          <ChoiceGrid
            choices={choices}
            current={pick}
            inTray={false}
            onPicked={(next, byKey) => {
              setOpen(false);
              pickChoice(next, byKey);
            }}
          />
        </ChromePopover>
      )}
    />
  );
}

/** The Shapes tray (on a touch screen, while a shape, the table or, on a phone, a section is in hand). */
export function ShapesTray({ phone }: { phone: boolean }) {
  const tool = useTool((state) => state.tool);
  const kind = useTool((state) => state.shapeKind);
  const current: ToolPick | undefined = tool === 'shape' ? { tool, kind: shownShapeKind(kind) } : tool === 'table' || tool === 'container' ? { tool } : undefined;
  return (
    <Tray label={uiText("Shapes")} opener="shapes">
      <ChoiceGrid choices={shapesChoices(phone)} current={current} inTray onPicked={pickChoice} />
    </Tray>
  );
}
