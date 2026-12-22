/**
 * Comment mode from the keyboard: a focusable target over the slide on stage
 * and one over each element on it, in that order for Tab. Enter, or Space as
 * it comes up, starts the same comment a click there would, at the target's
 * top-right corner. The targets let the pointer through to the click layer.
 */

import { uiFormat, uiText } from '../../i18n/locale.ts';
import { useId, useLayoutEffect, useRef, useState, type KeyboardEvent as ReactKeyboardEvent, type ReactNode } from 'react';
import { SLIDE_HEIGHT, SLIDE_WIDTH, pathKey, type NodePath, type Slide } from '@openartifactsai/slides-core';
import { COMMENT_TARGET as COMMENT_RING } from '@openartifactsai/editor-kit/react';
import { announce } from '@openartifactsai/editor-kit';
import { anchorLabel, canComment, elementAnchor, useComments } from '../../services/comments.ts';
import { selectableElements } from '../../services/commands.ts';
import { COMMENT_TARGET, targetInstructions, targetKeyDown, targetKeyUp, targetPoint, type TargetKey } from '../../lib/comment-targets.ts';
import { elementOf, measure } from '../stage/geometry.ts';
import type { StageContext } from '../stage/gestures.ts';
import { useStageGesture } from '../stage/store.ts';

/** Said when Tab takes focus out of the targets while comment mode stays on. */
const COMMENT_MODE_PAUSED = uiText('Comment mode paused');

interface Target {
  key: string;
  path: NodePath | null;
  /** In slide coordinates. */
  box: { x: number; y: number; w: number; h: number };
}

function readKey(event: ReactKeyboardEvent<HTMLElement>): TargetKey {
  return {
    key: event.key,
    code: event.code,
    altKey: event.altKey,
    ctrlKey: event.ctrlKey,
    metaKey: event.metaKey,
    shiftKey: event.shiftKey,
    repeat: event.repeat,
    defaultPrevented: event.defaultPrevented,
    composing: event.nativeEvent.isComposing || event.keyCode === 229,
    own: event.target === event.currentTarget,
  };
}

/** The keyboard targets of comment mode for the slide on stage. */
export function CommentTargets({ ctx, slide }: { ctx: StageContext; slide: Slide }): ReactNode {
  const on = useComments((s) => s.on);
  const tick = useStageGesture((s) => s.layoutTick);
  const [targets, setTargets] = useState<Target[]>([]);
  /** The target Space went down on. */
  const spaceOn = useRef<HTMLElement | null>(null);
  const describedBy = useId();
  const layer = useRef<HTMLDivElement | null>(null);
  /** The last key on a target was Tab: focus leaving the layer now pauses comment mode. */
  const tabbing = useRef(false);

  useLayoutEffect(() => {
    if (!on) return;
    const next: Target[] = [{ key: 'slide', path: null, box: { x: 0, y: 0, w: SLIDE_WIDTH, h: SLIDE_HEIGHT } }];
    for (const path of selectableElements(slide)) {
      const el = elementOf(ctx.root, path);
      if (el) next.push({ key: pathKey(path), path, box: measure(ctx.root, el, ctx.scale) });
    }
    setTargets(next);
  }, [on, ctx, slide, tick]);

  if (!on || !canComment()) return null;
  const comment = (target: Target): void => {
    useComments.getState().setDraft(elementAnchor(slide, target.path, targetPoint(target.box)));
  };
  const hasElements = targets.length > 1;

  return (
    <div
      ref={layer}
      className="pointer-events-none absolute inset-0 z-[2]"
      onKeyDown={(event) => {
        tabbing.current = event.key === 'Tab';
      }}
      onPointerDown={() => {
        tabbing.current = false;
      }}
    >
      <span id={`${describedBy}-slide`} hidden>
        {targetInstructions('slide', hasElements)}
      </span>
      <span id={`${describedBy}-element`} hidden>
        {targetInstructions('element', false)}
      </span>
      {targets.map((target) => (
        <div
          key={target.key}
          role="button"
          tabIndex={0}
          {...{ [COMMENT_TARGET]: '' }}
          aria-label={uiFormat`Comment on ${anchorLabel(elementAnchor(slide, target.path))}`}
          aria-describedby={`${describedBy}-${target.path ? 'element' : 'slide'}`}
          className="group pointer-events-none absolute outline-none"
          style={{ left: target.box.x * ctx.scale, top: target.box.y * ctx.scale, width: target.box.w * ctx.scale, height: target.box.h * ctx.scale }}
          onKeyDown={(event) => {
            const step = targetKeyDown(readKey(event));
            if (step === null) return;
            event.preventDefault();
            if (step === 'comment') comment(target);
            if (step === 'space') spaceOn.current = event.currentTarget;
          }}
          onKeyUp={(event) => {
            const here = spaceOn.current === event.currentTarget;
            if (here && (event.code === 'Space' || event.key === ' ')) spaceOn.current = null;
            if (!targetKeyUp(readKey(event), here)) return;
            event.preventDefault();
            comment(target);
          }}
          onBlur={(event) => {
            if (spaceOn.current === event.currentTarget) spaceOn.current = null;
            const next = event.relatedTarget instanceof Node ? event.relatedTarget : null;
            if (tabbing.current && !layer.current?.contains(next)) {
              tabbing.current = false;
              if (useComments.getState().on) announce(COMMENT_MODE_PAUSED);
            }
          }}
        >
          <span className="absolute inset-0 hidden rounded group-focus-visible:block" style={{ border: `1.5px solid ${COMMENT_RING}` }} />
        </div>
      ))}
    </div>
  );
}
