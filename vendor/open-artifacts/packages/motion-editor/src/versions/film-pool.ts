/**
 * The small players of the versions grid share the page: at most {@link MOST_LOADING} load a film at once, the
 * lowest ranked first; and a board that goes away keeps its player out of sight for {@link PARKED_MS}, so the board
 * coming back (shown again, or moved) takes it over as it was instead of loading the film again.
 */

export const MOST_LOADING = 2;
export const PARKED_MS = 30_000;

interface Waiting {
  rank: () => number;
  go: () => Promise<unknown>;
}

/** Loads that take turns: `MOST_LOADING` at a time, the lowest rank first when one is free. */
export class LoadTurns {
  readonly #most: number;
  readonly #waiting = new Set<Waiting>();
  #running = 0;
  #pumping = false;

  constructor(most = MOST_LOADING) {
    this.#most = most;
  }

  get running(): number {
    return this.#running;
  }

  /** Waits its turn to run `go`; the returned function gives up the turn, or the place in line. */
  queue(rank: () => number, go: () => Promise<unknown>): () => void {
    let held = false;
    const free = (): void => {
      if (!held) return;
      held = false;
      this.#running -= 1;
      this.#pump();
    };
    const waiting: Waiting = {
      rank,
      go: () => {
        held = true;
        this.#running += 1;
        return go().catch(() => undefined).finally(free);
      },
    };
    this.#waiting.add(waiting);
    this.#pump();
    return () => {
      this.#waiting.delete(waiting);
      free();
    };
  }

  #pump(): void {
    if (this.#pumping) return;
    this.#pumping = true;
    queueMicrotask(() => {
      this.#pumping = false;
      while (this.#running < this.#most && this.#waiting.size > 0) {
        const next = [...this.#waiting].reduce((best, one) => (one.rank() < best.rank() ? one : best));
        this.#waiting.delete(next);
        void next.go();
      }
    });
  }
}

/** What can be parked: moved out of sight and back without loading again, and let go. */
export interface Parkable<Place> {
  moveTo(place: Place): boolean;
  dispose(): void;
}

/** Players kept out of sight by key until taken again or let go after {@link PARKED_MS}. */
export class ParkingLot<Place, P extends Parkable<Place>> {
  readonly #parked = new Map<string, { player: P; timer: ReturnType<typeof setTimeout> }>();
  readonly #lot: () => Place;
  readonly #ms: number;

  constructor(lot: () => Place, ms = PARKED_MS) {
    this.#lot = lot;
    this.#ms = ms;
  }

  /** Parks `player` under `key`; false (and nothing kept) where it could not be moved out of sight. */
  park(key: string, player: P): boolean {
    if (!player.moveTo(this.#lot())) return false;
    this.#take(key)?.dispose();
    this.#parked.set(key, { player, timer: setTimeout(() => this.#take(key)?.dispose(), this.#ms) });
    return true;
  }

  /** The player parked under `key`, moved into `container`; null where there is none or it would not move. */
  reuse(key: string, container: Place): P | null {
    const player = this.#take(key);
    if (player === null || player.moveTo(container)) return player;
    player.dispose();
    return null;
  }

  get size(): number {
    return this.#parked.size;
  }

  #take(key: string): P | null {
    const found = this.#parked.get(key);
    if (found === undefined) return null;
    clearTimeout(found.timer);
    this.#parked.delete(key);
    return found.player;
  }
}

let lot: HTMLElement | null = null;

/** The out-of-sight place parked players wait in. */
export function parkingPlace(): HTMLElement {
  if (lot?.isConnected === true) return lot;
  lot = document.body.appendChild(document.createElement('div'));
  lot.setAttribute('aria-hidden', 'true');
  lot.dataset.parkedPlayers = '';
  Object.assign(lot.style, { position: 'fixed', left: '-10000px', top: '0' });
  return lot;
}
