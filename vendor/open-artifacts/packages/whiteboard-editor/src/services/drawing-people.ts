/**
 * Bake illustrations into agent drawings in small jobs between frames.
 * View-only pages and exports use the same deterministic render without
 * saving. A pending job has no authority to restore a deleted or edited
 * image, or to move a layer back under a collaborator's pointer.
 */
import {
  boardFitsStorage,
  decodeSvgDataUrl,
  drawPeople,
  isElementLocked,
  isSvgImageSource,
  normalizeImageSource,
  svgToBase64DataUrl,
  withPageContent,
  type BoardElement,
  type ImageElement,
} from '@openartifactsai/whiteboard-core';
import { useBoard } from '../state/board.ts';
import { canEditBoard, editContent } from './actions.ts';

function writable(item: BoardElement): item is ImageElement {
  return item.type === 'image' && item.by === 'agent' && !item.sketch && !isElementLocked(item) && isSvgImageSource(item.src);
}

export function startPeople(): () => void {
  const seen = new Set<string>();
  let timer: ReturnType<typeof setTimeout> | undefined;
  let closed = false;
  function schedule(): void {
    if (closed || timer || !canEditBoard() || useBoard.getState().status !== 'ready') return;
    timer = setTimeout(work, 24);
  }

  function work(): void {
    timer = undefined;
    const { page, board } = useBoard.getState();
    const live = new Set(board.content.elements.filter(writable).map((item) => item.src));
    for (const src of seen) if (!live.has(src)) seen.delete(src);
    for (const source of live) {
      if (seen.has(source)) continue;
      seen.add(source);
      const svg = decodeSvgDataUrl(source);
      if (!svg?.includes('data-person')) continue;
      const resolved = drawPeople(svg);
      if (resolved === svg) continue;
      const src = normalizeImageSource(svgToBase64DataUrl(resolved));
      if (src && canEditBoard() && useBoard.getState().status === 'ready') {
        editContent((content) => {
          const now = useBoard.getState();
          if (closed || now.page !== page) return content;
          let found = false;
          const elements = content.elements.map((item) => {
            if (!writable(item) || item.src !== source) return item;
            found = true;
            return { ...item, src };
          });
          if (!found) return content;
          const next = { ...content, elements };
          const whole = { ...now.whole, content: withPageContent(now.whole.content, page, content, next) };
          return boardFitsStorage(whole) ? next : content;
        }, { history: false });
      }
      schedule();
      break;
    }
  }

  const stop = useBoard.subscribe((now, last) => {
    if (now.board !== last.board || now.status !== last.status) schedule();
  });
  schedule();
  return () => {
    closed = true;
    stop();
    clearTimeout(timer);
    seen.clear();
  };
}
