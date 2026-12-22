import * as ReactDOM from 'react-dom';
import { watchAttributesInDocument, openOverlaysIn, doesOverlayAssist } from '../editor/text-looks.ts';
import type { FrameChrome } from '../shell/frame-chrome.ts';
export function dispatchEscapeTo(element: Element) {
  let keyboardEventClass = element.ownerDocument.defaultView?.KeyboardEvent;
  if (keyboardEventClass === undefined) return;
  let escapeEvent = new keyboardEventClass('keydown', {
    key: 'Escape',
    code: 'Escape',
    bubbles: true,
    cancelable: true,
  });
  syntheticEscapes.add(escapeEvent);
  element.dispatchEvent(escapeEvent);
  escapeEvent.preventDefault();
}
export function closeOpenMenusAndPopovers(ownerDocument: Document) {
  for (let overlay of openOverlaysToClose(ownerDocument).toReversed())
    if (overlay.matches('[role="menu"], [data-ui="Popover"]') && overlay.hasAttribute(DATA_OPEN_ATTRIBUTE))
      ReactDOM.flushSync(() => dispatchEscapeTo(overlay));
}
export function blockSaveShortcut(event: KeyboardEvent) {
  if (isSaveShortcut(event)) event.preventDefault();
}
export function blockFileDrop(event: DragEvent) {
  if (event.dataTransfer?.types.includes('Files') !== true) return;
  event.preventDefault();
  if (event.type === 'dragover') event.dataTransfer.dropEffect = 'none';
}
/** Blocks the browser's save shortcut and file drops; with links refused, also links dropped outside a field. */
export function installPageGuards(target: Window, areLinkDropsRefused: () => boolean = () => false) {
  target.addEventListener('keydown', blockSaveShortcut, true);
  target.addEventListener('dragover', blockFileDrop, true);
  target.addEventListener('drop', blockFileDrop, true);
  for (let type of ['dragover', 'drop'] as const)
    target.addEventListener(type, (event) => void (areLinkDropsRefused() && refuseLinkDrop(event)), true);
}

/** Offers the host a way to close the topmost open overlay, for as long as one is open. */
export function closeTopOverlayOnEscape(element: HTMLElement, host: Pick<FrameChrome, 'offerCloseOfTopLayer'>) {
  let ownerDocument = element.ownerDocument,
    closeTopOverlay = () => {
      let overlay = openOverlaysToClose(ownerDocument).at(-1);
      if (overlay !== void 0) dispatchEscapeTo(overlay);
    },
    offerClose = () =>
      host.offerCloseOfTopLayer('popup', openOverlaysToClose(ownerDocument).length > 0 ? closeTopOverlay : null);
  (watchAttributesInDocument(element, [DATA_OPEN_ATTRIBUTE], offerClose), offerClose());
}

/** Refuses a dragged link unless it lands in an editable field. */
export function refuseLinkDrop(event: DragEvent) {
  if (event.defaultPrevented || event.dataTransfer?.types.includes('text/uri-list') !== !0) return;
  // The first target is where the link lands: an editable field takes it.
  if ((event.composedPath()[0] as Partial<Element> | undefined)?.matches?.(':read-write') === !0) return;
  (event.preventDefault(), (event.dataTransfer.dropEffect = 'none'));
}
export const DATA_OPEN_ATTRIBUTE = 'data-open';
export const openOverlaysToClose = (root: ParentNode): Element[] =>
  openOverlaysIn(root).filter((overlay) => !doesOverlayAssist(overlay));
export const isTrustedEscapeClose = (reason: string, event: Event) => reason === 'escape-key' && event.isTrusted;
export const syntheticEscapes = new WeakSet<Event>();
export const isSyntheticEscape = (event: Event) => syntheticEscapes.has(event);
export const isSaveShortcut = (event: KeyboardEvent) =>
  event.metaKey !== event.ctrlKey && !event.altKey && !event.shiftKey && event.keyCode === 83;
