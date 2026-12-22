import { uiText } from '../../i18n/locale.ts';

/** This function travels inside a saved web page. All dependencies are arguments. */
export function createPageTools(
  frames: HTMLElement[],
  notes: string[] | undefined,
  position: () => number,
  handleKey: (event: KeyboardEvent) => void,
  fullscreen: () => void,
  words: PageLabels,
) {
  const preference = 'open-artifacts.page.single-keys';
  let shortcuts = true;
  try { shortcuts = localStorage.getItem(preference) !== '0'; } catch { /* Storage can be unavailable on disk. */ }
  const tools = document.createElement('details');
  tools.className = 'open-artifacts-more';
  const summary = document.createElement('summary');
  summary.setAttribute('aria-label', words.more);
  summary.textContent = '\u2022\u2022\u2022';
  const choices = document.createElement('div');
  const status = document.createElement('div');
  status.setAttribute('role', 'status');
  status.className = 'open-artifacts-announcement';
  tools.append(summary, choices);
  document.body.append(tools, status);

  function closeMenu() {
    tools.open = false;
    summary.focus({ preventScroll: true });
  }
  function option(title: string, action: () => void) {
    const button = document.createElement('button');
    button.type = 'button';
    button.textContent = title;
    button.addEventListener('click', action);
    choices.append(button);
    return button;
  }
  let popup: Window | null = null;
  let displayed = -1;
  function closeNotes() {
    if (popup && !popup.closed) popup.close();
    popup = null;
  }
  function refresh() {
    const i = position();
    if (i === displayed) return;
    displayed = i;
    const title = (frames[i]?.getAttribute('aria-label') ?? '') + ' / ' + frames.length;
    status.textContent = title;
    if (popup && !popup.closed) {
      const content = popup.document.querySelector('main');
      const heading = popup.document.querySelector('h1');
      if (content && heading) {
        heading.textContent = title;
        content.textContent = notes?.[i] || words.empty;
        popup.scrollTo(0, 0);
      }
    }
  }
  function toggleNotes() {
    if (popup && !popup.closed) return closeNotes();
    const opened = window.open('', '_blank', 'popup,width=540,height=640');
    if (!opened) {
      status.textContent = words.blocked;
      status.classList.add('open-artifacts-alert');
      setTimeout(() => status.classList.remove('open-artifacts-alert'), 5000);
      return;
    }
    popup = opened;
    displayed = -1;
    opened.addEventListener('pagehide', () => { if (popup === opened) popup = null; }, { once: true });
    const doc = popup.document;
    doc.title = words.notes + ' \u00b7 ' + document.title;
    doc.body.style.cssText = 'margin:32px;background:#202124;color:#f1f3f4;font:24px/1.55 system-ui,sans-serif;overflow-wrap:anywhere';
    const header = doc.createElement('h1');
    header.style.cssText = 'margin:0 0 1em;color:#bfc5cd;font-size:16px';
    const content = doc.createElement('main');
    content.style.whiteSpace = 'pre-wrap';
    content.dir = 'auto';
    content.setAttribute('aria-live', 'polite');
    doc.body.replaceChildren(header, content);
    popup.addEventListener('keydown', event => {
      if (event.key === 'Escape') return closeNotes();
      if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
        const page = doc.scrollingElement;
        if (page && page.scrollHeight > page.clientHeight) return;
      }
      handleKey(event);
    });
    refresh();
  }
  if (notes) option(words.notes, () => { closeMenu(); toggleNotes(); });
  if (document.fullscreenEnabled) option(words.fullscreen, () => { closeMenu(); fullscreen(); });
  const toggle = option(words.keys, () => {
    shortcuts = !shortcuts;
    toggle.setAttribute('aria-checked', String(shortcuts));
    try { localStorage.setItem(preference, shortcuts ? '1' : '0'); } catch { /* session only */ }
  });
  toggle.setAttribute('role', 'switch');
  toggle.setAttribute('aria-checked', String(shortcuts));
  window.addEventListener('pagehide', closeNotes);
  document.addEventListener('focusin', event => {
    if (!tools.contains(event.target as Node)) tools.open = false;
  });
  frames.forEach(frame => { frame.tabIndex = -1; });
  refresh();
  return {
    refresh, toggleNotes,
    enabled: () => shortcuts,
    dismiss() {
      if (!tools.open) return false;
      closeMenu();
      return true;
    },
  };
}

export const PAGE_LABELS = {
  more: uiText('More'), notes: uiText('Speaker notes'), empty: uiText('No notes on this slide.'),
  keys: uiText('Single-key shortcuts'), fullscreen: uiText('Toggle full screen'),
  blocked: uiText('Allow pop-ups to open the speaker notes window.'),
  play: uiText('Play video'), video: uiText('Video'),
};
type PageLabels = typeof PAGE_LABELS;
