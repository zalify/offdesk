/** Lists on a selected item or on the lines being edited. */
import { Ban } from 'lucide-react';
import { useRef, useState } from 'react';
import { chordLabel } from '@openartifactsai/ui/key-chord';
import { isElementLocked } from '@openartifactsai/whiteboard-core';
import type { RichTextItem } from '../elements/mark-across.ts';
import { LIST_PRESS_EVENT, needsWholeBulletToggle, selectionListChoice, type ListPress } from '../elements/rich-dom.ts';
import { textListChoice, type ListChoice } from '../elements/rich-text.ts';
import { uiText } from '../i18n/locale.ts';
import { isApplePlatform } from '../lib/tools.ts';
import { LOCKED_MESSAGE } from '../services/announce.ts';
import { selectionEditable, typeIntoWhole } from '../services/whole-text.ts';
import { CaretFace, SelectionIcon } from './SelectionIcon.tsx';
import { ChromePopover, ToolButton, isPlainArrowUpOrDown, moveInGrid, type ChromeSide } from './chrome.tsx';

const LABELS = { none: uiText('None'), ul: uiText('Bulleted list'), ol: uiText('Numbered list') };
const OPTIONS = ['none', 'ul', 'ol'] as const;

export function ListPicker({ whole, side, cell }: { whole?: RichTextItem; side: ChromeSide; cell?: boolean }) {
  const [open, setOpen] = useState(false);
  const row = useRef<HTMLDivElement>(null);
  const editable = whole ? null : selectionEditable();
  if (!whole && !editable?.hasAttribute('data-lists')) return null;
  const across = editable !== null && needsWholeBulletToggle(editable);
  const current = whole ? textListChoice(whole.text) : selectionListChoice(editable!, across);
  // A cell has no whole-item formatting command for chips or a mixed selection.
  if (cell && (across || current === null)) return null;
  const locked = isElementLocked(whole);
  const label = uiText('List');
  const description = current === null ? uiText('Mixed') : LABELS[current];
  const pick = (choice: ListChoice) => {
    setOpen(false);
    editable?.focus({ preventScroll: true });
    if (choice === current) return;
    const apply = (root: HTMLElement) => root.dispatchEvent(new CustomEvent<ListPress>(LIST_PRESS_EVENT, { detail: { set: choice, whole: !!whole } }));
    if (whole) typeIntoWhole(whole.id, apply);
    else if (editable) apply(editable);
  };

  return (
    <ChromePopover
      open={open}
      onOpenChange={(next, details) => {
        setOpen(next);
        if (!next && details.reason === 'escape-key') requestAnimationFrame(() => editable?.focus({ preventScroll: true }));
      }}
      label={label}
      side={side}
      className="min-w-0! p-1.5"
      initialFocus={(openedBy) => openedBy === 'keyboard' || openedBy === '' ? row.current?.querySelector<HTMLButtonElement>('[aria-pressed="true"]') ?? null : false}
      trigger={
        <ToolButton
          label={label}
          tip={locked ? LOCKED_MESSAGE : `${label}: ${description}`}
          tipSide={side}
          aria-description={description}
          data-testid="wb-text-list"
          disabled={locked}
          className="wb-caret-button"
          icon={<CaretFace><SelectionIcon name={current === 'ol' ? 'numbered' : 'list'} /></CaretFace>}
          onKeyDown={(event) => {
            if (!open && isPlainArrowUpOrDown(event)) {
              event.preventDefault();
              setOpen(true);
            }
          }}
        />
      }
    >
      <div ref={row} role="group" aria-label={label} className="flex items-center gap-1" onKeyDown={(event) => moveInGrid(event, OPTIONS.length)}>
        {OPTIONS.map((choice) => (
          <ToolButton
            key={choice}
            label={LABELS[choice]}
            tipSide={side}
            size="lg"
            shortcut={choice === 'none' ? undefined : chordLabel({ key: choice === 'ol' ? '7' : '8', mod: true, shift: true }, isApplePlatform())}
            icon={choice === 'none' ? <Ban aria-hidden="true" strokeWidth={1.5} /> : <SelectionIcon name={choice === 'ol' ? 'numbered' : 'list'} />}
            pressed={current === choice}
            onClick={() => pick(choice)}
          />
        ))}
      </div>
    </ChromePopover>
  );
}
