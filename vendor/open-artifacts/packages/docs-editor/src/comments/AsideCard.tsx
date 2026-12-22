/** An unsent comment set aside: a card by its words that opens it again, with a button that throws it away. */
import { ChromeButton, Tip } from '@openartifactsai/editor-kit/react';
import { cn } from '@openartifactsai/ui';
import { Pencil, X } from 'lucide-react';
import type { MouseEvent, ReactNode } from 'react';
import { type AsideDraft, discardAside, reopenAside } from './store.ts';

/** How much of the words the card's name reads out. */
const NAMED_WORDS = 80;

/** Keeps the editor's selection while the card is pressed. */
const keepSelection = (event: MouseEvent) => event.preventDefault();

/** `flat`: a row of the comments list, which also shows what the comment is on. */
export function AsideCard({ aside, flat = false }: { aside: AsideDraft; flat?: boolean }): ReactNode {
  const { text, label } = aside.composer;
  return (
    <div className={cn('relative', !flat && 'pointer-events-auto rounded-[12px] bg-chrome text-chrome-fg shadow-chrome-popup ring-1 ring-chrome-line')} data-aside-draft={aside.key}>
      <button
        type="button"
        aria-label={`Your unsent comment: ${text.trim().slice(0, NAMED_WORDS)}`}
        className={cn('flex w-full cursor-text flex-col gap-1 p-3 pe-10 text-start transition-colors hover:bg-chrome-hover focus-visible:outline-2 focus-visible:outline-chrome-accent', !flat && 'rounded-[12px]')}
        onMouseDown={keepSelection}
        onClick={() => reopenAside(aside.key)}
      >
        {flat && label ? <span className="mb-1 line-clamp-2 border-l-2 border-chrome-line pl-2 text-[12px] text-chrome-muted">{label}</span> : null}
        <span className="flex items-center gap-1 text-[12px] text-chrome-muted">
          <Pencil className="size-3" strokeWidth={1.75} />
          Unsent comment
        </span>
        <span className="line-clamp-2 w-full whitespace-pre-line break-words text-[13px] text-chrome-muted">{text.trim()}</span>
      </button>
      <span className="absolute end-2 top-2">
        <Tip label="Discard" side="top">
          <ChromeButton square aria-label="Discard" className="size-6" onMouseDown={keepSelection} onClick={() => discardAside(aside.key)}>
            <X className="size-3.5" />
          </ChromeButton>
        </Tip>
      </span>
    </div>
  );
}
