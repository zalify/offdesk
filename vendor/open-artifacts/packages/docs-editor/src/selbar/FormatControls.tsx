/** The selection toolbar's formatting: text style and size, marks, colour and highlight, lists, spacing, alignment and indent, and link. */
import { ChromeButton, ChromeMenu, ChromeMenuItem, ChromeMenuLabel, ChromeMenuSeparator, type ChromeSide, ToolButton } from '@openartifactsai/editor-kit/react';
import { Braces, Link, Link2, List, ListOrdered, ListTodo } from 'lucide-react';
import type { Command } from 'prosemirror-state';
import { themeSwatches } from '@openartifactsai/docs-core';
import { announce } from '@openartifactsai/editor-kit';
import { type ReactElement, type ReactNode, useRef } from 'react';
import {
  type ListKind,
  indent,
  outdent,
  setHighlight,
  setTextColor,
  toggleBold,
  toggleCode,
  toggleItalic,
  toggleList,
} from '../editor/commands.ts';
import { type FormatState, currentView, runOnEditor, useEditor } from '../editor/format.ts';
import type { HighlightColor, TextColor } from '../editor/schema.ts';
import { ColorItems } from '../tables/CellMenu.tsx';
import { openCustomFill } from '../tables/CustomFill.tsx';
import { cellMenu, selectionCell } from '../tables/table-menu.ts';
import { CELL_COLORS } from '../tables/table-ops.ts';
import { DEFAULT_TEXT_ROW, HIGHLIGHT_OFF, HIGHLIGHT_ROWS, TEXT_COLOR_ROWS } from './colors.ts';
import { formatChord } from './chords.ts';
import { startLinkEdit } from './links.ts';
import { copyPlaceLink } from './place-link.ts';
import { AlignMenu, Chevron, SpacingMenu, StyleMenu, UnderlineControls } from './StyleControls.tsx';
import { ToolbarIcon } from './ToolbarIcon.tsx';
import { useResolvedDocTheme } from '../theme/store.ts';

const ICON = { className: 'size-[18px]', strokeWidth: 1.5 } as const;

const MARKS = {
  bold: { label: 'Bold', chord: 'Mod-b', icon: <ToolbarIcon name="bold" />, command: toggleBold },
  italic: { label: 'Italic', chord: 'Mod-i', icon: <ToolbarIcon name="italic" />, command: toggleItalic },
  code: { label: 'Code', chord: 'Mod-e', icon: <Braces {...ICON} />, command: toggleCode },
};

const LISTS: ReadonlyArray<{ kind: ListKind; label: string; chord: string; Icon: typeof List }> = [
  { kind: 'bullet', label: 'Bulleted list', chord: 'Mod-Shift-8', Icon: List },
  { kind: 'ordered', label: 'Numbered list', chord: 'Mod-Shift-7', Icon: ListOrdered },
  { kind: 'check', label: 'Checklist', chord: 'Mod-Shift-9', Icon: ListTodo },
];

/** Which of the bar's menus is open, so the bar stays while the editor has lost the focus to it. */
export interface MenuHold {
  onMenu(name: string, open: boolean): void;
  side: ChromeSide;
}

const run = (command: Command) => () => void runOnEditor(command);

function ColorSwatch({ color }: { color: TextColor | null }): ReactNode {
  return (
    <span aria-hidden="true" className="text-[14px] font-semibold leading-none" style={{ color: color ? `var(--doc-text-${color})` : 'var(--doc-text)' }}>
      A
    </span>
  );
}

const MIXED = 'linear-gradient(to right, transparent 50%, var(--doc-rule) 50%)';

function highlightFill(color: HighlightColor | null | undefined): string {
  if (color === undefined) return MIXED;
  return color === null ? 'transparent' : color === 'yellow' ? 'var(--doc-mark)' : `var(--doc-mark-${color})`;
}

function HighlightSwatch({ color }: { color: HighlightColor | null }): ReactNode {
  return <span aria-hidden="true" className="block size-3.5 rounded-[3px] ring-1 ring-inset ring-chrome-line" style={{ background: highlightFill(color) }} />;
}

const SWATCH = 'flex size-5 items-center justify-end overflow-hidden rounded-[4px] border border-chrome-fg/20';

function TextSample({ color }: { color: FormatState['textColor'] }): ReactNode {
  return (
    <span aria-hidden="true" className={SWATCH} style={{ background: color === undefined ? MIXED : undefined }}>
      <svg viewBox="0 0 18 18" fill="none" stroke={color ? `var(--doc-text-${color})` : 'currentColor'} strokeWidth="1.25" strokeLinecap="round" strokeLinejoin="round">
        <path d="M5 13.5 9 4.5l4 9M6.5 10.5h5" />
      </svg>
    </span>
  );
}

/** Show a cell's background alongside the highlighted words when both are set. */
function FillSample({ format }: { format: FormatState }): ReactNode {
  const cell = useEditor(({ state }) => (state && format.inTable ? (selectionCell(state)?.cell.attrs.background as string | null) : null));
  const custom = cell && !CELL_COLORS.some(color => color.value === cell);
  const highlight = format.highlightColor;
  return (
    <span aria-hidden="true" className={SWATCH} data-cell-swatch={cell ?? undefined} style={{ backgroundColor: custom ? cell : undefined }}>
      {highlight !== null ? (
        <span className={cell ? 'h-full w-1/2' : 'size-full'} style={{ background: highlightFill(highlight) }} />
      ) : !cell ? (
        <svg viewBox="0 0 18 18" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" className="opacity-50">
          <path d="M4.5 13.5l9-9" />
        </svg>
      ) : null}
    </span>
  );
}

/** Runs a colour choice and says what it set; choosing what the words already have does nothing. */
const choose = (command: Command, said: string, already: boolean) => () => {
  if (!already && runOnEditor(command)) announce(said);
};

/** The cell colours, first in the menu while the selection is in a table. */
function CellColors(): ReactNode {
  const state = useEditor(hold => hold.state);
  const model = state ? cellMenu(state, announce) : null;
  if (!model) return null;
  return (
    <>
      <ChromeMenuLabel>Cell</ChromeMenuLabel>
      <ColorItems
        current={model.color.current}
        onPick={value => {
          const view = currentView();
          if (view) model.color.pick(view, value);
        }}
        onCustom={() => {
          const view = currentView();
          if (view) openCustomFill(view, null, model.color.current, value => model.color.pick(view, value));
        }}
      />
      <ChromeMenuSeparator />
    </>
  );
}

function TextColorMenu({ format, hold }: { format: FormatState; hold: MenuHold }): ReactNode {
  const label = 'Text color';
  const theme = useResolvedDocTheme();
  const swatches = themeSwatches(theme.colors);
  return (
    <ChromeMenu
      tip={{ label, side: hold.side }}
      onOpenChange={open => hold.onMenu('textColor', open)}
      trigger={
        <ChromeButton square aria-label={label}>
          <TextSample color={format.textColor} />
        </ChromeButton>
      }
    >
      <div data-kit="color-selector">
        <ChromeMenuLabel>Theme</ChromeMenuLabel>
        <div className="mb-1 flex items-center gap-1 px-2 py-1" role="group" aria-label="Theme text colors">
          {(
            [
              { label: 'Text', key: null },
              { label: 'Muted text', key: 'theme-muted' },
              { label: 'Accent (Light)', key: 'theme-accent-light' },
              { label: 'Accent', key: 'theme-accent' },
              { label: 'Accent (Dark)', key: 'theme-accent-dark' },
            ] as const
          ).map(swatch => (
            <button
              key={swatch.label}
              type="button"
              title={swatch.label}
              aria-label={swatch.label}
              aria-pressed={format.textColor === swatch.key}
              onClick={choose(setTextColor(swatch.key), `Text color ${swatch.label.toLowerCase()}`, format.textColor === swatch.key)}
              className="size-5 rounded-full border border-chrome-line transition-transform hover:scale-110"
              style={{ background: swatch.key ? swatches[swatch.key] : theme.colors.text }}
            />
          ))}
        </div>
        <ChromeMenuSeparator />
        <ChromeMenuLabel>Text</ChromeMenuLabel>
        <ChromeMenuItem
          icon={<ColorSwatch color={null} />}
          checked={format.textColor === null}
          onSelect={choose(setTextColor(null), DEFAULT_TEXT_ROW.said, format.textColor === null)}
        >
          {DEFAULT_TEXT_ROW.label}
        </ChromeMenuItem>
        {TEXT_COLOR_ROWS.map(row => (
          <ChromeMenuItem key={row.key} icon={<ColorSwatch color={row.key} />} checked={format.textColor === row.key} onSelect={choose(setTextColor(row.key), row.said, format.textColor === row.key)}>
            {row.label}
          </ChromeMenuItem>
        ))}
      </div>
    </ChromeMenu>
  );
}

function FillColorMenu({ format, hold }: { format: FormatState; hold: MenuHold }): ReactNode {
  const label = 'Fill color';
  const off = format.highlightColor === null;
  const swatches = themeSwatches(useResolvedDocTheme().colors);
  return (
    <ChromeMenu
      tip={{ label, side: hold.side }}
      onOpenChange={open => hold.onMenu('fill', open)}
      trigger={
        <ChromeButton square aria-label={label}>
          <FillSample format={format} />
        </ChromeButton>
      }
    >
      <div data-kit="color-selector">
        {format.inTable ? <CellColors /> : null}
        <ChromeMenuLabel>Theme</ChromeMenuLabel>
        <div className="mb-1 flex items-center gap-1 px-2 py-1" role="group" aria-label="Theme fill colors">
          {(
            [
              { label: 'Surface', key: 'theme-surface' },
              { label: 'Table header', key: 'theme-header' },
              { label: 'Accent tint', key: 'theme-accent-tint' },
            ] as const
          ).map(swatch => (
            <button
              key={swatch.label}
              type="button"
              title={swatch.label}
              aria-label={swatch.label}
              aria-pressed={format.highlightColor === swatch.key}
              onClick={choose(setHighlight(swatch.key), `Highlight ${swatch.label.toLowerCase()}`, format.highlightColor === swatch.key)}
              className="size-5 rounded-[4px] border border-chrome-line transition-transform hover:scale-110"
              style={{ background: swatches[swatch.key] }}
            />
          ))}
        </div>
        <ChromeMenuSeparator />
        <ChromeMenuLabel>Highlight</ChromeMenuLabel>
        <ChromeMenuItem icon={<HighlightSwatch color={null} />} checked={off} onSelect={choose(setHighlight(null), HIGHLIGHT_OFF, off)}>
          No highlight
        </ChromeMenuItem>
        {HIGHLIGHT_ROWS.map(row => (
          <ChromeMenuItem
            key={row.key}
            icon={<HighlightSwatch color={row.key} />}
            checked={format.highlightColor === row.key}
            onSelect={choose(setHighlight(row.key), row.said, format.highlightColor === row.key)}
          >
            {row.label}
          </ChromeMenuItem>
        ))}
      </div>
    </ChromeMenu>
  );
}

function ListMenu({ format, hold }: { format: FormatState; hold: MenuHold }): ReactNode {
  const Icon = LISTS.find(item => item.kind === format.list)?.Icon ?? List;
  return (
    <ChromeMenu
      tip={{ label: 'List', side: hold.side }}
      onOpenChange={open => hold.onMenu('list', open)}
      trigger={
        <ChromeButton aria-label="List" pressed={format.list !== null} className="w-10 !gap-0 !px-0">
          {Icon === List ? <ToolbarIcon name="list" /> : <Icon {...ICON} />}
          <Chevron />
        </ChromeButton>
      }
    >
      {LISTS.map(({ kind, label, chord, Icon: ItemIcon }) => (
        <ChromeMenuItem key={kind} icon={<ItemIcon className="size-4" strokeWidth={1.75} />} checked={format.list === kind} shortcut={formatChord(chord)} onSelect={run(toggleList(kind))}>
          {label}
        </ChromeMenuItem>
      ))}
    </ChromeMenu>
  );
}

export interface FormatControlsProps {
  format: FormatState;
  hold: MenuHold;
  /** The selection touches a list item: indenting applies. */
  inList: boolean;
  canIndent: boolean;
  canOutdent: boolean;
}

/** Each entry occupies one position in the row, including a split button. Null separates groups. */
export function formatControls({ format, hold, inList, canIndent, canOutdent }: FormatControlsProps): Array<ReactElement | null> {
  const mark = (key: keyof typeof MARKS) => {
    const item = MARKS[key];
    return (
      <ToolButton
        key={key}
        size="md"
        tipSide={hold.side}
        label={item.label}
        shortcut={formatChord(item.chord)}
        icon={item.icon}
        pressed={format[key]}
        onClick={run(item.command)}
      />
    );
  };
  return [
    ...(format.inTable ? [] : [<StyleMenu key="style" format={format} hold={hold} />]),
    mark('bold'),
    mark('italic'),
    <UnderlineControls key="underline" format={format} hold={hold} />,
    mark('code'),
    <TextColorMenu key="text" format={format} hold={hold} />,
    <FillColorMenu key="fill" format={format} hold={hold} />,
    null,
    <ListMenu key="list" format={format} hold={hold} />,
    <SpacingMenu key="spacing" hold={hold} />,
    <AlignMenu key="align" hold={hold} inList={inList} canIndent={canIndent} canOutdent={canOutdent} listIndent={indent} listOutdent={outdent} />,
    <LinkControls key="link" format={format} hold={hold} />,
  ];
}

/** Link, with its options beside it: add or edit the link, or copy a link to the selected words. */
function LinkControls({ format, hold }: { format: FormatState; hold: MenuHold }): ReactNode {
  const tab = useEditor(state => state.tab);
  // The link box opens once the menu has closed: the menu would take the focus back from it.
  const openBox = useRef(false);
  const label = 'Link options';
  return (
    <span className="inline-flex shrink-0 items-center gap-0.5">
      <ToolButton size="md" tipSide={hold.side} label="Link" shortcut={formatChord('Mod-k')} className="[&_svg]:!size-4" icon={<Link strokeWidth={1.5} />} pressed={format.link !== null} onClick={() => void startLinkEdit()} />
      <ChromeMenu
        tip={{ label, side: hold.side }}
        onOpenChange={open => {
          if (open) openBox.current = false;
          hold.onMenu('link', open);
        }}
        onClosed={() => {
          if (!openBox.current) return;
          openBox.current = false;
          void startLinkEdit();
        }}
        trigger={
          <ChromeButton aria-label={label} className="w-3.5 !px-0" data-testid="selbar-link-options">
            <Chevron />
          </ChromeButton>
        }
      >
        <ChromeMenuItem
          icon={<Link2 {...ICON} />}
          shortcut={formatChord('Mod-k')}
          onSelect={() => {
            openBox.current = true;
          }}
        >
          {format.link !== null ? 'Edit link' : 'Add link'}
        </ChromeMenuItem>
        <ChromeMenuItem icon={<Link {...ICON} />} shortcut={formatChord('Mod-Alt-l')} disabled={!tab} onSelect={() => void copyPlaceLink()}>
          Copy link to selection
        </ChromeMenuItem>
      </ChromeMenu>
    </span>
  );
}
