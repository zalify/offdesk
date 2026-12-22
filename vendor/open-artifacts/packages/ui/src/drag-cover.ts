/**
 * A see-through layer over the whole window while a resize drag is under way: it keeps the resize cursor wherever the
 * pointer goes and stops the drag from selecting text or reaching frames below. It goes away when the drag ends, when
 * a move shows the mouse button up after it was seen down (the release happened where the page could not hear it),
 * or when the window loses focus.
 */

export const DRAG_COVER_ATTRIBUTE = 'data-drag-cover';

const COVER_STYLE = 'position:fixed;inset:0;z-index:2147483647;background:transparent;user-select:none;-webkit-user-select:none';

/** The cursor over the layer: `col-resize` for a handle between columns, `row-resize` for one between rows. */
export type DragCoverCursor = 'col-resize' | 'row-resize';

export interface DragCover {
  /** Puts the layer up (again); a layer already up stays as it is. */
  show(): void;
  /** Takes the layer down. */
  hide(): void;
}

/** The parts of the layer element the cover uses. */
export interface DragCoverLayer {
  setAttribute(name: string, value: string): void;
  readonly style: { cssText: string };
  readonly isConnected: boolean;
  remove(): void;
}

/** An event the cover hears on the window: a pointer or mouse move, or the window's blur. */
export interface DragCoverEvent {
  readonly type: string;
  readonly buttons?: number;
}

/** The parts of the window the cover listens to. */
export interface DragCoverWindow {
  addEventListener(type: string, listener: (event: DragCoverEvent) => void, capture?: boolean): void;
  removeEventListener(type: string, listener: (event: DragCoverEvent) => void, capture?: boolean): void;
}

/** The parts of the document the cover uses; `L` is its layer element. */
export interface DragCoverDocument<L extends DragCoverLayer> {
  createElement(tag: 'div'): L;
  readonly body: { append(layer: L): void };
  readonly fullscreenElement: { append(layer: L): void } | null;
  readonly defaultView: DragCoverWindow | null;
}

const MOVES = ['pointermove', 'mousemove'] as const;

/** A cover for drags in `doc`, with `cursor` over it while it is up. */
export function dragCover(doc: Document, cursor: DragCoverCursor): DragCover;
export function dragCover<L extends DragCoverLayer>(doc: DragCoverDocument<L>, cursor: DragCoverCursor): DragCover;
export function dragCover<L extends DragCoverLayer>(doc: DragCoverDocument<L>, cursor: DragCoverCursor): DragCover {
  const layer = doc.createElement('div');
  layer.setAttribute(DRAG_COVER_ATTRIBUTE, '');
  layer.setAttribute('aria-hidden', 'true');
  layer.style.cssText = `${COVER_STYLE};cursor:${cursor}`;
  const view = doc.defaultView;
  let pressed = false;
  const onMove = (event: DragCoverEvent): void => {
    const buttons = event.buttons ?? 0;
    if (buttons !== 0) pressed = true;
    else if (pressed) hide();
  };
  const hide = (): void => {
    view?.removeEventListener('blur', hide);
    for (const type of MOVES) view?.removeEventListener(type, onMove, true);
    layer.remove();
  };
  const show = (): void => {
    if (layer.isConnected) return;
    pressed = false;
    // In full screen only the full-screen element is drawn, so the layer goes inside it.
    (doc.fullscreenElement ?? doc.body).append(layer);
    view?.addEventListener('blur', hide);
    for (const type of MOVES) view?.addEventListener(type, onMove, true);
  };
  return { show, hide };
}
