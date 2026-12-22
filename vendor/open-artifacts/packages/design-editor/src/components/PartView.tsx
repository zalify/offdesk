/**
 * The part view (services/part-view.ts): one artboard alone in the frame another page put the canvas in, on the
 * canvas's backdrop, with no toolbars. An interactive artboard plays, and a link in it shows the artboard it reaches;
 * any other is shown still, as on the canvas. Changes to its files show as they arrive. Nothing here edits.
 */

import { uiText } from '../i18n/locale.ts';
import { useLayoutEffect, useMemo, useRef, useState } from 'react';
import { cn, toast } from '@openartifactsai/ui';
import { useDocument } from '../state/document.ts';
import { useView } from '../state/view.ts';
import { partFrame } from '../lib/part-view.ts';
import { followPart } from '../services/part-view.ts';
import { noticeClosed } from '../lib/board-errors.ts';
import { BoardFrame } from './BoardFrame.tsx';
import { ErrorNotice, useBoardProblems } from './BoardErrors.tsx';

export function PartView({ path, play }: { path: string; play: boolean }) {
  const box = useRef<HTMLDivElement>(null);
  const [size, setSize] = useState({ width: 0, height: 0 });
  const entry = useDocument((s) => s.canvas.boards[path]);
  const only = useMemo(() => [path], [path]);
  const problem = useBoardProblems(only)[0];
  const closedNotices = useView((s) => s.closedNotices);

  useLayoutEffect(() => {
    const element = box.current;
    if (!element) return;
    const observer = new ResizeObserver(() => setSize({ width: element.clientWidth, height: element.clientHeight }));
    observer.observe(element);
    setSize({ width: element.clientWidth, height: element.clientHeight });
    return () => observer.disconnect();
  }, []);

  const navigate = (target: string): void => {
    if (!followPart(target)) toast.add({ title: uiText('That artboard is not on the canvas'), description: target });
  };

  const frame = entry && size.width > 0 && size.height > 0 ? partFrame({ width: entry.w, height: entry.h, expand: entry.expand }, size, play) : null;
  // Laid out at the frame's own size (partFrame): no edge or shadow to draw.
  const filled = !!frame && play && entry?.expand === 'fill';

  return (
    <div ref={box} data-focus-region="canvas" data-design-part={path} data-design-part-play={play ? 'true' : 'false'} className="relative size-full overflow-hidden bg-canvas">
      {!entry ? (
        <div className="flex size-full items-center justify-center text-fg-muted">{uiText('This artboard is no longer on the canvas.')}</div>
      ) : frame ? (
        <div
          className={cn('absolute overflow-hidden', !entry.frameless && 'bg-white', !filled && !entry.frameless && 'shadow-[0_0_0_1px_rgba(0,0,0,0.08),0_8px_32px_rgba(0,0,0,0.12)]')}
          style={{
            width: frame.width,
            height: frame.height,
            left: frame.left,
            top: frame.top,
            transform: frame.scale === 1 ? undefined : `scale(${frame.scale})`,
            transformOrigin: '0 0',
            borderRadius: filled ? 0 : entry.radius,
          }}
        >
          {play ? (
            <BoardFrame key={path} path={path} mode="play" width={frame.width} height={frame.height} interactive onNavigate={navigate} />
          ) : (
            <BoardFrame key={path} path={path} mode="edit" width={frame.width} height={frame.height} interactive={false} />
          )}
        </div>
      ) : null}
      {problem && !noticeClosed(closedNotices, problem) ? <ErrorNotice problem={problem} canAsk={false} className="absolute inset-x-3 bottom-3" /> : null}
    </div>
  );
}
