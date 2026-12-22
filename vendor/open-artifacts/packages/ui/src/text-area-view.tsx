/**
 * Multi-line text: `TextArea`, a box that can grow with its text, and
 * `FieldTextArea`, the same with a label, a hint and an error under it.
 */
import { forwardRef, useCallback, useEffect, useId, useLayoutEffect, useRef, type ReactNode, type Ref, type TextareaHTMLAttributes } from 'react';
import { cn } from './cn.ts';
import { lineHeightPx, textAreaFit, typedDirection } from './text-area.ts';

/** Props of {@link TextArea}. */
export interface TextAreaProps extends TextareaHTMLAttributes<HTMLTextAreaElement> {
  /** Lines it shows; with `autosize`, the fewest it shows. */
  rows?: number;
  /** Whether the person can drag its height (default: `y`, `none` when it grows by itself). */
  resize?: 'none' | 'y';
  /** Grows with its text, from `rows` lines up to its `max-height`, then scrolls. */
  autosize?: boolean;
  size?: 'xs' | 'sm' | 'md';
  /** Takes the width it is given (default); `false`: as wide as its `cols`. */
  fullWidth?: boolean;
  /** No box: no border, fill or padding. */
  bare?: boolean;
}

const SIZE_CLASS: Record<NonNullable<TextAreaProps['size']>, string> = {
  xs: 'text-[11px] leading-4',
  sm: 'text-xs leading-4',
  md: 'text-[13px] leading-5',
};

function pixels(value: string): number {
  return Number.parseFloat(value) || 0;
}

/** Sets the field's height to fit its text (see {@link textAreaFit}). */
function fitHeight(field: HTMLTextAreaElement, rows: number): void {
  const view = field.ownerDocument.defaultView;
  if (!view) return;
  const style = view.getComputedStyle(field);
  field.style.height = 'auto';
  const fit = textAreaFit(
    {
      scrollHeight: field.scrollHeight,
      lineHeight: lineHeightPx(style.lineHeight, style.fontSize),
      padding: pixels(style.paddingTop) + pixels(style.paddingBottom),
      border: pixels(style.borderTopWidth) + pixels(style.borderBottomWidth),
      borderBox: style.boxSizing === 'border-box',
      maxHeight: style.maxHeight === 'none' ? Infinity : pixels(style.maxHeight),
    },
    rows,
  );
  field.style.height = `${fit.height}px`;
  field.style.overflowY = fit.scrolls ? 'auto' : 'hidden';
}

/** On a right-to-left page, the field runs the way its text starts (unless `dir` is given). */
function followTypedDirection(field: HTMLTextAreaElement): void {
  const direction = field.ownerDocument.documentElement.dir === 'rtl' ? typedDirection(field.value) : undefined;
  if (direction) field.setAttribute('dir', direction);
  else field.removeAttribute('dir');
}

function assignRef<T>(ref: Ref<T> | undefined, value: T | null): void {
  if (typeof ref === 'function') ref(value);
  else if (ref) ref.current = value;
}

/** A multi-line text box. */
export const TextArea = forwardRef<HTMLTextAreaElement, TextAreaProps>(function TextArea(
  { rows = 3, resize, autosize = false, size = 'md', fullWidth = true, bare = false, dir, className, value, onInput, ...rest },
  ref,
) {
  const own = useRef<HTMLTextAreaElement | null>(null);
  const setRef = useCallback(
    (node: HTMLTextAreaElement | null) => {
      own.current = node;
      assignRef(ref, node);
    },
    [ref],
  );
  const refresh = useCallback(() => {
    const field = own.current;
    if (!field) return;
    if (dir === undefined) followTypedDirection(field);
    if (autosize) fitHeight(field, rows);
  }, [autosize, rows, dir]);

  // A value set from outside (or a prop that changes the measure).
  useLayoutEffect(refresh, [refresh, value]);

  useEffect(() => {
    const field = own.current;
    const view = field?.ownerDocument.defaultView;
    if (!field || !view) return undefined;
    let frame = 0;
    const later = (): void => {
      view.cancelAnimationFrame(frame);
      frame = view.requestAnimationFrame(refresh);
    };
    // A form reset puts the text back after the event.
    const form = field.form;
    form?.addEventListener('reset', later);
    // The page's direction can change while the field is up.
    const pageDirection = new view.MutationObserver(refresh);
    pageDirection.observe(field.ownerDocument.documentElement, { attributes: true, attributeFilter: ['dir'] });
    let width = field.offsetWidth;
    const resized = new view.ResizeObserver(() => {
      if (field.offsetWidth === width) return;
      width = field.offsetWidth;
      later();
    });
    if (autosize) resized.observe(field);
    const fonts = field.ownerDocument.fonts;
    if (autosize) {
      fonts?.addEventListener('loadingdone', later);
      void fonts?.ready.then(later);
    }
    return () => {
      view.cancelAnimationFrame(frame);
      form?.removeEventListener('reset', later);
      pageDirection.disconnect();
      resized.disconnect();
      fonts?.removeEventListener('loadingdone', later);
    };
  }, [refresh, autosize]);

  return (
    <textarea
      ref={setRef}
      data-ui-field=""
      rows={rows}
      dir={dir}
      value={value}
      className={cn(
        'min-w-0 text-fg outline-none placeholder:text-fg-subtle',
        bare ? 'border-0 bg-transparent p-0' : 'rounded-control border border-line bg-surface-2 px-2 py-1 focus:border-accent focus:bg-surface',
        fullWidth ? 'w-full' : 'w-auto',
        (resize ?? (autosize ? 'none' : 'y')) === 'none' ? 'resize-none' : 'resize-y',
        SIZE_CLASS[size],
        className,
      )}
      onInput={(event) => {
        onInput?.(event);
        refresh();
      }}
      {...rest}
    />
  );
});

/** Props of {@link FieldTextArea}. */
export interface FieldTextAreaProps extends TextAreaProps {
  label: ReactNode;
  /** A line under the label that says more. */
  hint?: ReactNode;
  /** What is wrong with the text; marks the field invalid. */
  error?: ReactNode;
  /** Keeps room for this many lines of error even when there is none, so nothing moves when one shows. */
  reserveErrorLines?: number;
  /** Something is running on the text: the field waits, and takes the focus back after if it had it. */
  busy?: boolean;
}

/** A labelled multi-line text box with an optional hint and error. */
export const FieldTextArea = forwardRef<HTMLTextAreaElement, FieldTextAreaProps>(function FieldTextArea(
  { label, hint, error, reserveErrorLines = 0, busy = false, id, disabled, onFocus, onBlur, ...rest },
  ref,
) {
  const made = useId();
  const fieldId = id ?? made;
  const hintId = `${fieldId}-hint`;
  const errorId = `${fieldId}-error`;
  const field = useRef<HTMLTextAreaElement | null>(null);
  const setRef = useCallback(
    (node: HTMLTextAreaElement | null) => {
      field.current = node;
      assignRef(ref, node);
    },
    [ref],
  );
  // Whether the field had the focus; a blur caused by going busy does not count.
  const focused = useRef(false);
  const busyNow = useRef(busy);
  busyNow.current = busy;
  useEffect(() => {
    const node = field.current;
    if (busy || !node || !focused.current) return;
    const active = node.ownerDocument.activeElement;
    if (active === null || active === node.ownerDocument.body) node.focus();
  }, [busy]);
  const described = [hint ? hintId : null, error ? errorId : null].filter(Boolean).join(' ');
  return (
    <div className="flex min-w-0 flex-col gap-1">
      <label htmlFor={fieldId} className="text-xs text-fg-muted">
        {label}
      </label>
      {hint ? (
        <p id={hintId} className="text-xs text-fg-subtle">
          {hint}
        </p>
      ) : null}
      <TextArea
        ref={setRef}
        id={fieldId}
        disabled={disabled || busy}
        aria-busy={busy || undefined}
        aria-invalid={error ? true : undefined}
        aria-describedby={described || undefined}
        onFocus={(event) => {
          focused.current = true;
          onFocus?.(event);
        }}
        onBlur={(event) => {
          if (!busyNow.current) focused.current = false;
          onBlur?.(event);
        }}
        {...rest}
      />
      {error || reserveErrorLines > 0 ? (
        <p id={errorId} className="text-xs leading-4 text-danger" style={reserveErrorLines > 0 ? { minHeight: `${reserveErrorLines}rem` } : undefined}>
          {error}
        </p>
      ) : null}
    </div>
  );
});
