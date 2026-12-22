import { useLayoutEffect, useRef, type ReactElement } from 'react';
import { Section, type SectionProps } from '@openartifactsai/ui';
import { focusSectionHead, useSectionFold } from './folds.ts';

/**
 * A panel section whose fold is kept under `fold` while the page is open. When a change takes away the control that
 * had the focus, the focus goes to the section's head instead of the page.
 */
export function FoldSection({ fold, ...props }: Omit<SectionProps, 'open' | 'onOpenChange' | 'defaultOpen'> & { fold: string }): ReactElement {
  const box = useRef<HTMLDivElement | null>(null);
  const hadFocus = box.current !== null && box.current.contains(document.activeElement);
  useLayoutEffect(() => {
    if (hadFocus) focusSectionHead(box.current?.querySelector('[data-ui-section]') ?? null);
  });
  return (
    <div ref={box} className="contents" data-fold={fold}>
      <Section {...props} {...useSectionFold(fold)} />
    </div>
  );
}
