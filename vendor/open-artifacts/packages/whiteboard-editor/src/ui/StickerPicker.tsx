/**
 * The sticker picker: search, the agent's pictures on this board, the face
 * sticker (a vote with your avatar), recent stickers and two packs, Icons
 * and Emoji, each shown in themed sections (whiteboard-core's
 * `STICKER_CATEGORIES`). A typed emoji that is not in the catalog can be used
 * as is. (Pictures from this device come in through the tool bar's Media.)
 *
 * A click arms the Sticker tool with a cell's sticker. Cells drag onto
 * the board, peeling off the panel as they go (`ui/sticker-drag.ts`); the
 * face sticker does not drag, and picked from the keyboard it is placed at
 * once (on the one selected item, else in the middle of the view). The
 * recent row keeps its order while the picker is open. A picture of the
 * agent's is placed as a copy (`lib/sticker-pictures.ts`).
 *
 * Drawn stickers (pictures of their own) on this board, and those picked
 * here, lead the grid. When the agent can draw, a word can be made into a
 * sticker (`ui/StickerMaker.tsx`): Icons draws a flat icon, Emoji pixels.
 */

import { uiFormat, uiText } from '../i18n/locale.ts';
import { Search, Sticker } from 'lucide-react';
import { useMemo, useRef, useState, type KeyboardEvent, type MouseEvent } from 'react';
import {
  FACE_STICKER_ART,
  ICON_STICKERS,
  STICKER_CATEGORIES,
  STICKER_EMOJI,
  iconStickerOf,
  cleanStickerTitle,
  normalizeStickerGlyph,
  stickerArtForEmoji,
  stickerDrawingKey,
  stickerDrawingOf,
  imageAltText,
  stickerLabel,
  type ImageElement,
  type StickerDrawing,
} from '@openartifactsai/whiteboard-core';
import { cn, isComposingKey } from '@openartifactsai/ui';
import { canEditBoard } from '../services/actions.ts';
import { READ_ONLY_MESSAGE, refuse } from '../services/announce.ts';
import { viewCenter } from '../services/navigation.ts';
import { AGENT_AWAY_TEXT, STICKER_CHANGE_CHARS, wordCanBeDrawn } from '../lib/sticker-asks.ts';
import { boardPictures, pictureShownSrc } from '../lib/sticker-pictures.ts';
import { describeElementKind } from '../elements/describe.ts';
import { resolveAssetUrl } from '../elements/links.ts';
import { useBoard } from '../state/board.ts';
import { useColorScheme } from '../state/theme.ts';
import { RECENT_STICKERS_LIMIT, useRecentStickers } from '../state/recent-stickers.ts';
import { rememberPickedDrawing, useStickerMaker } from '../state/sticker-maker.ts';
import { useTool, type StickerChoice } from '../state/tool.ts';
import { placeSticker } from '../tools/sticker.ts';
import { StickerGlyph } from './StickerGlyph.tsx';
import { Tip } from './chrome.tsx';
import { useStickerDrawingRow } from './StickerMaker.tsx';
import { STICKER_ART_ATTRIBUTE, STICKER_DRAG_ATTRIBUTE, STICKER_GLYPH_ATTRIBUTE, STICKER_PICTURE_ATTRIBUTE, stickerDrawingAttributes, useStickerDrag } from './sticker-drag.ts';

/** Places the viewer's face sticker (a vote) and puts the Sticker tool down. */
function placeFaceSticker(): void {
  if (!canEditBoard()) {
    refuse(READ_ONLY_MESSAGE);
    return;
  }
  placeSticker({ art: FACE_STICKER_ART }, viewCenter());
  useTool.getState().pick({ tool: 'select' });
}

/** The picker's packs. */
type StickerPack = 'icons' | 'emoji';

const PACK_LABELS: Record<StickerPack, string> = { icons: uiText('Icons'), emoji: uiText('Emoji') };

/** One cell of the grid. */
interface Cell {
  key: string;
  choice: StickerChoice;
  title: string;
  /** Words a search matches. */
  find: string[];
}

function drawnCell(drawing: StickerDrawing): Cell {
  return { key: `drawn:${stickerDrawingKey(drawing)}`, choice: { drawing }, title: drawing.title, find: [drawing.title] };
}

/** The drawn stickers on the board, newest (frontmost) first, each picture once. */
function boardDrawings(): StickerDrawing[] {
  const { elements } = useBoard.getState().whole.content;
  const drawings: StickerDrawing[] = [];
  for (let i = elements.length - 1; i >= 0; i--) {
    const element = elements[i]!;
    const drawing = element.type === 'sticker' ? stickerDrawingOf(element) : undefined;
    if (drawing !== undefined) drawings.push(drawing);
  }
  return drawings;
}

/** Drawn cells, each picture once, in the order given. */
function drawnCells(drawings: readonly StickerDrawing[]): Cell[] {
  const seen = new Set<string>();
  return drawings.flatMap((drawing) => {
    const cell = drawnCell(drawing);
    if (seen.has(cell.key)) return [];
    seen.add(cell.key);
    return [cell];
  });
}

function catalogCell(art: string): Cell {
  const glyph = STICKER_EMOJI[art];
  const title = stickerLabel({ art, glyph: glyph ?? '' });
  return { key: art, choice: { art }, title, find: [art.replace(/^icon-/, '').replaceAll('-', ' '), title, ...(glyph ? [glyph] : [])] };
}

function iconCell(key: string): Cell | undefined {
  const sticker = iconStickerOf(key);
  if (!sticker) return undefined;
  return { key: sticker.key, choice: { art: sticker.key }, title: sticker.label, find: [sticker.icon.replaceAll('-', ' '), sticker.label, sticker.glyph] };
}

const PACK_CELLS: Record<StickerPack, Cell[]> = {
  icons: ICON_STICKERS.map((sticker) => iconCell(sticker.key)!),
  emoji: Object.keys(STICKER_EMOJI).map(catalogCell),
};

/** One titled group of a pack. */
interface Section {
  id: string;
  label: string;
  cells: Cell[];
}

/** Each pack as its categories (searching shows one flat list instead). */
const PACK_SECTIONS: Record<StickerPack, Section[]> = {
  icons: STICKER_CATEGORIES.map((category) => ({
    id: category.id,
    label: category.label,
    cells: category.icons.flatMap((icon) => iconCell(`icon-${icon}`) ?? []),
  })).filter((section) => section.cells.length > 0),
  emoji: STICKER_CATEGORIES.map((category) => ({
    id: category.id,
    label: category.label,
    cells: category.emoji.filter((key) => Object.hasOwn(STICKER_EMOJI, key)).map(catalogCell),
  })).filter((section) => section.cells.length > 0),
};

/** Search rank: 0 for a word that starts with the query, 1 for a substring, -1 for no match. */
function matchRank(cell: Cell, query: string): number {
  let best = -1;
  for (const word of cell.find) {
    const text = word.toLowerCase();
    if (text === query || text.split(/\s+/).some((part) => part.startsWith(query))) return 0;
    if (text.includes(query)) best = 1;
  }
  return best;
}

let lastPack: StickerPack = 'icons';

/** Props of {@link StickerPicker}. */
export interface StickerPickerProps {
  /** A sticker was picked (by click or keyboard). */
  onPick(choice: StickerChoice): void;
  /** The viewer, for the face sticker; absent when the board does not know them. */
  me?: { id: string; name: string };
}

/** Columns of the sticker grid (arrow keys move by this much vertically). */
const COLUMNS = 7;

/** The sticker picker panel. */
export function StickerPicker({ onPick, me }: StickerPickerProps) {
  const [query, setQuery] = useState('');
  const [making, setMaking] = useState(false);
  const [pack, setPack] = useState<StickerPack>(lastPack);
  // Read once: the rows keep still while the picker is open.
  const [recentArts] = useState(() => useRecentStickers.getState().arts);
  const [drawn] = useState(() => drawnCells([...useStickerMaker.getState().picked, ...boardDrawings()]));
  const scheme = useColorScheme();
  const [pictures] = useState(() => {
    const { elements } = useBoard.getState().whole.content;
    return boardPictures(elements, RECENT_STICKERS_LIMIT).map((picture) => ({ picture, shown: pictureShownSrc(picture, elements, scheme) }));
  });
  const [leading, setLeading] = useState(false);
  const panelRef = useRef<HTMLDivElement>(null);
  const gridRef = useRef<HTMLDivElement>(null);
  const trimmed = query.trim().toLowerCase();

  const recent = useMemo(() => recentArts.map((art) => (art === FACE_STICKER_ART ? null : catalogCell(art))).filter((cell): cell is Cell => cell !== null), [recentArts]);

  const shown = useMemo(() => {
    if (trimmed === '') return PACK_CELLS[pack];
    return [...drawn, ...PACK_CELLS.icons, ...PACK_CELLS.emoji]
      .map((cell, index) => [matchRank(cell, trimmed), index, cell] as const)
      .filter(([rank]) => rank >= 0)
      .sort((a, b) => a[0] - b[0] || a[1] - b[1])
      .map(([, , cell]) => cell);
  }, [trimmed, pack, drawn]);

  // A typed emoji: offer it even when the catalog does not name it.
  const typedEmoji = useMemo(() => {
    const glyph = normalizeStickerGlyph(query);
    if (glyph === undefined) return undefined;
    const art = stickerArtForEmoji(glyph);
    return art !== undefined ? catalogCell(art) : { key: `glyph:${glyph}`, choice: { glyph }, title: glyph, find: [glyph] };
  }, [query]);

  const word = cleanStickerTitle(query);
  const searching = trimmed !== '';
  const matches = searching ? shown.length + (typedEmoji !== undefined && !shown.some((cell) => cell.key === typedEmoji.key) ? 1 : 0) : shown.length;

  const maker = useStickerDrawingRow({
    word,
    note: cleanStickerTitle(query, STICKER_CHANGE_CHARS),
    kind: pack === 'icons' ? 'lines' : 'pixels',
    making,
    offer: wordCanBeDrawn(word),
    again: shown.some((cell) => cell.choice.drawing !== undefined && cell.title.toLowerCase() === word.toLowerCase()),
    lead: matches === 0 || leading,
    panel: panelRef,
    list: gridRef,
    begun: () => setLeading(true),
    made: () => {
      setMaking(false);
      setQuery('');
      setLeading(false);
    },
    use: (drawing) => pick({ drawing }, false),
    back: () => clearQuery(),
  });

  const drag = useStickerDrag(panelRef, (choice) => {
    maker.picked();
    if (choice.drawing !== undefined) rememberPickedDrawing(choice.drawing);
  });

  function changeQuery(next: string): void {
    if (gridRef.current) gridRef.current.scrollTop = 0;
    maker.stop();
    setLeading(false);
    setQuery(next);
  }

  function clearQuery(): void {
    changeQuery('');
    setMaking(false);
    maker.leave();
  }

  function switchPack(next: StickerPack): void {
    if (making) maker.stop();
    else clearQuery();
    setPack((lastPack = next));
  }

  function pick(choice: StickerChoice, keyboard: boolean): void {
    if (drag.justDropped()) return;
    if (choice.picture !== undefined) {
      maker.picked();
      onPick(choice);
      return;
    }
    if (choice.art === FACE_STICKER_ART) {
      maker.picked();
      if (keyboard) placeFaceSticker();
      else onPick(choice);
      return;
    }
    maker.picked();
    if (choice.drawing !== undefined) rememberPickedDrawing(choice.drawing);
    else if (choice.art !== undefined) useRecentStickers.getState().use(choice.art);
    onPick(choice);
  }

  const onGridKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    const deltas: Record<string, number> = { ArrowLeft: -1, ArrowRight: 1, ArrowUp: -COLUMNS, ArrowDown: COLUMNS };
    const delta = deltas[event.key];
    if (delta === undefined) return;
    const cells = [...(gridRef.current?.querySelectorAll<HTMLButtonElement>('[data-sticker-cell]') ?? [])];
    const at = cells.indexOf(document.activeElement as HTMLButtonElement);
    if (at < 0) return;
    event.preventDefault();
    cells[Math.max(0, Math.min(cells.length - 1, at + delta))]?.focus();
  };

  // Enter and Escape in the search box drive the drawing first.
  const onKeyDownCapture = (event: KeyboardEvent<HTMLDivElement>) => {
    if (!(event.target instanceof HTMLInputElement)) return;
    if (isComposingKey(event.nativeEvent)) {
      if (maker.drawing || maker.made || making) event.stopPropagation();
      return;
    }
    const stageWaits = maker.stage !== null && !maker.drawing && !maker.made;
    const handled = event.key === 'Enter' ? maker.drawing || maker.made || stageWaits : event.key === 'Escape' && query === '' && (maker.made || making);
    if (!handled) return;
    event.preventDefault();
    event.stopPropagation();
    if (event.key === 'Enter') {
      if (!event.repeat) maker.enter();
      return;
    }
    if (maker.drawing) maker.stop();
    else clearQuery();
  };

  const nothing = !making && searching && matches === 0 && !maker.made;
  // While a drawing comes, the list steps aside; once one is made, the pack shows under it.
  const listing = maker.made ? 'pack' : maker.drawing || making ? 'none' : searching ? 'search' : 'pack';
  const placeholder = maker.made ? uiText('Tell the agent what to change') : making ? uiText('Describe your sticker') : maker.availability !== 'off' ? uiText('Search or make a sticker') : uiText('Search stickers');

  return (
    <div ref={panelRef} onKeyDownCapture={onKeyDownCapture} className="flex w-[min(320px,calc(100vw-24px))] flex-col gap-2 p-0.5">
      <div className="flex items-center gap-1.5">
        <label className="flex h-8 min-w-0 flex-1 items-center gap-1.5 rounded-[8px] bg-chrome-hover px-2 text-chrome-muted focus-within:ring-2 focus-within:ring-chrome-accent">
          <Search className="size-4 shrink-0" aria-hidden="true" />
          <input
            value={query}
            onChange={(event) => changeQuery(event.target.value)}
            onKeyDown={(event) => {
              if (isComposingKey(event.nativeEvent)) return;
              if (event.key === 'Escape' && query !== '') {
                event.preventDefault();
                event.stopPropagation();
                changeQuery('');
              } else if (event.key === 'ArrowDown') {
                event.preventDefault();
                gridRef.current?.querySelector<HTMLButtonElement>('[data-sticker-cell]')?.focus();
              }
            }}
            role="searchbox"
            placeholder={placeholder}
            aria-label={placeholder}
            maxLength={maker.made ? STICKER_CHANGE_CHARS : 40}
            className="min-w-0 flex-1 bg-transparent text-[14px] text-chrome-fg outline-none placeholder:text-chrome-muted"
          />
        </label>
        <div role="tablist" aria-label={uiText("Sticker packs")} className="flex shrink-0 rounded-[8px] bg-chrome-hover p-0.5">
          {(Object.keys(PACK_LABELS) as StickerPack[]).map((name) => (
            <button
              key={name}
              type="button"
              role="tab"
              aria-selected={pack === name}
              onClick={() => switchPack(name)}
              className={cn('h-7 rounded-[6px] px-2 text-[13px] text-chrome-muted outline-none focus-visible:ring-2 focus-visible:ring-chrome-accent', pack === name && 'bg-chrome text-chrome-fg shadow-chrome')}
            >
              {PACK_LABELS[name]}
            </button>
          ))}
        </div>
      </div>
      <div ref={gridRef} onKeyDown={onGridKeyDown} {...drag.handlers} className="max-h-[min(312px,calc(100vh-180px))] touch-pan-y overflow-y-auto overscroll-contain">
        <p role="status" className={nothing && maker.stage === null ? 'px-2 py-1 text-[13px] text-chrome-muted' : 'sr-only'}>
          {nothing ? uiText('No matching stickers') : null}
        </p>
        {maker.stage}
        {maker.failed !== undefined ? <p className="px-2 py-1 text-[13px] text-chrome-muted">{maker.failed}</p> : null}
        {listing === 'pack' && pictures.length > 0 ? (
          <div role="group" aria-label={ON_THIS_BOARD}>
            <p aria-hidden="true" className="px-1 pb-0.5 pt-1.5 text-[12px] text-chrome-muted">
              {ON_THIS_BOARD}
            </p>
            <div className="grid grid-cols-7 gap-0.5 pb-1">
              {pictures.map(({ picture, shown }) => (
                <PictureCell key={picture.id} picture={picture} shown={shown} onPick={pick} />
              ))}
            </div>
          </div>
        ) : null}
        {listing === 'pack' ? (
          <div className="grid grid-cols-7 gap-0.5 pb-1">
            {maker.availability !== 'off' && maker.stage === null && (
              <button
                type="button"
                aria-label={uiText("Make your own sticker")}
                title={maker.availability === 'away' ? AGENT_AWAY_TEXT : uiText('Make your own sticker')}
                data-sticker-cell={maker.availability === 'away' ? undefined : ''}
                disabled={maker.availability === 'away'}
                className="grid aspect-square place-items-center rounded-lg text-chrome-fg hover:bg-chrome-hover focus-visible:ring-2 focus-visible:ring-chrome-accent disabled:opacity-50"
                onClick={() => {
                  changeQuery('');
                  setMaking(true);
                  panelRef.current?.querySelector('input')?.focus({ preventScroll: true });
                }}
              >
                <Sticker aria-hidden className="size-6" />
              </button>
            )}
            {me ? <StickerCell cell={{ key: FACE_STICKER_ART, choice: { art: FACE_STICKER_ART }, title: uiText('Vote with your face'), find: [] }} me={me} onPick={pick} fixed /> : null}
            {drawn.map((cell) => (
              <StickerCell key={cell.key} cell={cell} onPick={pick} />
            ))}
            {recent.map((cell) => (
              <StickerCell key={`recent:${cell.key}`} cell={cell} onPick={pick} />
            ))}
          </div>
        ) : null}
        {listing === 'search' ? (
          <div role="group" aria-label={uiText("Matching stickers")} className="grid grid-cols-7 gap-0.5">
            {typedEmoji ? <StickerCell cell={typedEmoji} onPick={pick} /> : null}
            {shown.map((cell) => (typedEmoji?.key === cell.key ? null : <StickerCell key={cell.key} cell={cell} onPick={pick} />))}
          </div>
        ) : null}
        {listing === 'pack'
          ? PACK_SECTIONS[pack].map((section) => (
              <div key={section.id} role="group" aria-label={`${PACK_LABELS[pack]}: ${section.label}`}>
                <p className="sticky top-0 z-[1] bg-chrome px-1 pb-0.5 pt-1.5 text-[12px] text-chrome-muted">{section.label}</p>
                <div className="grid grid-cols-7 gap-0.5">
                  {section.cells.map((cell) => (
                    <StickerCell key={cell.key} cell={cell} onPick={pick} />
                  ))}
                </div>
              </div>
            ))
          : null}
        {maker.row}
      </div>
    </div>
  );
}

/** The heading of the agent's pictures. */
const ON_THIS_BOARD = uiText('On this board');

/** The side a picture is shown at in its cell, px. */
const PICTURE_CELL_SIZE = 36;

/** One of the agent's pictures: a click arms the Sticker tool with it; dragged out, a copy goes on the board. */
function PictureCell({ picture, shown, onPick }: { picture: ImageElement; shown: string; onPick(choice: StickerChoice, keyboard: boolean): void }) {
  const title = imageAltText(picture) || describeElementKind(picture);
  return (
    <Tip label={title} side="top">
      <button
        type="button"
        data-sticker-cell=""
        {...{ [STICKER_DRAG_ATTRIBUTE]: '', [STICKER_PICTURE_ATTRIBUTE]: picture.id }}
        aria-label={uiFormat`Pick sticker: ${title}`}
        onClick={(event: MouseEvent<HTMLButtonElement>) => onPick({ picture }, event.detail === 0)}
        className="grid aspect-square place-items-center rounded-[8px] text-chrome-muted outline-none transition-transform hover:bg-chrome-hover focus-visible:ring-2 focus-visible:ring-chrome-accent active:scale-95"
      >
        <img src={resolveAssetUrl(shown)} alt="" draggable={false} width={PICTURE_CELL_SIZE} height={PICTURE_CELL_SIZE} className="object-contain" style={{ height: PICTURE_CELL_SIZE }} />
      </button>
    </Tip>
  );
}

/** Props of {@link StickerCell}. */
interface StickerCellProps {
  cell: Cell;
  /** For the face sticker: whose face. */
  me?: { id: string; name: string };
  /** The cell was clicked (`keyboard`: activated from the keyboard). */
  onPick(choice: StickerChoice, keyboard: boolean): void;
  /** The cell does not drag (the face sticker). */
  fixed?: boolean;
}

/** One sticker button: a click picks it; dragged out, it goes on the board (see `useStickerDrag`). */
function StickerCell({ cell, me, onPick, fixed = false }: StickerCellProps) {
  const dragData = fixed
    ? {}
    : {
        [STICKER_DRAG_ATTRIBUTE]: '',
        ...(cell.choice.drawing !== undefined ? stickerDrawingAttributes(cell.choice.drawing) : {}),
        ...(cell.choice.art !== undefined ? { [STICKER_ART_ATTRIBUTE]: cell.choice.art } : {}),
        ...(cell.choice.glyph !== undefined ? { [STICKER_GLYPH_ATTRIBUTE]: cell.choice.glyph } : {}),
      };
  return (
    <Tip label={cell.title} side="top">
      <button
        type="button"
        data-sticker-cell=""
        {...dragData}
        aria-label={uiFormat`Pick sticker: ${cell.title}`}
        onClick={(event: MouseEvent<HTMLButtonElement>) => onPick(cell.choice, event.detail === 0)}
        className="grid aspect-square place-items-center rounded-[8px] outline-none transition-transform hover:bg-chrome-hover focus-visible:ring-2 focus-visible:ring-chrome-accent active:scale-95"
      >
        <StickerGlyph art={cell.choice.art} glyph={cell.choice.glyph} drawing={cell.choice.drawing} who={me} size={26} animate="hover" />
      </button>
    </Tip>
  );
}
