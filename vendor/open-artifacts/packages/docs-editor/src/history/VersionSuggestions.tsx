/**
 * The suggestions a past version held open, as read-only cards: right of its text, each level with its words, or,
 * where there is no room beside the text, behind a count button that opens them in a sheet. Nothing on them can be
 * decided or replied to: they show who suggested what, as the version stood.
 */
import { TipButton } from '@openartifactsai/editor-kit/react';
import { cn } from '@openartifactsai/ui';
import type { DocState } from '@openartifactsai/docs-core';
import { X } from 'lucide-react';
import { type CSSProperties, type KeyboardEvent, type ReactNode, type RefObject, forwardRef, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { useDocs } from '../app/store.ts';
import { stackCards } from '../margin/stack.ts';
import { shownWords } from '../suggest/folded.ts';
import { CARD_OFFSET, CARD_WIDTH, marginFits } from '../suggest/layout.ts';
import { type SuggestionCard, cardsOf } from '../suggest/model.ts';
import { CardAvatar, CardByline, SentenceView } from '../suggest/SuggestionCard.tsx';
import { sentenceText } from '../suggest/summary.ts';
import { isUndoKey, versionSuggestionsLabel } from './version-suggestions.ts';

/** The tallest a card is taken to be before it has been measured. */
const GUESS_HEIGHT = 72;

const HELP_ID = 'version-cards-keys';
const SHEET_HELP_ID = 'version-cards-sheet-keys';
const KEYS_HELP = 'The Up and Down arrows move between suggestions. Enter shows this one in the version, and Escape goes back to the list of versions.';
/** In the sheet Escape closes the sheet, not the preview. */
const SHEET_KEYS_HELP = 'The Up and Down arrows move between suggestions, and Enter shows this one in the version.';

function stopUndo(event: KeyboardEvent): void {
  if (!isUndoKey(event)) return;
  event.preventDefault();
  event.stopPropagation();
}

interface VersionSuggestionsProps {
  /** The version with its suggestions. */
  doc: DocState;
  /** The preview, which the cards are placed in. */
  frame: RefObject<HTMLElement | null>;
  /** The version's drawn text. */
  text: RefObject<HTMLElement | null>;
  /** The drawn text carries the suggestions (it isn't a comparison), so each card can sit level with its words. */
  aligned: boolean;
}

interface Placement {
  room: boolean;
  left: number;
  /** The top of the text, where cards whose words aren't drawn begin. */
  start: number;
  anchors: Map<string, number>;
}

export function VersionSuggestions({ doc, frame, text, aligned }: VersionSuggestionsProps): ReactNode {
  const me = useDocs(state => state.me?.id ?? null);
  const cards = useMemo(() => cardsOf(doc, me), [doc, me]);
  const [placement, setPlacement] = useState<Placement | null>(null);
  const [picked, setPicked] = useState<string | null>(null);

  const measure = useCallback(() => {
    const box = frame.current;
    const words = text.current;
    const scroller = box?.closest('[data-doc-scroll]');
    if (!box || !words || !scroller) return;
    const frameBox = box.getBoundingClientRect();
    const textBox = words.getBoundingClientRect();
    const anchors = new Map<string, number>();
    if (aligned) {
      for (const card of cards) {
        const element = shownWords(words, card.id);
        if (element) anchors.set(card.id, element.getBoundingClientRect().top - frameBox.top);
      }
    }
    setPlacement({ room: marginFits(textBox.right, scroller.getBoundingClientRect().right), left: textBox.right - frameBox.left + CARD_OFFSET, start: textBox.top - frameBox.top, anchors });
  }, [frame, text, aligned, cards]);

  useLayoutEffect(measure, [measure]);
  useEffect(() => {
    let frameId = 0;
    const later = () => {
      if (!frameId)
        frameId = requestAnimationFrame(() => {
          frameId = 0;
          measure();
        });
    };
    window.addEventListener('resize', later);
    const observer = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(later);
    if (text.current) observer?.observe(text.current);
    const scroller = frame.current?.closest('[data-doc-scroll]');
    if (scroller) observer?.observe(scroller);
    return () => {
      cancelAnimationFrame(frameId);
      window.removeEventListener('resize', later);
      observer?.disconnect();
    };
  }, [measure, frame, text]);

  // The picked card's words are marked in the text.
  useEffect(() => {
    const words = text.current;
    if (!words || !picked) return undefined;
    const marked = [...words.querySelectorAll(`[data-suggest-id="${CSS.escape(picked)}"]`)];
    for (const element of marked) element.classList.add('doc-suggest-focused');
    return () => {
      for (const element of marked) element.classList.remove('doc-suggest-focused');
    };
  }, [picked, text, aligned]);

  const pick = (id: string, reveal: boolean) => {
    setPicked(id);
    if (reveal && text.current) shownWords(text.current, id)?.scrollIntoView({ block: 'center', behavior: 'smooth' });
  };

  if (!cards.length || !placement) return null;
  return placement.room ? (
    <CardColumn cards={cards} placement={placement} picked={picked} onPick={pick} />
  ) : (
    <CardSheet cards={cards} picked={picked} onPick={pick} />
  );
}

interface CardListProps {
  cards: SuggestionCard[];
  picked: string | null;
  onPick(id: string, reveal: boolean): void;
}

function CardColumn({ cards, placement, picked, onPick }: CardListProps & { placement: Placement }): ReactNode {
  const [heights, setHeights] = useState<ReadonlyMap<string, number>>(new Map());
  const elements = useRef(new Map<string, HTMLElement>());
  const sizes = useMemo(
    () =>
      typeof ResizeObserver === 'undefined'
        ? null
        : new ResizeObserver(entries =>
            setHeights(before => {
              let next: Map<string, number> | null = null;
              for (const entry of entries) {
                const id = (entry.target as HTMLElement).dataset.versionSuggestion;
                const height = (entry.target as HTMLElement).offsetHeight;
                if (!id || before.get(id) === height) continue;
                next ??= new Map(before);
                next.set(id, height);
              }
              return next ?? before;
            }),
          ),
    [],
  );
  useEffect(() => () => sizes?.disconnect(), [sizes]);
  const track = (id: string) => (element: HTMLDivElement | null) => {
    const before = elements.current.get(id);
    if (before === element) return;
    if (before) sizes?.unobserve(before);
    if (element) {
      elements.current.set(id, element);
      sizes?.observe(element);
    } else elements.current.delete(id);
  };

  const tops = useMemo(() => {
    let floor = placement.start;
    const items = cards.map(card => {
      const top = placement.anchors.get(card.id) ?? floor;
      floor = top;
      return { id: card.id, top, height: heights.get(card.id) ?? GUESS_HEIGHT };
    });
    return stackCards(items, picked && placement.anchors.has(picked) ? picked : null);
  }, [cards, placement, heights, picked]);

  return (
    <div className="pointer-events-none absolute inset-0 z-10" data-testid="version-suggestions" onKeyDownCapture={stopUndo}>
      <p id={HELP_ID} hidden>
        {KEYS_HELP}
      </p>
      {cards.map((card, index) => (
        <VersionCard
          help={HELP_ID}
          key={card.id}
          ref={track(card.id)}
          card={card}
          index={index}
          cards={cards}
          picked={picked === card.id}
          onPick={onPick}
          className="absolute"
          style={{ left: placement.left, top: tops.get(card.id) ?? placement.start, width: CARD_WIDTH, transition: 'top 150ms ease-out' }}
        />
      ))}
    </div>
  );
}

function CardSheet({ cards, picked, onPick }: CardListProps): ReactNode {
  const [open, setOpen] = useState(false);
  const button = useRef<HTMLButtonElement>(null);
  const sheet = useRef<HTMLDivElement>(null);
  const label = versionSuggestionsLabel(cards.length);
  const close = useCallback(() => {
    setOpen(false);
    button.current?.focus();
  }, []);
  // Focus moves into the sheet, and while it is open Escape closes only the sheet, wherever focus is: the preview stays.
  useEffect(() => {
    if (!open) return undefined;
    sheet.current?.focus({ preventScroll: true });
    const onKey = (event: globalThis.KeyboardEvent) => {
      if (event.key !== 'Escape') return;
      event.preventDefault();
      event.stopPropagation();
      close();
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [open, close]);
  return (
    <>
      <button
        ref={button}
        type="button"
        className="fixed bottom-[max(1rem,env(safe-area-inset-bottom))] right-4 z-30 rounded-full bg-chrome px-3 py-1.5 text-[13px] text-chrome-fg shadow-chrome-popup outline-none hover:bg-chrome-hover focus-visible:outline-2 focus-visible:outline-chrome-focus"
        aria-haspopup="dialog"
        aria-expanded={open}
        onClick={() => setOpen(true)}
        data-testid="version-suggestions-count"
      >
        {label}
      </button>
      {open ? (
        <>
          <div className="fixed inset-0 z-40 bg-black/30" aria-hidden="true" onClick={close} />
          <div
            ref={sheet}
            role="dialog"
            aria-label="Suggestions"
            tabIndex={-1}
            className="fixed inset-x-0 bottom-0 z-50 flex max-h-[70vh] flex-col rounded-t-2xl bg-chrome pb-[max(0.75rem,env(safe-area-inset-bottom))] shadow-chrome-popup outline-none"
            onKeyDownCapture={stopUndo}
            data-testid="version-suggestions-sheet"
          >
            <div className="flex items-center gap-2 px-3 pb-1 pt-3">
              <h2 className="flex-1 text-[14px] font-medium text-chrome-fg">Suggestions</h2>
              <span className="text-[12px] tabular-nums text-chrome-muted">{cards.length}</span>
              <TipButton square tip="Close suggestions" aria-label="Close suggestions" onClick={close}>
                <X className="size-4" strokeWidth={1.75} />
              </TipButton>
            </div>
            <div className="flex flex-col gap-2 overflow-y-auto px-3 pt-1">
              <p id={SHEET_HELP_ID} hidden>
                {SHEET_KEYS_HELP}
              </p>
              {cards.map((card, index) => (
                <VersionCard key={card.id} help={SHEET_HELP_ID} card={card} index={index} cards={cards} picked={picked === card.id} onPick={onPick} />
              ))}
            </div>
          </div>
        </>
      ) : null}
    </>
  );
}

interface VersionCardProps {
  card: SuggestionCard;
  index: number;
  cards: SuggestionCard[];
  picked: boolean;
  onPick(id: string, reveal: boolean): void;
  /** The id of the words that say how the keys move between the cards. */
  help: string;
  className?: string;
  style?: CSSProperties;
}

const VersionCard = forwardRef<HTMLDivElement, VersionCardProps>(function VersionCard({ card, index, cards, picked, onPick, help, className, style }, ref) {
  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (event.target !== event.currentTarget || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
    const moves: Record<string, number> = { ArrowDown: index + 1, ArrowUp: index - 1, Home: 0, End: cards.length - 1 };
    if (event.key === 'Enter' || event.key === ' ') {
      event.preventDefault();
      onPick(card.id, true);
    } else if (event.key in moves) {
      event.preventDefault();
      const next = cards[moves[event.key]!];
      if (!next || next.id === card.id) return;
      onPick(next.id, false);
      event.currentTarget.parentElement?.querySelector<HTMLElement>(`[data-version-suggestion="${CSS.escape(next.id)}"]`)?.focus();
    } else if (event.key === 'Escape') {
      // Leaves the cards for the version they belong to, in the list.
      const row = document.querySelector<HTMLElement>('[data-testid="history-list"] button[aria-pressed="true"]');
      if (!row) return;
      event.preventDefault();
      row.focus();
    }
  };
  return (
    <div
      ref={ref}
      tabIndex={0}
      role="group"
      aria-label={`Suggestion ${index + 1} of ${cards.length}: ${sentenceText(card.sentence)}`}
      aria-current={picked ? 'true' : undefined}
      aria-describedby={help}
      data-version-suggestion={card.id}
      onClick={() => onPick(card.id, true)}
      onKeyDown={onKeyDown}
      style={style}
      className={cn(
        'pointer-events-auto flex flex-col gap-1.5 rounded-[12px] bg-chrome p-2.5 pl-3 text-chrome-fg shadow-chrome outline-none transition-[box-shadow,transform] duration-150',
        'focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-chrome-focus',
        picked && 'doc-suggest-card-selected',
        className,
      )}
    >
      <div className="flex min-h-7 items-center gap-2">
        <CardAvatar card={card} />
        <CardByline card={card} />
      </div>
      <SentenceView sentence={card.sentence} />
    </div>
  );
});
