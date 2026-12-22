/**
 * "Need more room?": once in this browser, when the window has room for a wider page (on opening a wide window, or when
 * it grows), a tip by the zoom button offers to make the page wide. It waits while the person is busy (typing, a menu or
 * dialog open) and gives up after a few tries.
 */
import { announce } from '@openartifactsai/editor-kit';
import { ChromePopover } from '@openartifactsai/editor-kit/react';
import { Button } from '@openartifactsai/ui';
import { X } from 'lucide-react';
import { type ReactNode, useEffect, useState } from 'react';
import { displayOf, getDocs, useDisplay } from '../app/store.ts';
import { writeDisplay } from './display.ts';
import { GREW, TRIES, WAIT, type WideTipTrigger, wideTipDue } from './wide-tip.ts';
import { useZoom } from './zoom.ts';

const DONE = 'open-artifacts.docs.wide-tip-done';
function shownBefore(): boolean {
  try {
    return globalThis.localStorage?.getItem(DONE) === '1';
  } catch {
    return true;
  }
}

function markShown(): void {
  try {
    globalThis.localStorage?.setItem(DONE, '1');
  } catch {
    // Shown again in a later page, at most.
  }
}

/** The person is in the middle of something: typing, or a menu, dialog or notice is up. */
function busy(): boolean {
  if (document.querySelector('[role="menu"], [role="dialog"], [role="alertdialog"]')) return true;
  return document.activeElement?.matches('input, textarea, [contenteditable="true"]') === true;
}

const pane = (): number => document.querySelector<HTMLElement>('[data-doc-scroll]')?.clientWidth ?? window.innerWidth;

const zoomButton = (): HTMLElement | null => document.querySelector<HTMLElement>('[data-testid="doc-zoom"]');

export function WideTip({ editable }: { editable: boolean }): ReactNode {
  const wide = useDisplay().pageWidth === 'wide';
  const [open, setOpen] = useState(false);

  useEffect(() => {
    if (!editable || shownBefore()) return;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let shown = false;
    const consider = (trigger: WideTipTrigger, tries = TRIES) => {
      clearTimeout(timer);
      timer = setTimeout(() => {
        const due = wideTipDue(trigger, { done: shown || shownBefore(), wide: displayOf(getDocs().project?.display).pageWidth === 'wide', zoom: useZoom.getState().zoom, pane: pane() });
        if (!due || !zoomButton()?.getClientRects().length) return;
        if (document.visibilityState === 'visible' && !busy()) {
          shown = true;
          markShown();
          setOpen(true);
        } else if (tries > 1) consider(trigger, tries - 1);
      }, WAIT[trigger]);
    };
    consider('open');
    let before = { outer: window.outerWidth, inner: pane() };
    let settle: ReturnType<typeof setTimeout> | undefined;
    const onResize = () => {
      setOpen(false);
      clearTimeout(settle);
      settle = setTimeout(() => {
        const now = { outer: window.outerWidth, inner: pane() };
        if (now.outer === before.outer && now.inner - before.inner >= GREW) consider('room');
        before = now;
      }, 300);
    };
    window.addEventListener('resize', onResize);
    return () => {
      clearTimeout(timer);
      clearTimeout(settle);
      window.removeEventListener('resize', onResize);
    };
  }, [editable]);

  useEffect(() => {
    if (wide) setOpen(false);
  }, [wide]);

  if (!open) return null;
  return (
    <ChromePopover
      open
      onOpenChange={next => setOpen(next)}
      trigger={<span hidden />}
      anchor={zoomButton()}
      side="bottom"
      align="end"
      label="Need more room?"
      initialFocus={false}
      className="max-w-72 p-3"
    >
      <div className="flex items-start gap-2" data-testid="wide-tip">
        <div className="min-w-0 flex-1">
          <p className="text-[13px] font-medium">Need more room?</p>
          <p className="mt-1 text-[13px] text-chrome-muted">Make the page wide from the zoom menu. Everyone sees the wider page.</p>
        </div>
        <button type="button" aria-label="Close" className="rounded p-0.5 text-chrome-muted hover:bg-chrome-hover" onClick={() => setOpen(false)}>
          <X className="size-4" strokeWidth={1.75} />
        </button>
      </div>
      <div className="mt-3 flex justify-end">
        <Button
          size="sm"
          variant="primary"
          data-testid="wide-tip-action"
          onClick={() => {
            setOpen(false);
            announce('Page is wide');
            void writeDisplay('pageWidth', 'wide');
          }}
        >
          Make page wide
        </Button>
      </div>
    </ChromePopover>
  );
}
