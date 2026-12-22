/** Where the tab last was, Watch or Edit: kept for the tab, so a reload opens it the same way. */

export const WATCH_FRAGMENT = '#watch';
const PLACE_KEY = 'motion-place';

function tabStore(): Storage | null {
  try {
    return typeof sessionStorage === 'undefined' ? null : sessionStorage;
  } catch {
    return null;
  }
}

export function readWatchPlace(store: Storage | null = tabStore()): boolean {
  try {
    return store?.getItem(PLACE_KEY) === 'watch';
  } catch {
    return false;
  }
}

export function rememberWatchPlace(watching: boolean, store: Storage | null = tabStore()): void {
  try {
    store?.setItem(PLACE_KEY, watching ? 'watch' : 'edit');
  } catch {
    // A tab that keeps nothing opens in Edit.
  }
}
