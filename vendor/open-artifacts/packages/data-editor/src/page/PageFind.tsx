import { uiFormat, uiText } from '../i18n/locale.ts';
import { useCallback, useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { CaseSensitive } from 'lucide-react';
import { isApplePlatform, stepIndex } from '@openartifactsai/editor-kit';
import { ChromeButton, FindBar, Tip } from '@openartifactsai/editor-kit/react';
import { isComposingKey, shortcutLetter } from '@openartifactsai/ui/keys';
import { hasOpenOverlay } from '../edit/marks.tsx';
import { usePageRuntime } from './runtime.ts';
import { highlightHits, searchPage, showHit, type SearchResult } from './find-page.ts';

const focus = 'open-artifacts-data:focus-find';
const maxLength = 200;
type Results = SearchResult & { index: number; query: string; exact: boolean };
const initial: Results = { hits: [], clipped: false, index: -1, query: '', exact: false };

function selectedText(root: Element): string {
  const selection = root.ownerDocument.getSelection();
  const active = document.activeElement;
  if (active instanceof HTMLInputElement || !selection) return '';
  const fromField = active instanceof HTMLTextAreaElement && root.contains(active);
  if (!fromField && (!root.contains(selection.anchorNode) || !root.contains(selection.focusNode))) return '';
  const words = (fromField ? active.value.slice(active.selectionStart, active.selectionEnd) : selection.toString()).trim();
  return words.length > maxLength || /[\n\r]/.test(words) ? '' : words.replace(/\s+/gu, ' ');
}

function searchKey(event: KeyboardEvent): string {
  // Respect the printed Latin key. A non-Latin letter can still address the same physical shortcut.
  if (!/^\p{Letter}$/u.test(event.key)) return '';
  return /^\p{Script=Latin}$/u.test(event.key) ? event.key.toLowerCase() : shortcutLetter(event);
}

export function PageFind(): ReactNode {
  const root = usePageRuntime((state) => state.page?.root);
  const [shown, show] = useState(false);
  const [query, setQuery] = useState('');
  const [exact, setExact] = useState(false);
  const [results, setResults] = useState(initial);
  const bar = useRef<HTMLDivElement>(null);
  const previous = useRef<HTMLElement | SVGElement | null>(null);
  const elapsed = useRef(0);
  const last = useRef(initial);

  const close = useCallback(() => {
    if (bar.current?.contains(document.activeElement) || document.activeElement === document.body) {
      const back = previous.current?.isConnected ? previous.current : document.querySelector<HTMLElement>('[data-dash-content]');
      back?.focus({ preventScroll: true });
    }
    previous.current = null;
    last.current = initial;
    show(false);
    setResults(initial);
    setQuery('');
    setExact(false);
    highlightHits([], -1);
  }, []);

  const update = useCallback((refresh: boolean, delta?: 1 | -1) => {
    if (!root) return;
    const old = last.current;
    const selected = old.hits[old.index];
    const changed = query !== old.query || exact !== old.exact;
    const start = performance.now();
    const stale = selected && !root.contains(selected.range.startContainer);
    const { hits, clipped } = refresh || changed || stale ? searchPage(root, query, exact) : old;
    let index = hits.length ? 0 : -1;
    if (selected && !changed && hits.length) {
      const same = hits.findIndex((item) => item.group === selected.group && item.occurrence === selected.occurrence);
      index = same < 0 ? Math.min(hits.length - 1, old.index) : same;
      if (delta) index = stepIndex(index, hits.length, delta);
    }
    last.current = { hits, index, clipped, query, exact };
    setResults(last.current);
    highlightHits(hits, index);
    const current = hits[index];
    if (current && (changed || delta || stale)) showHit(current, bar.current);
    if (refresh || changed) elapsed.current = performance.now() - start;
  }, [root, query, exact]);

  useLayoutEffect(() => () => highlightHits([], -1), [root]);
  useEffect(() => {
    if (!root || !shown) return;
    if (!query) return update(true);
    let queued: number | undefined;
    const schedule = (after: number): void => {
      queued ??= window.setTimeout(() => {
        queued = undefined;
        update(true);
      }, after);
    };
    schedule(120);
    const refresh = (): void => schedule(Math.max(300, 8 * elapsed.current));
    const changes = new MutationObserver(refresh);
    changes.observe(root, { attributes: true, attributeFilter: ['class', 'style', 'hidden', 'open'], characterData: true, subtree: true, childList: true });
    const size = new ResizeObserver(refresh);
    size.observe(root);
    root.addEventListener('animationend', refresh, true);
    root.addEventListener('transitionend', refresh, true);
    return () => {
      clearTimeout(queued);
      changes.disconnect();
      size.disconnect();
      root.removeEventListener('animationend', refresh, true);
      root.removeEventListener('transitionend', refresh, true);
    };
  }, [root, query, shown, update]);

  useEffect(() => {
    if (!root) return;
    const handle = (event: KeyboardEvent): void => {
      if (event.altKey || event.defaultPrevented || document.fullscreenElement || isComposingKey(event)) return;
      const inside = bar.current?.contains(document.activeElement);
      if (shown && inside && event.key === 'Escape') {
        event.preventDefault();
        event.stopPropagation();
        return close();
      }
      if (!inside && event.target instanceof Element && !root.contains(event.target) && event.target.closest('[role="complementary"], [role="dialog"], [role="alertdialog"]')) return;
      const modifier = isApplePlatform() ? event.metaKey && !event.ctrlKey : event.ctrlKey && !event.metaKey;
      const key = modifier ? searchKey(event) : '';
      const start = key === 'f' && !event.shiftKey;
      const repeat = key === 'g' || (!event.metaKey && !event.ctrlKey && event.key === 'F3');
      if ((!start && !repeat) || document.activeElement?.closest('[data-link-mode]') || hasOpenOverlay()) return;
      event.preventDefault();
      event.stopPropagation();
      if (shown && repeat) return update(false, event.shiftKey ? -1 : 1);
      if (!inside) {
        const active = document.activeElement;
        previous.current = (active instanceof HTMLElement || active instanceof SVGElement) && active !== document.body ? active : null;
        const seed = selectedText(root);
        if (seed || !shown) setQuery(seed);
      }
      if (shown) window.dispatchEvent(new Event(focus));
      else show(true);
    };
    const events = new AbortController();
    const options = { capture: true, signal: events.signal };
    window.addEventListener('keydown', handle, options);
    if (shown) window.addEventListener('pointerdown', (event) => {
      // Once the reader has clicked away, closing the bar must not take focus back.
      if (bar.current && !event.composedPath().includes(bar.current)) previous.current = null;
    }, options);
    return () => events.abort();
  }, [root, shown, close, update]);

  if (!shown || !root) return null;
  const count = results.hits.length;
  const pending = query !== results.query || exact !== results.exact;
  return (
    <div ref={bar} className="dash-find" data-mc-chrome="" data-uncommentable="">
      <FindBar
        label={uiText('Find in page')} query={query} count={count} index={results.index} maxLength={maxLength}
        onQuery={setQuery} onStep={(delta) => update(false, delta)} onClose={close}
        words={{
          previous: uiText('Previous match'), next: uiText('Next match'), close: uiText('Close find bar'),
          empty: pending ? '' : uiText('No matches'),
          count: (current, total) => pending ? '' : uiFormat`${current} of ${total}${results.clipped ? '+' : ''}`,
        }}
        focusEvent={focus} closeLabel={uiText('Close find bar')} stopEscape liveStatus
        actions={
          <Tip label={uiText('Match case')}>
            <ChromeButton square aria-label={uiText('Match case')} aria-pressed={exact} onClick={() => setExact(!exact)}>
              <CaseSensitive className="size-4" />
            </ChromeButton>
          </Tip>
        }
      />
    </div>
  );
}
