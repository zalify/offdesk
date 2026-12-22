/**
 * The slide menu (right-click on a thumbnail in the rail, grid or canvas):
 * clipboard, duplicate, delete, skip, cover, sections, moves and links.
 */

import { uiFormat, uiText } from '../i18n/locale.ts';
import { useState, type ReactNode } from 'react';
import { ArrowDown, ArrowUp, ClipboardPaste, Copy, CopyPlus, Eye, EyeOff, Image, Link, ListPlus, MoreHorizontal, Plus, Scissors, Sparkles, Trash2 } from 'lucide-react';
import { cn, Menu, MenuItem, MenuSeparator } from '@openartifactsai/ui';
import { useView } from '../state/view.ts';
import { maybeSession } from '../services/session.ts';
import { useDeck } from '../state/deck.ts';
import { askAgentToFix, useAgent } from '../services/agent.ts';
import { copySlidesToMemory, hasMemory, pasteFromMemory } from '../services/clipboard.ts';
import {
  addSlide,
  canChange,
  copySlideLink,
  deleteSlides,
  duplicateSlides,
  moveSlidesToEdge,
  nudgeSlides,
  setCoverSlide,
  setSlidesHidden,
  slidesToNewSection,
  startSectionAt,
  targetSlides,
} from '../services/commands.ts';

/** Menu items acting on `ids` (in deck order). */
export function SlideMenuItems({ ids }: { ids: readonly string[] }): ReactNode {
  const deck = useDeck.getState();
  const editing = canChange();
  const agent = useAgent.getState().status.available;
  if (ids.length === 0) return null;
  const single = ids.length === 1 ? ids[0]! : null;
  const allHidden = ids.every((id) => deck.slides[id]?.slide.hidden);
  const held = ids.filter((id) => deck.slides[id]?.held);
  const startsSection = single ? Object.values(deck.index.sections).some((s) => s.start === single) : false;
  const many = ids.length > 1;
  return (
    <>
      <MenuItem icon={<Copy className="size-4" />} keys={{ mod: true, key: 'C' }} onSelect={() => copySlidesToMemory(ids)}>
        {many ? uiFormat`Copy ${ids.length} slides` : uiText('Copy')}
      </MenuItem>
      {editing ? (
        <>
          <MenuItem
            icon={<Scissors className="size-4" />}
            keys={{ mod: true, key: 'X' }}
            onSelect={() => {
              copySlidesToMemory(ids);
              deleteSlides(ids);
            }}
          >
            {many ? uiFormat`Cut ${ids.length} slides` : uiText('Cut')}
          </MenuItem>
          <MenuItem icon={<ClipboardPaste className="size-4" />} keys={{ mod: true, key: 'V' }} disabled={!hasMemory()} onSelect={() => pasteFromMemory()}>
            {uiText('Paste')}
          </MenuItem>
          <MenuItem icon={<CopyPlus className="size-4" />} keys={{ mod: true, key: 'D' }} onSelect={() => duplicateSlides(ids)}>
            {many ? uiFormat`Duplicate ${ids.length} slides` : uiText('Duplicate')}
          </MenuItem>
          <MenuItem icon={<Trash2 className="size-4" />} keys={{ key: 'Backspace' }} danger onSelect={() => deleteSlides(ids)}>
            {many ? uiFormat`Delete ${ids.length} slides` : uiText('Delete')}
          </MenuItem>
          <MenuSeparator />
          <MenuItem icon={allHidden ? <Eye className="size-4" /> : <EyeOff className="size-4" />} onSelect={() => setSlidesHidden(ids, !allHidden)}>
            {allHidden ? uiText('Don\u2019t skip') : uiText('Skip when presenting')}
          </MenuItem>
          {single ? (
            <MenuItem icon={<Image className="size-4" />} disabled={deck.index.cover === single} onSelect={() => setCoverSlide(single)}>
              {uiText('Use as cover thumbnail')}
            </MenuItem>
          ) : null}
          <MenuItem icon={<ListPlus className="size-4" />} onSelect={() => slidesToNewSection(ids)}>
            {uiText('Move to new section')}
          </MenuItem>
          {single && !startsSection ? (
            <MenuItem icon={<ListPlus className="size-4" />} onSelect={() => startSectionAt(single)}>
              {uiText('Start a section here')}
            </MenuItem>
          ) : null}
          <MenuItem icon={<Plus className="size-4" />} onSelect={() => addSlide('blank', ids[ids.length - 1]!)}>
            {uiText('Add slide after')}
          </MenuItem>
          <MenuItem icon={<ArrowUp className="size-4" />} onSelect={() => nudgeSlides(-1, ids)}>
            {uiText('Move up')}
          </MenuItem>
          <MenuItem icon={<ArrowDown className="size-4" />} onSelect={() => nudgeSlides(1, ids)}>
            {uiText('Move down')}
          </MenuItem>
          <MenuItem onSelect={() => moveSlidesToEdge('start', ids)}>
            {uiText('Move to beginning')}
          </MenuItem>
          <MenuItem onSelect={() => moveSlidesToEdge('end', ids)}>
            {uiText('Move to end')}
          </MenuItem>
        </>
      ) : null}
      {single && maybeSession()?.shell ? (
        <>
          <MenuSeparator />
          <MenuItem icon={<Link className="size-4" />} keys={{ mod: true, alt: true, key: 'L' }} onSelect={() => void copySlideLink(single)}>
            {uiText('Copy link to slide')}
          </MenuItem>
        </>
      ) : null}
      {held.length && agent && editing ? (
        <MenuItem icon={<Sparkles className="size-4" />} onSelect={() => void askAgentToFix(held)}>
          {uiText('Ask agent to fix')}
        </MenuItem>
      ) : null}
    </>
  );
}

/** The slides a thumbnail's menu acts on: the selection when the thumbnail is in it, else its own slide. */
function menuSlides(id: string): readonly string[] {
  return useView.getState().slideSelection.includes(id) ? targetSlides() : [id];
}

/**
 * A thumbnail's actions button (shown on hover, on focus and on the current
 * slide): the same menu as a right-click on it. On one of several selected
 * slides it acts on all of them.
 */
export function SlideActions({ id, n, className, onOpenChange }: { id: string; n: number; className?: string; onOpenChange?: (open: boolean) => void }): ReactNode {
  const count = useView((s) => (s.slideSelection.length > 1 && s.slideSelection.includes(id) ? s.slideSelection.length : 1));
  const current = useView((s) => s.current === id);
  const [open, setOpen] = useState(false);
  const label = count > 1 ? uiFormat`Actions for ${count} slides` : uiFormat`Slide ${n} actions`;
  return (
    <Menu
      open={open}
      onOpenChange={(next) => {
        if (next && !useView.getState().slideSelection.includes(id)) useView.getState().showSlide(id);
        setOpen(next);
        onOpenChange?.(next);
      }}
      trigger={
        <button
          type="button"
          aria-label={label}
          title={label}
          data-slide-actions
          // The thumbnail under it does not start a drag or open the slide.
          onPointerDown={(event) => event.stopPropagation()}
          onDoubleClick={(event) => event.stopPropagation()}
          className={cn(
            'flex size-6 items-center justify-center rounded-[6px] bg-chrome text-chrome-fg shadow-chrome outline-none transition-opacity hover:bg-chrome-hover focus-visible:opacity-100 focus-visible:outline-2 focus-visible:outline-chrome-focus group-hover:opacity-100 data-[popup-open]:opacity-100 [@media(hover:none)]:opacity-100',
            !open && !current && 'opacity-0',
            className,
          )}
        >
          <MoreHorizontal className="size-4" strokeWidth={1.75} />
        </button>
      }
    >
      {open ? <SlideMenuItems ids={menuSlides(id)} /> : null}
    </Menu>
  );
}
