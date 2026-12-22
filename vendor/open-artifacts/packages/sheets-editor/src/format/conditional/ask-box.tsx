import { Collapsible } from '../../kit/collapsible.tsx';
import { FieldDescription, FieldError, FieldRoot } from '../../kit/field.tsx';
import { TextInput } from '../../kit/text-input.tsx';
import { Icon } from '../../kit/icon.tsx';
import type { AskFieldStands } from '../../agent/agent-rows.tsx';
import type { IconName } from '../../kit/icon.tsx';
import type { Effect } from '@openartifactsai/sheets-core';
import type { MessagePart } from '../../i18n/messages.ts';
import { usePreloadWorkingMark } from '../../kit/agent-mark.tsx';
import type { ConditionalFormatsOfPane } from '../../view/page-view.ts';
import type { PANE_START_ATTRIBUTE } from '../../ui/side-pane/side-pane.tsx';
import * as React from 'react';
import { askTooLong } from '@openartifactsai/editor-kit';
import { MAX_ASK_WORDS_LENGTH, tooLongNoteOf } from '../../agent/ask-words.ts';
import { cardRowFrameProps, CARD_ROW_HOVER_CLASSES } from '../../ui/card-rows.tsx';
import { agentRowHighlightProps, agentRowButtonProps, SampleRow, agentRowClassProps, AskForMoreRow, useFocusAskField, askFieldKeyAction, useLastByKey, rowKeysStamp, SuggestedHeading, LineWhileAgentLooks, WriteWithAgentRow, AgentRowContent, AgentRowsBar } from '../../agent/agent-rows.tsx';
import { useCoarsePointer } from '../../app/media-queries.ts';
import { isAddressComposing } from '../../ui/address-field.tsx';
import { ContentsBox } from '../../ui/contents-box.tsx';
import { LiveAnnouncer } from '../../ui/live-announcer.tsx';
import { withAskInChatPrompt } from '../custom-format-row.tsx';
/** A row of the ask box: a sample of what it makes, and what it says. */
export interface AskBoxRow {
  key: string;
  sample: React.ReactNode;
  title: MessagePart[];
  /** Absent on the row that stands for several rules. */
  second?: string;
}
/** What the agent wrote and has yet to be kept: the row Enter keeps, and the rows shown under it. */
export interface AgentDraft {
  toTake: AskBoxRow;
  shown: AskBoxRow[];
}
/** The words of the ask box. */
export interface AskBoxWords {
  placeholder: string;
  write: string;
  writes: string;
  stop: string;
  hasFailed: string;
  suggested: string;
  suggestedSaid: string;
  askForMore: string;
  moreHasFailed: string;
  draftSaid: string;
}
/** Why the ask cannot be met here, and the words of the row that goes to the chat. */
export interface ChatInsteadWords {
  whyNotHere: string;
  goThere: string;
}
export interface ChatInstead extends ChatInsteadWords {
  onAsked: (words: string) => void;
}
/** How far the agent is with more suggestions. */
export type MoreOfAgent = 'isLookedFor' | 'hasFailed' | 'canBeAsked';
/** A kind of rule the box offers to set up by hand. */
export interface KindToSetUp {
  key: Effect['kind'];
  icon: IconName;
  label: string;
}
/** The handlers that swallow a press that comes too soon after the pane changed. */
export interface PressGuardHandlers {
  onPointerDownCapture: (event: React.PointerEvent<HTMLDivElement>) => void;
  onPointerUpCapture: (event: React.PointerEvent<HTMLDivElement>) => void;
  onPointerCancelCapture: () => void;
  onKeyDownCapture: () => void;
  onMouseDownCapture: (event: React.MouseEvent<HTMLDivElement>) => void;
  onClickCapture: (event: React.MouseEvent<HTMLDivElement>) => void;
}
/** The words Escape emptied the field of, so undo can bring them back. */
interface EmptiedWords {
  words: string;
  changesAskedFor: number;
}
interface ShownSuggestions {
  rows: AskBoxRow[];
  /** What more the agent offers; never `'isLookedFor'`, which is kept as null. */
  more: MoreOfAgent | null;
}
interface AgentDraftRowProps {
  answer: AgentDraft;
  name: string;
  isTakenByEnter: boolean;
  onPressed: () => void;
}
interface SuggestionRowProps {
  row: AskBoxRow;
  onPointedAt: (key: string | null) => void;
  onTaken: (key: string) => void;
}
interface AskForMoreButtonProps {
  words: AskBoxWords;
  onAsked: () => void;
}
interface RuleAskBoxProps {
  words: AskBoxWords;
  typed: string;
  onTyped: (typed: string) => void;
  changesAskedFor: number;
  fieldRef: React.RefObject<HTMLInputElement | null>;
  /** Spread on the first stop of the box, so the pane can find where it starts. */
  markOfStart: Record<typeof PANE_START_ATTRIBUTE, true>;
  agent: ConditionalFormatsOfPane['agent'];
  draft: AgentDraft | null;
  own: AskBoxRow[];
  ofAgent: AskBoxRow[];
  moreOfAgent: MoreOfAgent | null;
  kindsToSetUp: KindToSetUp[];
  ofAgentRef: React.RefObject<HTMLUListElement | null>;
  chatInstead: ChatInstead | null;
  onAsked: (words: string) => void;
  onStopped: () => void;
  onKept: () => void;
  onDiscarded: () => void;
  onKindSetUp: (kind: Effect['kind']) => void;
  onPointedAt: (key: string | null) => void;
  onTaken: (key: string) => void;
  onAskedForMore: () => void;
  deafToPointer?: PressGuardHandlers;
}
export function AgentDraftRow(props: AgentDraftRowProps) {
  let { answer, name: listName, isTakenByEnter, onPressed } = props;
  return <div className="sheet-comes-in-pane flex min-w-0 flex-col pb-2"><div className={`${cardRowFrameProps.className} ${CARD_ROW_HOVER_CLASSES} ${isTakenByEnter ? agentRowHighlightProps.className : ''}`}><button type="button" data-stop-of-walk className={agentRowButtonProps.className} onKeyDown={(event) => {
            if (event.repeat && event.key === 'Enter') event.preventDefault();
          }} onClick={onPressed}><SampleRow row={answer.toTake} /></button></div>{answer.shown.length > 0 &&
        (<ul aria-label={listName} className="flex flex-col">{answer.shown.map(
            (row) =>
              <li key={row.key} className={cardRowFrameProps.className}><div className={agentRowButtonProps.className}><SampleRow row={row} /></div></li>,
          )}</ul>)}</div>;
}
export function SuggestionRow(props: SuggestionRowProps) {
  let { row, onPointedAt, onTaken } = props;
  let { key } = row;
  return <li className={`${cardRowFrameProps.className} ${CARD_ROW_HOVER_CLASSES}`}><button type="button" data-stop-of-walk className={agentRowButtonProps.className} onKeyDown={(event) => {
        if (event.repeat && (event.key === 'Enter' || event.key === ' ')) event.preventDefault();
      }} onPointerMove={() => onPointedAt(key)} onPointerLeave={() => onPointedAt(null)} onFocus={() => onPointedAt(key)} onBlur={() => onPointedAt(null)} onClick={() => onTaken(key)}><SampleRow row={row} /></button></li>;
}
export function AskForMoreButton(props: AskForMoreButtonProps) {
  let { words, onAsked } = props;
  return <div className={`${cardRowFrameProps.className} ${CARD_ROW_HOVER_CLASSES}`}><button type="button" data-stop-of-walk className={agentRowClassProps.className} onClick={onAsked}><AskForMoreRow words={words} /></button></div>;
}
export function RuleAskBox(props: RuleAskBoxProps) {
  usePreloadWorkingMark(props.agent !== null);
  let {
    words,
    typed,
    onTyped,
    changesAskedFor,
    fieldRef,
    markOfStart,
    agent,
    draft,
  } = props;
  const { own, ofAgent, kindsToSetUp, ofAgentRef, chatInstead } = props;
  let { onAsked, onStopped, onKept, onDiscarded, onKindSetUp } = props;
  let { onTaken, onAskedForMore } = props;
  let pointedRef = React.useRef<string | null>(null);
  let pointAt = (key: string | null) => {
    if (key !== null || pointedRef.current !== null) props.onPointedAt(key);
    pointedRef.current = key;
  };
  let isCoarse = useCoarsePointer();
  let [isFieldFocused, setFieldFocused] = React.useState(false);
  let [wordsAsked, setWordsAsked] = React.useState<string | null>(null);
  let headingId = React.useId();
  let boxRef = React.useRef<HTMLDivElement>(null);
  let keepFieldFocus = useFocusAskField(fieldRef);
  let trimmed = typed.trim();
  let canAsk = agent !== 'writes' && draft === null;
  let isFailedForTyped = agent === 'hasFailed' && typed === wordsAsked;
  // Words over the Ask limit are not sent: the field keeps them, and says so until they are changed.
  let [refusedTyped, setRefusedTyped] = React.useState<string | null>(null);
  let tooLongNote = tooLongNoteOf(typed, refusedTyped);
  const isForChat = isFailedForTyped && chatInstead !== null;
  let ask = () => {
    if (trimmed === '' || !canAsk) return;
    keepFieldFocus();
    if (askTooLong(typed)) return setRefusedTyped(typed);
    if (isForChat) return chatInstead.onAsked(trimmed);
    setWordsAsked(typed);
    return onAsked(trimmed);
  };
  let walkByArrows = (event: React.KeyboardEvent<HTMLDivElement>) => {
    let stops = [...(boxRef.current?.querySelectorAll<HTMLElement>('[data-stop-of-walk]') ?? [])];
    let stopIndex = stops.findIndex((stop) => stop === event.target);
    if (stopIndex < 0 || event.altKey || event.ctrlKey || event.metaKey) return;
    if (event.key.length === 1 && event.key !== ' ' && event.target !== fieldRef.current)
      fieldRef.current?.focus({
        preventScroll: true,
      });
    if ((event.key !== 'ArrowDown' && event.key !== 'ArrowUp') || event.shiftKey) return;
    let nextStop = stops[stopIndex + (event.key === 'ArrowDown' ? 1 : -1)];
    event.stopPropagation();
    if (nextStop === undefined) return;
    event.preventDefault();
    nextStop.focus({
      focusVisible: true,
    });
  };
  let emptiedRef = React.useRef<EmptiedWords | null>(null);
  let onFieldKeyDown = (event: React.KeyboardEvent<HTMLInputElement>) => {
    if (isAddressComposing(event.nativeEvent)) return event.stopPropagation();
    let isUndoKey = (event.ctrlKey || event.metaKey) && !event.shiftKey && event.key.toLowerCase() === 'z';
    let undone = typed === '' ? undoneWordsFor(emptiedRef.current, changesAskedFor) : null;
    if (isUndoKey && undone !== null) {
      event.preventDefault();
      event.stopPropagation();
      pointAt(null);
      onTyped(undone);
      emptiedRef.current = null;
      return;
    }
    let stands: AskFieldStands = draft !== null ? 'withDraft' : canAsk ? 'atRest' : 'whileAgentWrites';
    let isUndoOrRedoKey = (event.ctrlKey || event.metaKey) && ['z', 'y'].includes(event.key.toLowerCase());
    let keyAct = askFieldKeyAction(event, {
      typed,
      stands: isUndoOrRedoKey && stands === 'withDraft' ? 'atRest' : stands,
    });
    if (keyAct === null) return;
    event.stopPropagation();
    if (keyAct === 'isOfField') return;
    event.preventDefault();
    if (keyAct === 'ask') ask();
    if (keyAct === 'keep') onKept();
    if (keyAct === 'empty') {
      emptiedRef.current = {
        words: typed,
        changesAskedFor,
      };
      onTyped('');
    }
    return;
  };
  let isAtRest = canAsk && trimmed === '';
  let isMoreLookedFor = props.moreOfAgent === 'isLookedFor';
  let more = isMoreLookedFor ? null : props.moreOfAgent;
  let hasSuggestions = ofAgent.length > 0 || more !== null;
  let shownSuggestions: ShownSuggestions = useLastByKey(
    hasSuggestions
      ? {
          rows: ofAgent,
          more,
        }
      : null,
    ({ rows, more: moreKind }: ShownSuggestions) => `${moreKind} ${rowKeysStamp(rows)}`,
  ) ?? {
    rows: [],
    more: null,
  };
  let shownRows: AskBoxRow[] = useLastByKey(ofAgent.length > 0 ? ofAgent : null, rowKeysStamp) ?? [];
  let suggestionsRef = React.useRef<HTMLDivElement>(null);
  let moreSuggestionsRef = React.useRef<HTMLDivElement>(null);
  let focusField = React.useCallback(() => {
    ((isCoarse ? null : fieldRef.current) ?? boxRef.current?.querySelector<HTMLButtonElement>('button[data-stop-of-walk]'))?.focus({
      preventScroll: true,
    });
  }, [isCoarse, fieldRef]);
  React.useLayoutEffect(() => {
    let hasFocusInSuggestions = [suggestionsRef.current, moreSuggestionsRef.current].some(
      (list) => list?.contains(list.ownerDocument.activeElement) === true,
    );
    if (!hasSuggestions && hasFocusInSuggestions) focusField();
  }, [hasSuggestions, focusField]);
  let rowOfSuggestion = (row: AskBoxRow) =>
    <SuggestionRow key={row.key} row={row} onPointedAt={pointAt} onTaken={onTaken} />;
  let moreState = own.length === 0 ? shownSuggestions.more : more;
  let moreFailedNote =
    moreState === 'hasFailed' &&
    (<p aria-hidden className="pt-1 ps-lg pe-md text-footnote text-secondary">{words.moreHasFailed}</p>);
  let askForMore =
    moreState !== null &&
    (<AskForMoreButton words={words} onAsked={() => {
        focusField();
        onAskedForMore();
      }} />);
  let suggestedHeading = (isSaidInFull: boolean) =>
    <SuggestedHeading id={headingId} words={words} isSaidInFull={isSaidInFull} />;
  return <ContentsBox ref={boxRef} onKeyDown={walkByArrows}><section className="flex min-w-0 shrink-0 flex-col pt-md">{agent !== null &&
            (<FieldRoot invalid={tooLongNote !== null || (isFailedForTyped && !isForChat)} className={`${cardRowFrameProps.className} flex-col items-stretch px-2`}><div className="relative"><TextInput ref={fieldRef} data-stop-of-walk fullWidth dir="auto" aria-label={words.placeholder} autoComplete="off" spellCheck={false} enterKeyHint="go" placeholder={words.placeholder} readOnly={agent === 'writes'} maxLength={MAX_ASK_WORDS_LENGTH} value={typed} {...(!isCoarse && markOfStart)} onFocus={() => setFieldFocused(true)} onBlur={() => {
                        emptiedRef.current = null;
                        setFieldFocused(false);
                      }} onChange={(event) => {
                        emptiedRef.current = null;
                        pointAt(null);
                        if (draft !== null) onDiscarded();
                        onTyped(event.target.value);
                      }} onKeyDown={onFieldKeyDown} />{isMoreLookedFor &&
                      <LineWhileAgentLooks isOnBox />}</div>{tooLongNote !== null &&
                  <FieldError match className="leading-4">{tooLongNote}</FieldError>}{tooLongNote === null &&
                  isFailedForTyped &&
                  !isForChat &&
                  <FieldError match className="leading-4">{words.hasFailed}</FieldError>}{isForChat &&
                  <FieldDescription className="leading-4">{chatInstead.whyNotHere}</FieldDescription>}</FieldRoot>)}<div className="flex min-w-0 flex-col pt-2">{agent === 'writes' &&
                (<AgentRowsBar words={words} onStopped={() => {
                    keepFieldFocus();
                    onStopped();
                  }} />)}{canAsk &&
                agent !== null &&
                trimmed !== '' &&
                (<div className={`${cardRowFrameProps.className} ${CARD_ROW_HOVER_CLASSES} ${isFieldFocused ? agentRowHighlightProps.className : ''}`}><button type="button" data-stop-of-walk className={agentRowClassProps.className} onClick={ask}>{isForChat
                      ? <AgentRowContent icon={<Icon name="Chats" size="md" />}>{chatInstead.goThere}</AgentRowContent>
                      : <WriteWithAgentRow words={words} />}</button></div>)}{draft !== null &&
                <AgentDraftRow answer={draft} name={words.draftSaid} isTakenByEnter={isFieldFocused} onPressed={onKept} />}{agent !== 'writes' &&
                kindsToSetUp.map(
                  ({ key, icon, label }, index) =>
                    (<div key={key} className={`${cardRowFrameProps.className} ${CARD_ROW_HOVER_CLASSES}`}><button type="button" data-stop-of-walk className={agentRowClassProps.className} {...(index === 0 && (agent === null || isCoarse) && markOfStart)} onKeyDown={(event) => {
                            if (event.repeat && event.key === 'Enter') event.preventDefault();
                          }} onClick={() => onKindSetUp(key)}><AgentRowContent icon={<Icon name={icon} size="md" />}>{label}</AgentRowContent></button></div>),
                )}</div></section>{isAtRest &&
        own.length === 0 &&
        <Collapsible.Root open={hasSuggestions}><Collapsible.Panel ref={suggestionsRef} inert={!hasSuggestions}><section className="flex min-w-0 shrink-0 flex-col pb-2">{moreFailedNote}{askForMore}{shownSuggestions.rows.length > 0 && suggestedHeading(true)}<Collapsible.Root open={ofAgent.length > 0}><Collapsible.Panel inert={ofAgent.length === 0}><ul ref={ofAgentRef} aria-labelledby={headingId} className="flex flex-col">{shownRows.map((row) => rowOfSuggestion(row))}</ul></Collapsible.Panel></Collapsible.Root></section></Collapsible.Panel></Collapsible.Root>}{isAtRest &&
        own.length > 0 &&
        <section className="flex min-w-0 shrink-0 flex-col pb-2">{suggestedHeading(false)}<Collapsible.Root open={ofAgent.length > 0}><Collapsible.Panel ref={suggestionsRef} inert={ofAgent.length === 0}><ul ref={ofAgentRef} aria-label={words.suggestedSaid} className="flex flex-col">{shownRows.slice(0, 1).map((row) => rowOfSuggestion(row))}</ul></Collapsible.Panel></Collapsible.Root><ul aria-labelledby={headingId} className="flex flex-col">{own.map((row) => rowOfSuggestion(row))}</ul><Collapsible.Root open={ofAgent.length > 1}><Collapsible.Panel ref={moreSuggestionsRef} inert={ofAgent.length < 2}><ul aria-label={words.suggestedSaid} className="flex flex-col">{shownRows.slice(1).map((row) => rowOfSuggestion(row))}</ul></Collapsible.Panel></Collapsible.Root>{moreFailedNote}{askForMore}</section>}<LiveAnnouncer words={isForChat && withAskInChatPrompt(chatInstead.whyNotHere)} /></ContentsBox>;
}
export const undoneWordsFor = (emptied: EmptiedWords | null, changesAskedFor: number): string | null =>
  emptied?.changesAskedFor === changesAskedFor ? emptied.words : null;
