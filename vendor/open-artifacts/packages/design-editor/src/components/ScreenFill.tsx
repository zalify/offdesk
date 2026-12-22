/**
 * Prototype view's Fill: the playing screen laid out at the whole canvas's
 * size, in place of the canvas. Opening the properties panel (to edit it) or
 * choosing Fit brings the canvas back with the screen fitted in it.
 */

import { uiText } from '../i18n/locale.ts';
import { useLayoutEffect, useMemo, useRef, useState } from 'react';
import { toast } from '@openartifactsai/ui';
import { useDocument } from '../state/document.ts';
import { useView } from '../state/view.ts';
import { openScreen } from '../services/prototype.ts';
import { noticeClosed } from '../lib/board-errors.ts';
import { BoardFrame } from './BoardFrame.tsx';
import { ErrorNotice, useBoardProblems, useCanAskAgent } from './BoardErrors.tsx';

export function ScreenFill({ path }: { path: string }) {
  const box = useRef<HTMLDivElement>(null);
  const [size, setSize] = useState({ width: 0, height: 0 });
  const entry = useDocument((s) => s.canvas.boards[path]);
  const only = useMemo(() => [path], [path]);
  const problem = useBoardProblems(only)[0];
  const closedNotices = useView((s) => s.closedNotices);
  const canAsk = useCanAskAgent();

  useLayoutEffect(() => {
    const element = box.current;
    if (!element) return;
    const observer = new ResizeObserver(() => setSize({ width: element.clientWidth, height: element.clientHeight }));
    observer.observe(element);
    setSize({ width: element.clientWidth, height: element.clientHeight });
    return () => observer.disconnect();
  }, []);

  const navigate = (target: string): void => {
    if (useDocument.getState().canvas.boards[target]) openScreen(target, false, true);
    else toast.add({ title: uiText('That artboard is not on the canvas'), description: target });
  };

  return (
    <div ref={box} data-focus-region="canvas" data-testid="dc-screen-fill" className="relative size-full overflow-hidden bg-white">
      {entry && size.width > 0 ? (
        <BoardFrame key={path} path={path} mode="play" width={size.width} height={size.height} interactive onNavigate={navigate} />
      ) : null}
      {problem && !noticeClosed(closedNotices, problem) ? <ErrorNotice problem={problem} canAsk={canAsk} className="absolute inset-x-3 bottom-16" /> : null}
    </div>
  );
}
