/**
 * Turning to the page the agent works on.
 *
 * When the agent starts on a request, the page the person is on is noted
 * along with what the board holds. While that run lasts, each change from
 * elsewhere asks where the agent's work went: an area it claimed for this
 * person's requests on another page, or a page that was not there before
 * and now has the agent's items. Once found, the page is turned to when the
 * person has been still for a moment; the run gives up after a minute, or
 * as soon as the person goes to another page themselves.
 *
 * A run carries on through short pauses: the agent stopping and starting
 * again within a couple of seconds is the same run, and within ten seconds
 * too unless the person is no longer where the run began. Thirty seconds
 * after the agent stops, with the board in view, the run is over.
 */

import {
  boardPages,
  FIRST_PAGE_ID,
  isPageMintedElementId,
  pageElements,
  pageOf,
  type BoardContent,
  type ClaimedArea,
  type ElementId,
  type PageId,
} from '@openartifactsai/whiteboard-core';

/** How long the agent may stop and still be on the same run, ms. */
export const SAME_RUN_PAUSE_MS = 2000;
/** A longer pause that is still the same run while the person stays put, ms. */
export const RESUMED_RUN_PAUSE_MS = 10_000;
/** A page found but not yet turned to is let go after this long, ms. */
export const TURN_GIVE_UP_MS = 60_000;
/** The person has to be still this long before the page turns, ms. */
export const TURN_QUIET_MS = 1500;
/** How often the wait for quiet looks again, ms. */
export const TURN_RETRY_MS = 100;
/** A run ends this long after the agent stops while the board is in view, ms. */
export const RUN_EXPIRY_MS = 30_000;

/** What the turner reads and does (timers included, so tests can drive it). */
export interface PageTurnerHost {
  now(): number;
  after(ms: number, run: () => void): () => void;
  agentWorking(): boolean;
  /** The board is on screen (the tab shown, the host not away). */
  inView(): boolean;
  openPage(): PageId;
  /** The person is in the middle of something: pressing, commenting, a dialog, following. */
  occupied(): boolean;
  /** When the person last changed the board. */
  lastEditAt(): number;
  /** Notes where things are as a run begins. */
  begin(): void;
  /**
   * Where the agent's work went since the run began, seen from `start`:
   * a page, `null` when the person already left `start`, `undefined` when
   * nothing new is on another page yet.
   */
  find(start: PageId): PageId | null | undefined;
  turn(page: PageId): void;
}

export interface PageTurner {
  /** The agent started or stopped working. */
  agentChanged(): void;
  /** The board changed: `remote` from elsewhere, else by the person. */
  boardChanged(remote: boolean): void;
  /** The board came into view or went out of it. */
  viewChanged(): void;
  stop(): void;
}

export function createPageTurner(host: PageTurnerHost): PageTurner {
  let running = false;
  let settled = false;
  let start: PageId | undefined;
  let turnedTo: PageId | undefined;
  let stoppedAt: number | undefined;
  let lastBusyAt = -Infinity;
  let pending: { page: PageId; since: number; from?: PageId } | undefined;
  let cancelRetry: (() => void) | undefined;
  let cancelExpiry: (() => void) | undefined;

  const settle = (): void => {
    pending = undefined;
    settled = true;
  };

  const tryTurn = (): void => {
    if (pending === undefined) return;
    const now = host.now();
    if (host.occupied()) lastBusyAt = now;
    const open = host.openPage();
    pending.from ??= open;
    if (now - pending.since > TURN_GIVE_UP_MS || open !== pending.from) return settle();
    if (now - Math.max(lastBusyAt, host.lastEditAt()) < TURN_QUIET_MS) {
      cancelRetry = host.after(TURN_RETRY_MS, tryTurn);
      return;
    }
    const { page } = pending;
    settle();
    turnedTo = page;
    host.turn(page);
  };

  const look = (): void => {
    if (start === undefined) return;
    const page = host.find(start);
    if (page === null) return settle();
    if (page === undefined || pending !== undefined) return;
    pending = { page, since: host.now() };
    tryTurn();
  };

  const viewChanged = (): void => {
    cancelExpiry?.();
    cancelExpiry =
      host.agentWorking() || !host.inView()
        ? undefined
        : host.after(RUN_EXPIRY_MS, () => {
            running = false;
          });
  };

  return {
    agentChanged() {
      viewChanged();
      if (!host.agentWorking()) {
        stoppedAt ??= host.now();
        return;
      }
      const pause = stoppedAt === undefined ? 0 : host.now() - stoppedAt;
      stoppedAt = undefined;
      if (running && pause < SAME_RUN_PAUSE_MS) return;
      const open = host.openPage();
      if (running && pause < RESUMED_RUN_PAUSE_MS && open !== turnedTo) {
        if (start !== undefined && start !== open) settle();
        return;
      }
      running = true;
      settled = false;
      pending = undefined;
      turnedTo = undefined;
      start = open;
      cancelRetry?.();
      host.begin();
    },
    boardChanged(remote) {
      if (!remote) lastBusyAt = host.now();
      else if (running && !settled) look();
    },
    viewChanged,
    stop() {
      cancelExpiry?.();
      cancelRetry?.();
      settle();
    },
  };
}

/** The board as a run began, and what the person moved between pages since. */
export interface RunStart {
  /** The pages there were (undefined when the board was empty). */
  pages: ReadonlySet<PageId> | undefined;
  /** This person's claims there were, as JSON. */
  claims: ReadonlySet<string>;
  /** Each item's page. */
  pageOfItem: ReadonlyMap<ElementId, PageId>;
  /** Items the person moved to another page since, and where to. */
  moved: Map<ElementId, PageId>;
  /** A claim of an area on the first page (no page given) has been seen. */
  firstPageClaimed: boolean;
  /** The content last seen, to tell what the person moved. */
  last: BoardContent;
}

export function startRun(whole: BoardContent, ownClaims: readonly ClaimedArea[]): RunStart {
  return {
    pages: whole.elements.length === 0 ? undefined : new Set(boardPages(whole).map((page) => page.id)),
    claims: new Set(ownClaims.map((claim) => JSON.stringify(claim))),
    pageOfItem: new Map(whole.elements.map((element) => [element.id, pageOf(whole, element.id)])),
    moved: new Map(),
    firstPageClaimed: false,
    last: whole,
  };
}

/** Notes a change: items the person moved to another page are not the agent's work. */
export function noteRunChange(run: RunStart, whole: BoardContent, remote: boolean): void {
  if (!remote && whole.paged !== run.last.paged) {
    for (const { id } of run.last.elements) {
      const now = pageOf(whole, id);
      if (now !== pageOf(run.last, id)) run.moved.set(id, now);
    }
  }
  run.last = whole;
}

/** Where the agent's work went since `run` began (see {@link PageTurnerHost.find}, without the `null`). */
export function agentWorkPage(run: RunStart, whole: BoardContent, ownClaims: readonly ClaimedArea[], start: PageId): PageId | undefined {
  const listed = new Set(boardPages(whole).map((page) => page.id));
  const fresh = ownClaims.filter((claim) => !run.claims.has(JSON.stringify(claim)));
  const has = (id: ElementId): boolean => whole.elements.some((element) => element.id === id);
  for (const claim of fresh) {
    const first = claim.ids?.[0];
    const page =
      claim.x !== undefined && claim.page !== undefined
        ? claim.page
        : first !== undefined && !run.moved.has(first) && has(first)
          ? pageOf(whole, first)
          : undefined;
    if (page !== undefined && page !== start && listed.has(page)) return page;
  }
  const agentItemsOn = (page: PageId, allowKnown: boolean): boolean =>
    pageElements(whole, page).some(
      (element) =>
        !isPageMintedElementId(element.id) && run.moved.get(element.id) !== page && (allowKnown || run.pageOfItem.get(element.id) !== page),
    );
  if (fresh.some((claim) => claim.x !== undefined && claim.page === undefined)) run.firstPageClaimed = true;
  if (run.firstPageClaimed && !agentItemsOn(start, false) && agentItemsOn(FIRST_PAGE_ID, false)) return FIRST_PAGE_ID;
  return boardPages(whole).find((page) => run.pages?.has(page.id) === false && agentItemsOn(page.id, true))?.id;
}
