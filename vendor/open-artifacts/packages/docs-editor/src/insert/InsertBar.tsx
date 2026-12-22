/**
 * The insert tools at the foot of the page: a table, then Media, List and Insert menus of the slash menu's blocks, then
 * More with the doc's word count, the doc's fonts and the page's width.
 */
import { announce } from '@openartifactsai/editor-kit';
import { ChromeButton, ChromeMenu, ChromeMenuItem, ChromeMenuSeparator, ToolButton } from '@openartifactsai/editor-kit/react';
import { ChevronDown, Images, List, MoreHorizontal, Plus, Table2 } from 'lucide-react';
import { Fragment, type ReactNode } from 'react';
import { useDisplay, useDocs } from '../app/store.ts';
import { Slot } from '../chrome/Slot.tsx';
import { currentView, useEditor } from '../editor/format.ts';
import { writeDisplay } from '../page/display.ts';
import { FontStylesSubmenu } from '../page/FontControl.tsx';
import { WordCount } from '../topbar/DocMenu.tsx';
import { formatChord } from '../selbar/chords.ts';
import { ItemIcon } from './icons.tsx';
import { useCanPickImage } from './image.ts';
import { canWrite } from './plugin.ts';
import { MEDIA_PICKS, ORDERED_ITEMS, type SlashItem, fitsPlace, slashPlace } from './slash-items.ts';

const itemById = (id: string) => [...MEDIA_PICKS, ...ORDERED_ITEMS].find(item => item.id === id)!;

/** What each menu offers, in its order and groups. */
const MEDIA = [['image', 'video', 'video-link']];
const LISTS = [['bullet-list', 'ordered-list', 'checkbox', 'toggle']];
const BLOCKS = [['quote', 'code', 'divider', 'toc'], ['dropdown', 'date', 'footnote']];

/** The chords the list rows show. */
const CHORDS: Readonly<Record<string, string>> = { 'bullet-list': 'Mod-Shift-8', 'ordered-list': 'Mod-Shift-7', checkbox: 'Mod-Shift-9' };

/** Runs an item at the caret of the editor shown now. */
function runItem(item: SlashItem): void {
  const view = currentView();
  if (!view || !canWrite(view)) return;
  view.focus();
  const at = view.state.selection.from;
  item.run(view, { from: at, to: at });
}

/** The groups' items that fit at the caret, empty groups dropped. */
function useFitting(groups: readonly (readonly string[])[], canImage: boolean): SlashItem[][] {
  const state = useEditor(hold => hold.state);
  const place = state ? slashPlace(state) : { inTable: false, inQuoteOrItem: false, canPickImage: false, canFootnote: false };
  return groups
    .map(ids => ids.filter(id => !MEDIA[0]!.includes(id) || canImage).map(itemById).filter(item => fitsPlace(item, place)))
    .filter(group => group.length > 0);
}

export function InsertBar(): ReactNode {
  const writable = useDocs(state => state.writable);
  const view = useEditor(state => state.view);
  const inTable = useEditor(state => (state.state ? slashPlace(state.state).inTable : false));
  const canImage = useCanPickImage();
  const media = useFitting(MEDIA, canImage);
  const lists = useFitting(LISTS, canImage);
  const blocks = useFitting(BLOCKS, canImage);
  if (!writable) return null;
  const off = !view;
  return (
    <div className="flex shrink-0 items-center gap-0.5" role="group" aria-label="Insert">
      <ToolButton size="md" tipSide="top" label="Table" icon={<Table2 />} disabled={off || inTable} onClick={() => runItem(itemById('table'))} />
      {canImage ? <BarMenu label="Media" icon={<Images className="size-4" strokeWidth={1.5} />} testId="doc-foot-media" groups={media} off={off} /> : null}
      <BarMenu label="List" icon={<List className="size-4" strokeWidth={1.5} />} testId="doc-foot-list" groups={lists} off={off} />
      <BarMenu label="Insert" shortcut="/" icon={<Plus className="size-4" strokeWidth={1.5} />} testId="doc-foot-insert" groups={blocks} off={off} />
      <ChromeMenu
        side="top"
        align="end"
        tip={{ label: 'More', side: 'top' }}
        trigger={
          <ChromeButton square aria-label="More" disabled={off} data-testid="doc-foot-more">
            <MoreHorizontal className="size-4" strokeWidth={1.5} />
          </ChromeButton>
        }
      >
        <WordCount />
        <FontStylesSubmenu />
        <PageWidthItem />
        <Slot name="more" />
      </ChromeMenu>
    </div>
  );
}

/** A foot bar button with a caret that opens a menu of blocks, a line between groups; off when none fits here. */
function BarMenu({ label, icon, shortcut, testId, groups, off }: { label: string; icon: ReactNode; shortcut?: string; testId: string; groups: SlashItem[][]; off: boolean }): ReactNode {
  const none = groups.length === 0;
  return (
    <ChromeMenu
      side="top"
      align="center"
      tip={{ label: none && !off ? 'Not available at the cursor' : label, shortcut, side: 'top' }}
      trigger={
        <ChromeButton aria-label={label} disabled={off || none} data-testid={testId} className="gap-0 pl-1.5 pr-0.5">
          {icon}
          <ChevronDown className="size-3.5 shrink-0 text-chrome-muted" strokeWidth={1.5} />
        </ChromeButton>
      }
    >
      {groups.map((group, index) => (
        <Fragment key={group[0]!.id}>
          {index > 0 ? <ChromeMenuSeparator /> : null}
          {group.map(item => (
            <ChromeMenuItem
              key={item.id}
              icon={<ItemIcon icon={item.icon} />}
              shortcut={CHORDS[item.id] ? formatChord(CHORDS[item.id]!) : undefined}
              onSelect={() => setTimeout(() => runItem(item), 0)}
            >
              {item.label}
            </ChromeMenuItem>
          ))}
        </Fragment>
      ))}
    </ChromeMenu>
  );
}

/** "Make page wide": the page at its default width, or wide. */
function PageWidthItem(): ReactNode {
  const { pageWidth } = useDisplay();
  const wide = pageWidth === 'wide';
  return (
    <ChromeMenuItem
      checked={wide}
      onSelect={() => {
        announce(wide ? 'Page is at default width' : 'Page is wide');
        void writeDisplay('pageWidth', wide ? 'default' : 'wide');
      }}
    >
      Make page wide
    </ChromeMenuItem>
  );
}
