import * as React from 'react';
import { flattenEnteredText } from '../format/shown-text.ts';
import { canRemoveLink, linkAddressProblem } from '../links/link-form.ts';
import type { LinkAddressProblem } from '../links/link-form.ts';
import type { LinkForm } from '../state/initial-state.ts';
import type { IconName } from '../kit/icon.tsx';
import { InFormatMenuContext } from '../ui/toolbar-tooltip.tsx';
import { isAddressComposing } from '../ui/address-field.tsx';
import { linkEditMessages } from '../links/link-hover-card.tsx';
import { TooltipGroup } from '../kit/tooltip.tsx';
import { Button } from '../kit/button.tsx';
import { FieldRoot, FieldLabel, FieldError } from '../kit/field.tsx';
import { TextInput } from '../kit/text-input.tsx';
import { Icon } from '../kit/icon.tsx';
import { IS_ANDROID_SHEET_BROWSER } from '../agent/changes-by-agent-marks.tsx';
import { isFormulaText } from '../chips/dropdown-pane-edits.ts';
export interface FoldedFormulaBarFormProps {
  form: LinkForm;
  addressField: React.RefObject<HTMLInputElement | null>;
  onSaved: (text: string, address: string) => void;
  onShut: () => void;
}
export interface FoldedFormulaBarLineProps extends React.ComponentPropsWithRef<'input'> {
  icon: IconName;
}
/** How the lines of the text in the formula bar fold, as measured. */
export interface FoldedLines {
  lineCountFolded: number;
  lineCountFoldedInCard: number;
  isFirstLineCut: boolean;
  widthOfFirstLine: number;
}
/** How the formula bar shows its lines: whether it opens as a card, how many lines it shows with the caret in it, and how wide its first line is. */
export interface FormulaBarLines {
  opensAsCard: boolean;
  lineCountWithCaret: number;
  areLinesFolded: boolean;
  isFirstLineCut: boolean;
  widthOfFirstLineOfSeveral: number | null;
}
/** The widths, in pixels, the formula bar's text is folded to at rest and in its card. */
export interface FoldingWidths {
  atRest: number;
  ofCard: number;
}
/** The formula bar whose lines are measured, the tools at its end, and how its card is laid out. */
export interface FormulaBarToFold {
  field: React.RefObject<HTMLElement | null>;
  text: string;
  /** What stands before the field on its first line, taking from its width while it shows. */
  boxAtStart: React.RefObject<HTMLElement | null>;
  isBoxAtStart: boolean;
  toolsAtEnd: React.RefObject<HTMLElement | null>;
  areToolsAtEnd: boolean;
  isCardAsWideAsStrip: boolean;
  isOnlyRead: boolean;
}
export function formulaBarLinesOf(
  text: string,
  {
    lineCountFolded,
    lineCountFoldedInCard,
    isFirstLineCut,
    widthOfFirstLine,
  }: FoldedLines,
  isCardOpen: boolean = false,
): FormulaBarLines {
  let [firstLine = '', ...otherLines] = text.split(`
`);
  let lineCount = 1 + otherLines.length;
  let areLinesFolded = isCardOpen || !isFormulaText(text);
  return {
    opensAsCard: Math.max(lineCount, areLinesFolded ? lineCountFolded : 0) > 1,
    lineCountWithCaret: areLinesFolded ? Math.max(lineCount, lineCountFoldedInCard) : lineCount,
    areLinesFolded,
    isFirstLineCut,
    widthOfFirstLineOfSeveral:
      lineCount > 1 && !isFirstLineCut && widthOfFirstLine > 0 && !FOLDED_LINE_RTL_PATTERN.test(firstLine) ? widthOfFirstLine : null,
  };
}
export function measureFoldedLines(field: HTMLElement, text: string, widths: FoldingWidths): FoldedLines {
  let view = field.ownerDocument.defaultView;
  if (text === '' || view === null) return NO_FOLDED_LINES;
  let measurer = field.ownerDocument.createElement('textarea');
  measurer.className = field.className;
  measurer.toggleAttribute('data-shows-formula', field.hasAttribute('data-shows-formula'));
  measurer.dataset.measures = 'foldedLines';
  measurer.value = text;
  field.after(measurer);
  let lineHeight = Number.parseFloat(view.getComputedStyle(measurer).lineHeight);
  measurer.style.width = `${widths.ofCard}px`;
  let lineCountInCard = Math.round(measurer.scrollHeight / lineHeight);
  measurer.style.width = `${widths.atRest}px`;
  let lineCountAtRest = Math.round(measurer.scrollHeight / lineHeight);
  let [firstLine = ''] = text.split(`
`);
  measurer.dataset.measures = 'firstLine';
  measurer.value = firstLine.trimEnd();
  let isFirstLineCut =
    lineCountAtRest >
      text.split(`
`).length && measurer.scrollWidth > measurer.clientWidth;
  let hasSeveralLines = text.includes(`
`);
  if (hasSeveralLines) measurer.style.width = '0';
  let widthOfFirstLine = hasSeveralLines ? measurer.scrollWidth : 0;
  measurer.remove();
  return Number.isFinite(lineCountAtRest)
    ? {
        lineCountFolded: lineCountAtRest,
        lineCountFoldedInCard: lineCountInCard,
        isFirstLineCut,
        widthOfFirstLine,
      }
    : NO_FOLDED_LINES;
}
export function useFormulaBarLines({
  field,
  text,
  boxAtStart,
  isBoxAtStart,
  toolsAtEnd,
  areToolsAtEnd,
  isCardAsWideAsStrip,
  isOnlyRead,
}: FormulaBarToFold): FormulaBarLines {
  let [lines, setLines] = React.useState(NO_FOLDED_LINES);
  React.useLayoutEffect(() => {
    let strip = field.current?.parentElement ?? null;
    let view = strip?.ownerDocument.defaultView ?? null;
    if (strip === null || view === null) return;
    let stripWidth = () => strip.getBoundingClientRect().width;
    let widthOf = (box: React.RefObject<HTMLElement | null>) => box.current?.getBoundingClientRect().width ?? 0;
    let widthAtRest = () => stripWidth() - widthOf(boxAtStart) - widthOf(toolsAtEnd);
    let measure = () => {
      if (field.current === null) return;
      let measured = measureFoldedLines(field.current, text, {
        atRest: widthAtRest(),
        ofCard: isCardAsWideAsStrip ? stripWidth() : widthAtRest(),
      });
      setLines(
        (linesBefore) =>
          linesBefore.lineCountFolded === measured.lineCountFolded &&
          linesBefore.lineCountFoldedInCard === measured.lineCountFoldedInCard &&
          linesBefore.isFirstLineCut === measured.isFirstLineCut &&
          linesBefore.widthOfFirstLine === measured.widthOfFirstLine
            ? linesBefore
            : measured,
      );
    };
    measure();
    let lastWidthAtRest = widthAtRest();
    let resizeObserver = new view.ResizeObserver(() => {
      if (widthAtRest() !== lastWidthAtRest) measure();
      lastWidthAtRest = widthAtRest();
    });
    resizeObserver.observe(strip);
    if (isBoxAtStart && boxAtStart.current !== null) resizeObserver.observe(boxAtStart.current);
    if (areToolsAtEnd && toolsAtEnd.current !== null) resizeObserver.observe(toolsAtEnd.current);
    let mutationObserver = new view.MutationObserver(measure);
    mutationObserver.observe(strip, {
      attributeFilter: ['style'],
    });
    let { fonts: documentFonts } = strip.ownerDocument;
    documentFonts.addEventListener('loadingdone', measure);
    return () => {
      resizeObserver.disconnect();
      mutationObserver.disconnect();
      documentFonts.removeEventListener('loadingdone', measure);
    };
  }, [field, text, boxAtStart, isBoxAtStart, toolsAtEnd, areToolsAtEnd, isCardAsWideAsStrip]);
  return formulaBarLinesOf(text, lines, isOnlyRead);
}

export function FoldedFormulaBarForm({ form, addressField, onSaved, onShut }: FoldedFormulaBarFormProps) {
  let shownText = flattenEnteredText(form.text),
    [typedText, setTypedText] = React.useState(shownText),
    text = typedText === shownText ? form.text : typedText,
    [address, setAddress] = React.useState(form.address),
    [addressProblem, setAddressProblem] = React.useState<LinkAddressProblem | null>(null),
    canSave = address.trim() !== '' || canRemoveLink(form, text),
    isInFormatMenu = React.useContext(InFormatMenuContext),
    save = () => {
      if (!canSave) return;
      let problem = linkAddressProblem(address, form.inEntry !== void 0);
      if ((setAddressProblem(problem), problem === null)) onSaved(text, address);
      else if (isInFormatMenu) addressField.current?.focus();
    },
    onFieldKeyDown = (event: React.KeyboardEvent<HTMLInputElement>) => {
      if ((event.stopPropagation(), event.key !== 'Enter' || isAddressComposing(event.nativeEvent))) return;
      (event.preventDefault(), save());
    },
    problemId = React.useId(),
    textId = React.useId(),
    isTextFolded = !form.hasLink && shownText.trim() !== '',
    textFieldProps = {
      value: typedText,
      onChange: (event: React.ChangeEvent<HTMLInputElement>) => setTypedText(event.target.value),
      onKeyDown: onFieldKeyDown,
      autoComplete: 'off',
    },
    addressFieldProps = {
      ref: addressField,
      value: address,
      onChange: (event: React.ChangeEvent<HTMLInputElement>) => {
        (setAddress(event.target.value), setAddressProblem(null));
      },
      onKeyDown: onFieldKeyDown,
      placeholder: linkEditMessages.pasteALink(),
      autoComplete: 'off',
      autoCapitalize: 'off',
      autoCorrect: 'off',
      spellCheck: !1,
    },
    notALinkMessage = isInFormatMenu ? linkEditMessages.enterWebAddress : linkEditMessages.notALink,
    problemShown =
      addressProblem !== null &&
      (<span role="alert">{addressProblem === 'tooLong' ? linkEditMessages.linkTooLong() : notALinkMessage()}</span>);
  if (isInFormatMenu)
    return <div className={'p-1 [[data-presentation=sheet]_&]:px-2'}><div className={isTextFolded ? 'hidden [[data-presentation=sheet]_&]:block' : void 0}><div className="flex"><FoldedFormulaBarLine icon="TextT" aria-label={linkEditMessages.text()} placeholder={linkEditMessages.text()} {...textFieldProps} /></div><div className="mx-1.5 mt-[3px] mb-1 border-t border-divider" /></div><span id={textId} hidden={!0}>{typedText}</span><div className="flex gap-2"><FoldedFormulaBarLine icon="Link" aria-label={linkEditMessages.link()} aria-invalid={problemShown !== !1} aria-describedby={problemShown !== !1 ? problemId : isTextFolded ? textId : void 0} {...addressFieldProps} /><TooltipGroup><div className="flex gap-0.5">{canRemoveLink(form, form.text) &&
                    <Button variant="ghost" size="sm" iconOnly={!0} icon="Disconnect" className={COARSE_CONTROL_SIZE} aria-label={linkEditMessages.removeLink()} onClick={() => onSaved(form.text, '')} />}<Button variant="ghost" size="sm" iconOnly={!0} icon="Check" className={COARSE_CONTROL_SIZE} aria-label={linkEditMessages.save()} disabled={!canSave || problemShown !== !1} onClick={save} /></div></TooltipGroup></div>{problemShown !== !1 &&
          <p id={problemId} className="ps-8 pe-2 pt-px pb-[5px] text-caption text-danger pointer-coarse:ps-11">{problemShown}</p>}</div>;
  return <div className="flex flex-col gap-md"><FieldRoot><FieldLabel>{linkEditMessages.text()}</FieldLabel><TextInput {...textFieldProps} /></FieldRoot><FieldRoot invalid={problemShown !== !1}><FieldLabel>{linkEditMessages.link()}</FieldLabel><TextInput {...addressFieldProps} />{problemShown !== !1 &&
            <FieldError match={!0}>{problemShown}</FieldError>}</FieldRoot><div className="flex justify-end gap-sm"><Button onClick={onShut}>{linkEditMessages.cancel()}</Button><Button variant="primary" disabled={!canSave} onClick={save}>{linkEditMessages.save()}</Button></div></div>;
}
export const NO_FOLDED_LINES: FoldedLines = {
  lineCountFolded: 0,
  lineCountFoldedInCard: 0,
  isFirstLineCut: false,
  widthOfFirstLine: 0,
};
export const FOLDED_LINE_RTL_PATTERN = /[\u0590-\u08FF\uFB1D-\uFDFF\uFE70-\uFEFC\u{10800}-\u{10FFF}\u{1E800}-\u{1EFFF}]/u;
export const firstLineWidthStyle = (width: number | null): { '--sheet-formula-first-line-width': string } | undefined =>
  width === null
    ? undefined
    : {
        '--sheet-formula-first-line-width': `${width}px`,
      };

export const FoldedFormulaBarLine = ({ icon, ...inputProps }: FoldedFormulaBarLineProps) =>
  <label className="group/line flex min-w-0 flex-1 cursor-text items-center gap-1"><span className="grid aspect-square h-control flex-none place-items-center text-muted group-focus-within/line:text-primary group-has-[[aria-invalid=true]]/line:text-danger pointer-coarse:h-10"><Icon name={icon} size="md" /></span><input {...inputProps} title={IS_ANDROID_SHEET_BROWSER && inputProps.value !== '' ? inputProps['aria-label'] : void 0} className="ui-reset h-control min-w-0 flex-1 truncate bg-transparent text-body text-primary outline-none placeholder:text-muted focus-visible:outline-hidden pointer-coarse:h-10" /></label>;

export const COARSE_CONTROL_SIZE = 'pointer-coarse:size-10';
