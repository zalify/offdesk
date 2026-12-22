import type { ReactElement, ReactNode } from 'react';

/**
 * A label and its control on one line of a Properties section. Labels share one width and are cut short past it;
 * `whole` lets a label that must read in full (a word with nothing to cut) take the room it needs.
 */
export function PanelRow({ label, whole = false, children }: { label: string; whole?: boolean; children: ReactNode }): ReactElement {
  return (
    <div className="flex min-w-0 items-center gap-2">
      <span className={whole ? 'min-w-14 shrink-0 text-xs whitespace-nowrap text-chrome-muted' : 'w-14 shrink-0 truncate text-xs text-chrome-muted'}>{label}</span>
      <div className="flex min-w-0 flex-1 items-center gap-1.5">{children}</div>
    </div>
  );
}
