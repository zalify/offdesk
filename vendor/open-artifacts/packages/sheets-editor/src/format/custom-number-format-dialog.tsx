import { Dialog } from '../kit/dialog.tsx';
import { Layers } from '../ui/repeated-key-guards.tsx';
import { TextInput } from '../kit/text-input.tsx';
import { Form } from '../kit/form.tsx';
import { Button } from '../kit/button.tsx';
import * as React from 'react';
import type { CustomNumberFormat } from '../state/initial-state.ts';
import type { ShownUnderPattern } from './number-format-choices.ts';
import { sheetMessages } from '../i18n/sheet-messages.ts';
import { isAddressKeyComposing } from '../ui/address-field.tsx';
import { isHistoryOrDropInputType } from '../editor/commit-entry.ts';
import { customFormatStage, withoutOfferWhenTyping, CustomFormatAgentRow, formatCallFailedAnnouncement, formatProblemWordsToSay, enterActOfFormatStage, CustomFormatAnnouncer } from './custom-format-row.tsx';
import { customFormatProblemText, formatPreviewText } from '../i18n/format-labels.ts';
export interface CustomFormatPatternInputProps {
  ref: React.Ref<HTMLInputElement>;
  pattern: string;
  isInvalid: boolean;
  /** Selects the whole pattern the first time the field takes focus, when it opened on the pattern of the cells. */
  opensOnPatternOfCells: boolean;
  isHeldAsItIs: boolean;
  /** Takes a key for the agent's row; returns whether it was taken. */
  onKeyForAgent: (key: string) => boolean;
  onTyped: (pattern: string, isOfUndoOrRedo: boolean) => void;
}
export function CustomFormatPatternInput({
  ref,
  pattern,
  isInvalid,
  opensOnPatternOfCells,
  isHeldAsItIs,
  onKeyForAgent,
  onTyped,
}: CustomFormatPatternInputProps) {
  let hasFocusedRef = React.useRef(false);
  return <TextInput ref={ref} data-initial-focus aria-label={sheetMessages.customFormat()} aria-invalid={isInvalid || undefined} aria-describedby={CUSTOM_FORMAT_LINE_ID} readOnly={isHeldAsItIs} className={isHeldAsItIs ? 'text-secondary' : undefined} onKeyDown={(event) => {
      if (isAddressKeyComposing(event.nativeEvent)) return;
      if (!event.repeat && onKeyForAgent(event.key)) event.preventDefault();
    }} onFocus={({ currentTarget }) => {
      if (!hasFocusedRef.current && opensOnPatternOfCells) currentTarget.select();
      hasFocusedRef.current = true;
    }} autoComplete="off" autoCapitalize="off" autoCorrect="off" spellCheck={false} value={pattern} onChange={({ currentTarget, nativeEvent }) => {
      let inputType = nativeEvent instanceof InputEvent ? nativeEvent.inputType : '';
      onTyped(currentTarget.value, !/^(?:insert|delete)/.test(inputType) || isHistoryOrDropInputType(inputType));
    }} />;
}
export const CLOSED_CUSTOM_FORMAT_ENTRY: CustomNumberFormat = {
  pattern: '',
  reading: {
    kind: 'nothingTyped',
  },
  isRefusalTold: !1,
  agent: null,
  hasHeldTextOfOthers: !1,
  typedIn: 'dialog',
  shownUnderPattern: new Map() satisfies ShownUnderPattern,
};
export const CUSTOM_FORMAT_LINE_ID = 'custom-number-format-line';
export interface CustomNumberFormatDialogProps {
  entry: CustomNumberFormat | null;
  isAgentOffered: boolean;
  onTyped: (pattern: string, isOfUndoOrRedo: boolean) => void;
  onEntered: () => void;
  onDropped: () => void;
  onEscaped: () => void;
  onAgentAsked: () => void;
  onAskedInChat: ((words: string) => void) | null;
}
export const CustomNumberFormatDialog = React.memo(function ({
  entry,
  isAgentOffered,
  onTyped,
  onEntered,
  onDropped,
  onEscaped,
  onAgentAsked,
  onAskedInChat,
}: CustomNumberFormatDialogProps) {
  let [lastEntry, setLastEntry] = React.useState(CLOSED_CUSTOM_FORMAT_ENTRY);
  if (entry !== null && entry !== lastEntry) setLastEntry(entry);
  let { pattern, reading, isRefusalTold, agent } = entry ?? lastEntry;
  let agentStage = customFormatStage(agent, isAgentOffered);
  let stageOnLine = withoutOfferWhenTyping(agentStage, isRefusalTold);
  let refusalWords = reading.kind === 'refused' && isRefusalTold && stageOnLine === null ? customFormatProblemText(reading.why) : null;
  let exampleText = reading.kind === 'numberFormat' ? (reading.example?.trim() ?? '') : '';
  let patternFieldRef = React.useRef<HTMLInputElement>(null);
  let stageKind = agentStage?.kind ?? null;
  let applyButtonRef = React.useRef<HTMLElement>(null);
  let focusPatternField = (isFromApply: boolean) => {
    let activeElement = patternFieldRef.current?.ownerDocument.activeElement ?? null;
    if (
      activeElement?.closest(`#${CUSTOM_FORMAT_LINE_ID}`) instanceof Element ||
      (isFromApply && activeElement !== null && activeElement === applyButtonRef.current)
    )
      patternFieldRef.current?.focus({
        preventScroll: true,
      });
  };
  let askAgent = () => {
    focusPatternField(true);
    onAgentAsked();
  };
  // An ask beyond formats goes to the chat with the typed words.
  let goToChat = () => {
    if (entry === null) return false;
    focusPatternField(false);
    onAskedInChat?.(pattern);
    return true;
  };
  let onKeyForAgent = (key: string) => {
    let act = key === 'Enter' ? enterActOfFormatStage(agentStage, onAskedInChat !== null) : 'applies';
    if (act === 'applies') return false;
    if (act === 'asks') askAgent();
    else if (act !== 'nothing') goToChat();
    return true;
  };
  return <Dialog.Root open={entry !== null} onOpenChange={(isOpen, { reason }) => {
      if (isOpen) return;
      if (reason === 'escape-key') focusPatternField(false);
      if (reason === 'escape-key') onEscaped();
      else onDropped();
    }}><Layers.Dialog size="sm" initialFocus={patternFieldRef}><Form className="contents" onSubmit={onEntered} onKeyDown={(event) => {
          if (event.key === 'Enter' && event.repeat) event.preventDefault();
        }}><Dialog.Header>{sheetMessages.customFormat()}</Dialog.Header><div className="sheet-field-over-line flex flex-col gap-1.5"><CustomFormatPatternInput ref={patternFieldRef} pattern={pattern} isInvalid={refusalWords !== null || (stageOnLine?.kind === 'cameToNothing' && stageOnLine.why === 'noFormat')} opensOnPatternOfCells={(entry ?? lastEntry).hasHeldTextOfOthers} isHeldAsItIs={stageKind === 'asked'} onKeyForAgent={onKeyForAgent} onTyped={onTyped} />{stageOnLine !== null
                ? <CustomFormatAgentRow id={CUSTOM_FORMAT_LINE_ID} stage={stageOnLine} onAgentAsked={askAgent} onStopped={onEscaped} onTakenToChat={onAskedInChat === null ? null : goToChat} />
                : <p id={CUSTOM_FORMAT_LINE_ID} className={`sheet-line-under-field box-content min-h-[1lh] text-footnote wrap-anywhere ${refusalWords === null ? 'text-secondary' : 'text-danger'}`}>{refusalWords ?? (exampleText !== '' && formatPreviewText(exampleText))}</p>}</div><p role="alert" className="sr-only">{refusalWords ??
              (agent?.kind === 'cameToNothing' && agent.why === 'callFailed'
                ? formatCallFailedAnnouncement()
                : agentStage?.kind === 'cameToNothing' && formatProblemWordsToSay(agentStage.why, onAskedInChat !== null))}</p><CustomFormatAnnouncer entry={entry ?? lastEntry} isOfferSaid={isAgentOffered} buttonThatApplies={sheetMessages.apply()} example={exampleText} /><Dialog.Footer align="end"><Dialog.Close render={<Button variant="secondary">{sheetMessages.cancel()}</Button>} /><Button ref={applyButtonRef} type="submit" variant="primary" disabled={reading.kind === 'nothingTyped' || stageKind === 'asked'}>{sheetMessages.apply()}</Button></Dialog.Footer></Form></Layers.Dialog></Dialog.Root>;
});
