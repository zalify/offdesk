/**
 * Notices that float over an editor: the corner that places them (see
 * `notice-corner.ts`) and the notice itself, a box the corner stacks with
 * the others in the window's end corner, the toasts under them.
 */

import { forwardRef, useCallback, useLayoutEffect, type HTMLAttributes, type ReactNode, type Ref } from 'react';
import { cn } from '@openartifactsai/ui';
import { NOTICE_ATTRIBUTE, NOTICE_BRIEF_ATTRIBUTE, addNotice, holdNoticeCorner, setNoticeStrip, useNoticeCornerState, type NoticeCornerParts } from './notice-corner.ts';

/**
 * Places the page's notices and toasts in the end corner while the editor
 * is shown, clear of `parts` (a constant: the corner keeps the first it is
 * given) and of a list `strip` px wide floating against the end edge.
 */
export function useNoticeCorner(parts: NoticeCornerParts, strip = 0): void {
  useLayoutEffect(() => holdNoticeCorner(parts), [parts]);
  useLayoutEffect(() => setNoticeStrip(strip), [strip]);
}

export interface NoticeProps extends HTMLAttributes<HTMLDivElement> {
  /** A short passing line: after the other notices, through to the pointer, left out when there is no room. */
  brief?: boolean;
  /** Classes that place it on a page without a notice corner. */
  placed?: string;
}

function assign(ref: Ref<HTMLDivElement> | undefined, node: HTMLDivElement | null): void {
  if (typeof ref === 'function') ref(node);
  else if (ref) ref.current = node;
}

/** A floating notice: the corner places it; until then it is not shown. */
export const Notice = forwardRef<HTMLDivElement, NoticeProps>(function Notice({ brief = false, placed, className, ...rest }, ref) {
  const on = useNoticeCornerState((state) => state.on);
  const join = useCallback(
    (node: HTMLDivElement | null) => {
      assign(ref, node);
      if (node === null || !on) return undefined;
      const leave = addNotice(node);
      return () => {
        leave();
        assign(ref, null);
      };
    },
    [on, ref],
  );
  const marks = on ? { [NOTICE_ATTRIBUTE]: '', ...(brief ? { [NOTICE_BRIEF_ATTRIBUTE]: '' } : {}) } : {};
  return <div {...rest} {...marks} ref={join} className={cn(className, !on && placed) || undefined} />;
});

export interface NoticeBannerProps extends Omit<HTMLAttributes<HTMLDivElement>, 'children'> {
  /** Before the words. */
  icon?: ReactNode;
  /** After the words: a button or two. */
  action?: ReactNode;
  children: ReactNode;
}

/** The card a notice shows: words, an icon before them and an action after; held to the room the corner gives, it scrolls. */
export function NoticeBanner({ icon, action, children, className, ...rest }: NoticeBannerProps): ReactNode {
  return (
    <div
      {...rest}
      data-notice-banner=""
      className={cn(
        'flex max-h-[var(--notice-room,none)] items-center gap-2 overflow-y-auto overscroll-contain rounded-[12px] bg-chrome px-3 py-2.5 text-[14px] leading-5 text-chrome-fg shadow-chrome',
        className,
      )}
    >
      {icon}
      <span className="min-w-0 flex-1">{children}</span>
      {action}
    </div>
  );
}
