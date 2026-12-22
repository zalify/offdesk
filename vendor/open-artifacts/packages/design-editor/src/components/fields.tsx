/**
 * The Design inspector uses a 40px section header, an 80px label column
 * and 28px controls on a 32px row. Touch controls get a taller row.
 */

import { uiFormat, uiText } from '../i18n/locale.ts';
import { Combobox as BaseCombobox } from '@base-ui/react/combobox';
import { Select as BaseSelect } from '@base-ui/react/select';
import { Check, ChevronDown, Palette } from 'lucide-react';
import { forwardRef, useEffect, useId, useRef, useState, type ButtonHTMLAttributes, type CSSProperties, type PointerEvent as ReactPointerEvent, type ReactNode } from 'react';
import { cn, isComposingKey, useSelectAnnouncement, type SliderLook } from '@openartifactsai/ui';
import { historyKeyOf, stepLength } from '../lib/field-keys.ts';
import { DESIGN_ENTRY_WORDS, negativeSizeRefusal, refusesKey, settleField, stepField, type NumberFieldRule } from '../lib/number-field.ts';
import { announce } from '../services/announce.ts';
import { blurEndsCommitted, COMMITTED_ATTRIBUTE, endsCommitted } from '../lib/input-handoff.ts';
import { isSaveKey } from '../lib/physical-keys.ts';
import { setFromVariable } from '../lib/css-vars.ts';
import { redo, undo } from '../services/commands.ts';
import { ChromeMenu, ChromeMenuItem, ChromeMenuLabel, Tip } from '@openartifactsai/editor-kit/react';

/** A design-system color a color field offers (see services/design-systems.ts `useSystemSwatches`). */
export interface PSwatch {
  label: string;
  group: string;
  /** What picking it writes. */
  value: string;
  /** The color drawn on the swatch. */
  color: string;
}

/* --------------------------------- layout --------------------------------- */

/** A titled group of rows; groups after the first get a hairline on top. */
export function PSection({ title, action, children, className }: { title?: ReactNode; action?: ReactNode; children: ReactNode; className?: string }) {
  return (
    <section className={cn('border-t border-chrome-sep pb-2 first:border-t-0 has-[>header:only-child]:pb-0', !title && 'pt-2', className)}>
      {title ? (
        <header className="flex min-h-10 select-none items-center gap-1.5 py-1.5 pl-4 pr-3">
          <h3 className="min-w-0 flex-1 truncate text-[13px] font-medium leading-4 text-chrome-fg">{title}</h3>
          {action}
        </header>
      ) : null}
      {children}
    </section>
  );
}

/** Long labels can use two lines without moving the controls in adjacent rows. */
export function PRow({ label, children, className, title }: { label?: ReactNode; children: ReactNode; className?: string; title?: string }) {
  return (
    <div className={cn('grid min-h-8 grid-cols-[80px_minmax(0,1fr)] items-center gap-x-2 py-px pl-4 pr-3 text-[13px] leading-4 pointer-coarse:min-h-[38px]', className)}>
      <span className="line-clamp-2 min-w-0 select-none text-balance leading-[1.15] text-chrome-secondary [overflow-wrap:anywhere]" title={title ?? (typeof label === 'string' ? label : undefined)}>
        {label}
      </span>
      <div className="flex min-w-0 items-center gap-1.5">{children}</div>
    </div>
  );
}

/** A small muted note inside the panel. */
export function PNote({ children, className }: { children: ReactNode; className?: string }) {
  return <div className={cn('py-2 pl-4 pr-3 text-[12px] leading-[1.45] text-chrome-secondary', className)}>{children}</div>;
}

/* --------------------------------- fields --------------------------------- */

const FIELD =
  'h-7 min-w-0 rounded-[8px] bg-chrome-hover text-[13px] leading-4 text-chrome-fg outline-none transition-colors hover:bg-chrome-ring focus-within:ring-1 focus-within:ring-inset focus-within:ring-chrome-accent has-[:disabled]:opacity-50 pointer-coarse:h-8';

/** Fields fill their row unless given a width. */
const fill = (className?: string) => (className?.includes('w-[') ? null : 'w-full flex-1');

/** Props of {@link PInput}. */
export interface PInputProps {
  value: string;
  /** A size: a negative number changes nothing. */
  size?: boolean;
  onCommit: (value: string) => void;
  /** Clear feedback on a rejected draft when the user edits or discards it. */
  onDraftChange?(): void;
  placeholder?: string;
  /** A unit shown at the end ("px"). Bare numbers are committed with it. */
  unit?: string;
  /** A letter or icon at the start (X, W…). */
  prefix?: ReactNode;
  disabled?: boolean;
  className?: string;
  mono?: boolean;
  /** What an arrow key adds (Shift: ten times it, Alt: a tenth); 1 when not given. */
  step?: number;
  /** Lowest number: a value below it is held at it; at 0 or more a minus sign is refused. */
  min?: number;
  /** Highest number: a value above it is held at it. */
  max?: number;
  /** Takes a number only: other text changes nothing and is said so. */
  numeric?: boolean;
  /** The field's name in what is said about it; its label when not given. */
  name?: string;
  /** The written value when the one shown comes from a variable: said on the field. */
  source?: string;
  'aria-label'?: string;
}

/** The rule of a field with limits, or null for a plain text field. */
function numberRule({ min, max, unit, numeric }: Pick<PInputProps, 'min' | 'max' | 'unit' | 'numeric'>): NumberFieldRule | null {
  if (min === undefined && max === undefined && !numeric) return null;
  return { ...(min === undefined ? {} : { min }), ...(max === undefined ? {} : { max }), ...(unit === undefined ? {} : { unit }), ...(numeric ? { strict: true } : {}) };
}

/**
 * A text field that keeps a draft and commits on Enter or blur; Escape
 * reverts. Enter keeps the focus, with the text selected, so the next value
 * can be typed at once. Arrow keys step numbers (Shift: by 10); an empty
 * field steps from its placeholder. A field with limits holds a number
 * inside them, refuses a minus sign when it takes no negative numbers, and
 * says what it changed (see lib/number-field.ts). Undo and redo with nothing typed undo
 * the design, not the field's text. After Enter the field is committed:
 * canvas shortcuts with a modifier (⇧X, ⌘L, ⌘]) work from it until it is
 * typed in or left.
 */
export function PInput({ value, onCommit, onDraftChange, placeholder, unit, prefix, disabled, className, mono, step = 1, min, max, numeric, size, name, source, ...aria }: PInputProps) {
  const rule = numberRule({ min, max, unit, numeric });
  const width = fill(className);
  const describedBy = useId();
  const fromVariable = source ? setFromVariable(source) : undefined;
  const said = name ?? aria['aria-label'];
  const [draft, setDraft] = useState(value);
  const cancelled = useRef(false);
  const field = useRef<HTMLInputElement>(null);
  useEffect(() => {
    setDraft(value);
    // After an Enter the new value is selected again once it shows.
    const input = field.current;
    if (input && input.ownerDocument.activeElement === input) requestAnimationFrame(() => input.ownerDocument.activeElement === input && input.select());
  }, [value]);
  const commit = (text = draft) => {
    const refused = size ? negativeSizeRefusal(text, said) : null;
    if (refused) {
      setDraft(value);
      announce(refused);
      return;
    }
    if (rule) {
      const settled = settleField(text, rule, said);
      if (settled.kind === 'refuse') {
        setDraft(value);
        announce(settled.say);
        return;
      }
      if (settled.say) announce(settled.say);
      if (settled.shown !== text.trim()) setDraft(settled.shown);
      if (settled.shown !== value && settled.text !== value) onCommit(settled.text);
      return;
    }
    const trimmed = text.trim();
    const next = unit && /^-?\d*\.?\d+$/.test(trimmed) ? `${trimmed}${unit}` : trimmed;
    if (next !== value && trimmed !== value) onCommit(next);
  };
  return (
    <label className={cn(FIELD, width, 'flex items-center gap-1', prefix || !width ? 'px-2' : 'px-3', className)} title={fromVariable}>
      {prefix ? <span className="mr-0.5 shrink-0 text-chrome-secondary">{prefix}</span> : null}
      {fromVariable && !disabled ? (
        <span id={describedBy} className="sr-only">
          {fromVariable}
        </span>
      ) : null}
      <input
        ref={field}
        aria-label={aria['aria-label']}
        aria-describedby={fromVariable && !disabled ? describedBy : undefined}
        value={draft}
        placeholder={placeholder}
        disabled={disabled}
        spellCheck={false}
        onChange={(event) => {
          event.target.removeAttribute(COMMITTED_ATTRIBUTE);
          onDraftChange?.();
          setDraft(event.target.value);
        }}
        onBlur={(event) => {
          const doc = event.target.ownerDocument;
          if (blurEndsCommitted(doc.hasFocus(), doc.activeElement === event.target)) event.target.removeAttribute(COMMITTED_ATTRIBUTE);
          if (!cancelled.current) commit();
          cancelled.current = false;
        }}
        onKeyDown={(event) => {
          if (isComposingKey(event.nativeEvent)) return;
          const press = { key: event.key, code: event.code, meta: event.metaKey || event.ctrlKey, shift: event.shiftKey, alt: event.altKey };
          if (endsCommitted(press)) event.currentTarget.removeAttribute(COMMITTED_ATTRIBUTE);
          const history = historyKeyOf(event);
          if (rule && !press.meta && refusesKey(event.key, rule)) {
            event.preventDefault();
            announce(DESIGN_ENTRY_WORDS.minusKey(said));
          } else if (isSaveKey(press)) {
            // ⌘S: the value is written first; the editor then saves.
            commit();
            event.currentTarget.setAttribute(COMMITTED_ATTRIBUTE, '');
          } else if (history && draft === value) {
            event.preventDefault();
            if (history === 'undo') undo();
            else redo();
          } else if (event.key === 'Enter') {
            commit();
            event.currentTarget.select();
            // Committed: canvas shortcuts work from here until the field is typed in or left.
            event.currentTarget.setAttribute(COMMITTED_ATTRIBUTE, '');
          } else if (event.key === 'Escape') {
            cancelled.current = true;
            onDraftChange?.();
            setDraft(value);
            event.currentTarget.blur();
          } else if (event.key === 'ArrowUp' || event.key === 'ArrowDown') {
            const delta = (event.key === 'ArrowUp' ? 1 : -1) * (event.shiftKey ? 10 : event.altKey ? 0.1 : 1) * step;
            const result = rule ? stepField(draft, placeholder ?? '', delta, rule, said) : null;
            const stepped = rule ? (result?.text ?? null) : stepLength(draft, placeholder ?? '', delta, unit !== undefined);
            if (stepped === null) return;
            event.preventDefault();
            if (result?.say) announce(result.say);
            const shown = unit && stepped.endsWith(unit) ? stepped.slice(0, -unit.length) : stepped;
            setDraft(shown);
            commit(shown);
          }
        }}
        className={cn('h-full min-w-0 flex-1 bg-transparent outline-none placeholder:text-chrome-secondary', mono && 'font-mono text-[12px]')}
      />
      {unit && (!draft.trim() || /^-?\d*\.?\d+$/.test(draft.trim())) ? <span className="shrink-0 text-chrome-secondary">{unit}</span> : null}
    </label>
  );
}

/** Strips a unit for display in a {@link PInput} that shows it separately. */
export function withoutUnit(value: string | undefined, unit = 'px'): string {
  if (!value) return '';
  return value.endsWith(unit) && /^-?\d*\.?\d+$/.test(value.slice(0, -unit.length)) ? value.slice(0, -unit.length) : value;
}

/** Rounds a computed length ("39.5px") for a placeholder ("40"). */
export function roundPx(value: string | undefined): string {
  if (!value) return '';
  const n = Number.parseFloat(value);
  return Number.isFinite(n) && /px$/.test(value) ? String(Math.round(n * 10) / 10) : value;
}

/* --------------------------------- select --------------------------------- */

/** One option of {@link PSelect}. */
export interface POption {
  value: string;
  label: ReactNode;
  /** Group heading shown above the first option of a group. */
  group?: string;
  /** Rendered as a sample (font names in their own face). */
  style?: CSSProperties;
  /** A short word after the label, with a tip that explains it. */
  detail?: { text: string; tip: string };
}

const SELECT = 'flex cursor-default items-center gap-1.5 pl-3 pr-2 text-left aria-expanded:bg-chrome-ring data-[disabled]:opacity-50';

/** Plain and searchable selects share the same closed control. */
function SelectFace({ icon, label, muted }: { icon?: ReactNode; label: ReactNode; muted: boolean }) {
  return (
    <>
      {icon ? <span aria-hidden="true" className="shrink-0 text-chrome-muted [&_svg]:size-3.5">{icon}</span> : null}
      <span className={cn('min-w-0 flex-1 truncate', muted && 'text-chrome-secondary')}>{label}</span>
      <ChevronDown className="size-3.5 shrink-0 text-chrome-secondary" strokeWidth={1.75} />
    </>
  );
}

/** A select whose menu looks like the chrome menus. */
export function PSelect({
  value,
  options,
  onChange,
  placeholder = '—',
  icon,
  displayValue,
  disabled,
  className,
  source,
  ...aria
}: {
  value: string | null;
  options: POption[];
  onChange: (value: string) => void;
  placeholder?: ReactNode;
  icon?: ReactNode;
  /** A shorter name for the trigger when the menu also shows details. */
  displayValue?: ReactNode;
  disabled?: boolean;
  className?: string;
  /** The written value when the one shown comes from a variable: said on the field. */
  source?: string;
  'aria-label'?: string;
}) {
  const current = options.find((option) => option.value === value);
  const describedBy = useId();
  const fromVariable = source ? setFromVariable(source) : undefined;
  // The new value is said while the trigger has the focus (arrow keys on a closed select, or a pick).
  const announce = useSelectAnnouncement(current ? (typeof current.label === 'string' ? current.label : current.value) : (value ?? ''));
  let lastGroup: string | undefined;
  return (
    <BaseSelect.Root value={value} onValueChange={(next) => next !== null && onChange(next as string)} disabled={disabled}>
      <BaseSelect.Trigger
        {...announce}
        aria-label={aria['aria-label']}
        title={fromVariable}
        aria-describedby={fromVariable && !disabled ? describedBy : undefined}
        className={cn(FIELD, SELECT, fill(className), className)}
      >
        {fromVariable && !disabled ? (
          <span id={describedBy} className="sr-only">
            {fromVariable}
          </span>
        ) : null}
        <SelectFace icon={icon} label={displayValue ?? current?.label ?? (value || placeholder)} muted={!current} />
      </BaseSelect.Trigger>
      <BaseSelect.Portal>
        <BaseSelect.Positioner sideOffset={4} alignItemWithTrigger={false} className="z-[1000]">
          <BaseSelect.Popup className="max-h-[min(420px,var(--available-height))] min-w-[var(--anchor-width)] overflow-auto rounded-[14px] bg-chrome p-1.5 text-[13px] text-chrome-fg shadow-chrome-popup outline-none">
            <BaseSelect.List>
              {options.map((option) => {
                const heading = option.group && option.group !== lastGroup ? option.group : null;
                lastGroup = option.group;
                return (
                  <div key={`${option.group ?? ''}:${option.value}`}>
                    {heading ? <div className="px-2.5 pb-1 pt-2 text-[12px] font-medium text-chrome-muted first:pt-1">{heading}</div> : null}
                    <BaseSelect.Item
                      value={option.value}
                      className="flex h-7 cursor-default select-none items-center gap-2 rounded-[8px] pl-2 pr-2.5 outline-none data-[highlighted]:bg-chrome-hover"
                    >
                      <span className="flex size-4 shrink-0 items-center justify-center">
                        <BaseSelect.ItemIndicator>
                          <Check className="size-4 text-chrome-accent" strokeWidth={2.25} />
                        </BaseSelect.ItemIndicator>
                      </span>
                      <BaseSelect.ItemText className="truncate" style={option.style}>
                        {option.label}
                      </BaseSelect.ItemText>
                    </BaseSelect.Item>
                  </div>
                );
              })}
            </BaseSelect.List>
          </BaseSelect.Popup>
        </BaseSelect.Positioner>
      </BaseSelect.Portal>
    </BaseSelect.Root>
  );
}

/**
 * A {@link PSelect} with a search field over its list: typing narrows the
 * options by name, arrow keys move and Enter picks.
 */
export function PSearchSelect({
  value,
  options,
  onChange,
  placeholder = '—',
  icon,
  searchLabel = uiText('Search'),
  noMatches = uiText('No matches'),
  foundFor,
  footer,
  onOpenChange,
  disabled,
  className,
  ...aria
}: {
  value: string | null;
  options: POption[];
  onChange: (value: string) => void;
  placeholder?: ReactNode;
  icon?: ReactNode;
  /** Name and placeholder of the search field. */
  searchLabel?: string;
  /** Said when nothing matches the search. */
  noMatches?: string;
  /** An option for exactly what was typed, when no option matches it. */
  foundFor?: (typed: string) => POption | null;
  /** Below the list, inside the popup. */
  footer?: ReactNode;
  onOpenChange?: (open: boolean) => void;
  disabled?: boolean;
  className?: string;
  'aria-label'?: string;
}) {
  const [typed, setTyped] = useState('');
  const query = typed.trim().toLowerCase();
  const matches = (option: POption) => (typeof option.label === 'string' ? option.label : option.value).toLowerCase().includes(query);
  const found = foundFor && query && !options.some(matches) ? foundFor(typed.trim()) : null;
  const all = found ? [...options, found] : options;
  const byValue = new Map(all.map((option) => [option.value, option]));
  const current = value === null ? undefined : byValue.get(value);
  const nameOf = (item: string) => {
    const label = byValue.get(item)?.label;
    return typeof label === 'string' ? label : item;
  };
  return (
    <BaseCombobox.Root
      items={all.map((option) => option.value)}
      value={current ? value : null}
      onValueChange={(next: string | null) => next !== null && onChange(next)}
      itemToStringLabel={nameOf}
      inputValue={typed}
      onInputValueChange={(next) => setTyped(next)}
      onOpenChange={(open) => {
        if (!open) setTyped('');
        onOpenChange?.(open);
      }}
      autoHighlight
      disabled={disabled}
    >
      <BaseCombobox.Trigger
        aria-label={aria['aria-label']}
        className={cn(FIELD, SELECT, fill(className), className)}
      >
        <SelectFace icon={icon} label={current?.label ?? (value || placeholder)} muted={!current} />
      </BaseCombobox.Trigger>
      <BaseCombobox.Portal>
        <BaseCombobox.Positioner sideOffset={4} className="z-[1000]">
          <BaseCombobox.Popup className="flex max-h-[min(420px,var(--available-height))] min-w-[var(--anchor-width)] flex-col rounded-[14px] bg-chrome p-1.5 text-[13px] text-chrome-fg shadow-chrome-popup outline-none">
            <BaseCombobox.Input
              aria-label={searchLabel}
              placeholder={searchLabel}
              autoComplete="off"
              spellCheck={false}
              className={cn(FIELD, 'mb-1 shrink-0 px-3 placeholder:text-chrome-secondary')}
            />
            <BaseCombobox.Empty className="px-2.5 py-1.5 text-chrome-muted empty:hidden">{noMatches}</BaseCombobox.Empty>
            <BaseCombobox.List className="min-h-0 flex-1 overflow-y-auto">
              {(item: string) => (
                <BaseCombobox.Item
                  key={item}
                  value={item}
                  className="flex h-7 cursor-default select-none items-center gap-2 rounded-[8px] pl-2 pr-2.5 outline-none data-[highlighted]:bg-chrome-hover"
                >
                  <span className="flex size-4 shrink-0 items-center justify-center">
                    <BaseCombobox.ItemIndicator>
                      <Check className="size-4 text-chrome-accent" strokeWidth={2.25} />
                    </BaseCombobox.ItemIndicator>
                  </span>
                  <span className="truncate" style={byValue.get(item)?.style}>
                    {byValue.get(item)?.label ?? item}
                  </span>
                  {byValue.get(item)?.detail ? (
                    <span className="ml-auto shrink-0 pl-2 text-[11px] text-chrome-muted" title={byValue.get(item)!.detail!.tip}>
                      {byValue.get(item)!.detail!.text}
                      <span className="sr-only">. {byValue.get(item)!.detail!.tip}</span>
                    </span>
                  ) : null}
                </BaseCombobox.Item>
              )}
            </BaseCombobox.List>
            {footer}
          </BaseCombobox.Popup>
        </BaseCombobox.Positioner>
      </BaseCombobox.Portal>
    </BaseCombobox.Root>
  );
}

/* --------------------------------- color ---------------------------------- */

/** Converts any CSS color the browser understands to #rrggbb, or null. */
export function toHex(color: string | undefined): string | null {
  if (!color) return null;
  if (/^#[0-9a-f]{6}$/i.test(color)) return color.toLowerCase();
  if (/^#[0-9a-f]{3}$/i.test(color)) return `#${[...color.slice(1)].map((c) => c + c).join('')}`.toLowerCase();
  const rgb = /^rgba?\(\s*(\d+)[\s,]+(\d+)[\s,]+(\d+)(?:[\s,/]+([\d.]+%?))?\s*\)$/i.exec(color);
  if (!rgb) return null;
  if (rgb[4] !== undefined && Number.parseFloat(rgb[4]) === 0) return null;
  return `#${[rgb[1], rgb[2], rgb[3]].map((n) => Number(n).toString(16).padStart(2, '0')).join('')}`;
}

/** True when a computed color is fully transparent. */
export function isTransparent(color: string | undefined): boolean {
  return !color || color === 'transparent' || /rgba\([^)]*,\s*0\)$/.test(color) || /\/\s*0\)$/.test(color);
}

/** A 16px color well (opens the system picker) and the value as text. */
export function PColor({
  value,
  placeholder,
  inputClassName,
  onCommit,
  disabled,
  swatches,
  resolved,
  source,
  ...aria
}: {
  /** The value as written, or empty when not set. */
  value: string;
  /** The color a value written with a variable resolves to. */
  resolved?: string;
  /** The written value when it uses a variable: said on the field. */
  source?: string;
  /** The rendered color, shown when nothing is written. */
  placeholder?: string;
  /** Style the text field independently of the optional design-system menu. */
  inputClassName?: string;
  onCommit: (value: string) => void;
  disabled?: boolean;
  /** Design-system colors offered from a menu next to the field. */
  swatches?: readonly PSwatch[];
  'aria-label'?: string;
}) {
  const token = swatches?.find((swatch) => swatch.value === value);
  const literal = token?.color ?? resolved ?? /^\s*var\([^,]+,\s*([^)]+)\)\s*$/.exec(value)?.[1];
  const shown = literal ?? (value || placeholder || '');
  // Only a color the browser paints: a word like Mixed would leave the last color in the swatch.
  const paints = shown !== uiText('None') && !isTransparent(shown) && (typeof CSS === 'undefined' || CSS.supports('background', shown));
  const hex = toHex(literal ?? value) ?? toHex(placeholder) ?? '#000000';
  // A color from one variable reads as the variable's name; a fixed color typed over it replaces it.
  const named = token?.label ?? /^\s*var\(\s*--([\w-]+)\s*(?:,[^)]*)?\)\s*$/.exec(value)?.[1];
  const field = (
    <PInput
      className={inputClassName}
      value={named ?? value}
      source={source}
      placeholder={placeholder ? (toHex(placeholder) ?? placeholder) : uiText('None')}
      onCommit={onCommit}
      disabled={disabled}
      aria-label={aria['aria-label']}
      prefix={
        <span
          className="relative -ml-0.5 mr-0.5 block size-4 overflow-hidden rounded-[4px] shadow-[0_0_0_1px_var(--dc-field-ring)]"
          style={{
            background: paints ? shown : 'repeating-conic-gradient(var(--dc-selected) 0 25%, transparent 0 50%) 0 0 / 8px 8px',
          }}
        >
          <input
            type="color"
            value={hex}
            disabled={disabled}
            aria-label={aria['aria-label'] ? uiFormat`${aria['aria-label']} picker` : uiText('Color picker')}
            onChange={(event) => onCommit(event.target.value)}
            className="absolute inset-0 cursor-pointer opacity-0"
          />
        </span>
      }
    />
  );
  if (!swatches?.length) return field;
  const groups = [...new Set(swatches.map((swatch) => swatch.group))];
  return (
    <span className="flex min-w-0 flex-1 items-center gap-1">
      <span className="min-w-0 flex-1">{field}</span>
      <ChromeMenu
        align="end"
        className="max-h-[360px] w-[240px] overflow-y-auto"
        tip={{ label: token ? uiFormat`Token: ${token.label}` : uiText('Design system colors') }}
        trigger={
          <PIconButton label={uiFormat`${aria['aria-label'] ?? uiText('Color')}: design system colors`} pressed={Boolean(token)} disabled={disabled}>
            <Palette className="size-3.5" />
          </PIconButton>
        }
      >
        {groups.map((group) => (
          <div key={group}>
            {groups.length > 1 ? <ChromeMenuLabel>{group}</ChromeMenuLabel> : null}
            {swatches
              .filter((swatch) => swatch.group === group)
              .map((swatch) => (
                <ChromeMenuItem
                  key={`${group}:${swatch.label}`}
                  checked={swatch.value === value}
                  icon={<span className="block size-3.5 rounded-[4px] shadow-[inset_0_0_0_1px_rgb(0_0_0/0.12)]" style={{ background: swatch.color }} />}
                  onSelect={() => onCommit(swatch.value)}
                >
                  {swatch.label}
                </ChromeMenuItem>
              ))}
          </div>
        ))}
      </ChromeMenu>
    </span>
  );
}

/* --------------------------------- buttons -------------------------------- */

/** An icon button the height of a panel field. */
export const PIconButton = forwardRef<HTMLButtonElement, ButtonHTMLAttributes<HTMLButtonElement> & { pressed?: boolean; label: string }>(function PIconButton(
  { pressed, label, className, type = 'button', ...rest },
  ref,
) {
  return (
    <button
      ref={ref}
      type={type}
      aria-label={label}
      aria-pressed={pressed}
      className={cn(
        'inline-flex shrink-0 items-center justify-center rounded-[8px] text-chrome-secondary outline-none transition-colors hover:bg-chrome-hover hover:text-chrome-fg focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-chrome-accent disabled:pointer-events-none disabled:opacity-35',
        !className?.includes('size-') && 'size-7 pointer-coarse:size-8',
        pressed && 'bg-chrome-selected text-chrome-fg hover:bg-chrome-selected',
        className,
      )}
      {...rest}
    />
  );
});

/** {@link PIconButton} with a tooltip that also shows when it is disabled. */
export function PTipButton({ tip, shortcut, disabled, ...props }: Parameters<typeof PIconButton>[0] & { tip: ReactNode; shortcut?: string }) {
  // A disabled button gets no pointer events, so the tooltip hangs on a wrapper.
  return (
    <Tip label={tip} shortcut={shortcut} side="top">
      <span className="inline-flex">
        <PIconButton {...props} disabled={disabled} />
      </span>
    </Tip>
  );
}

/** A row of icon segments (one pressed). */
export function PSegments<T extends string>({
  value,
  options,
  onChange,
  disabled,
  className,
}: {
  value: T | null;
  options: { value: T; label: string; icon: ReactNode }[];
  onChange: (value: T) => void;
  disabled?: boolean;
  className?: string;
}) {
  return (
    <div role="radiogroup" className={cn('flex h-7 min-w-0 items-center rounded-[8px] bg-chrome-hover p-px pointer-coarse:h-8', disabled && 'opacity-50', className)}>
      {options.map((option) => (
        <button
          key={option.value}
          type="button"
          role="radio"
          aria-checked={value === option.value}
          aria-label={option.label}
          title={option.label}
          disabled={disabled}
          onClick={() => onChange(option.value)}
          className={cn(
            'flex h-full min-w-0 flex-1 items-center justify-center rounded-[7px] text-chrome-secondary outline-none hover:text-chrome-fg focus-visible:ring-1 focus-visible:ring-chrome-accent',
            value === option.value && 'bg-chrome shadow-[0_0_0_1px_var(--dc-field-ring)]',
          )}
        >
          {option.icon}
        </button>
      ))}
    </div>
  );
}

/** A panel text button (Reset, Save as defaults…). */
export function PButton({ primary, className, type = 'button', ...rest }: ButtonHTMLAttributes<HTMLButtonElement> & { primary?: boolean }) {
  return (
    <button
      type={type}
      className={cn(
        'inline-flex h-7 shrink-0 items-center justify-center gap-1.5 rounded-[8px] px-2.5 text-[13px] font-control outline-none transition-colors focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-chrome-accent disabled:opacity-40',
        primary ? 'bg-chrome-fg text-chrome hover:opacity-90' : 'text-chrome-fg shadow-[inset_0_0_0_1px_var(--dc-field-ring-strong)] hover:bg-chrome-hover',
        className,
      )}
      {...rest}
    />
  );
}

/** Tracks a drag on a resize handle; reports the pointer delta from the start. */
export function useDragResize(onMove: (delta: { dx: number; dy: number }) => void, onEnd?: () => void) {
  const start = useRef<{ x: number; y: number } | null>(null);
  return {
    onPointerDown(event: ReactPointerEvent<HTMLElement>) {
      event.preventDefault();
      event.currentTarget.setPointerCapture(event.pointerId);
      start.current = { x: event.clientX, y: event.clientY };
    },
    onPointerMove(event: ReactPointerEvent<HTMLElement>) {
      if (!start.current) return;
      onMove({ dx: event.clientX - start.current.x, dy: event.clientY - start.current.y });
    },
    onPointerUp(event: ReactPointerEvent<HTMLElement>) {
      if (!start.current) return;
      start.current = null;
      event.currentTarget.releasePointerCapture(event.pointerId);
      onEnd?.();
    },
  };
}

/** Use edge-aligned thumbs so both ends stay inside the full-height track. */
export const PANEL_SLIDER: SliderLook = {
  root: 'flex h-7 min-w-0 flex-1 items-center data-[disabled]:opacity-40 pointer-coarse:h-8',
  control: 'flex h-full w-full items-center',
  track: 'h-[calc(100%-4px)] w-full rounded-[8px] bg-chrome-hover',
  indicator: 'rounded-l-[8px] bg-chrome-ring-strong',
  thumb: 'h-6 w-5 rounded-[8px] bg-white shadow-[0_0_0_1px_var(--dc-field-ring),0_0_12px_rgb(0_0_0/0.08)] outline-none has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-chrome-accent pointer-coarse:h-7 pointer-coarse:w-6',
};
