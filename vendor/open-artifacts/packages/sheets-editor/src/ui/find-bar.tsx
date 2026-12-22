import { FieldLabel, FieldRoot, FieldTextInput } from '../kit/field.tsx';
import { TextInput } from '../kit/text-input.tsx';
import { Menu } from '../kit/menu.tsx';
import { Layers } from './repeated-key-guards.tsx';
import { Icon } from '../kit/icon.tsx';
import { PropertySection, PropertyRow } from '../kit/property.tsx';
import { Checkbox } from '../kit/checkbox.tsx';
import { Surface } from '../kit/surface.tsx';
import { findBarInsetOf } from './find.ts';
import { UiRoot } from '../kit/theme.tsx';
import { Button } from '../kit/button.tsx';
import { Tooltip, TooltipGroup } from '../kit/tooltip.tsx';
import * as React from 'react';
import { useCoarsePointerMedia } from '../app/media-queries.ts';
import type { CustomIcon } from '../kit/icon.tsx';
import type { TextInputProps } from '../kit/text-input.tsx';
import type { KeyWithModifiers } from '../keys/key-press.ts';
import type { CellsCountedOffer, DoneToCells } from '../state/initial-state.ts';
import type { ReplaceChosen } from '../state/event-reducer.ts';
import type { FindView } from '../view/page-view.ts';
import type { FindDirection, FindOptionsChange } from './find.ts';
import type { PaneSelectItem, SidePaneProps } from './side-pane/side-pane.tsx';
import { describeLastDone } from '../i18n/last-done-labels.ts';
import { describeUndoOffer } from '../i18n/change-labels.ts';
import { useTopLayerClose } from './list-under-cell.tsx';
import { watchCompositionAfterFocus } from './toolbar-tooltip.tsx';
import { isAddressComposing } from './address-field.tsx';
import { findMatchCounterText, otherSheetsMatchesLabel, findMatchHeardAs, findBarMessages, searchInButtonLabel, searchInLabel } from '../i18n/find-labels.ts';
import { SidePane, PANE_START_ATTRIBUTE, PaneSelect } from './side-pane/side-pane.tsx';
import { IS_APPLE_PLATFORM } from './dom-events.ts';
import { latinKeyOf } from '../keys/key-press.ts';
/** What the last replace did: the offer to undo a replace in many cells, or the replace in one cell. */
export type FindReplaced = CellsCountedOffer | DoneToCells;
/** Text given to the find field from outside, such as the selected cell's text. */
export interface FindTextGiven {
  text: string;
}
/** The side pane the find bar opens as when it replaces. */
export type FindBarPane = Pick<SidePaneProps, 'ref' | 'width' | 'onWidthChange'>;
export interface FindBarProps {
  find: FindView;
  fieldRef: React.RefObject<HTMLInputElement | null>;
  replaceFieldRef: React.RefObject<HTMLInputElement | null>;
  canReplace: boolean;
  areFormulasShown: boolean;
  isPolishOn: boolean;
  replaced: FindReplaced | null;
  /** Words picked on the sheet to find, such as the selected cell's text. */
  wordsPicked: FindTextGiven | null;
  onText: (text: string) => void;
  onStep: (by: FindDirection) => void;
  onReplaceAsked: () => void;
  /** How many times find and replace was asked for; the card puts the caret in its fields each time. */
  timesReplaceAsked: number;
  /** Whether the find field was filled in when replace was asked for; the caret then goes to the replace field. */
  wasFilledInWhenAsked: () => boolean;
  onOptions: (optionsChanged: FindOptionsChange) => void;
  pane: FindBarPane;
  onReplace: (text: string, where: ReplaceChosen['where']) => void;
  onUndoOrRedo: (event: KeyboardEvent) => void;
  onLookAgain: () => void;
  onCountOtherSheets: () => void;
  onGoToOtherSheets: () => void;
  /** Moves the caret on to the next part of the page; says whether it moved. */
  onGoOn: (step: FindDirection) => boolean;
  onClose: () => void;
}
export interface FindBarUnlessGivenUpProps extends FindBarProps {
  hasLeftSinceAsked: () => boolean;
  onGivenUp: () => void;
}
/** What the find bar's last announcement said, and the replace it told of. */
interface FindAnnouncement {
  words: string;
  ofReplace: FindReplaced | null;
}
export function findStepShortcut(event: KeyWithModifiers): FindDirection | null {
  if (!(event.key === 'F3' ? !event.altKey && !event.metaKey && !event.ctrlKey : isPrimaryShortcut(event, 'g'))) return null;
  return event.shiftKey ? -1 : 1;
}
export function replacedAnnouncement(replaced: FindReplaced, matchWords: string): string {
  if (!('kind' in replaced))
    return `${describeLastDone(replaced)}
${matchWords}`.trim();
  let { title, description = '' } = describeUndoOffer(replaced);
  return `${title}
${description}`.trim();
}
export function FindBar({
  find,
  fieldRef,
  replaceFieldRef,
  canReplace,
  areFormulasShown,
  isPolishOn,
  replaced,
  wordsPicked,
  onText,
  onStep,
  onReplaceAsked,
  timesReplaceAsked,
  wasFilledInWhenAsked,
  onOptions,
  pane,
  onReplace,
  onUndoOrRedo,
  onLookAgain,
  onCountOtherSheets,
  onGoToOtherSheets,
  onGoOn,
  onClose,
}: FindBarProps) {
  let [text, setText] = React.useState('');
  let [replaceText, setReplaceText] = React.useState('');
  let [replacedSeen, setReplacedSeen] = React.useState(replaced);
  let coarseRowProps: Pick<TextInputProps, 'className' | 'size'> = {
    className: FIND_COARSE_ROW_CLASS,
    ...(useCoarsePointerMedia() && {
      size: 'lg',
    }),
  };
  let focusedBeforeMenuRef = React.useRef<HTMLInputElement | null>(null);
  let matchCaseButtonRef = React.useRef<HTMLElement>(null);
  let buttonsRef = React.useRef<HTMLDivElement>(null);
  let [replaceCount, setReplaceCount] = React.useState(0);
  let [canUndoReplace, setCanUndoReplace] = React.useState(false);
  let [replacedBefore, setReplacedBefore] = React.useState(replaced);
  if (replaced !== replacedBefore) {
    setReplacedBefore(replaced);
    if (replaced !== null) setCanUndoReplace(true);
  }
  let [wordsPickedSeen, setWordsPickedSeen] = React.useState<FindTextGiven | null>(null);
  if (wordsPicked !== wordsPickedSeen) {
    setWordsPickedSeen(wordsPicked);
    if (wordsPicked !== null) {
      setText(wordsPicked.text);
      setCanUndoReplace(false);
      setReplacedSeen(replaced);
    }
  }
  let [isFocused, setIsFocused] = React.useState(true);
  let typingTimerRef = React.useRef<ReturnType<typeof setTimeout> | null>(null);
  React.useEffect(() => () => clearTimeout(typingTimerRef.current ?? undefined), []);
  let { isReplaceShown, isCardShown } = find;
  let hasReplaceField = isReplaceShown || isCardShown;
  useTopLayerClose(!isReplaceShown, onClose);
  let focusField = React.useEffectEvent((isReplace: boolean) => {
    let isToReplaceField = isReplace && text !== '' && wasFilledInWhenAsked();
    let field = isToReplaceField ? replaceFieldRef.current : fieldRef.current;
    if (field === null) return;
    field.focus({
      preventScroll: true,
    });
    if (isReplace && !isToReplaceField) field.setSelectionRange(text.length, text.length);
    watchCompositionAfterFocus(field);
  });
  let focusAsked = isCardShown ? timesReplaceAsked : hasReplaceField;
  React.useEffect(() => focusField(focusAsked !== false), [focusAsked]);
  React.useEffect(() => {
    let replaceField = hasReplaceField ? replaceFieldRef.current : null;
    let blockHistoryInput = (event: InputEvent) => {
      if (event.inputType.startsWith('history')) event.preventDefault();
    };
    replaceField?.addEventListener('beforeinput', blockHistoryInput);
    return () => replaceField?.removeEventListener('beforeinput', blockHistoryInput);
  }, [replaceFieldRef, hasReplaceField]);
  let lookAgain = React.useEffectEvent(onLookAgain);
  let hasEditsSinceLooked = find.editsSinceLooked > 0;
  React.useEffect(() => {
    if (!hasEditsSinceLooked) return;
    let timer = setTimeout(lookAgain, FIND_LOOK_AGAIN_MS);
    return () => clearTimeout(timer);
  }, [hasEditsSinceLooked]);
  let lastTextSentRef = React.useRef('');
  let sendText = (typed: string) => {
    clearTimeout(typingTimerRef.current ?? undefined);
    typingTimerRef.current = null;
    lastTextSentRef.current = typed;
    onText(typed);
  };
  let countOtherSheets = React.useEffectEvent(onCountOtherSheets);
  let textToCountOnOtherSheets =
    isPolishOn &&
    !isReplaceShown &&
    find.text !== '' &&
    find.count === 0 &&
    find.within === null &&
    !find.isInAllSheets &&
    find.onOtherSheets?.isOutOfDate !== false
      ? text
      : null;
  React.useEffect(() => {
    if (textToCountOnOtherSheets === null) return;
    let timer = setTimeout(countOtherSheets, FIND_SETTLE_MS);
    return () => clearTimeout(timer);
  }, [textToCountOnOtherSheets]);
  let sendTextSoon = (typed: string) => {
    clearTimeout(typingTimerRef.current ?? undefined);
    typingTimerRef.current = setTimeout(() => sendText(typed), FIND_TYPING_DELAY_MS);
  };
  let onTextTyped = (typed: string) => {
    setCanUndoReplace(false);
    setReplacedSeen(replaced);
    sendTextSoon(typed);
  };
  let takeWordsPicked = React.useEffectEvent((picked: string) => {
    sendTextSoon(picked);
    let field = fieldRef.current;
    if (field !== null && field === field.ownerDocument.activeElement) field.select();
  });
  React.useEffect(() => {
    if (wordsPicked !== null) takeWordsPicked(wordsPicked.text);
  }, [wordsPicked]);
  let onOptionsChanged = (optionsChanged: FindOptionsChange) => {
    setReplacedSeen(replaced);
    onOptions(optionsChanged);
  };
  let step = (stepBy: FindDirection) => {
    setReplacedSeen(replaced);
    if (typingTimerRef.current === null && text === lastTextSentRef.current) return onStep(stepBy);
    return sendText(text);
  };
  let replace = (where: ReplaceChosen['where']) => {
    if (text === '')
      return fieldRef.current?.focus({
        preventScroll: true,
      });
    setReplaceCount((count) => count + 1);
    setReplacedSeen(replaced);
    if (typingTimerRef.current !== null || text !== find.text) sendText(text);
    onReplace(replaceText, where);
  };
  let onKeyDown = (event: React.KeyboardEvent<HTMLElement>) => {
    if (isAddressComposing(event.nativeEvent)) return;
    if (event.target instanceof Node && !event.currentTarget.contains(event.target))
      return isUndoRedoShortcut(event) ? event.preventDefault() : undefined;
    let isEnterInFind = event.key === 'Enter' && event.target === fieldRef.current;
    let isEnterInReplace = event.key === 'Enter' && event.target === replaceFieldRef.current;
    let isBackward = (isEnterInFind || isEnterInReplace) && event.shiftKey;
    let stepBy = isBackward ? -1 : isEnterInFind ? 1 : findStepShortcut(event);
    let isOnButtons = event.target instanceof Node && buttonsRef.current?.contains(event.target) === true;
    let isHeldEnter = event.repeat && event.key === 'Enter' && !isBackward && (isEnterInReplace || isOnButtons);
    if (event.key === 'Escape') onClose();
    else if (isEnterInReplace && !isBackward && !event.repeat) replace('cellFound');
    else if (stepBy !== null) step(stepBy);
    else if (isUndoRedoShortcut(event) && canUndoReplace) onUndoOrRedo(event.nativeEvent);
    else if (event.key === 'F6' && !event.altKey) {
      if (!onGoOn(event.shiftKey ? -1 : 1)) return;
    } else if (
      !isHeldEnter &&
      !tabWithinFindBar(event, matchCaseButtonRef.current, replaceFieldRef.current) &&
      (!isUndoRedoShortcut(event) || !hasReplaceField || event.target === fieldRef.current)
    )
      return;
    event.preventDefault();
    event.stopPropagation();
  };
  let onButtonsMouseDown = (event: React.MouseEvent<HTMLElement>) => {
    if (!(event.target instanceof Node) || !event.currentTarget.contains(event.target)) return;
    if (event.target !== fieldRef.current && event.target !== replaceFieldRef.current) event.preventDefault();
  };
  let countText = find.text === '' || text === '' ? '' : findMatchCounterText(find);
  let otherSheetsText =
    countText !== '' && find.onOtherSheets !== null && find.onOtherSheets.count > 0
      ? otherSheetsMatchesLabel(find.onOtherSheets)
      : null;
  let matchText =
    countText === ''
      ? ''
      : [findMatchHeardAs(find), ...(otherSheetsText === null ? [] : [otherSheetsText])].join(`
`);
  let announcedMatch = isFocused ? matchText : '';
  const isReplaceNews = replaced !== null && replaced !== replacedSeen && (isFocused || !('kind' in replaced));
  let announcement = isReplaceNews ? replacedAnnouncement(replaced, announcedMatch) : announcedMatch;
  let announcementOfReplace = isReplaceNews ? replaced : null;
  let [shownAnnouncement, setShownAnnouncement] = React.useState<FindAnnouncement>({
    words: announcement,
    ofReplace: announcementOfReplace,
  });
  if (
    !hasEditsSinceLooked &&
    (shownAnnouncement.words !== announcement || shownAnnouncement.ofReplace !== announcementOfReplace)
  )
    setShownAnnouncement({
      words: announcement,
      ofReplace: announcementOfReplace,
    });
  let announced =
    shownAnnouncement.ofReplace === null || shownAnnouncement.ofReplace === replaced ? shownAnnouncement.words : '';
  let isNothingFound = find.count === 0;
  React.useLayoutEffect(() => {
    let field = fieldRef.current;
    if (isNothingFound && field?.ownerDocument.activeElement?.matches('search :disabled') === true)
      field.focus({
        preventScroll: true,
      });
  }, [isNothingFound, fieldRef]);
  let lastFocusedRef = React.useRef<Element | null>(null);
  React.useLayoutEffect(() => {
    let [lastFocused, field] = [lastFocusedRef.current, fieldRef.current];
    if (!isPolishOn || lastFocused === null || lastFocused.isConnected || field === null) return;
    lastFocusedRef.current = null;
    if (field.ownerDocument.activeElement === field.ownerDocument.body)
      field.focus({
        preventScroll: true,
      });
  });
  let onFocusIn = ({ currentTarget, target }: React.FocusEvent<HTMLElement>) => {
    if (currentTarget.contains(target)) lastFocusedRef.current = target;
    if (!isFocused) setReplacedSeen(replaced);
    setIsFocused(true);
  };
  let onFocusOut = ({ currentTarget, relatedTarget }: React.FocusEvent<HTMLElement>) => {
    if (relatedTarget !== null) lastFocusedRef.current = null;
    setIsFocused(currentTarget.contains(relatedTarget));
  };
  let findFieldProps = {
    ref: fieldRef,
    value: text,
    onChange: (event: React.ChangeEvent<HTMLInputElement>) => {
      setText(event.target.value);
      let { nativeEvent } = event;
      if (!(nativeEvent instanceof InputEvent && nativeEvent.isComposing)) onTextTyped(event.target.value);
    },
    onCompositionEnd: (event: React.CompositionEvent<HTMLInputElement>) => onTextTyped(event.currentTarget.value),
    autoComplete: 'off',
    autoCapitalize: 'off',
    autoCorrect: 'off',
    spellCheck: false,
    maxLength: MAX_FIND_SEED_LENGTH,
  };
  let countOutput = <output aria-live="polite" aria-atomic="true" className={`text-secondary text-caption ${isReplaceShown || isPolishOn ? 'whitespace-nowrap tabular-nums' : 'sheet-find-count'}`}><span aria-hidden="true">{otherSheetsText !== null && !isCardShown ? '' : countText}</span><span key={replaceCount} className="sr-only">{(announced === ''
            ? []
            : announced.split(`
`)
          ).map((part) =>
            <span key={part} className="block">{`${part} `}</span>,
          )}</span></output>;
  let stepButtons = <><Button variant="ghost" iconOnly icon="ArrowUp" aria-label={findBarMessages.previous()} disabled={isNothingFound} onClick={() => step(-1)} /><Button variant="ghost" iconOnly icon="ArrowDown" aria-label={findBarMessages.next()} disabled={isNothingFound} onClick={() => step(1)} /></>;
  let replaceFieldProps = {
    ref: replaceFieldRef,
    value: replaceText,
    onChange: ({ target, nativeEvent }: React.ChangeEvent<HTMLInputElement>) => {
      if (nativeEvent instanceof InputEvent && nativeEvent.inputType.startsWith('history')) return;
      setCanUndoReplace(false);
      setReplaceText(target.value);
    },
    autoComplete: 'off',
    autoCapitalize: 'off',
    autoCorrect: 'off',
    spellCheck: false,
    maxLength: 200,
  };
  let withinChoices = [...new Set([find.within, find.selectedCells])].filter((cells): cells is string => cells !== null);
  let searchInItems: PaneSelectItem[] = [
    {
      value: 'sheet',
      label: findBarMessages.thisSheet(),
    },
    {
      value: 'allSheets',
      label: find.isHiddenSheetLeftOut ? findBarMessages.allVisibleSheets() : findBarMessages.allSheets(),
    },
    ...withinChoices.map((cells) => ({
      value: `cells ${cells}`,
      label: searchInButtonLabel(cells),
    })),
  ];
  let searchIn = find.isInAllSheets ? 'allSheets' : find.within === null ? 'sheet' : `cells ${find.within}`;
  let chooseSearchIn = (within: string) =>
    onOptionsChanged({
      within: within === 'sheet' || within === 'allSheets' ? within : 'selectedCells',
    });
  let replaceAllLabel = find.isInAllSheets ? findBarMessages.replaceAllInSheet() : findBarMessages.replaceAll();
  let keepFocusedField = () => {
    let fields = [fieldRef.current, replaceFieldRef.current];
    focusedBeforeMenuRef.current = fields.find((field) => field === field?.ownerDocument.activeElement) ?? null;
  };
  let searchInSelect = <PaneSelect name={searchInLabel(searchInItems.find(({ value }) => value === searchIn)?.label ?? '')} value={searchIn} items={searchInItems} onChange={chooseSearchIn} {...(isCardShown && {
      onOpen: keepFocusedField,
      finalFocus: () => focusedBeforeMenuRef.current ?? true,
    })} />;
  let wholeCellCheckbox = <Checkbox label={findBarMessages.matchEntireCell()} aria-label={findBarMessages.matchEntireCell()} checked={find.options.isWholeCell} onCheckedChange={(isWholeCell) =>
      onOptionsChanged({
        isWholeCell,
      })} />;
  let inFormulasCheckbox = <Checkbox label={findBarMessages.alsoInFormulas()} aria-label={findBarMessages.alsoInFormulas()} checked={find.options.isInFormulas || areFormulasShown} disabled={areFormulasShown} disabledReason={findBarMessages.whyAlsoInFormulas()} onCheckedChange={(isInFormulas) =>
      onOptionsChanged({
        isInFormulas,
      })} />;
  if (isReplaceShown)
    return <search className="contents" onFocus={onFocusIn} onBlur={onFocusOut}><SidePane {...pane} title={findBarMessages.findAndReplace()} onClose={onClose} onKeyDown={onKeyDown}><div className="flex shrink-0 flex-col gap-md ps-lg pe-md pt-lg max-[600px]:gap-sm"><FieldRoot><div className="flex items-center justify-between"><FieldLabel>{findBarMessages.findWhat()}</FieldLabel><div role="presentation" className="-my-2 -me-1 flex gap-0.5" onMouseDown={onButtonsMouseDown}><TooltipGroup>{stepButtons}</TooltipGroup></div></div><TextInput {...findFieldProps} {...{
                    [PANE_START_ATTRIBUTE]: true,
                  }} slotEnd={countOutput} /></FieldRoot><FieldTextInput label={findBarMessages.replaceWith()} {...replaceFieldProps} /><FieldRoot><FieldLabel render={<span aria-hidden="true" />}>{findBarMessages.searchIn()}</FieldLabel><div className="flex">{searchInSelect}</div></FieldRoot><div className="flex flex-col gap-sm"><Checkbox label={findBarMessages.matchCase()} checked={find.options.matchesCase} onCheckedChange={(matchesCase) =>
                    onOptionsChanged({
                      matchesCase,
                    })} />{wholeCellCheckbox}{inFormulasCheckbox}</div><div role="presentation" onMouseDown={onButtonsMouseDown}><div ref={buttonsRef} className={`grid gap-sm ${find.isInAllSheets ? 'grid-cols-[1fr_auto]' : 'grid-cols-2'}`}><Button variant="secondary" onClick={() => replace('cellFound')}>{findBarMessages.replace()}</Button><Button variant="secondary" onClick={() => replace('everyCell')}>{replaceAllLabel}</Button></div></div></div></SidePane></search>;
  let findLabel = find.isInAllSheets ? findBarMessages.findWhat() : findBarMessages.find();
  let hasOptionsOn = find.isInAllSheets || find.within !== null || find.options.isWholeCell || find.options.isInFormulas;
  let optionsMenu = <Menu.Root onOpenChange={(isOpen: boolean) => {
      if (isOpen) keepFocusedField();
    }}><Tooltip content={findBarMessages.moreOptions()}><Menu.Trigger render={<Button variant="ghost" iconOnly icon="DotsHorizontal" aria-label={findBarMessages.moreOptions()} pressed={hasOptionsOn} />} /></Tooltip><Layers.Menu align="end" className="w-max max-w-[var(--available-width)]" finalFocus={() => focusedBeforeMenuRef.current ?? true}><Menu.Group><Menu.GroupLabel>{findBarMessages.searchIn()}</Menu.GroupLabel>{searchInItems.map(({ value, label }) =>
                (<Menu.Item key={value} checkedRole="radio" checked={value === searchIn} onClick={() => {
                      if (value !== searchIn) chooseSearchIn(value);
                    }}>{label}</Menu.Item>),
              )}</Menu.Group><Menu.Separator /><Menu.Item checkedRole="checkbox" checked={find.options.isWholeCell} onClick={() =>
              onOptionsChanged({
                isWholeCell: !find.options.isWholeCell,
              })}>{findBarMessages.matchEntireCell()}</Menu.Item><Menu.Item checkedRole="checkbox" checked={find.options.isInFormulas || areFormulasShown} disabled={areFormulasShown} disabledReason={findBarMessages.whyAlsoInFormulas()} onClick={() =>
              onOptionsChanged({
                isInFormulas: !find.options.isInFormulas,
              })}>{findBarMessages.alsoInFormulas()}</Menu.Item></Layers.Menu></Menu.Root>;
  let goToOtherSheets = () => {
    setReplacedSeen(replaced);
    if (typingTimerRef.current !== null) sendText(text);
    onGoToOtherSheets();
  };
  let closeButton = <Button variant="ghost" iconOnly icon="X" aria-label={findBarMessages.close()} onClick={onClose} />;
  let findFieldEnd = <>{countOutput}<Button ref={matchCaseButtonRef} variant="ghost" size="xs" iconOnly icon={<Icon customIcon={MATCH_CASE_ICON} size="sm" />} tooltipSide="bottom" aria-label={findBarMessages.matchCase()} pressed={find.options.matchesCase} onClick={() =>
          onOptionsChanged({
            matchesCase: !find.options.matchesCase,
          })} /></>;
  let otherSheetsButton =
    otherSheetsText !== null &&
    (<Button variant="ghost" className="shrink-0 tabular-nums" onClick={goToOtherSheets}>{otherSheetsText}</Button>);
  let findAndReplaceLabel = findBarMessages.findAndReplace();
  let card = <div className="flex min-h-0 flex-col overflow-y-auto rounded-[inherit] px-lg pt-md pb-lg"><div className="flex min-h-8 items-center justify-between"><h2 className="text-body-semibold text-primary">{findAndReplaceLabel}</h2><div className="-me-1 flex">{closeButton}</div></div><div className="-mb-2"><PropertySection flush labelWidth={80} labelWrap><PropertyRow label={findBarMessages.findWhat()} className={FIND_ROW_CLASS}><TextInput {...findFieldProps} {...coarseRowProps} slotEnd={findFieldEnd} /></PropertyRow><PropertyRow label={findBarMessages.replaceWith()} className={FIND_ROW_CLASS}><TextInput {...replaceFieldProps} {...coarseRowProps} /></PropertyRow><PropertyRow label={findBarMessages.searchIn()} className={FIND_ROW_CLASS}>{searchInSelect}</PropertyRow><PropertyRow label="" className={FIND_ROW_CLASS}>{wholeCellCheckbox}</PropertyRow><PropertyRow label="" className={FIND_ROW_CLASS}>{inFormulasCheckbox}</PropertyRow></PropertySection></div><div className="flex flex-wrap items-center justify-between gap-xs pt-sm"><div className="-ms-1 flex">{stepButtons}</div><div ref={buttonsRef} className="flex flex-wrap justify-end gap-xs"><Button variant="secondary" onClick={() => replace('everyCell')}>{replaceAllLabel}</Button><Button variant="primary" onClick={() => replace('cellFound')}>{findBarMessages.replace()}</Button></div></div>{otherSheetsText !== null &&
        <div className="-ms-2 -mb-1 flex pt-sm">{otherSheetsButton}</div>}</div>;
  return <search aria-label={isCardShown ? findAndReplaceLabel : findLabel} className="sheet-find-over-grid"><UiRoot render={<Surface elevation={isPolishOn ? 'popover' : 'panel'} className="sheet-find-parts" data-is-lifted={find.liftOfBar > 0 || undefined} data-has-options={isPolishOn || undefined} data-has-way-to-other-sheets={otherSheetsText !== null || undefined} data-is-card={isCardShown || undefined} style={{
          marginBlockStart: -find.liftOfBar,
          marginInlineEnd: findBarInsetOf(find),
        }} onFocus={onFocusIn} onBlur={onFocusOut} onKeyDown={onKeyDown} onMouseDown={onButtonsMouseDown} />}><TooltipGroup>{isCardShown
          ? card
          : (<><TextInput {...findFieldProps} className="sheet-find-field" placeholder={findLabel} aria-label={findLabel} {...(isPolishOn && {
                    slotEnd: findFieldEnd,
                  })} /><div className="sheet-find-tools">{!isPolishOn && countOutput}{otherSheetsText === null ? stepButtons : otherSheetsButton}{canReplace &&
                      <Tooltip content={findBarMessages.findAndReplace()} shortcut={REPLACE_SHORTCUT}><Button variant="ghost" aria-description={findBarMessages.findAndReplace()} aria-keyshortcuts={IS_APPLE_PLATFORM ? 'Meta+Shift+H' : 'Control+H'} onClick={onReplaceAsked}>{findBarMessages.toReplace()}</Button></Tooltip>}{isPolishOn && optionsMenu}{closeButton}</div></>)}</TooltipGroup></UiRoot></search>;
}
export function FindBarUnlessGivenUp({ hasLeftSinceAsked, onGivenUp, ...findBarProps }: FindBarUnlessGivenUpProps) {
  let [isGivenUp, setIsGivenUp] = React.useState(hasLeftSinceAsked);
  let isReplaceShown = findBarProps.find.isReplaceShown || findBarProps.find.isCardShown;
  let [replaceShownSeen, setReplaceShownSeen] = React.useState(isReplaceShown);
  if (isReplaceShown !== replaceShownSeen) {
    setReplaceShownSeen(isReplaceShown);
    if (isReplaceShown && hasLeftSinceAsked()) setIsGivenUp(true);
  }
  let giveUp = React.useEffectEvent(onGivenUp);
  React.useLayoutEffect(() => {
    if (isGivenUp) giveUp();
  }, [isGivenUp]);
  return isGivenUp
    ? null
    : <FindBar {...findBarProps} />;
}

/** Tabs between the replace field and the match case button at the end of the find field, as if the button came after the replace field. */
export function tabWithinFindBar(event: React.KeyboardEvent<HTMLElement>, matchCaseButton: HTMLElement | null, replaceField: HTMLElement | null): boolean {
  if (event.key !== 'Tab' || event.altKey || event.ctrlKey || event.metaKey || matchCaseButton === null || replaceField === null) return !1;
  let stops = [...event.currentTarget.querySelectorAll<HTMLElement>('input,button,[tabindex]')].filter(
    (stop) => stop !== matchCaseButton && stop.tabIndex >= 0 && !stop.matches(':disabled'),
  );
  stops.splice(stops.indexOf(replaceField) + 1, 0, matchCaseButton);
  let index = stops.findIndex((stop) => stop === event.target),
    next = index === -1 ? void 0 : stops[index + (event.shiftKey ? -1 : 1)];
  if (next === void 0 || ![event.target, next].some((stop) => stop === matchCaseButton || stop === replaceField)) return !1;
  if ((next.focus(), next instanceof HTMLInputElement)) next.select();
  return !0;
}
export const FIND_TYPING_DELAY_MS = 120;
export const isPrimaryShortcut = (event: KeyWithModifiers, letter: string): boolean =>
  !event.altKey &&
  (IS_APPLE_PLATFORM ? event.metaKey && !event.ctrlKey : event.ctrlKey && !event.metaKey) &&
  latinKeyOf(event, true).toLowerCase() === letter;
export const isFindShortcut = (event: KeyWithModifiers): boolean => !event.shiftKey && isPrimaryShortcut(event, 'f');
export const isReplaceShortcut = (event: KeyWithModifiers): boolean => event.shiftKey === IS_APPLE_PLATFORM && isPrimaryShortcut(event, 'h');
export const REPLACE_SHORTCUT = IS_APPLE_PLATFORM ? 'cmd+shift+h' : 'cmd+h';
export const isUndoRedoShortcut = (event: KeyWithModifiers): boolean =>
  isPrimaryShortcut(event, 'z') || (!event.shiftKey && isPrimaryShortcut(event, 'y'));
export const FIND_RELOOK_DELAY_MS = 1000;

export const FIND_LOOK_AGAIN_MS = 1000;
export const FIND_SETTLE_MS = 250;
export const MAX_FIND_SEED_LENGTH = 200;
export const FIND_ROW_CLASS = 'min-h-8 touch:min-h-11';
export const FIND_COARSE_ROW_CLASS = 'pointer-coarse:h-10';
/** The match case button's icon: a capital and a small A. */
export const MATCH_CASE_ICON: CustomIcon = {
  name: 'MatchCase',
  viewBox: 16,
  paths: [
    {
      d: 'M1.625 12.375L5 3.625L8.375 12.375M2.88 9.125L7.12 9.125M10.5 7.625C10.8 7 11.5 6.625 12.375 6.625C13.5 6.625 14.375 7.4 14.375 8.625L14.375 12.375M14.375 9.5L12 9.5A1.625 1.4375 0 0 0 12 12.375C13.4 12.375 14.375 11.6 14.375 10.5',
      strokeWidth: 1.25,
    },
  ],
};
