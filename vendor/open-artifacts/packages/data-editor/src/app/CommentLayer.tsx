/**
 * Comment pins over the page, the open card or composer, and the list of
 * every comment. Pins sit at their target's top-right corner and move with
 * scrolling, resizing and the page's own changes. In comment mode, the marks
 * of the comment being written (the kit's drawing layer, which fills the
 * window as the pins do, cut to the page's scroller) and the annotation
 * toolbar at the bottom of the page's scroller.
 */

import { useCallback, useEffect, useMemo, useState, type ReactElement } from 'react';
import { AllComments, AnnotateLayer, AnnotateToolbar, CommentPins, CommentPopover, CommentsLayer, ThreadCard, type AgentBadge } from '@openartifactsai/editor-kit/react';
import type { PinPlace } from '@openartifactsai/editor-kit';
import { useAgentActivity } from '../platform/agent-activity.ts';
import { pageComments, useComments, type PageAnchor } from './comments.ts';
import { findTarget, pinPoint, ROOT_ID } from './comment-targets.ts';
import { COMMENTS_HINT } from './words.ts';

const CAMERA = { x: 0, y: 0, zoom: 1 };
const LIST_TOP = 56;
/** The page's scroller, whose box the marks are cut to and the toolbar sits at the bottom of. */
const CONTENT = '[data-dash-content]';
/** The Ask box sits at the bottom centre too: the toolbar goes above it, this far. */
const ASK_BOX = '.dash-ask-box';
const ABOVE_ASK_GAP = 8;

interface ContentBox {
  left: number;
  top: number;
  width: number;
  height: number;
  /** Room kept at the bottom (the Ask box's). */
  bottom: number;
}

/** The box the page's scroller shows (without its scrollbar), in window pixels, kept as it moves and resizes. */
function useContentBox(revision: number): ContentBox | null {
  const [box, setBox] = useState<ContentBox | null>(null);
  const measure = useCallback(() => {
    const content = document.querySelector<HTMLElement>(CONTENT);
    if (content === null) return setBox(null);
    const rect = content.getBoundingClientRect();
    const ask = document.querySelector(ASK_BOX)?.getBoundingClientRect();
    const next = {
      left: rect.left + content.clientLeft,
      top: rect.top + content.clientTop,
      width: content.clientWidth,
      height: content.clientHeight,
      bottom: ask && ask.height > 0 ? Math.max(0, rect.bottom - ask.top + ABOVE_ASK_GAP) : 0,
    };
    setBox((last) =>
      last && last.left === next.left && last.top === next.top && last.width === next.width && last.height === next.height && last.bottom === next.bottom ? last : next,
    );
  }, []);
  useEffect(() => {
    measure();
    const content = document.querySelector(CONTENT);
    if (content === null) return;
    // The side panel opening narrows the scroller without the window changing.
    const observer = new ResizeObserver(measure);
    observer.observe(content);
    return () => observer.disconnect();
  }, [measure]);
  useEffect(measure, [revision, measure]);
  return box;
}

/**
 * The annotation tools in comment mode: the marks being drawn (over the window, as the pins are, cut to the page's
 * scroller so they never cover the toolbar above it), and the toolbar, at the bottom of the scroller.
 */
function DashMarks({ revision, viewport }: { revision: number; viewport: { width: number; height: number } }): ReactElement | null {
  const on = useComments((s) => s.on);
  const box = useContentBox(revision);
  const annotate = pageComments.annotate;
  if (!on || !annotate || !pageComments.canComment() || box === null) return null;
  const clip = `inset(${box.top}px ${Math.max(0, viewport.width - box.left - box.width)}px ${Math.max(0, viewport.height - box.top - box.height)}px ${box.left}px)`;
  return (
    <>
      <div className="dash-annotate-marks" data-dash-annotate-marks="" style={{ clipPath: clip }}>
        <AnnotateLayer annotate={annotate} />
      </div>
      <div className="dash-annotate-seat" style={{ left: box.left, top: box.top, width: box.width, height: Math.max(0, box.height - box.bottom) }}>
        <AnnotateToolbar comments={pageComments} className="dash-annotate-bar" />
      </div>
    </>
  );
}

function useWindowSize(): { width: number; height: number } {
  const [size, setSize] = useState(() => ({ width: window.innerWidth, height: window.innerHeight }));
  useEffect(() => {
    const resize = (): void => setSize({ width: window.innerWidth, height: window.innerHeight });
    window.addEventListener('resize', resize);
    return () => window.removeEventListener('resize', resize);
  }, []);
  return size;
}

/** A number that changes whenever the page may have moved under the pins. */
function useLayoutRevision(): number {
  const [revision, setRevision] = useState(0);
  useEffect(() => {
    let frame = 0;
    const bump = (): void => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => setRevision((n) => n + 1));
    };
    const observer = new MutationObserver(bump);
    const watch = (): void => {
      const root = document.getElementById(ROOT_ID);
      if (root !== null) observer.observe(root, { subtree: true, childList: true, attributes: true, characterData: true });
    };
    watch();
    const outer = new MutationObserver(() => {
      observer.disconnect();
      watch();
      bump();
    });
    outer.observe(document.body, { childList: true });
    window.addEventListener('scroll', bump, { capture: true, passive: true });
    window.addEventListener('resize', bump);
    return () => {
      cancelAnimationFrame(frame);
      observer.disconnect();
      outer.disconnect();
      window.removeEventListener('scroll', bump, { capture: true });
      window.removeEventListener('resize', bump);
    };
  }, []);
  return revision;
}

export function useAgentBadge(): AgentBadge {
  const available = useAgentActivity((s) => s.available);
  const name = useAgentActivity((s) => s.name);
  const wakesIdle = useAgentActivity((s) => s.wakesIdle);
  const unowned = useAgentActivity((s) => s.unowned);
  return useMemo(() => ({ available, name, wakesIdle, ...(unowned ? { unowned: true } : {}) }), [available, name, wakesIdle, unowned]);
}

export function CommentLayer(): ReactElement | null {
  const available = useComments((s) => s.available);
  const active = useComments((s) => s.active);
  const listOpen = useComments((s) => s.listOpen);
  const threads = useComments((s) => s.threads);
  const viewport = useWindowSize();
  const revision = useLayoutRevision();
  const agent = useAgentBadge();
  const place = useCallback(
    (anchor: PageAnchor): PinPlace | null => {
      const el = findTarget(document, anchor.selector);
      const at = el === null ? null : pinPoint(el, window);
      return at === null ? null : { world: at, state: 'ok' };
    },
    // `revision` changes whenever the page moved.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [revision],
  );
  if (!available) return null;
  const found = active === null ? undefined : threads.find((t) => t.id === active);
  // One on the whole dashboard opens by the list (`AllComments`).
  const unplaced = found !== undefined && !pageComments.isWhole(found) && place(pageComments.anchorOf(found)) === null && !listOpen ? found : undefined;
  const close = (): void => {
    const state = useComments.getState();
    state.setDraft(null);
    state.setActive(null);
  };
  return (
    <div className="dash-comment-layer" data-uncommentable="">
      <DashMarks revision={revision} viewport={viewport} />
      <CommentPins comments={pageComments} camera={CAMERA} viewport={viewport} place={place} agent={agent} revision={revision} movable={false} insets={{ top: LIST_TOP }} />
      {unplaced === undefined ? null : (
        <CommentsLayer mark="data-comment-layer" onEscape={() => (close(), true)}>
          <CommentPopover key={unplaced.id} corner={{ x: viewport.width / 2 - 165, y: 80 }} viewport={viewport} onEscape={close}>
            {(maxHeight) => <ThreadCard comments={pageComments} agent={agent} thread={unplaced} maxHeight={maxHeight} />}
          </CommentPopover>
        </CommentsLayer>
      )}
      <AllComments comments={pageComments} agent={agent} top={LIST_TOP} hint={COMMENTS_HINT} />
    </div>
  );
}
