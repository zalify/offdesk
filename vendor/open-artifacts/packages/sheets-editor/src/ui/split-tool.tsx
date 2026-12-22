import * as React from 'react';
import { InFormatMenuContext } from './toolbar-tooltip.tsx';
import { swallowClicksForRef } from '../comments/mouse-around.ts';
export interface SplitToolProps {
  /** Gets the fieldset or the span, whichever is drawn. */
  ref: React.RefCallback<HTMLElement>;
  label: string;
  /** Whether the tool shows its own face; without one it is only a wrapper. */
  hasFace: boolean;
  children: React.ReactNode;
}
export function SplitTool({ ref, label, hasFace, children }: SplitToolProps) {
  let isPolishOn = React.useContext(InFormatMenuContext);
  let swallowingRef = React.useMemo(() => swallowClicksForRef(ref), [ref]);
  return hasFace
    ? <fieldset ref={swallowingRef} aria-label={label} data-has-face data-is-washed-as-one={isPolishOn || undefined} className="sheet-split-tool m-0 flex min-w-0 flex-none border-0 p-0">{children}</fieldset>
    : <span ref={ref} className="sheet-split-tool flex flex-none">{children}</span>;
}
