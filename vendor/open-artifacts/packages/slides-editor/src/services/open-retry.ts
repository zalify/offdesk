import { isServerFailure } from '@openartifactsai/editor-kit';
import { useDeck } from '../state/deck.ts';

const delays = [2000, 4000, 8000, 15_000, 30_000, 60_000, 120_000, 300_000];

/** A new attempt reuses the session and any verified files from earlier attempts.
 * Only the first successful load attaches the editor's listeners. */
export function openWithRetry(open: () => Promise<void>): () => void {
  let attempt = 0;
  let running = false;
  let hidden = false;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const leave = () => {
    hidden = true;
    clearTimeout(timer);
  };
  const returnToPage = () => {
    hidden = false;
    retry();
  };
  function detach(): void {
    window.removeEventListener('pagehide', leave);
    window.removeEventListener('pageshow', returnToPage);
    window.removeEventListener('online', retry);
  }
  function retry(): void {
    if (hidden || running || useDeck.getState().status === 'ready') return;
    clearTimeout(timer);
    running = true;
    useDeck.setState({ status: 'loading', error: null });
    void open().then(detach, error => {
      if (useDeck.getState().status === 'ready') {
        detach();
        throw error;
      }
      useDeck.getState().fail(error instanceof Error ? error.message : String(error));
      if (hidden || !isServerFailure(error) && !/HTTP 429/.test(String(error))) return;
      window.addEventListener('pagehide', leave);
      window.addEventListener('pageshow', returnToPage);
      window.addEventListener('online', retry);
      timer = setTimeout(retry, delays[Math.min(attempt++, delays.length - 1)]);
    }).finally(() => { running = false; });
  }
  return retry;
}
