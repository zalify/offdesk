/*
 * A film is a picture: its code never hears what a person types, pastes or drops, never holds a selection, and
 * opens no frame or window of its own. The frame's sandbox already refuses popups, forms and dialogs; what it lets
 * through is refused here, before any film code runs, so the film cannot register first.
 */

/** Events that carry what a person types, pastes, copies or drops, or start a selection. */
const HELD_EVENTS = [
  'keydown',
  'keyup',
  'keypress',
  'beforeinput',
  'input',
  'compositionstart',
  'compositionupdate',
  'compositionend',
  'paste',
  'copy',
  'cut',
  'drop',
  'dragstart',
  'selectstart',
] as const;

/** Elements that would load a document of their own inside the stage. */
const NESTED_FRAMES = 'iframe, frame, embed, object, portal, fencedframe';

/** The error a film's console shows (and the agent reads) for a refused call. */
export const refusedMessage = (what: string): string => `${what} is not available to a film: the stage is a picture, not a page.`;

const said = new Set<string>();

function refuse(what: string): void {
  if (said.has(what)) return;
  said.add(what);
  console.error(refusedMessage(what));
}

function handBack(): void {
  try {
    const active = document.activeElement;
    if (active instanceof HTMLElement || active instanceof SVGElement) active.blur();
    window.parent.focus();
  } catch {
    // A cross-origin focus refused: nothing else to do.
  }
}

/** Holds every trusted typing, clipboard, drop and selection event before the film's listeners hear it. */
function holdInput(): void {
  const hold = (event: Event): void => {
    if (!event.isTrusted) return;
    event.stopImmediatePropagation();
    if (event.cancelable) event.preventDefault();
    if (event.type === 'keydown') handBack();
  };
  for (const kind of HELD_EVENTS) window.addEventListener(kind, hold, true);
  // A drag over the stage shows that nothing can be dropped; the drop itself is held above.
  window.addEventListener(
    'dragover',
    (event) => {
      if (!event.isTrusted) return;
      event.stopImmediatePropagation();
      if (event.dataTransfer) event.dataTransfer.dropEffect = 'none';
    },
    true,
  );
}

function dropFrame(element: Element): void {
  refuse(`<${element.localName}>`);
  element.remove();
}

/** Takes out any frame, embed or object the film adds, as soon as it is added. */
function dropNestedFrames(): void {
  for (const element of document.querySelectorAll(NESTED_FRAMES)) dropFrame(element);
  new MutationObserver((records) => {
    for (const record of records) {
      for (const node of record.addedNodes) {
        if (!(node instanceof Element)) continue;
        if (node.matches(NESTED_FRAMES)) dropFrame(node);
        for (const inner of node.querySelectorAll(NESTED_FRAMES)) dropFrame(inner);
      }
    }
  }).observe(document, { childList: true, subtree: true });
  // A frame added and read in the same task is gone a moment later; until then its document is not handed out.
  const hide = (prototype: object, key: string): void => {
    try {
      Object.defineProperty(prototype, key, { configurable: false, get: () => null });
    } catch {
      // Left as it is.
    }
  };
  hide(HTMLIFrameElement.prototype, 'contentWindow');
  hide(HTMLIFrameElement.prototype, 'contentDocument');
  hide(HTMLObjectElement.prototype, 'contentWindow');
  hide(HTMLObjectElement.prototype, 'contentDocument');
}

function replace(target: object, key: string, value: (...args: never[]) => unknown): void {
  try {
    Object.defineProperty(target, key, { configurable: false, writable: false, value });
  } catch {
    // Left as it is.
  }
}

/** Window and document calls that would open a window, rewrite the stage or edit it are refused, with a console error. */
function refuseCalls(): void {
  replace(window, 'open', () => {
    refuse('window.open()');
    return null;
  });
  replace(Document.prototype, 'open', () => {
    refuse('document.open()');
    return null;
  });
  replace(Document.prototype, 'write', () => refuse('document.write()'));
  replace(Document.prototype, 'writeln', () => refuse('document.writeln()'));
  replace(Document.prototype, 'execCommand', () => {
    refuse('document.execCommand()');
    return false;
  });
  try {
    Object.defineProperty(Document.prototype, 'designMode', {
      configurable: false,
      get: () => 'off',
      set: () => refuse('document.designMode'),
    });
  } catch {
    // Left as it is.
  }
}

/** Puts every guard in place. Call once, before the film's code runs. */
export function guardFilm(): void {
  holdInput();
  dropNestedFrames();
  refuseCalls();
}
