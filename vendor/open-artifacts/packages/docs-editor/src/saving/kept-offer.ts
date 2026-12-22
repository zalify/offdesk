/** The note that offers back words of the person's that an agent's write took out. */
import { toast } from '@openartifactsai/ui';
import { type OwnRun, type PutBack, quoteOf } from '../sync/kept-text.ts';

export const KEPT_WORDS = {
  removed: 'Agent’s edit removed text you added',
  restore: 'Restore your text',
  laid: 'Your text is restored',
  back: 'Your text is already in the Doc',
  again: 'Couldn’t restore your text yet. Try again in a moment.',
  failed: 'Couldn’t restore your text. Look for it in version history.',
} as const;

/** How long the offer stays, in ms. */
export const OFFER_MS = 20_000;

const OFFER_ID = 'kept-offer';

/** What pressing Restore your text does: how it ended, or null while the tab is still saving. */
export type PutBackRun = (runs: readonly OwnRun[]) => PutBack | null;

/** Shows the offer for `runs`; `again` says an earlier press found the tab still saving. */
export function offerKeptText(runs: readonly OwnRun[], putBack: PutBackRun, again = false): void {
  toast.close(OFFER_ID);
  toast.add({
    id: OFFER_ID,
    title: again ? KEPT_WORDS.again : KEPT_WORDS.removed,
    description: `“\u2068${quoteOf(runs)}\u2069”`,
    timeout: OFFER_MS,
    actionProps: {
      children: KEPT_WORDS.restore,
      onClick: () => {
        toast.close(OFFER_ID);
        const outcome = putBack(runs);
        if (outcome === null) offerKeptText(runs, putBack, true);
        else toast.add({ id: `${OFFER_ID}-${outcome}`, title: KEPT_WORDS[outcome], ...(outcome === 'failed' ? { type: 'error' } : {}) });
      },
    },
  });
}

/** Takes the offer away: the words came back some other way. */
export function withdrawKeptText(): void {
  toast.close(OFFER_ID);
}
