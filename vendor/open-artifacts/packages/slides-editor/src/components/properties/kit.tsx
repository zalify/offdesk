/**
 * The properties panel's controls, in the editor chrome's look: sections
 * with a 40px header (title, then an optional action such as "+"), rows
 * with a 76px label column, 24px fields on a soft fill, segmented controls,
 * a 16px color well, switches and sliders.
 *
 * They take the same props as the UI kit's inspector controls, so a panel
 * section reads the same whichever look it is drawn with.
 */

import { uiFormat, uiText } from '../../i18n/locale.ts';
import { Collapsible } from '@base-ui/react/collapsible';
import { NumberField as BaseNumberField } from '@base-ui/react/number-field';
import { Popover as BasePopover, type PopoverRootChangeEventDetails } from '@base-ui/react/popover';
import { Select as BaseSelect } from '@base-ui/react/select';
import { Switch as BaseSwitch } from '@base-ui/react/switch';
import { Toggle } from '@base-ui/react/toggle';
import { ToggleGroup } from '@base-ui/react/toggle-group';
import { Check, ChevronDown, ChevronRight, ChevronUp, RotateCcw, X } from 'lucide-react';
import { Fragment, forwardRef, useEffect, useMemo, useRef, useState, type ButtonHTMLAttributes, type CSSProperties, type FocusEvent, type InputHTMLAttributes, type KeyboardEvent, type ReactNode, type RefObject } from 'react';
import { SliderInput as KitSlider, blurredWithWindow, cn, isComposingKey, shortcutLetter, tabbableElements, type SliderInputProps as KitSliderProps, type SliderLook } from '@openartifactsai/ui';
import { announce } from '@openartifactsai/editor-kit';
import { Tip } from '@openartifactsai/editor-kit/react';
import { CornerIcon, CornersIcon, SideIcon, SidesIcon, type CornerName, type SideName } from './icons.tsx';
import { captureNumberScrubPointer, SCRUBBED, useNumberScrubGesture } from '../../lib/number-scrub.ts';
import { NO_LANDING_ATTRIBUTE, NO_LANDING_MARK, ROW_ATTRIBUTE, ROW_MARK } from '../../lib/focus-landing.ts';
import { popoverTabTarget } from '../../lib/popover-focus.ts';
import { hasForeignText, isForeignKey, strictNumberText } from '../../lib/strict-number.ts';
import { commaIsDecimal, isMinusSign, notANumberMessage, numberLimitMessage, readTypedNumber, refusesMinus, settleTypedText, startsWithMinus, stepTypedText, type NumberLimit } from '@openartifactsai/ui/number-entry';

/* --------------------------------- layout --------------------------------- */

/** Props of {@link Section}. */
export interface SectionProps {
  title: ReactNode;
  children?: ReactNode;
  /** Controls at the header's end (a "+" that adds or reveals settings). */
  actions?: ReactNode;
  /** A collapsible section (closed unless `defaultOpen`), with a chevron at the end. */
  collapsible?: boolean;
  defaultOpen?: boolean;
  /** What a closed collapsible section holds, at the end of its header ("5 styles"); screen readers hear it after the title. */
  summary?: string;
}

/** A titled group of rows; sections after the first get a hairline on top. */
export function Section({ title, children, actions, collapsible = false, defaultOpen = !collapsible, summary }: SectionProps): ReactNode {
  if (collapsible) {
    return (
      <Collapsible.Root defaultOpen={defaultOpen} className="border-t border-chrome-sep first:border-t-0">
        {/* The heading holds the button: inside a button, a heading is no longer one to screen readers. */}
        <h3 className="text-[13px] font-[520] text-chrome-fg">
          <Collapsible.Trigger className="group flex min-h-10 w-full items-center gap-1 py-2 pl-4 pr-3 text-left outline-none focus-visible:bg-chrome-hover">
            <span className="min-w-0 flex-1 truncate">
              {title}
              {summary ? <span className="sr-only">{`, ${summary}`}</span> : null}
            </span>
            {summary ? (
              <span aria-hidden className="shrink-0 truncate text-[12px] font-normal text-chrome-muted group-data-[panel-open]:hidden">
                {summary}
              </span>
            ) : null}
            <ChevronRight className="size-4 text-chrome-muted transition-transform group-data-[panel-open]:rotate-90" strokeWidth={1.5} />
          </Collapsible.Trigger>
        </h3>
        <Collapsible.Panel className="flex min-w-0 flex-col pb-2">{children}</Collapsible.Panel>
      </Collapsible.Root>
    );
  }
  return (
    <section className="flex min-w-0 shrink-0 flex-col border-t border-chrome-sep pb-2 first:border-t-0">
      <header className="flex min-h-10 items-center gap-1 py-2 pl-4 pr-3">
        <h3 className="min-w-0 flex-1 truncate text-[13px] font-[520] text-chrome-fg">{title}</h3>
        {actions ? <div className="-my-1 flex items-center gap-0.5">{actions}</div> : null}
      </header>
      {children ? <div className="flex min-w-0 flex-col">{children}</div> : null}
    </section>
  );
}

/** Props of {@link Row}. */
export interface RowProps {
  label?: ReactNode;
  children: ReactNode;
  className?: string;
  /** Tooltip of the label (where the value comes from, what the row does). */
  tip?: string;
  /** Resets the row's own value; the button shows on hover while it is set (always on a touch screen). */
  onReset?: () => void;
  /** Name of the reset button (default "Reset {label}"). */
  resetLabel?: string;
}

/**
 * A row label beside a reset button on a touch screen, where the button always shows: one line that may break
 * anywhere, and up to two lines while the row is hovered or holds the focus.
 */
const COARSE_RESET_LABEL =
  '[@media(pointer:coarse)]:line-clamp-1 [@media(pointer:coarse)]:break-all [@media(pointer:coarse)]:group-hover/row:line-clamp-2 [@media(pointer:coarse)]:group-hover/row:[word-break:normal] [@media(pointer:coarse)]:group-hover/row:[overflow-wrap:anywhere] [@media(pointer:coarse)]:group-focus-within/row:line-clamp-2 [@media(pointer:coarse)]:group-focus-within/row:[word-break:normal] [@media(pointer:coarse)]:group-focus-within/row:[overflow-wrap:anywhere]';

/** One labelled row: 72px label, then the controls. Rows without a label span both columns. */
export function Row({ label, children, className, tip, onReset, resetLabel }: RowProps): ReactNode {
  if (label === undefined)
    return (
      <div {...ROW_MARK} className={cn('flex min-h-8 min-w-0 flex-wrap items-center gap-1.5 px-4 py-px', className)}>
        {children}
      </div>
    );
  return (
    <div {...ROW_MARK} className={cn('group/row grid min-h-8 min-w-0 grid-cols-[72px_minmax(0,1fr)] items-center gap-x-2 py-px pl-4 pr-3', className)}>
      <span className="flex min-w-0 items-center gap-0.5" title={tip}>
        {/* A long label takes a second line rather than being cut off. */}
        <span className={cn('line-clamp-2 min-w-0 break-words text-[12px] leading-[15px] text-chrome-muted', onReset && COARSE_RESET_LABEL)}>{label}</span>
        {onReset ? (
          <button
            type="button"
            {...NO_LANDING_MARK}
            aria-label={resetLabel ?? uiFormat`Reset ${typeof label === 'string' ? label : ''}`.trim()}
            title={resetLabel ?? uiFormat`Reset ${typeof label === 'string' ? label : ''}`.trim()}
            onClick={onReset}
            className="flex size-4 shrink-0 items-center justify-center rounded-[4px] text-chrome-muted opacity-0 outline-none hover:bg-chrome-hover hover:text-chrome-fg focus-visible:opacity-100 group-hover/row:opacity-100 group-focus-within/row:opacity-100 [@media(pointer:coarse)]:opacity-100"
          >
            <RotateCcw className="size-3" strokeWidth={1.75} />
          </button>
        ) : null}
      </span>
      <div className="flex min-w-0 items-center gap-1.5">{children}</div>
    </div>
  );
}

/** A small muted note inside the panel. */
export function Note({ children, className }: { children: ReactNode; className?: string }): ReactNode {
  return <p className={cn('px-4 py-1 text-[12px] leading-[1.45] text-chrome-muted', className)}>{children}</p>;
}

/* --------------------------------- fields --------------------------------- */

/** The look of a 24px field. */
export const FIELD =
  'h-6 min-w-0 rounded-[6px] bg-chrome-field text-[13px] text-chrome-fg outline-none shadow-[inset_0_0_0_1px_var(--chrome-field-ring)] transition-shadow hover:shadow-[inset_0_0_0_1px_var(--chrome-field-ring-strong)] focus-within:shadow-[inset_0_0_0_1px_var(--color-chrome-accent)] has-[:disabled]:opacity-50';

const INPUT = cn(FIELD, 'w-full px-2 placeholder:text-chrome-muted focus:shadow-[inset_0_0_0_1px_var(--color-chrome-accent)]');

/** A plain text input. */
export const TextInput = forwardRef<HTMLInputElement, InputHTMLAttributes<HTMLInputElement>>(function TextInput({ className, ...rest }, ref) {
  return <input ref={ref} className={cn(INPUT, className)} {...rest} />;
});

/** Props of {@link CommitInput}. */
export interface CommitInputProps extends Omit<InputHTMLAttributes<HTMLInputElement>, 'value' | 'onChange'> {
  value: string;
  /** Called on Enter or blur, only when the text changed. */
  onCommit: (value: string) => void;
  /**
   * Enter (with a mouse or trackpad) and ⌘S / Ctrl+S commit and keep the field, its text selected and marked
   * committed, so undo goes to the deck. On a touch screen Enter still leaves the field, closing the keyboard.
   * While the field has the focus and is not marked committed, a new value leaves what is being typed alone.
   */
  staysOnCommit?: boolean;
}

/** True when the main pointer is a finger (a touch screen). */
function coarsePointer(doc: Document): boolean {
  return doc.defaultView?.matchMedia('(pointer: coarse)').matches ?? false;
}

/** True for ⌘S / Ctrl+S (without Alt), on any keyboard layout. */
function isSaveChord(event: KeyboardEvent<HTMLInputElement>): boolean {
  return (event.metaKey || event.ctrlKey) && !event.altKey && shortcutLetter(event) === 's';
}

/** Takes a field back after the blur that committed it (unless the focus went elsewhere): text selected, marked committed. */
function stayCommitted(field: HTMLInputElement): void {
  const doc = field.ownerDocument;
  if (doc.activeElement !== null && doc.activeElement !== doc.body) return;
  field.focus({ preventScroll: true });
  field.select();
  field.setAttribute(SCRUBBED, '');
}

/** Drops the committed mark, unless the field only lost the focus with its window. */
function unmarkOnBlur(event: FocusEvent<HTMLInputElement>): void {
  if (!blurredWithWindow(event.currentTarget)) event.currentTarget.removeAttribute(SCRUBBED);
}

/** Selects a focused, committed field's text on the next frame (its text has just been replaced). */
function useSelectCommitted(field: RefObject<HTMLInputElement | null>, value: unknown, enabled: boolean): void {
  useEffect(() => {
    const el = field.current;
    if (!enabled || !el || el.ownerDocument.activeElement !== el || !el.hasAttribute(SCRUBBED)) return;
    const frame = requestAnimationFrame(() => el.select());
    return () => cancelAnimationFrame(frame);
  }, [field, value, enabled]);
}

/** A text input that keeps a draft and commits on Enter or blur; Escape reverts. */
export function CommitInput({ value, onCommit, staysOnCommit = false, className, ...rest }: CommitInputProps): ReactNode {
  const [draft, setDraft] = useState(value);
  const input = useRef<HTMLInputElement>(null);
  useEffect(() => {
    const el = input.current;
    if (staysOnCommit && el && el.ownerDocument.activeElement === el && !el.hasAttribute(SCRUBBED)) return;
    setDraft(value);
  }, [value, staysOnCommit]);
  useSelectCommitted(input, value, staysOnCommit);
  const commit = (): void => {
    if (draft !== value) onCommit(draft);
  };
  return (
    <input
      ref={input}
      className={cn(INPUT, className)}
      value={draft}
      onChange={(event) => setDraft(event.target.value)}
      onInput={(event) => event.currentTarget.removeAttribute(SCRUBBED)}
      onBlur={(event) => {
        unmarkOnBlur(event);
        commit();
      }}
      onKeyDown={(event) => {
        if (isComposingKey(event.nativeEvent)) return;
        const field = event.currentTarget;
        if (staysOnCommit && (isSaveChord(event) || (event.key === 'Enter' && !coarsePointer(field.ownerDocument)))) {
          field.blur();
          stayCommitted(field);
        } else if (staysOnCommit && event.key === 'Escape') {
          setDraft(value);
          queueMicrotask(() => field.select());
        } else if (event.key === 'Enter') {
          commit();
          event.currentTarget.blur();
        } else if (event.key === 'Escape') {
          setDraft(value);
          event.currentTarget.blur();
        }
      }}
      {...rest}
    />
  );
}

/**
 * `w-full`, unless the caller's classes set a width: `cn` joins classes
 * without resolving conflicts, so both would apply and CSS order would win.
 */
function fullWidth(className: string | undefined): string {
  return className && /(^|\s)w-/.test(className) ? '' : 'w-full';
}

/** Plain numbers: no grouping separators ("1664", not "1,664"). */
const NUMBER_FORMAT: Intl.NumberFormatOptions = { useGrouping: false, maximumFractionDigits: 3 };

/** Props of {@link NumberInput}. */
export interface NumberInputProps {
  value: number | null;
  /** Live updates while scrubbing or typing. */
  onChange?: (value: number | null) => void;
  /** Final value after typing (blur), scrub release or a step. */
  onCommit: (value: number | null) => void;
  /** A short label or icon at the start; dragging it scrubs the value. */
  label?: ReactNode;
  unit?: string;
  min?: number;
  max?: number;
  step?: number;
  placeholder?: string;
  className?: string;
  /** Up / down buttons while the field has focus (default true). */
  steppers?: boolean;
  disabled?: boolean;
  /** Tooltip of the field (why it is disabled, what it sets). */
  title?: string;
  /** The placeholder is the value in effect (inherited), drawn like a value. */
  inherited?: boolean;
  'aria-label'?: string;
  /**
   * Told when the field changed what was typed (held it at a bound, dropped a minus sign it refuses), with every
   * change in order, instead of the field announcing it.
   */
  onLimit?: (limits: readonly NumberLimit[]) => void;
  /**
   * Typed text that is no number in the field's unit (`3em`, `abc`) changes nothing, and the field says so; a
   * trailing `unit` is read (`10px`). Without it, keys a number does not use are not taken in.
   */
  strict?: boolean;
  /** As {@link CommitInputProps.staysOnCommit}. */
  staysOnCommit?: boolean;
}

/** A key a number field takes as typed: digits, signs, separators and spaces. */
const NUMBER_KEY = /^[0-9.,+\-\u2212\s\u00a0\u202f']$/;

/** The decimal separator numbers are shown with here. */
function decimalSeparator(): string {
  return new Intl.NumberFormat(undefined, NUMBER_FORMAT).formatToParts(1.5).find((part) => part.type === 'decimal')?.value ?? '.';
}

/** A number as the field shows it. */
function numberText(n: number): string {
  return new Intl.NumberFormat(undefined, NUMBER_FORMAT).format(n);
}

/**
 * Replaces a field's text as if it were typed, so the field's own input
 * handling takes it in. False when the browser cannot.
 */
function retype(field: HTMLInputElement, text: string): boolean {
  field.select();
  return document.execCommand('insertText', false, text);
}

/** A number field that commits on blur, Enter, a step or the end of a scrub; its label scrubs the value. */
export function NumberInput({ value, onChange, onCommit, label, unit, min, max, step = 1, placeholder, className, steppers = true, disabled, title, inherited = false, onLimit, strict = true, staysOnCommit = false, ...aria }: NumberInputProps): ReactNode {
  const [scrubbed, setScrubbed] = useState<number | null>(null);
  const last = useRef<number | null>(null);
  const input = useRef<HTMLInputElement>(null);
  /** Text the number field would not take in (expressions and units), shown in its place until settled. */
  const [foreign, setForeign] = useState<string | null>(null);
  /** Bumped to remount the number field, which drops the text it still holds after a text it could not read. */
  const [generation, setGeneration] = useState(0);
  const refocus = useRef(false);
  useEffect(() => {
    if (!refocus.current) return;
    refocus.current = false;
    input.current?.focus({ preventScroll: true });
    input.current?.select();
  }, [generation]);
  useSelectCommitted(input, value, staysOnCommit);
  const decimal = useMemo(decimalSeparator, []);
  const bounds = { min, max };
  const name = aria['aria-label'] ?? (typeof label === 'string' ? label : undefined);
  const tell = (limits: readonly NumberLimit[]): void => {
    if (limits.length === 0) return;
    if (onLimit) return onLimit(limits);
    announce(numberLimitMessage(limits, { name, unit, format: numberText, labels: { uiText, uiFormat } }));
  };
  /**
   * The value to pass on for one the field reports. Typed text with a refused minus sign keeps its number
   * without the sign (the field would hold it at the minimum), a decimal comma in a narrow field is read as
   * one (the field takes it for grouping); a typed value held at a limit is announced.
   */
  const typedValue = (next: number | null, reason: string, committed: boolean): number | null => {
    const text = input.current?.value;
    if (text === undefined || (reason !== 'input-change' && reason !== 'input-blur')) return next;
    const settled = settleTypedText(text, bounds, decimal);
    const decimalComma = decimal === '.' && text.includes(',') && commaIsDecimal(text, bounds);
    if (!settled || (!settled.limits.some((limit) => limit.reason === 'no-minus') && !decimalComma && settled.value !== next)) return next;
    if (committed) tell(settled.limits);
    return settled.value;
  };
  /**
   * In a strict field, settles typed text the number field cannot read: its number (in the field's unit), stepped by
   * `change`, is committed; anything else changes nothing and is said. False when the number field reads the text.
   */
  const settleForeign = (field: HTMLInputElement, change: number, keepFocus: boolean): boolean => {
    const text = field.value;
    if (!strict || text.trim() === '' || (!hasForeignText(text) && readTypedNumber(text, decimal) !== null)) return false;
    const body = strictNumberText(text, unit, decimal);
    const settled = body === null ? null : change === 0 ? settleTypedText(body, bounds, decimal) : stepTypedText(body, change, bounds, decimal);
    setForeign(null);
    refocus.current = keepFocus;
    setGeneration((n) => n + 1);
    if (!settled) {
      announce(notANumberMessage(name, unit, { uiText, uiFormat }));
      return true;
    }
    if (settled.value !== value) onCommit(settled.value);
    tell(settled.limits);
    return true;
  };
  const scrub = useNumberScrubGesture({
    value: value ?? Number.NaN,
    step,
    min,
    max,
    disabled,
    onScrub: (next) => {
      last.current = next;
      setScrubbed(next);
      onChange?.(next);
    },
    onScrubEnd: () => {
      const next = last.current;
      last.current = null;
      setScrubbed(null);
      if (next !== null && next !== value) onCommit(next);
      // The field takes the focus, so its keys (and undo, for this drag) are at hand.
      const field = input.current;
      if (!field || next === null || next === value) return;
      field.setAttribute(SCRUBBED, '');
      field.focus({ preventScroll: true });
    },
  });
  return (
    <BaseNumberField.Root
      key={generation}
      value={scrubbed ?? value}
      min={min}
      max={max}
      step={step}
      disabled={disabled}
      title={title}
      onValueChange={(next, details) => onChange?.(typedValue(next, details.reason, false))}
      onValueCommitted={(next, details) => onCommit(typedValue(next, details.reason, true))}
      format={NUMBER_FORMAT}
      className={cn(FIELD, 'group/num relative flex items-center', fullWidth(className), className)}
    >
      {label !== undefined ? (
        <span
          data-scrub=""
          onMouseDown={scrub}
          onPointerDown={captureNumberScrubPointer}
          className={cn(
            'flex h-full shrink-0 cursor-ew-resize items-center text-[11px] text-chrome-muted [&>svg]:size-3.5',
            // A word (“Col 1”) keeps its own width on one line; an icon sits in a square.
            typeof label === 'string' ? 'whitespace-nowrap pl-2 pr-1.5' : 'w-6 justify-center',
          )}
        >
          {label}
        </span>
      ) : null}
      <BaseNumberField.Input
        ref={input}
        placeholder={placeholder}
        aria-label={aria['aria-label']}
        {...(foreign !== null ? { value: foreign } : {})}
        onChange={(event) => {
          if (!strict) return;
          const text = event.currentTarget.value;
          if (hasForeignText(text)) {
            event.preventBaseUIHandler();
            setForeign(text);
          } else if (foreign !== null) {
            setForeign(null);
          }
        }}
        onInput={(event) => event.currentTarget.removeAttribute(SCRUBBED)}
        onBlur={(event) => {
          unmarkOnBlur(event);
          if (settleForeign(event.currentTarget, 0, false)) event.preventBaseUIHandler();
        }}
        onKeyDown={(event) => {
          if (event.nativeEvent.isComposing || event.keyCode === 229) return;
          const field = event.currentTarget;
          const arrow = (event.key === 'ArrowUp' || event.key === 'ArrowDown') && !event.ctrlKey && !event.metaKey;
          const amount = event.altKey ? 0.1 : event.shiftKey ? 10 : step;
          if (event.key === 'Enter' || (staysOnCommit && isSaveChord(event))) {
            if (settleForeign(field, 0, true)) {
              event.preventDefault();
              event.preventBaseUIHandler();
              return;
            }
            // Enter commits what was typed (the field commits on blur), keeping the focus.
            field.blur();
            if (!staysOnCommit) field.focus();
            else if (event.key !== 'Enter' || !coarsePointer(field.ownerDocument)) stayCommitted(field);
          } else if (event.key === 'Escape' && foreign !== null) {
            event.preventDefault();
            event.stopPropagation();
            event.preventBaseUIHandler();
            setForeign(null);
            refocus.current = true;
            setGeneration((n) => n + 1);
          } else if (strict && !event.ctrlKey && !event.metaKey && (isForeignKey(event.key) || (isMinusSign(event.key) && (field.selectionStart ?? 0) > 0))) {
            // Taken in, to be refused (or read with its unit) when it is committed.
            event.preventBaseUIHandler();
          } else if (refusesMinus(bounds) && isMinusSign(event.key) && !event.ctrlKey && !event.metaKey) {
            event.preventDefault();
            if (!event.repeat) tell([{ reason: 'no-minus', limit: min ?? 0 }]);
          } else if (!strict && event.key.length === 1 && !event.ctrlKey && !event.metaKey && !event.altKey && !NUMBER_KEY.test(event.key)) {
            event.preventDefault();
            if (!event.repeat) announce(uiFormat`Character ignored. ${name ?? uiText('This field')} takes only numbers.`);
          } else if (arrow && settleForeign(field, event.key === 'ArrowUp' ? amount : -amount, true)) {
            event.preventDefault();
            event.preventBaseUIHandler();
          } else if (arrow && refusesMinus(bounds) && startsWithMinus(field.value)) {
            // Left to the field, a step from "-5" would start at -5 and stop at the minimum.
            const stepped = stepTypedText(field.value, event.key === 'ArrowUp' ? amount : -amount, bounds, decimal);
            if (stepped === null) return;
            event.preventDefault();
            if (!retype(field, numberText(stepped.value))) onChange?.(stepped.value);
            onCommit(stepped.value);
            tell(stepped.limits);
          }
        }}
        onPaste={(event) => {
          const pasted = event.clipboardData.getData('text/plain');
          if (strict && hasForeignText(pasted)) {
            // Pasted as is, to be settled when it is committed.
            event.preventBaseUIHandler();
            return;
          }
          if (!refusesMinus(bounds)) return;
          const field = event.currentTarget;
          const text = field.value.slice(0, field.selectionStart ?? 0) + pasted + field.value.slice(field.selectionEnd ?? field.value.length);
          const settled = startsWithMinus(text) ? settleTypedText(text, bounds, decimal) : null;
          if (!settled) return;
          event.preventDefault();
          if (!retype(field, numberText(settled.value))) onChange?.(settled.value);
          tell(settled.limits);
        }}
        className={cn('h-full w-full min-w-0 bg-transparent text-[13px] tabular-nums text-chrome-fg outline-none', inherited ? 'placeholder:text-chrome-secondary' : 'placeholder:text-chrome-muted', label === undefined && 'pl-2')}
      />
      {unit ? <span className="shrink-0 pr-2 text-[12px] text-chrome-muted group-focus-within/num:hidden">{unit}</span> : null}
      {steppers ? (
        <span className="hidden h-full shrink-0 flex-col justify-center pr-0.5 group-focus-within/num:flex [@media(pointer:coarse)]:!hidden">
          <BaseNumberField.Increment tabIndex={-1} aria-label={uiText('Increase')} className="flex h-2.5 w-4 items-center justify-center rounded-[3px] text-chrome-muted hover:bg-chrome-hover hover:text-chrome-fg">
            <ChevronUp className="size-3" strokeWidth={2} />
          </BaseNumberField.Increment>
          <BaseNumberField.Decrement tabIndex={-1} aria-label={uiText('Decrease')} className="flex h-2.5 w-4 items-center justify-center rounded-[3px] text-chrome-muted hover:bg-chrome-hover hover:text-chrome-fg">
            <ChevronDown className="size-3" strokeWidth={2} />
          </BaseNumberField.Decrement>
        </span>
      ) : null}
    </BaseNumberField.Root>
  );
}

/** One choice of a {@link SelectInput} or {@link Segmented}. */
export interface Option<T extends string> {
  value: T;
  label: ReactNode;
  /** Accessible name / tooltip (icon-only segments need one). */
  title?: string;
  /** Muted text at the item's end (a size, a shortcut). */
  hint?: string;
  /** Style of the item's label (a font previewed in itself). */
  style?: CSSProperties;
  /** Icon before the label. */
  icon?: ReactNode;
  /** A header shown above the first item of each group. */
  group?: string;
  /** Unavailable, with the reason as its tooltip. */
  disabled?: boolean;
  reason?: string;
  /** A separator above this item. */
  separated?: boolean;
}

/** Props of {@link SelectInput}. */
export interface SelectInputProps<T extends string> {
  value: T | null;
  options: Option<T>[];
  onChange: (value: T) => void;
  placeholder?: string;
  className?: string;
  /** Shown before the value (an icon for the kind of value). */
  icon?: ReactNode;
  /** The trigger's text style (a font previewed in itself). */
  valueStyle?: CSSProperties;
  disabled?: boolean;
  /** Tooltip of the trigger (why it is disabled). */
  title?: string;
  /** The placeholder is the value in effect (inherited), drawn like a value. */
  inherited?: boolean;
  'aria-label'?: string;
}

/** A select whose list looks like the chrome menus. */
export function SelectInput<T extends string>({ value, options, onChange, placeholder = '—', className, icon, valueStyle, disabled, title, inherited = false, ...aria }: SelectInputProps<T>): ReactNode {
  const current = options.find((option) => option.value === value);
  return (
    <BaseSelect.Root value={value} disabled={disabled} onValueChange={(next) => next !== null && onChange(next as T)}>
      <BaseSelect.Trigger
        aria-label={aria['aria-label']}
        title={title}
        className={cn(FIELD, 'flex cursor-default items-center gap-1.5 pl-2 pr-[5px] text-left disabled:opacity-50', fullWidth(className), className)}
      >
        {icon ? <span className="flex shrink-0 text-chrome-muted [&>svg]:size-3.5">{icon}</span> : null}
        <span className={cn('min-w-0 flex-1 truncate', !current && (inherited ? 'text-chrome-secondary' : 'text-chrome-muted'))} style={current ? (valueStyle ?? current.style) : undefined}>
          {current?.label ?? placeholder}
        </span>
        <ChevronDown className="size-4 shrink-0 text-chrome-muted" strokeWidth={1.5} />
      </BaseSelect.Trigger>
      <BaseSelect.Portal>
        <BaseSelect.Positioner sideOffset={4} alignItemWithTrigger={false} className="z-[1000]">
          <BaseSelect.Popup className="max-h-[min(420px,var(--available-height))] min-w-[min(max(12rem,var(--anchor-width)),var(--available-width))] max-w-[min(360px,var(--available-width))] overflow-auto rounded-[14px] bg-chrome p-1.5 text-[13px] text-chrome-fg shadow-chrome-popup outline-none">
            <BaseSelect.List>
              {options.map((option, i) => {
                const header = option.group && option.group !== options[i - 1]?.group ? option.group : null;
                return (
                  <Fragment key={option.value}>
                    {option.separated && i > 0 ? <div role="separator" className="mx-2 my-1 h-px bg-chrome-sep" /> : null}
                    {header ? <div className="px-2 pb-1 pt-2 text-[11px] font-[520] text-chrome-muted first:pt-1">{header}</div> : null}
                    <BaseSelect.Item
                      value={option.value}
                      disabled={option.disabled}
                      title={option.disabled ? option.reason : option.title}
                      className="flex min-h-7 cursor-default select-none items-start gap-2 rounded-[8px] py-1 pl-2 pr-2.5 outline-none data-[disabled]:opacity-40 data-[highlighted]:bg-chrome-hover"
                    >
                      {/* A long name wraps; the check and icon stay level with its first line. */}
                      <span className="flex h-5 w-4 shrink-0 items-center justify-center">
                        <BaseSelect.ItemIndicator>
                          <Check className="size-4 text-chrome-accent" strokeWidth={2.25} />
                        </BaseSelect.ItemIndicator>
                      </span>
                      {option.icon ? <span className="flex h-5 shrink-0 items-center text-chrome-muted [&>svg]:size-4">{option.icon}</span> : null}
                      {/* The hint follows the name, and drops under it when the row has no room. */}
                      <span className="flex min-w-0 flex-1 flex-wrap items-baseline gap-x-3">
                        <BaseSelect.ItemText className="min-w-0 whitespace-normal break-words leading-5" style={option.style}>
                          {option.label}
                        </BaseSelect.ItemText>
                        {option.hint ? <span className="ml-auto min-w-0 break-words text-[12px] leading-5 tabular-nums text-chrome-muted">{option.hint}</span> : null}
                      </span>
                    </BaseSelect.Item>
                  </Fragment>
                );
              })}
            </BaseSelect.List>
          </BaseSelect.Popup>
        </BaseSelect.Positioner>
      </BaseSelect.Portal>
    </BaseSelect.Root>
  );
}

/** Props of {@link Segmented}. */
export interface SegmentedProps<T extends string> {
  value: T | null;
  options: Option<T>[];
  onChange: (value: T) => void;
  className?: string;
  /** Stacks the segments vertically (a vertical stack's justify control). */
  vertical?: boolean;
  'aria-label'?: string;
}

/** A row of segments, one pressed. */
export function Segmented<T extends string>({ value, options, onChange, className, vertical = false, ...aria }: SegmentedProps<T>): ReactNode {
  return (
    <ToggleGroup
      value={value === null ? [] : [value]}
      onValueChange={(next) => {
        const picked = next[0];
        if (picked !== undefined) onChange(picked as T);
      }}
      aria-label={aria['aria-label']}
      orientation={vertical ? 'vertical' : 'horizontal'}
      className={cn('flex items-center gap-0.5 rounded-[6px] bg-chrome-field p-px', vertical ? 'w-6 flex-col' : 'h-6 w-full', className)}
    >
      {options.map((option) => (
        <Toggle
          key={option.value}
          value={option.value}
          disabled={option.disabled}
          aria-label={option.title}
          title={option.disabled ? (option.reason ?? option.title) : option.title}
          className="flex h-[22px] min-w-0 flex-1 items-center justify-center rounded-[5px] px-1 text-[12px] in-data-[orientation=vertical]:w-[22px] in-data-[orientation=vertical]:flex-none text-chrome-muted outline-none hover:text-chrome-fg focus-visible:outline-2 focus-visible:outline-chrome-accent data-[disabled]:opacity-35 data-[pressed]:bg-chrome data-[pressed]:text-chrome-fg data-[pressed]:shadow-[0_0_0_1px_rgb(0_0_0/0.06),0_1px_2px_rgb(0_0_0/0.08)] [&>svg]:size-4"
        >
          {option.icon ?? option.label}
        </Toggle>
      ))}
    </ToggleGroup>
  );
}

/** Props of {@link SwitchInput}. */
export interface SwitchInputProps {
  checked: boolean;
  onChange: (checked: boolean) => void;
  'aria-label'?: string;
  disabled?: boolean;
}

/** An on/off switch. */
export function SwitchInput({ checked, onChange, disabled, ...aria }: SwitchInputProps): ReactNode {
  return (
    <BaseSwitch.Root
      checked={checked}
      disabled={disabled}
      onCheckedChange={(next) => onChange(next)}
      aria-label={aria['aria-label']}
      className="relative inline-flex h-4 w-7 shrink-0 items-center rounded-full bg-chrome-selected p-0.5 transition-colors data-[checked]:bg-chrome-accent disabled:opacity-40"
    >
      <BaseSwitch.Thumb className="size-3 rounded-full bg-white shadow transition-transform data-[checked]:translate-x-3" />
    </BaseSwitch.Root>
  );
}

/** Props of {@link CheckboxInput}. */
export interface CheckboxInputProps {
  checked: boolean;
  onChange: (checked: boolean) => void;
  id?: string;
  'aria-label'?: string;
  'aria-describedby'?: string;
  disabled?: boolean;
}

/** A 14px checkbox. */
export function CheckboxInput({ checked, onChange, disabled, id, ...aria }: CheckboxInputProps): ReactNode {
  return (
    <button
      type="button"
      role="checkbox"
      id={id}
      aria-checked={checked}
      aria-label={aria['aria-label']}
      aria-describedby={aria['aria-describedby']}
      disabled={disabled}
      onClick={() => onChange(!checked)}
      className={cn(
        'flex size-3.5 shrink-0 items-center justify-center rounded-[4px] outline-none focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-chrome-accent disabled:opacity-40',
        checked ? 'bg-chrome-accent text-white' : 'shadow-[inset_0_0_0_1px_var(--chrome-field-ring-strong)]',
      )}
    >
      {checked ? <Check className="size-3" strokeWidth={3} /> : null}
    </button>
  );
}

/** The kit slider in the chrome's look. */
const CHROME_SLIDER: SliderLook = {
  root: 'flex h-6 w-full items-center px-1 data-[disabled]:opacity-40',
  track: 'h-[3px] w-full rounded-full bg-chrome-selected',
  indicator: 'rounded-full bg-chrome-accent',
  thumb: 'size-3.5 rounded-full bg-white shadow-[0_0_0_1px_rgb(0_0_0/0.12),0_1px_3px_rgb(0_0_0/0.2)] outline-none focus-visible:outline-2 focus-visible:outline-chrome-accent',
};

/** Props of {@link SliderInput}. */
export type SliderInputProps = Omit<KitSliderProps, 'look'>;

/**
 * A horizontal slider in the chrome's look: the UI kit's, whose drag always
 * ends in one `onCommit` (also when the pointer is cancelled, or the slider
 * is disabled or removed mid-drag).
 */
export function SliderInput(props: SliderInputProps): ReactNode {
  return <KitSlider {...props} look={CHROME_SLIDER} />;
}

/* --------------------------------- buttons -------------------------------- */

/** Props of {@link IconButton}. */
export interface IconButtonProps extends Omit<ButtonHTMLAttributes<HTMLButtonElement>, 'children'> {
  label: string;
  icon: ReactNode;
  shortcut?: string;
  /** Pressed state. */
  active?: boolean;
  /** Accepted for compatibility with the UI kit; panel buttons are 24px. */
  size?: 'sm' | 'md' | 'lg';
  noTooltip?: boolean;
  /**
   * Why the button is disabled. The button then stays hoverable (it is
   * `aria-disabled`, and clicks do nothing) so its tooltip can say why.
   */
  reason?: string;
}

/** A 24px icon button for panel headers and rows. */
export const IconButton = forwardRef<HTMLButtonElement, IconButtonProps>(function IconButton(
  { label, icon, shortcut, active, size: _size, noTooltip, reason, disabled, onClick, className, type = 'button', ...rest },
  ref,
) {
  const explained = Boolean(disabled && reason);
  const button = (
    <button
      ref={ref}
      type={type}
      aria-label={label}
      aria-pressed={active === undefined ? undefined : active}
      disabled={explained ? undefined : disabled}
      aria-disabled={explained ? true : undefined}
      onClick={explained ? (event) => event.preventDefault() : onClick}
      className={cn(
        'inline-flex size-6 shrink-0 items-center justify-center rounded-[6px] text-chrome-secondary outline-none transition-colors hover:bg-chrome-hover hover:text-chrome-fg focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-chrome-accent disabled:pointer-events-none disabled:opacity-35 aria-disabled:cursor-default aria-disabled:opacity-35 aria-disabled:hover:bg-transparent [&>svg]:size-4',
        active && 'bg-chrome-selected text-chrome-fg hover:bg-chrome-selected',
        className,
      )}
      {...rest}
    >
      {icon}
    </button>
  );
  return noTooltip ? (
    button
  ) : (
    <Tip label={explained ? reason : label} shortcut={explained ? undefined : shortcut} side="top">
      {button}
    </Tip>
  );
});

/* ------------------------------ sides, corners ----------------------------- */

/** Four numbers in CSS order: top, right, bottom, left (or the corners from the top left, clockwise). */
export type Quad = [number, number, number, number];

const SIDE_NAMES: readonly SideName[] = ['top', 'right', 'bottom', 'left'];
const CORNER_NAMES: readonly CornerName[] = ['top-left', 'top-right', 'bottom-right', 'bottom-left'];
const SIDE_LABELS = [uiText('Top'), uiText('Right'), uiText('Bottom'), uiText('Left')];
const CORNER_LABELS = [uiText('Top left'), uiText('Top right'), uiText('Bottom right'), uiText('Bottom left')];
/** Where each part sits in the 2 × 2 grid: sides T R / B L, corners TL TR / BL BR. */
const GRID_ORDER = { sides: [0, 1, 2, 3], corners: [0, 1, 3, 2] } as const;

/** Why the per-part toggle can't fold the fields back into one. */
export const PARTS_DIFFER_REASON = uiText('The values differ \u2014 make them equal to use one field');

/** Props of {@link QuadRow}. */
export interface QuadRowProps {
  label: string;
  kind: 'sides' | 'corners';
  /** The four values, or null while the selection disagrees. */
  values: Quad | null;
  unit?: string;
  min?: number;
  max?: number;
  step?: number;
  /** Placeholder of the single field while nothing is set. */
  placeholder?: string;
  onCommit: (values: Quad) => void;
  /** Why the per-part toggle is unavailable (a shape strokes all round). */
  toggleDisabledReason?: string;
  onReset?: () => void;
  disabled?: boolean;
  title?: string;
}

/**
 * One value for all four sides (or corners), and a toggle that opens a
 * 2 × 2 grid to set each. While the parts differ the single field reads
 * "Per side" / "Per corner" and the grid can't be folded away.
 */
export function QuadRow({ label, kind, values, unit, min, max, step, placeholder = '0', onCommit, toggleDisabledReason, onReset, disabled, title }: QuadRowProps): ReactNode {
  const differ = values !== null && values.some((v) => v !== values[0]);
  const [open, setOpen] = useState(differ);
  useEffect(() => {
    if (differ) setOpen(true);
  }, [differ]);
  const per = kind === 'sides' ? uiText('Per side') : uiText('Per corner');
  const lower = label.toLowerCase();
  const reason = toggleDisabledReason ?? (open && differ ? PARTS_DIFFER_REASON : undefined);
  const labels = kind === 'sides' ? SIDE_LABELS : CORNER_LABELS;
  const single = values === null || differ ? null : values[0];
  return (
    <>
      <Row label={label} tip={title} onReset={onReset}>
        <NumberInput
          aria-label={label}
          value={single}
          placeholder={values === null ? uiText('Mixed') : differ ? per : placeholder}
          unit={unit}
          min={min}
          max={max}
          step={step}
          disabled={disabled}
          onCommit={(v) => v !== null && onCommit([v, v, v, v])}
        />
        <IconButton
          label={kind === 'sides'
            ? open ? uiFormat`Hide ${lower} per side` : uiFormat`Edit ${lower} per side`
            : open ? uiFormat`Hide ${lower} per corner` : uiFormat`Edit ${lower} per corner`}
          icon={kind === 'sides' ? <SidesIcon /> : <CornersIcon />}
          active={open}
          disabled={disabled || reason !== undefined}
          reason={reason}
          onClick={() => setOpen(!open)}
        />
      </Row>
      {open && toggleDisabledReason === undefined ? (
        <div className="grid grid-cols-2 gap-2 py-px pl-[96px] pr-[42px]">
          {GRID_ORDER[kind].map((i) => (
            <NumberInput
              key={i}
              aria-label={`${label} ${labels[i]!.toLowerCase()}`}
              title={labels[i]}
              label={kind === 'sides' ? <SideIcon side={SIDE_NAMES[i]!} /> : <CornerIcon corner={CORNER_NAMES[i]!} />}
              value={values === null ? null : values[i]!}
              placeholder={values === null ? uiText('Mixed') : placeholder}
              unit={unit}
              min={min}
              max={max}
              step={step}
              steppers={false}
              disabled={disabled}
              onCommit={(v) => {
                const base: Quad = values ? [...values] : [0, 0, 0, 0];
                base[i] = v ?? 0;
                onCommit(base);
              }}
            />
          ))}
        </div>
      ) : null}
    </>
  );
}

/* ------------------------------ popover field ------------------------------ */

/** Props of {@link PanelField}. */
export interface PanelFieldProps {
  /** The panel's title and the field's accessible name. */
  title: string;
  /** What the field shows (a summary of the value). */
  text: string;
  /** A swatch at the field's start (a shadow's color). */
  swatch?: string | null;
  children: ReactNode;
  disabled?: boolean;
  open?: boolean;
  onOpenChange?: (open: boolean) => void;
}

/** What {@link usePropertyPopover} gives a popover: its root's `onOpenChange`, and props of its popup. */
export interface PropertyPopover {
  onOpenChange: (open: boolean, details: PopoverRootChangeEventDetails) => void;
  popup: {
    ref: RefObject<HTMLDivElement | null>;
    initialFocus: () => HTMLElement | true;
    onKeyDown: (event: KeyboardEvent<HTMLDivElement>) => void;
  };
}

/**
 * How a property popover (a color, a shadow, a filter) takes the keyboard and the pointer: it opens on the first
 * field of its first row, Tab and Shift+Tab go round inside it, and a press outside it while one of its menus is
 * open closes only the menu.
 */
export function usePropertyPopover(open: boolean, setOpen: (open: boolean) => void): PropertyPopover {
  const ref = useRef<HTMLDivElement>(null);
  // Read as the press starts: by the time the popover hears of it, the same press has closed the menu.
  const menuOpenAtPress = useRef(false);
  useEffect(() => {
    if (!open) return;
    const onPress = (): void => {
      menuOpenAtPress.current = Boolean(ref.current?.querySelector('[aria-haspopup][aria-expanded="true"]'));
    };
    window.addEventListener('pointerdown', onPress, true);
    return () => window.removeEventListener('pointerdown', onPress, true);
  }, [open]);
  return {
    onOpenChange: (next, details) => {
      if (!next && details.reason === 'outside-press' && menuOpenAtPress.current) {
        details.cancel();
        return;
      }
      setOpen(next);
    },
    popup: {
      ref,
      initialFocus: () => {
        for (const row of ref.current?.querySelectorAll(`[${ROW_ATTRIBUTE}]`) ?? []) {
          const first = tabbableElements(row).find((el) => !el.hasAttribute(NO_LANDING_ATTRIBUTE));
          if (first) return first;
        }
        return true;
      },
      onKeyDown: (event) => {
        if (event.key !== 'Tab' || event.ctrlKey || event.metaKey || event.altKey || event.defaultPrevented) return;
        const root = event.currentTarget;
        const stops = tabbableElements(root);
        const active = root.ownerDocument.activeElement;
        const target = popoverTabTarget(stops.length, active instanceof HTMLElement ? stops.indexOf(active) : -1, event.shiftKey);
        const next = target === null ? undefined : stops[target];
        if (!next) return;
        event.preventDefault();
        next.focus();
        if (root.ownerDocument.activeElement !== next && stops.length > 1) root.focus({ preventScroll: true });
      },
    },
  };
}

/**
 * A field that opens a titled panel (a shadow, a filter, a transform):
 * the panel has the title and a close button on top, then its rows.
 */
export function PanelField({ title, text, swatch, children, disabled, open: controlled, onOpenChange }: PanelFieldProps): ReactNode {
  const [own, setOwn] = useState(false);
  const open = controlled ?? own;
  const setOpen = (next: boolean): void => {
    setOwn(next);
    onOpenChange?.(next);
  };
  const popover = usePropertyPopover(open, setOpen);
  return (
    <BasePopover.Root open={open} onOpenChange={popover.onOpenChange}>
      <BasePopover.Trigger
        disabled={disabled}
        aria-label={`${title}: ${text}`}
        className={cn(FIELD, 'flex w-full min-w-0 cursor-default items-center gap-1.5 pr-2 text-left disabled:opacity-50 data-[popup-open]:shadow-[inset_0_0_0_1px_var(--color-chrome-accent)]', swatch !== undefined ? 'pl-1' : 'pl-2')}
      >
        {swatch !== undefined ? <span className="size-4 shrink-0 rounded-[4px] shadow-[inset_0_0_0_1px_rgb(0_0_0/0.1)]" style={{ background: swatch ? `linear-gradient(${swatch}, ${swatch}), ${CHECKERBOARD}` : CHECKERBOARD }} /> : null}
        <span className="min-w-0 flex-1 truncate tabular-nums">{text}</span>
      </BasePopover.Trigger>
      <BasePopover.Portal>
        <BasePopover.Positioner side="left" align="start" sideOffset={8} collisionPadding={8} className="z-[1000]">
          <BasePopover.Popup {...popover.popup} className="w-64 rounded-[14px] bg-chrome pb-2 text-chrome-fg shadow-chrome-popup outline-none origin-[var(--transform-origin)] transition-[opacity,transform] duration-100 data-[ending-style]:opacity-0 data-[starting-style]:scale-95 data-[starting-style]:opacity-0">
            <div className="flex h-11 items-center gap-2 pl-4 pr-2">
              <BasePopover.Title className="min-w-0 flex-1 truncate text-[13px] font-[520]">{title}</BasePopover.Title>
              <BasePopover.Close aria-label={uiText('Close')} title={uiText('Close')} className="flex size-7 shrink-0 items-center justify-center rounded-[8px] text-chrome-secondary outline-none hover:bg-chrome-hover hover:text-chrome-fg focus-visible:outline-2 focus-visible:outline-chrome-accent">
                <X className="size-4" strokeWidth={1.5} />
              </BasePopover.Close>
            </div>
            <div className="flex flex-col">{children}</div>
          </BasePopover.Popup>
        </BasePopover.Positioner>
      </BasePopover.Portal>
    </BasePopover.Root>
  );
}

const CHECKERBOARD = 'repeating-conic-gradient(#ddd 0 25%, #fff 0 50%) 0 0 / 8px 8px';

/** Props of {@link Button}. */
export interface ButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: 'primary' | 'secondary' | 'ghost' | 'danger';
  /** Accepted for compatibility with the UI kit; panel buttons are 28px. */
  size?: 'sm' | 'md' | 'lg';
  icon?: ReactNode;
}

/** A panel text button. */
export const Button = forwardRef<HTMLButtonElement, ButtonProps>(function Button({ variant = 'secondary', size: _size, icon, className, children, type = 'button', ...rest }, ref) {
  return (
    <button
      ref={ref}
      type={type}
      className={cn(
        'inline-flex h-7 shrink-0 items-center justify-center gap-1.5 rounded-[8px] px-2.5 text-[13px] font-control outline-none transition-colors focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-chrome-accent disabled:pointer-events-none disabled:opacity-40 [&>svg]:size-3.5',
        variant === 'primary' && 'bg-chrome-accent text-white hover:brightness-110',
        variant === 'secondary' && 'text-chrome-fg shadow-[inset_0_0_0_1px_var(--chrome-field-ring-strong)] hover:bg-chrome-hover',
        variant === 'ghost' && 'text-chrome-fg hover:bg-chrome-hover',
        variant === 'danger' && 'text-danger hover:bg-danger/10',
        className,
      )}
      {...rest}
    >
      {icon}
      {children}
    </button>
  );
});
