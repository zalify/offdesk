/**
 * A row of icon choices, one of them picked: only the picked one (or the
 * first) is reached with Tab, and the arrow keys pick the next or previous
 * one, wrapping around. A choice that can be removed shows a small cross while
 * pointed at, focused or picked (not on touch screens), and Delete or
 * Backspace on it removes it, moving the focus to its neighbor.
 */

import { X } from 'lucide-react';
import type { KeyboardEvent, ReactNode } from 'react';
import { cn } from '@openartifactsai/ui';
import { ToolButton } from './chrome.tsx';

/** One choice: its value, name, icon, and what removing it is called when it can be removed. */
export interface RadioOption {
  value: string;
  label: string;
  icon: ReactNode;
  removeLabel?: string;
}

const PICKED = 'bg-chrome-pressed text-chrome-pressed-fg hover:bg-chrome-pressed';

/** How far each arrow key moves the pick. */
const STEPS: Readonly<Record<string, number>> = { ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1 };
/** The keys removing the focused choice. */
const REMOVE_KEYS: ReadonlySet<string> = new Set(['Delete', 'Backspace']);

/** `index` wrapped into 0 to `length` - 1. */
function wrapped(index: number, length: number): number {
  return ((index % length) + length) % length;
}

/** The choices as a radio group named `label`. */
export function RadioOptions({ label, options, value, onChange, onRemove, testid }: { label: string; options: readonly RadioOption[]; value: string | undefined; onChange: (value: string) => void; onRemove?: (value: string) => void; testid?: string }) {
  const picked = options.findIndex((option) => option.value === value);
  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    const radios = [...event.currentTarget.querySelectorAll<HTMLElement>('[role="radio"]')];
    const at = radios.indexOf(event.target as HTMLElement);
    if (onRemove && REMOVE_KEYS.has(event.key)) {
      if (at < 0) return;
      event.preventDefault();
      const doomed = options[at];
      if (!doomed?.removeLabel || event.repeat) return;
      radios[at > 0 ? at - 1 : at + 1]?.focus();
      onRemove(doomed.value);
      return;
    }
    const step = STEPS[event.key];
    if (step === undefined) return;
    event.preventDefault();
    const target = wrapped((picked < 0 ? at : picked) + step, options.length);
    const choice = options[target];
    if (choice === undefined || choice.value === value) return;
    onChange(choice.value);
    radios[target]?.focus();
  };
  return (
    <div role="radiogroup" aria-label={label} data-testid={testid} className="flex min-w-0 flex-wrap items-center gap-0.5" onKeyDown={onKeyDown}>
      {options.map((option, index) => {
        const checked = option.value === value;
        const radio = (
          <ToolButton
            key={option.value}
            size="lg"
            role="radio"
            aria-checked={checked}
            aria-keyshortcuts={option.removeLabel !== undefined && onRemove !== undefined ? 'Delete' : undefined}
            tabIndex={index === (picked >= 0 ? picked : 0) ? 0 : -1}
            label={option.label}
            icon={option.icon}
            className={cn(checked && PICKED)}
            onClick={() => {
              if (!checked) onChange(option.value);
            }}
          />
        );
        if (onRemove === undefined) return radio;
        return (
          <span key={option.value} className="group/cell relative inline-flex">
            {radio}
            {option.removeLabel !== undefined ? (
              <span className={cn('absolute -right-[7px] top-0 pointer-coarse:!hidden', checked ? 'flex' : 'hidden group-focus-within/cell:flex group-hover/cell:flex')}>
                <ToolButton
                  size="md"
                  tabIndex={-1}
                  label={option.removeLabel}
                  icon={<X aria-hidden="true" strokeWidth={2.5} />}
                  className="!size-3.5 !min-h-0 rounded-full bg-chrome p-0 shadow-chrome [&_svg]:!size-[9px]"
                  onClick={() => onRemove(option.value)}
                />
              </span>
            ) : null}
          </span>
        );
      })}
    </div>
  );
}
