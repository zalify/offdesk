import { uiText } from '../i18n/locale.ts';
import type { ReactElement } from 'react';
import { ChevronDown } from 'lucide-react';
import { ChromeMenu, ChromeMenuItem } from '@openartifactsai/editor-kit/react';
import { fontSizeChoices } from '@openartifactsai/ui';

const LABEL = uiText('Common sizes');

/** A caret beside a font-size field: picks one of the common sizes (the current one checked). */
export function FontSizes({ current, min, max, disabled, onPick }: { current: number | undefined; min?: number; max?: number; disabled?: boolean; onPick(size: number): void }): ReactElement {
  return (
    <ChromeMenu
      side="bottom"
      align="end"
      tip={{ label: LABEL, side: 'top' }}
      trigger={
        <button type="button" aria-label={LABEL} disabled={disabled} tabIndex={-1} data-font-sizes="" className="flex h-7 shrink-0 items-center rounded-md px-0.5 text-chrome-muted outline-none hover:bg-chrome-hover hover:text-chrome-fg focus-visible:outline-2 focus-visible:outline-chrome-focus disabled:opacity-50">
          <ChevronDown className="size-4" strokeWidth={1.75} />
        </button>
      }
    >
      <div className="max-h-[17rem] overflow-y-auto tabular-nums">
        {fontSizeChoices(current, min, max).map((size) => (
          <ChromeMenuItem key={size} checked={size === current} onSelect={() => size !== current && onPick(size)}>
            {String(size)}
          </ChromeMenuItem>
        ))}
      </div>
    </ChromeMenu>
  );
}
