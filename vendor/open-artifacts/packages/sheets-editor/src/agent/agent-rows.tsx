import { StandaloneWorkingMark, WordsWhileAgentWorks } from '../kit/agent-mark.tsx';
import { Icon } from '../kit/icon.tsx';
import { Shortcut } from '../kit/shortcut.tsx';
import { usesBaseMessageLocale } from '../i18n/messages.ts';
import { Button } from '../kit/button.tsx';
import * as React from 'react';
import { CardRowTexts, CardSectionHeading, cardRowFrameProps, cardRowButtonProps } from '../ui/card-rows.tsx';
import { useCoarsePointer } from '../app/media-queries.ts';
import { isRepeatedEnterOrSpace } from '../ui/repeated-key-guards.tsx';
import type { AskBoxRow } from '../format/conditional/ask-box.tsx';
/** A row known by its key. */
export interface KeyedRow {
  key: string;
}
interface SampleRowProps {
  row: Pick<AskBoxRow, 'sample' | 'title' | 'second'>;
}
export interface StopKeyHintProps {
  word: string;
  isSmall?: boolean;
  /** The key that stops, in words, for those who hear the page. */
  keyInWords?: string;
  /** Whether the key that stops is neither shown nor said. */
  isKeyUnheard?: boolean;
  isShown: boolean;
  /** Whether the hint goes at once when it is no longer shown, rather than fading. */
  goesAtOnce?: boolean;
}
/** Whether the stop hint was shown last time, and whether it is fading away. */
interface StopHintShown {
  wasShown: boolean;
  isGoing: boolean;
}
interface AgentRowContentProps {
  icon: React.ReactNode;
  isAmongSamples?: boolean;
  end?: React.ReactNode;
  children: React.ReactNode;
}
interface SuggestedHeadingProps {
  id: string;
  words: { suggested: string; suggestedSaid: string };
  isSaidInFull: boolean;
}
/** The words of a row while the agent writes: what it writes, and the word that stops it. */
export interface AgentWritingWords {
  writes: string;
  stop: string;
}
interface AgentRowsBarProps {
  words: AgentWritingWords;
  isAmongRowsOfList?: boolean;
  onStopped: () => void;
}
interface KeepOrDiscardBarProps {
  words: { keep: string; discard: string };
  onKept: () => void;
  onDiscarded: () => void;
}
/** How the field to ask the agent in stands: at rest, with a draft of the agent's to keep, or while the agent writes. */
export type AskFieldStands = 'atRest' | 'withDraft' | 'whileAgentWrites';
/** The field to ask the agent in, as a key pressed in it finds it. */
export interface AskFieldNow {
  typed: string;
  stands: AskFieldStands;
  isRowHighlighted?: boolean;
}
/** A key pressed in the field to ask the agent in. */
export type KeyInAskField = Pick<React.KeyboardEvent, 'ctrlKey' | 'metaKey' | 'key' | 'repeat'>;
/** What a key does in the field to ask the agent in; null when the field leaves it to others. */
export type AskFieldKeyAction = 'isOfField' | 'nothing' | 'keep' | 'ask' | 'empty' | null;
export function SampleRow({ row }: SampleRowProps) {
  let { sample, title, second } = row;
  return <>{sample}<CardRowTexts title={title} {...(second !== undefined && {
          second,
        })} /></>;
}
export function stopKeyHintOf({
  word,
  isSmall = false,
  keyInWords,
  isKeyUnheard = false,
  isShown,
  goesAtOnce = false,
}: StopKeyHintProps) {
  let [shownState, setShownState] = React.useState<StopHintShown>({
    wasShown: isShown,
    isGoing: false,
  });
  let isGoing = !goesAtOnce && (shownState.wasShown === isShown ? shownState.isGoing : !isShown);
  if (shownState.wasShown !== isShown || shownState.isGoing !== isGoing)
    setShownState({
      wasShown: isShown,
      isGoing,
    });
  if (!isShown && !isGoing) return null;
  let hint = <span data-size={isSmall ? 'xs' : undefined} className="-my-1 flex flex-none items-center font-control text-body font-normal whitespace-nowrap text-primary [--ui-shortcut-cap-ink:var(--ui-text-secondary)]">{word}{keyInWords !== undefined &&
        !isKeyUnheard &&
        <span className="sr-only pointer-coarse:hidden">{' '}{keyInWords}</span>}{!isKeyUnheard &&
        <Shortcut aria-hidden keys="esc" className="ms-1 pointer-coarse:hidden" />}</span>;
  if (isShown)
    return <span key="shown" className="sheet-stop-that-comes -my-2 -me-2.5 flex flex-none self-center py-2 pe-2.5">{hint}</span>;
  return <span key="going" aria-hidden className="relative flex-none"><span ref={(element) => {
          let view = element?.ownerDocument.defaultView;
          if (element !== null && view?.getComputedStyle(element).animationName === 'none')
            setShownState({
              wasShown: false,
              isGoing: false,
            });
        }} className="sheet-stop-that-goes flex" onAnimationEnd={() =>
          setShownState({
            wasShown: false,
            isGoing: false,
          })}>{hint}</span></span>;
}
export function AgentRowContent(props: AgentRowContentProps) {
  let { icon, isAmongSamples = false, end, children } = props;
  return <><span className={`flex flex-none items-center justify-center ${isAmongSamples ? 'me-2 w-8' : 'size-icon'}`}>{icon}</span><span className={`min-w-0 flex-1 ${usesBaseMessageLocale() ? 'truncate' : 'line-clamp-2'}`}>{children}</span>{end}</>;
}
export function SuggestedHeading(props: SuggestedHeadingProps) {
  let { id, words, isSaidInFull } = props;
  return <CardSectionHeading id={id} className="sheet-comes-in-pane">{isSaidInFull
      ? <DrawnAndSaid drawn={words.suggested} said={words.suggestedSaid} />
      : <span>{words.suggested}</span>}</CardSectionHeading>;
}
export function KeepOrDiscardBar({ words, onKept, onDiscarded }: KeepOrDiscardBarProps) {
  return <div className="sheet-comes-in-pane flex items-center justify-end gap-xs"><Button variant="ghost" shortcut="esc" onClick={onDiscarded}>{words.discard}</Button><Button variant="primary" shortcut="enter" onClick={onKept}>{words.keep}</Button></div>;
}
export function askFieldKeyAction(event: KeyInAskField, field: AskFieldNow): AskFieldKeyAction {
  let { typed, stands, isRowHighlighted = false } = field;
  if ((event.ctrlKey || event.metaKey) && ['z', 'y'].includes(event.key.toLowerCase()))
    return stands === 'atRest' && typed !== '' ? 'isOfField' : null;
  if (event.key === 'Enter') {
    if (isRepeatedEnterOrSpace(event) || stands === 'whileAgentWrites') return 'nothing';
    if (stands === 'withDraft') return 'keep';
    if (isRowHighlighted) return null;
    return typed.trim() === '' ? 'nothing' : 'ask';
  }
  if (event.key !== 'Escape' || stands !== 'atRest' || typed === '') return null;
  return event.repeat ? 'nothing' : 'empty';
}
export function useFocusAskField(fieldRef: React.RefObject<HTMLElement | null>): () => void {
  let isCoarsePointer = useCoarsePointer();
  return () => {
    if (!isCoarsePointer)
      fieldRef.current?.focus({
        preventScroll: true,
      });
  };
}
export function useLastByKey<Value>(value: Value | null, keyOf: (value: Value) => string): Value | null {
  let [lastNonNull, setLastNonNull] = React.useState<Value | null>(value);
  if (value !== null && (lastNonNull === null || keyOf(value) !== keyOf(lastNonNull))) setLastNonNull(value);
  return value ?? lastNonNull;
}

export function AgentRowsBar(props: AgentRowsBarProps) {
  let { words, isAmongRowsOfList = !1, onStopped } = props,
    isCoarsePointer = useCoarsePointer(),
    writingText = <WordsWhileAgentWorks>{words.writes}</WordsWhileAgentWorks>,
    stopButton = <Button variant="ghost" {...(!isCoarsePointer &&
      !isAmongRowsOfList && {
        size: 'xs',
      })} shortcut="esc" onClick={onStopped}>{words.stop}</Button>;
  if (isAmongRowsOfList)
    return <div className="flex min-h-control w-full items-center gap-2 px-2.5 py-1 text-body text-primary"><span className="flex h-5 w-5 flex-none items-center justify-center"><StandaloneWorkingMark /></span><span className="min-w-0 flex-1 truncate">{writingText}</span><span className="-my-1 -me-1.25 flex flex-none">{stopButton}</span></div>;
  return <div className={cardRowFrameProps.className}><div className={agentRowClassProps.className}><AgentRowContent icon={<StandaloneWorkingMark />} end={stopButton}>{writingText}</AgentRowContent></div></div>;
}
export const StopKeyHint = (props: StopKeyHintProps) => stopKeyHintOf(props);
export const DrawnAndSaid = ({ drawn, said }: { drawn: React.ReactNode; said: string }) =>
  <span className="relative"><span aria-hidden>{drawn}</span><span className="absolute inset-0 overflow-hidden whitespace-nowrap opacity-0 select-none">{said}</span></span>;
export const rowKeysStamp = (rows: readonly KeyedRow[]): string => rows.map(({ key }) => key).join();
export const agentRowButtonProps = cardRowButtonProps;
export const agentRowClassProps = {
  className:
    'flex min-h-control min-w-0 flex-1 cursor-default items-center gap-xs rounded px-2 text-start font-control text-body font-normal text-primary outline-none focus-visible:shadow-focus focus-visible:outline-hidden pointer-coarse:min-h-12',
};
export const WriteWithAgentRow = ({ words }: { words: { write: string } }) =>
  <AgentRowContent icon={<Icon name="Edit" size="md" />}>{words.write}</AgentRowContent>;
export const agentRowHighlightProps = {
  className:
    'sheet-row-pressed-by-enter bg-fill-ghost-selected forced-colors:outline-2 forced-colors:-outline-offset-2 forced-colors:outline-[color:Highlight] forced-colors:outline-solid',
};
export const AskForMoreRow = ({ words }: { words: { askForMore: string } }) =>
  <AgentRowContent icon={<Icon name="Lightbulb" size="md" />} isAmongSamples>{words.askForMore}</AgentRowContent>;
export const LineWhileAgentLooks = ({ isOnBox = false }: { isOnBox?: boolean }) =>
  <span aria-hidden className="sheet-line-while-agent-looks" data-is-on-box={isOnBox || undefined} />;
export const pxAtLeastRem = (px: number): string => `max(${px}px, ${px / 16}rem)`;
export { rootFontScaleOf, rootFontScale } from './agent-rows-values.ts';
