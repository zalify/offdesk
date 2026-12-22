/**
 * Live and static renderer for code frames (`<x-embed>` calling `frame(...)`).
 *
 * Plays inside a sandboxed blob worker in edit/present mode, stops immediately
 * with an accessible notice if rapid flashing is detected, and captures stills
 * for thumbnails, exports, and reduced-motion viewers.
 */

import { useEffect, useLayoutEffect, useRef, useState, type CSSProperties, type HTMLAttributes, type ReactNode } from 'react';
import { readPx, type EmbedNode } from '@openartifactsai/slides-core';
import { mountFrameStill } from '../render/embed-still.ts';
import { uiText } from '../i18n/locale.ts';
import { drawCodeFrameStill, startCodeFrame, type CodeFrameHandle } from './host.ts';
import { displayedScenes, type SceneArrival } from './arrival.ts';
import { poseController, measureSlideWordBoxes } from './words.ts';

interface CodeStageProps {
  node: EmbedNode;
  slideId: string;
  sceneJs: string;
  arrival?: SceneArrival;
  paused?: boolean;
  notes?: string;
  mode: 'edit' | 'thumb' | 'present' | 'export';
  style: CSSProperties;
  frameProps: HTMLAttributes<HTMLDivElement>;
}

export function CodeStage({ node, slideId, sceneJs, mode, style, frameProps, notes, arrival, paused = false }: CodeStageProps): ReactNode {
  const running = useRef<CodeFrameHandle | null>(null);
  const surfaceRef = useRef<HTMLDivElement>(null);
  const hostRef = useRef<HTMLDivElement>(null);
  const [flashed, setFlashed] = useState(false);
  const width = readPx(node.style.width) ?? 960;
  const height = readPx(node.style.height) ?? 540;
  const reducedMotion =
    typeof matchMedia !== 'undefined' && matchMedia('(prefers-reduced-motion: reduce)').matches;
  const stillOnly = mode === 'thumb' || mode === 'export' || reducedMotion;

  useLayoutEffect(() => {
    setFlashed(false);
    const holder = hostRef.current;
    if (!stillOnly || !holder) return;
    const slideRoot = holder.closest<HTMLElement>('.open-artifacts-slide');
    const capture = drawCodeFrameStill({
      width, height, sceneJs, html: node.html, slideId, time: 0, boxes: measureSlideWordBoxes(slideRoot), notes,
    });
    return mountFrameStill(holder, capture, node.ariaLabel ?? '');
  }, [stillOnly, width, height, sceneJs, node.html, node.ariaLabel, slideId, notes]);

  useEffect(() => {
    const surface = surfaceRef.current;
    if (stillOnly || flashed || !surface) return;
    // A transferred canvas belongs to one worker for its entire lifetime.
    const canvas = surface.ownerDocument.createElement('canvas');
    canvas.style.cssText = 'width:100%;height:100%;display:block;pointer-events:none';
    surface.append(canvas);
    const slideRoot = hostRef.current?.closest<HTMLElement>('.open-artifacts-slide') ?? null;
    const boxes = measureSlideWordBoxes(slideRoot);
    const apply = poseController(slideRoot, boxes);
    const displayed = { boxes, t: 0 };
    if (slideRoot) displayedScenes.set(slideRoot, displayed);
    const handle = startCodeFrame({
      arrival, notes, foreground: slideRoot,
      onFrame: time => { displayed.t = time; },
      canvas,
      width,
      height,
      sceneJs,
      html: node.html,
      slideId,
      playing: mode === 'present' || mode === 'edit',
      getBoxes: () => boxes,
      onPoses: mode === 'present' ? apply : undefined,
      onFlash: () => setFlashed(true),
    });
    running.current = handle;
    return () => {
      running.current = null;
      handle.dispose();
      if (slideRoot) displayedScenes.delete(slideRoot);
      if (mode === 'present') apply({});
      canvas.remove();
    };
  }, [stillOnly, flashed, width, height, sceneJs, node.html, slideId, mode, notes, arrival]);

  // Pause the active clock without remounting the canvas or its worker.
  useEffect(() => { running.current?.setPaused(paused); });

  return (
    <div
      ref={hostRef}
      {...frameProps}
      aria-label={node.ariaLabel || uiText('Code frame')}
      style={{ ...style, overflow: 'hidden' }}
    >
      {flashed ? (
        <div
          role="alert"
          style={{
            position: 'absolute',
            inset: 0,
            display: 'flex',
            flexDirection: 'column',
            alignItems: 'center',
            justifyContent: 'center',
            padding: 24,
            background: '#1a1a1a',
            color: '#f5f5f5',
            textAlign: 'center',
            fontSize: 22,
            gap: 8,
          }}
        >
          <strong>{uiText('Animation stopped because it was flashing')}</strong>
          <span style={{ opacity: 0.8, fontSize: 18 }}>
            {uiText('Ask the agent to slow it down or soften the contrast.')}
          </span>
        </div>
      ) : stillOnly ? null : (
        <div ref={surfaceRef} style={{ width: '100%', height: '100%' }} />
      )}
    </div>
  );
}
