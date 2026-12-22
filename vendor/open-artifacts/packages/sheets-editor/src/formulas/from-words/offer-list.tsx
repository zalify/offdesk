import { StandaloneWorkingMark, WordsWhileAgentWorks, usePreloadWorkingMark } from '../../kit/agent-mark.tsx';
import { prefersReducedMotion, likelyHasKeyboard } from '../../kit/platform.ts';
import { flushSync } from 'react-dom';
import { TYPED_SEARCH_ANNOUNCE_DELAY_MS } from '../../ui/search-announcer.tsx';
import { ShimmerText } from '../../kit/shimmer-text.tsx';
import { Tooltip } from '../../kit/tooltip.tsx';
import * as React from 'react';
import { useLastNonNull, ListRow, ListRowQuietText, ListUnderCell, ListSeparator, ListHeading } from '../../ui/list-under-cell.tsx';
import { writeThisFormulaLabel, keepTypingLabel, writingFormulaWords, keepFormulaLabel, formulaResultPreview, discardFormulaLabel, escapeKeyHint, writingFormulaForWords, formulaNotWrittenWords, notAFormulaHint, agentWritingFormulaWords, agentWroteFormulaWords, agentWroteOneFormulaWords, formulaNotWrittenReason, formulaOfferGoneWords, stopWritingFormulaLabel, formulaOptionsLabel } from '../../messages/formula-writing.ts';
import { tabKeyLabel } from '../../i18n/menu-labels.ts';
import { FUNCTION_POINT_DELAY_MS, functionRowAnchor, useCaretAnchor, FORMULA_OFFER_ROW_IDS, FORMULA_KEEP_TYPING_ROW_ID } from '../function-list.tsx';
import { proposedFixesOf } from './actions.ts';
import { useCoveredUnderCells, popupCollisionPadding, functionDescriptionOf } from '../../shell/bottom-insets.ts';
import { cellEntryBoxStyle, entryGridlineOverlap } from '../../grid/grid-drawing.tsx';
import { paintDataAttributes, entryFontStyle, fillPaintStyle, textPaintStyle } from '../../grid/cell-drawing.tsx';
import { LiveAnnouncer } from '../../ui/live-announcer.tsx';
import { Icon } from '../../kit/icon.tsx';
import { StopKeyHint } from '../../agent/agent-rows.tsx';
import { describeFunction } from '../function-help.ts';
import { entryEditorOf } from '../../dom/entry-editor.ts';
import type { FormulaFromWords, FormulaFromWordsStage, FormulaOffered, FormulaCameToNothing } from '../../state/initial-state.ts';
import type { PageEvent } from '../../state/event-reducer.ts';
import type { EntryBoxes } from '../../editor/entry-boxes.ts';
import type { EditingMode } from '../../state/transitions.ts';
import type { AnchorOnPage } from '../../chips/people-list-view.tsx';
import type { GridView } from '../../grid/grid-view.ts';
import type { StyleWithVariables } from '../../grid/cell-drawing.tsx';
import type { FormulaAndValue } from '../../messages/formula-writing.ts';
import { FORMULA_FROM_WORDS_LIST_ID, FORMULA_WRITE_ROW_ID } from './offer-list-values.ts';
/** The stages whose wand moves: while offered, and while the agent writes. */
export type OfferWandKind = 'offered' | 'asked';
/** How long a press in the list is guarded: while the agent writes, once its answer is in, or otherwise. */
export type PressGuardStand = 'whileAgentWrites' | 'withAnswer' | 'otherwise';
/** Takes an event of the formula offer to the page. */
export type DispatchOfOffer = (event: PageEvent) => void;
/** A row of the formula offer, or of the fixes offered for errors. */
export interface OfferListRow {
  words: string;
  onChosen: (() => void) | null;
  isShimmering?: boolean;
  isStopAtEnd?: boolean;
  isKeyOfStopUnheard?: boolean;
  hint?: string;
  detail?: string;
  isFormula?: true;
  isDetailHidden?: boolean;
  saidToo?: string;
}
/** Where the pointer last was, and whether it had not moved since the move before. */
export interface PointerPoint {
  x: number;
  y: number;
  isWhereItWas: boolean;
}
/** A piece of a formula, and where in the formula it starts. */
export interface FormulaChunk {
  text: string;
  start: number;
}
/** The fix row the pointer rests on, in the stage it was pointed at in. */
export interface FixRowPointed {
  atRow: number;
  in: FormulaFromWordsStage | null;
}
/** What was last read out of the formula offer. */
interface OfferSaid {
  words: string | null;
  ofKind: FormulaFromWordsStage['kind'] | null;
  /** What was typed when the offer was last read out. */
  ofTyped: string | null;
  /** How many times the same words were read out again for new typing. */
  timesAnew: number;
}
interface WandState {
  now: OfferWandKind;
  tookPlaceOfPencil: boolean;
}
export function highlightedOfferRowId(offer: FormulaFromWordsStage | null): string | null {
  if (offer?.kind === 'offered' && offer.isDrawn) return FORMULA_OFFER_ROW_IDS[offer.highlighted];
  if (offer?.kind !== 'proposed') return null;
  if (offer.isDiscardHighlighted) return FORMULA_KEEP_TYPING_ROW_ID;
  return fixRowId(
    Math.max(
      0,
      (offer.fixes ?? []).findIndex(({ formula }) => formula === offer.formula),
    ),
  );
}
export function nextWandState(kind: OfferWandKind, before: WandState | null): WandState {
  if (before?.now === kind) return before;
  return kind === 'asked'
    ? {
        now: kind,
        tookPlaceOfPencil: before !== null,
      }
    : {
        now: kind,
        tookPlaceOfPencil: false,
      };
}
interface OfferWandProps {
  kind: OfferWandKind;
}
export function OfferWand({ kind }: OfferWandProps) {
  usePreloadWorkingMark(true);
  let [wand, setWand] = React.useState<WandState>(() => nextWandState(kind, null));
  let next = nextWandState(kind, wand);
  if (next !== wand) setWand(next);
  return <OfferWandMarks {...next} />;
}
interface WordsInTurnProps {
  words: string;
  isShimmering: boolean;
  takeAPlace: boolean;
  doWordsWrap?: boolean;
}
export function WordsInTurn({ words, isShimmering, takeAPlace, doWordsWrap = false }: WordsInTurnProps) {
  let [turn, setTurn] = React.useState<{ now: string; before: string | null }>({
    now: words,
    before: null,
  });
  if (turn.now !== words)
    setTurn({
      now: words,
      before: takeAPlace ? turn.now : null,
    });
  let wordsBefore = turn.now === words ? turn.before : null;
  let wordsRef = React.useRef<HTMLSpanElement>(null);
  let leftBeforeRef = React.useRef<number | null>(null);
  React.useLayoutEffect(() => {
    leftBeforeRef.current = wordsRef.current?.offsetLeft ?? null;
  });
  return <span ref={wordsRef} className={doWordsWrap ? 'relative wrap-anywhere whitespace-normal' : 'relative shrink-0 grow whitespace-nowrap'}>{wordsBefore !== null &&
        (<span key={wordsBefore} ref={(element) => {
              if (element !== null && prefersReducedMotion())
                setTurn({
                  now: words,
                  before: null,
                });
              let shift = (leftBeforeRef.current ?? 0) - (wordsRef.current?.offsetLeft ?? leftBeforeRef.current ?? 0);
              if (element !== null && shift !== 0) element.style.translate = `${String(shift)}px`;
            }} aria-hidden className="sheet-words-that-go" onAnimationEnd={() =>
              setTurn({
                now: words,
                before: null,
              })}>{wordsBefore}</span>)}<span key={words} className={wordsBefore === null ? undefined : 'sheet-words-in-turn'}>{isShimmering
            ? <WordsWhileAgentWorks>{words}</WordsWhileAgentWorks>
            : words}</span></span>;
}
export function formulaArgumentChunks(formula: string): FormulaChunk[] {
  let chunks: FormulaChunk[] = [];
  let chunkStart = 0;
  let isInQuotes = false;
  for (let at = 0; at < formula.length; at += 1) {
    let char = formula[at];
    if (char === '"') isInQuotes = !isInQuotes;
    else if (!isInQuotes && (char === '(' || char === ',' || char === ';')) {
      chunks.push({
        text: formula.slice(chunkStart, at + 1),
        start: chunkStart,
      });
      chunkStart = at + 1;
    }
  }
  if (chunkStart < formula.length)
    chunks.push({
      text: formula.slice(chunkStart),
      start: chunkStart,
    });
  return chunks;
}
export function formulaTermChunks(formula: string): FormulaChunk[] {
  let chunks: FormulaChunk[] = [];
  let chunkStart = 0;
  let depth = 0;
  let isInQuotes = false;
  for (let at = 0; at < formula.length; at += 1) {
    let char = formula[at];
    if (char === '"') isInQuotes = !isInQuotes;
    else if (isInQuotes) continue;
    else if (char === '(') depth += 1;
    else if (char === ')') depth -= 1;
    else if (char === '+' && depth === 0 && at > chunkStart) {
      chunks.push({
        text: formula.slice(chunkStart, at),
        start: chunkStart,
      });
      chunkStart = at;
    }
  }
  chunks.push({
    text: formula.slice(chunkStart),
    start: chunkStart,
  });
  return chunks;
}
interface FormulaAndResultProps {
  formula: string;
  result: string | null;
  isResultHidden?: boolean;
}
export function FormulaAndResult({ formula, result, isResultHidden = false }: FormulaAndResultProps) {
  return <span className="flex min-w-0 flex-1 flex-wrap items-center gap-x-2"><span className="min-w-0">{formulaTermChunks(formula).map(
          (term) =>
            (<span key={term.start} className="inline-block max-w-full">{formulaArgumentChunks(term.text).map(
                  ({ text: chunkText, start }) =>
                    <span key={start} className="inline-block max-w-full [overflow-wrap:anywhere] whitespace-pre-wrap">{chunkText}</span>,
                )}</span>),
        )}</span><span className={isResultHidden
          ? 'sheet-quiet-text-in-row invisible ms-auto min-w-0 truncate text-secondary tabular-nums'
          : 'sheet-quiet-text-in-row ms-auto min-w-0 truncate text-secondary tabular-nums'}>{result}</span></span>;
}
export function offerRowsOf(stage: Exclude<FormulaFromWordsStage, FormulaCameToNothing>, dispatch: DispatchOfOffer): OfferListRow[] {
  switch (stage.kind) {
    case 'offered':
      return [
        {
          words: writeThisFormulaLabel(),
          onChosen: () =>
            dispatch({
              kind: 'formulaOfferRowChosen',
              row: 'write',
            }),
        },
        {
          words: keepTypingLabel(),
          hint: tabKeyLabel(),
          onChosen: () =>
            dispatch({
              kind: 'formulaOfferRowChosen',
              row: 'keepTyping',
            }),
        },
      ];
    case 'asked':
      return [
        {
          words: writingFormulaWords(),
          isShimmering: true,
          isStopAtEnd: true,
          onChosen: () =>
            dispatch({
              kind: 'formulaAskStopped',
            }),
        },
        {
          words: keepTypingLabel(),
          onChosen: null,
        },
      ];
    case 'proposed':
      return [
        fixRowsOf(stage, dispatch)[0] ?? {
          words: keepFormulaLabel(),
          detail: stage.isArriving ? undefined : (formulaResultPreview(stage.value.shown) ?? undefined),
          onChosen: () =>
            dispatch({
              kind: 'formulaOfAgentKept',
            }),
        },
        {
          words: discardFormulaLabel(),
          hint: escapeKeyHint(),
          onChosen: () =>
            dispatch({
              kind: 'wordsOfFormulaAskedBack',
            }),
        },
      ];
  }
}
interface FixDescriptionTipProps {
  stage: FormulaFromWordsStage | null;
  pointed: FixRowPointed | null;
  isRoomBeside: boolean;
  inPage: React.RefObject<HTMLElement | null>;
}
export function FixDescriptionTip({ stage, pointed, isRoomBeside, inPage }: FixDescriptionTipProps) {
  let pointedRow = pointed !== null && pointed.in === stage ? pointed.atRow : null;
  let [settledRow, setSettledRow] = React.useState<number | null>(null);
  React.useEffect(() => {
    let timer = setTimeout(() => setSettledRow(pointedRow), pointedRow === null ? 0 : FUNCTION_POINT_DELAY_MS);
    return () => clearTimeout(timer);
  }, [pointedRow]);
  let fixes = proposedFixesOf({
    stage,
  });
  let highlightedIndex = fixes.findIndex((fix, index) => fixRowId(index) === highlightedOfferRowId(stage));
  let shownIndex = pointedRow !== null && settledRow === pointedRow ? pointedRow : highlightedIndex;
  let description = setApartDescription(fixes[shownIndex]?.setApartBy);
  let coveredUnderCells = useCoveredUnderCells();
  let anchor = React.useMemo(
    () => (description === null ? null : functionRowAnchor(fixRowId(shownIndex), inPage)),
    [description, shownIndex, inPage],
  );
  if (anchor === null || description === null) return null;
  return <Tooltip anchor={anchor} open={isRoomBeside} side="right" align="start" sideOffset={8} collisionPadding={popupCollisionPadding(coveredUnderCells)} collisionAvoidance={{
      fallbackAxisSide: 'none',
    }} className="max-w-[194px]" content={<span aria-hidden>{description}</span>} />;
}
interface WaitForFormulaProps {
  stage: FormulaFromWordsStage | null;
}
export function WaitForFormula({ stage }: WaitForFormulaProps) {
  if (stage?.kind !== 'asked') return null;
  return <span aria-hidden className="sheet-wait-for-formula"><ShimmerText>{stage.isFix === true ? writingFormulaWords() : writingFormulaForWords(stage.words.slice(1).trim())}</ShimmerText></span>;
}
interface FormulaArrivingProps {
  grid: Pick<GridView, 'body' | 'editorKeepsClear' | 'editorBox' | 'editorLineCount' | 'editorFoldsAt' | 'editorScale' | 'editorFormat' | 'editorPaints'>;
  stage: FormulaFromWordsStage | null;
  text: string;
  isInFontOfFormulas: boolean;
  dispatch: DispatchOfOffer;
}
export function FormulaArriving({
  grid: { body, editorKeepsClear, editorBox, editorLineCount, editorFoldsAt, editorScale, editorFormat, editorPaints },
  stage,
  text,
  isInFontOfFormulas,
  dispatch,
}: FormulaArrivingProps) {
  let isArriving = stage?.kind === 'proposed' && stage.isArriving;
  let hasEditorBox = editorBox !== null;
  let wordsRef = React.useRef<HTMLSpanElement>(null);
  let arrive = React.useCallback(
    () =>
      dispatch({
        kind: 'formulaOfAgentArrived',
      }),
    [dispatch],
  );
  React.useEffect(() => {
    if (!isArriving) return;
    let arrivesAtOnce = !hasEditorBox || prefersReducedMotion();
    let timer = setTimeout(arrive, arrivesAtOnce ? 0 : OFFER_ARRIVAL_WAIT_MS);
    return () => clearTimeout(timer);
  }, [isArriving, hasEditorBox, arrive]);
  if (editorBox === null || (stage?.kind !== 'asked' && !isArriving)) return null;
  let tokens = formulaTokens(text);
  let { lineHeightInPixels, ...boxStyle } = cellEntryBoxStyle(editorBox, body, editorFormat, editorKeepsClear, {
    lineCount: editorLineCount,
    foldsAt: editorFoldsAt,
    scale: editorScale,
  });
  return <span ref={wordsRef} aria-hidden className="sheet-words-for-agent" data-is-arriving={isArriving || undefined} data-starts-on-line-at-left={entryGridlineOverlap(editorBox, editorScale).x > 0 || undefined} {...paintDataAttributes(editorPaints)} style={{
      ...boxStyle,
      ...entryFontStyle(editorFormat.font, isInFontOfFormulas),
      ...(lineHeightInPixels !== undefined && {
        lineHeight: `${lineHeightInPixels}px`,
      }),
      ...fillPaintStyle(editorPaints.fill),
      ...textPaintStyle(editorPaints.text),
    }}>{isArriving
      ? tokens.map(({ text: pieceText, start }, index) =>
          <span key={start} className="sheet-piece-of-formula" style={formulaArrivalStyle(start / text.length)} onAnimationEnd={index === tokens.length - 1 ? arrive : undefined}>{pieceText}</span>,
        )
      : editorPaints.fill === null && editorPaints.text === null
        ? <ShimmerText variant="secondary">{text}</ShimmerText>
        : <span data-shimmers>{text}</span>}</span>;
}
export function offerAnnouncement(stage: FormulaFromWordsStage | null, wasOfferSaid: boolean, hasKeyboard: boolean = likelyHasKeyboard()): string | null {
  switch (stage?.kind) {
    case 'offered':
      if (stage.highlighted === 'keepTyping' && !stage.hasCallFailed) return null;
      return stage.hasCallFailed ? formulaNotWrittenWords() : notAFormulaHint(hasKeyboard);
    case 'asked':
      return agentWritingFormulaWords(hasKeyboard);
    case 'proposed':
      if (stage.isArriving) return agentWritingFormulaWords(hasKeyboard);
      if (stage.fixes?.[0] !== undefined)
        return agentWroteFormulaWords(stage.fixes.length, stage.fixes[0].formula, stage.fixes[0].value.shown, hasKeyboard);
      return agentWroteOneFormulaWords(stage.formula, stage.value.shown, hasKeyboard);
    case 'cameToNothing':
      return formulaNotWrittenReason(stage.why);
    case undefined:
      return wasOfferSaid ? formulaOfferGoneWords() : null;
  }
}
export function announcedOfferKind(stage: FormulaFromWordsStage | null): FormulaFromWordsStage['kind'] | null {
  if (stage?.kind === 'offered' && !stage.isDrawn) return null;
  return stage?.kind === 'proposed' && stage.isArriving ? 'asked' : (stage?.kind ?? null);
}
export function watchToSayTypedAgain(
  { words, ofKind, ofTyped }: OfferSaid,
  kind: FormulaFromWordsStage['kind'] | null,
  typed: string | null,
  sayAgain: () => void,
  ownWindow: Window | null,
): (() => void) | undefined {
  if (kind !== 'offered' || !(ofKind === 'offered' && words !== null) || typed === null || ofTyped === typed) return;
  let timer = setTimeout(sayAgain, TYPED_SEARCH_ANNOUNCE_DELAY_MS);
  let waitAgain = () => {
    clearTimeout(timer);
    timer = setTimeout(sayAgain, TYPED_SEARCH_ANNOUNCE_DELAY_MS);
  };
  let eventNames = ['keydown', 'pointerdown', 'click'];
  for (let eventName of eventNames) ownWindow?.addEventListener(eventName, waitAgain, true);
  return () => {
    clearTimeout(timer);
    for (let eventName of eventNames) ownWindow?.removeEventListener(eventName, waitAgain, true);
  };
}
export function saidAgainForTyped(said: OfferSaid, stage: FormulaFromWordsStage | null, typed: string | null): OfferSaid {
  let words = offerAnnouncement(stage, false);
  return words === null
    ? said
    : {
        ...said,
        words,
        ofTyped: typed,
        timesAnew: said.timesAnew + 1,
      };
}
export function useIsComposing({ formulaBar }: Pick<EntryBoxes, 'formulaBar'>): boolean {
  let [isComposing, setIsComposing] = React.useState(false);
  React.useEffect(() => {
    let ownerDocument = formulaBar.current?.ownerDocument;
    let onStart = () => setIsComposing(true);
    let onEnd = () => setIsComposing(false);
    ownerDocument?.addEventListener('compositionstart', onStart, true);
    ownerDocument?.addEventListener('compositionend', onEnd, true);
    return () => {
      ownerDocument?.removeEventListener('compositionstart', onStart, true);
      ownerDocument?.removeEventListener('compositionend', onEnd, true);
    };
  }, [formulaBar]);
  return isComposing;
}
interface FormulaFromWordsHelpProps extends Omit<FormulaOfferListProps, 'formulaFromWords' | 'anchor' | 'onFixPointedAt' | 'onRoomBesideMeasured'> {
  formulaFromWords: Pick<FormulaFromWords, 'stage' | 'isWavedOff'>;
  typingIn: EditingMode['typingIn'] | null;
  typed: string | null;
  isKeyboardLeftOutside: () => boolean;
  cellAnchor: AnchorOnPage;
}
export function FormulaFromWordsHelp({ typingIn, typed, isKeyboardLeftOutside, cellAnchor, ...props }: FormulaFromWordsHelpProps) {
  let isInFormulaBar = useLastNonNull(typingIn) === 'formulaBar';
  let barAnchor = useCaretAnchor(props.boxes.formulaBar, 1);
  let { stage } = props.formulaFromWords;
  let [pointed, setPointed] = React.useState<FixRowPointed | null>(null);
  let onFixPointedAt = React.useCallback(
    (atRow: number | null) =>
      setPointed((pointedBefore) => {
        if (atRow === null) return null;
        return pointedBefore?.atRow === atRow && pointedBefore.in === stage
          ? pointedBefore
          : {
              atRow,
              in: stage,
            };
      }),
    [stage],
  );
  let [isRoomBeside, setIsRoomBeside] = React.useState(true);
  return <><FormulaOfferList {...props} anchor={isInFormulaBar ? barAnchor : cellAnchor} onFixPointedAt={onFixPointedAt} onRoomBesideMeasured={setIsRoomBeside} /><FixDescriptionTip stage={stage} pointed={pointed} isRoomBeside={isRoomBeside} inPage={props.boxes.formulaBar} /><FormulaOfferAnnouncer formulaFromWords={props.formulaFromWords} isEntryOpen={typingIn !== null} typed={typed} boxes={props.boxes} isKeyboardLeftOutside={isKeyboardLeftOutside} /></>;
}
export function isOfferSaidAtOnce(stage: FormulaFromWordsStage | null, isWavedOff: boolean): boolean {
  let kind = announcedOfferKind(stage);
  let hasRested = kind === 'offered' && stage?.kind === 'offered' && stage.hasRested === true;
  return (kind !== null && kind !== 'offered') || hasRested || isWavedOff;
}
/** Reads the offer out again when typing goes on and the same offer still stands, after a pause in the keys. */
interface FormulaOfferAnnouncerProps {
  formulaFromWords: Pick<FormulaFromWords, 'stage' | 'isWavedOff'>;
  isEntryOpen: boolean;
  typed: string | null;
  boxes: Pick<EntryBoxes, 'cell' | 'formulaBar'>;
  isKeyboardLeftOutside: () => boolean;
}
export function FormulaOfferAnnouncer({ formulaFromWords: { stage, isWavedOff }, isEntryOpen, typed, boxes, isKeyboardLeftOutside }: FormulaOfferAnnouncerProps) {
  let kind = announcedOfferKind(stage);
  let [said, setSaid] = React.useState<OfferSaid>({
    words: null,
    ofKind: null,
    ofTyped: null,
    timesAnew: 0,
  });
  let typedNow = React.useEffectEvent(() => typed);
  React.useEffect(() => {
    let sayNow = () => {
      let typedWhenSaid = typedNow();
      setSaid((saidBefore) =>
        saidBefore.ofKind === kind
          ? saidBefore
          : {
              words: isEntryOpen
                ? offerAnnouncement(kind === null ? null : stage, saidBefore.ofKind === 'offered' && saidBefore.words !== null && !isWavedOff)
                : null,
              ofKind: kind,
              ofTyped: typedWhenSaid,
              timesAnew: saidBefore.timesAnew,
            },
      );
    };
    if (isOfferSaidAtOnce(stage, isWavedOff)) return sayNow();
    let timer = setTimeout(sayNow, OFFER_ANNOUNCE_DELAY_MS);
    return () => clearTimeout(timer);
  }, [kind, stage, isWavedOff, isEntryOpen]);
  React.useEffect(() => {
    let ownerDocument = boxes.formulaBar.current?.ownerDocument ?? null;
    return watchToSayTypedAgain(
      said,
      kind,
      typed,
      () => {
        if (ownerDocument === null || isKeyboardLeftOutside()) return;
        if (ownerDocument.activeElement !== boxes.cell.current && ownerDocument.activeElement !== boxes.formulaBar.current) return;
        flushSync(() => setSaid((saidBefore) => (saidBefore === said ? saidAgainForTyped(said, stage, typed) : saidBefore)));
      },
      ownerDocument?.defaultView ?? null,
    );
  }, [said, kind, stage, typed, boxes, isKeyboardLeftOutside]);
  return <LiveAnnouncer words={said.words} timesSaid={said.timesAnew} />;
}
export const fixRowId = (index: number): string =>
  index === 0 ? FORMULA_WRITE_ROW_ID : `${FORMULA_FROM_WORDS_LIST_ID}-fix-${String(index + 1)}`;
export const formulaOfferActiveDescendant = ({ stage }: Pick<FormulaFromWords, 'stage'>) =>
  stage === null || stage.kind === 'cameToNothing'
    ? null
    : {
        id: FORMULA_FROM_WORDS_LIST_ID,
        highlightedRowId: stage.kind === 'offered' && stage.hasRested !== true ? null : highlightedOfferRowId(stage),
      };

export const wandKindOf = (kind: FormulaFromWordsStage['kind'] | null): OfferWandKind | null => (kind === 'offered' || kind === 'asked' ? kind : null);
export const EDIT_ICON = <Icon name="Edit" size="sm" className="text-secondary" />;
export const OfferWandMarks = ({ now, tookPlaceOfPencil }: WandState) =>
  <span aria-hidden className="relative flex size-3.5 shrink-0 items-center justify-center">{now === 'offered' && EDIT_ICON}{tookPlaceOfPencil &&
      <span className="sheet-words-that-go flex">{EDIT_ICON}</span>}{now === 'asked' &&
      <span className={tookPlaceOfPencil ? 'sheet-words-in-turn flex' : 'flex'}><StandaloneWorkingMark /></span>}</span>;
export const WandRoom = () => <span aria-hidden className="w-3.5 shrink-0" />;
interface OfferRowProps {
  row: OfferListRow;
  id: string;
  placeInList: number;
  rowsInList?: number;
  isHighlighted: boolean;
  isListNew: boolean;
  onPointedAt?: () => void;
  onPointerLeave?: () => void;
  children?: React.ReactNode;
}
export const OfferRow = ({
  row,
  id,
  placeInList,
  rowsInList = 2,
  isHighlighted,
  isListNew,
  onPointedAt,
  onPointerLeave,
  children,
}: OfferRowProps) =>
  <ListRow id={id} placeInList={placeInList} rowsInList={rowsInList} isHighlighted={isHighlighted} onChosen={row.onChosen} {...(onPointedAt !== undefined && {
      onPointedAt,
      tellsOfEveryMove: true,
    })} isOnlyTintedByPointer {...(onPointerLeave !== undefined && {
      onPointerLeave,
    })}>{children}{row.isFormula === true
        ? <FormulaAndResult formula={row.words} result={row.detail ?? null} isResultHidden={row.isDetailHidden === true} />
        : <WordsInTurn words={row.words} isShimmering={row.isShimmering === true} takeAPlace={!isListNew} />}{row.isFormula !== true &&
        row.detail !== undefined &&
        <span className="sheet-words-in-turn sheet-quiet-text-in-row min-w-0 truncate text-secondary tabular-nums">{row.detail}</span>}{row.saidToo !== undefined &&
        <span className="sr-only">{row.saidToo}</span>}{row.hint !== undefined &&
        <ListRowQuietText isKey>{row.hint}</ListRowQuietText>}<StopKeyHint word={stopWritingFormulaLabel()} keyInWords={escapeKeyHint()} isKeyUnheard={row.isKeyOfStopUnheard === true} isShown={row.isStopAtEnd === true} /></ListRow>;
interface RowsThatFoldProps {
  isFolded: boolean;
  doesEase: boolean;
  children: React.ReactNode;
}
export const RowsThatFold = ({ isFolded, doesEase, children }: RowsThatFoldProps) =>
  <div className="sheet-rows-that-fold" data-folded={isFolded || undefined} data-eases={doesEase || undefined} aria-hidden={isFolded || undefined} inert={isFolded}><div>{children}</div></div>;
export const offerKeptWhileAsked = (stage: FormulaFromWordsStage | null, keptOffer: FormulaOffered | null): FormulaOffered | null => {
  if (stage?.kind === 'offered') return stage;
  return stage?.kind === 'asked' ? keptOffer : null;
};
export const setApartDescription = function setApartDescription(functionName: string | undefined): string | null {
  let description = functionName === undefined ? undefined : describeFunction(functionName)?.description;
  return description === undefined ? null : functionDescriptionOf(description);
};
export const fixRowsOf = (stage: FormulaFromWordsStage | null, dispatch: DispatchOfOffer): OfferListRow[] =>
  proposedFixesOf({
    stage,
  }).map(({ formula, value, setApartBy }) => {
    let isArriving = stage?.kind === 'proposed' && stage.isArriving;
    return {
      words: formula,
      isFormula: true,
      detail: formulaResultPreview(value.shown) ?? undefined,
      isDetailHidden: isArriving,
      saidToo: setApartDescription(setApartBy) ?? undefined,
      onChosen: () =>
        dispatch({
          kind: 'formulaOfAgentKept',
          fix: formula,
        }),
    };
  });
export const OFFER_REST_DELAY_MS = 300;
interface FormulaOfferListProps {
  formulaFromWords: Pick<FormulaFromWords, 'stage'>;
  anchor: AnchorOnPage;
  boxes: EntryBoxes;
  dispatch: DispatchOfOffer;
  onFixPointedAt: (atRow: number | null) => void;
  onRoomBesideMeasured: (isRoomBeside: boolean) => void;
}
export const FormulaOfferList = React.memo(function ({
  formulaFromWords,
  anchor,
  boxes,
  dispatch,
  onFixPointedAt,
  onRoomBesideMeasured,
}: FormulaOfferListProps) {
  let { stage } = formulaFromWords;
  const shownStage: FormulaFromWordsStage | null = useLastNonNull(stage);
  let isWaitingToRest = stage?.kind === 'offered' && stage.hasRested !== true;
  React.useEffect(() => {
    let ownWindow = boxes.formulaBar.current?.ownerDocument.defaultView ?? null;
    if (!isWaitingToRest || ownWindow === null) return;
    let timer = ownWindow.setTimeout(
      () =>
        dispatch({
          kind: 'formulaOfferDrawn',
          isDrawn: true,
          hasRested: true,
        }),
      OFFER_REST_DELAY_MS,
    );
    return () => ownWindow.clearTimeout(timer);
  }, [isWaitingToRest, boxes, dispatch]);
  let [opening, setOpening] = React.useState<{ wasOpen: boolean; kind: FormulaFromWordsStage['kind'] | null }>({
    wasOpen: false,
    kind: null,
  });
  let kind = stage?.kind ?? null;
  if (opening.wasOpen !== (stage !== null) || (opening.kind !== null && opening.kind !== kind))
    setOpening({
      wasOpen: stage !== null,
      kind: opening.wasOpen ? null : kind,
    });
  let isListNew = opening.kind !== null && opening.kind === kind;
  let offerRows = shownStage === null || shownStage.kind === 'cameToNothing' ? null : offerRowsOf(shownStage, dispatch);
  let isAsked = shownStage?.kind === 'asked';
  let [keptOffer, setKeptOffer] = React.useState<FormulaOffered | null>(null);
  let offerWhileAsked = offerKeptWhileAsked(stage, keptOffer);
  if (offerWhileAsked !== keptOffer) setKeptOffer(offerWhileAsked);
  let doesFoldEase =
    (isAsked ? offerWhileAsked : shownStage?.kind === 'offered' ? shownStage : null)?.hasCallFailed !== true;
  let rowsRef = React.useRef<HTMLDivElement>(null);
  React.useLayoutEffect(() => {
    let list = rowsRef.current?.closest('[data-list-under-cell]');
    let isOverCell = kind === 'asked' && list?.getAttribute('data-side') === 'top';
    list?.toggleAttribute('data-offer-was-over-cell', isOverCell);
  }, [kind]);
  let moreFixRows = fixRowsOf(shownStage, dispatch).slice(1);
  let rowCount = isAsked ? 1 : moreFixRows.length + 2;
  let highlightedRowId = highlightedOfferRowId(shownStage);
  let hasFixes =
    proposedFixesOf({
      stage,
    }).length > 0;
  let pointingAt = (atRow: number) =>
    hasFixes
      ? {
          onPointedAt: () => onFixPointedAt(atRow),
          onPointerLeave: () => onFixPointedAt(null),
        }
      : {};
  let wandKind = wandKindOf(shownStage?.kind ?? null);
  return <ListUnderCell id={FORMULA_FROM_WORDS_LIST_ID} isOpen={stage !== null} anchor={anchor} label={formulaOptionsLabel()} className="w-[max(304px,19rem)]" canBeShut={stage?.kind === 'offered'} isNoteAlone={stage?.kind === 'cameToNothing'} onRoomBesideMeasured={hasFixes ? onRoomBesideMeasured : undefined} onShut={(event: Event) => {
      let isInBox = entryEditorOf(event.target) === boxes.cell.current || event.target === boxes.formulaBar.current;
      if (event.type !== 'keydown' && !isInBox && stage?.kind === 'offered')
        dispatch({
          kind: 'formulaOfferShut',
        });
    }}>{offerRows !== null &&
        shownStage !== null &&
        (<div ref={rowsRef} className="contents"><OfferRow row={offerRows[0]} id={FORMULA_WRITE_ROW_ID} placeInList={1} rowsInList={rowCount} isHighlighted={highlightedRowId === FORMULA_WRITE_ROW_ID} isListNew={isListNew} {...pointingAt(0)}>{wandKind !== null &&
                <OfferWand kind={wandKind} />}</OfferRow><RowsThatFold isFolded={isAsked} doesEase={doesFoldEase}>{moreFixRows.map((fixRow, index) =>
                  <OfferRow key={fixRow.words} row={fixRow} id={fixRowId(index + 1)} placeInList={index + 2} rowsInList={rowCount} isHighlighted={highlightedRowId === fixRowId(index + 1)} isListNew {...pointingAt(index + 1)} />,
                )}{moreFixRows.length > 0 && <ListSeparator />}<OfferRow key={isAsked ? 'folded' : 'shown'} row={isAsked && offerWhileAsked !== null
                        ? {
                            ...offerRowsOf(offerWhileAsked, dispatch)[1],
                            onChosen: null,
                          }
                        : offerRows[1]} id={FORMULA_KEEP_TYPING_ROW_ID} placeInList={rowCount} rowsInList={rowCount} isHighlighted={highlightedRowId === FORMULA_KEEP_TYPING_ROW_ID} isListNew={isListNew}>{wandKind !== null &&
                      <WandRoom />}</OfferRow></RowsThatFold></div>)}{shownStage?.kind === 'offered' &&
        shownStage.hasCallFailed &&
        <ListHeading>{formulaNotWrittenWords()}</ListHeading>}{shownStage?.kind === 'cameToNothing' &&
        <ListHeading>{formulaNotWrittenReason(shownStage.why)}</ListHeading>}</ListUnderCell>;
});
export const FORMULA_TOKEN_PATTERN =
  /"(?:[^"]|"")*"|\$?[A-Za-z]{1,3}\$?\d+(?::\$?[A-Za-z]{1,3}\$?\d+)?|[\p{L}_][\p{L}\p{M}\p{N}_.]*|\d[\d.]*|\s+|./gsu;
export const formulaTokens = (formula: string): FormulaChunk[] =>
  [...formula.matchAll(FORMULA_TOKEN_PATTERN)].map(
    ({ 0: tokenText, index }) => ({
      text: tokenText,
      start: index,
    }),
  );
export const formulaArrivalStyle = (part: number): StyleWithVariables => ({
  '--sheet-part-of-arrival': String(part),
});

export const OFFER_ARRIVAL_WAIT_MS = 1500;
export const OFFER_ANNOUNCE_DELAY_MS = 500;
export const withoutOfferWhenComposing = (formulaFromWords: FormulaFromWords, isComposing: boolean): FormulaFromWords =>
  isComposing && formulaFromWords.stage?.kind === 'offered'
    ? {
        ...formulaFromWords,
        stage: null,
      }
    : formulaFromWords;
export { FORMULA_FROM_WORDS_LIST_ID, FORMULA_WRITE_ROW_ID } from './offer-list-values.ts';
