/**
 * The threads of the open tab, or of every tab by tab, in one list beside the page, filtered to the open, those
 * involving the viewer, the resolved or all of them.
 */
import { announce } from '@openartifactsai/editor-kit';
import { ChromeButton, ChromeMenu, ChromeMenuCheckboxItem, ChromeMenuItem, ChromeMenuSeparator, PanelEdge, usePanelWidth } from '@openartifactsai/editor-kit/react';
import type { CommentThread } from '@openartifactsai/runtime';
import { ListFilter, X } from 'lucide-react';
import { type KeyboardEvent, type ReactNode, useEffect, useLayoutEffect, useMemo, useRef } from 'react';
import { PHONE_QUERY, useMedia } from '../app/media.ts';
import { useDocs } from '../app/store.ts';
import { revealThread } from './actions.ts';
import { closeCommentList } from './list-view.ts';
import { useOpenSuggestions } from '../suggest/model.ts';
import { setSuggest, useSuggest } from '../suggest/store.ts';
import { AsideCard } from './AsideCard.tsx';
import { NewThreadCard } from './NewThreadCard.tsx';
import { lookedAt, useNewestOnTab } from './reads.ts';
import { type CommentFilter, type CommentScope, docComments, myName, setCommentUi, useCommentUi, useThreads } from './store.ts';
import { ReactionChip, ThreadCard } from './ThreadCard.tsx';
import { byRecent, EMPTY_FILTER, filterSaid, inFilter, isReactionThread, listCount } from './threads.ts';

const FILTERS: ReadonlyArray<{ value: CommentFilter; label: string }> = [
  { value: 'open', label: 'Open' },
  { value: 'mine', label: 'Involving you' },
  { value: 'resolved', label: 'Resolved' },
  { value: 'all', label: 'All' },
];

const SCOPES: ReadonlyArray<{ value: CommentScope; label: string }> = [
  { value: 'tab', label: 'This tab' },
  { value: 'all', label: 'All tabs' },
];

interface TabGroup {
  tab: string | null;
  name: string | null;
  threads: CommentThread[];
}

function groupByTab(threads: readonly CommentThread[], files: ReadonlyArray<{ id: string; name: string }>): TabGroup[] {
  const groups = new Map<string | null, CommentThread[]>();
  for (const thread of threads) {
    const tab = docComments.anchorOf(thread).tab;
    const known = tab !== null && files.some(file => file.id === tab) ? tab : null;
    groups.set(known, [...(groups.get(known) ?? []), thread]);
  }
  const ordered: TabGroup[] = [];
  const doc = groups.get(null);
  if (doc) ordered.push({ tab: null, name: null, threads: doc.sort(byRecent) });
  for (const file of files) {
    const items = groups.get(file.id);
    if (items) ordered.push({ tab: file.id, name: file.name, threads: items.sort(byRecent) });
  }
  return ordered;
}

const LIST_WIDTH = 320;
const LIST_MIN = 240;
const LIST_MAX = 600;

export function CommentList(): ReactNode {
  const threads = useThreads(state => state.threads);
  const active = useThreads(state => state.active);
  const chosen = useCommentUi(state => state.filter);
  // "Involving you" needs to know who is looking; until then the list falls back to the open threads.
  const me = myName();
  const filter: CommentFilter = chosen === 'mine' && !me ? 'open' : chosen;
  const filters = useMemo(() => (me ? FILTERS : FILTERS.filter(each => each.value !== 'mine')), [me]);
  const holds = useCommentUi(state => state.placed);
  const files = useDocs(state => state.project?.files);
  const activeTab = useDocs(state => state.activeTab);
  const writing = useCommentUi(state => !!state.composer && state.composer.anchor.tab === activeTab);
  const asides = useCommentUi(state => state.asides);
  const list = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    if (writing && list.current) list.current.scrollTop = 0;
  }, [writing]);
  // The list open on a shown page: the tab's news has been looked at, as it comes.
  const newest = useNewestOnTab(activeTab);
  useEffect(() => {
    const look = () => {
      if (document.visibilityState === 'visible') lookedAt(activeTab ?? '');
    };
    look();
    document.addEventListener('visibilitychange', look);
    return () => document.removeEventListener('visibilitychange', look);
  }, [activeTab, newest]);

  const tabs = files?.length ?? 0;
  const allTabs = useCommentUi(state => state.scope === 'all') && tabs > 1;
  const suggestions = useOpenSuggestions(state => state.cards.length > 0);
  const cardsShown = useSuggest(state => state.cardsShown);
  // Threads on no tab the doc lists belong to every tab's list.
  const inScope = useMemo(
    () =>
      allTabs
        ? threads
        : threads.filter(thread => {
            const tab = docComments.anchorOf(thread).tab;
            return tab === activeTab || tab === null || !files?.some(file => file.id === tab);
          }),
    [threads, allTabs, activeTab, files],
  );
  const groups = useMemo(() => groupByTab(inScope.filter(thread => inFilter(thread, filter, me)), files ?? []), [inScope, filter, me, files]);
  const count = listCount(
    filter,
    inScope.filter(thread => inFilter(thread, 'open', me)).length,
    groups.reduce((sum, group) => sum + group.threads.length, 0),
    allTabs,
  );
  const several = groups.length > 1;
  const panel = usePanelWidth('docs.comments.width', LIST_WIDTH, LIST_MIN, LIST_MAX);
  const phone = useMedia(PHONE_QUERY, false);
  // Escape closes the list when nothing in it is open or being written; whether it may is decided before the cards
  // and menus inside take the key.
  const leaving = useRef(false);
  const weighEscape = (event: KeyboardEvent) => {
    const target = event.target as HTMLElement;
    leaving.current =
      event.key === 'Escape' && !event.repeat && !event.shiftKey && !event.ctrlKey && !event.altKey && !event.metaKey &&
      !docComments.store.getState().active && !useCommentUi.getState().composer && !target.closest('[role="menu"], [aria-expanded="true"]');
  };
  const escape = (event: KeyboardEvent) => {
    if (!leaving.current || event.defaultPrevented) return;
    leaving.current = false;
    event.preventDefault();
    closeCommentList();
  };

  return (
    <aside
      className="relative flex max-w-[max(20rem,calc(100vw-24rem))] flex-none flex-col border-l border-chrome-line bg-chrome text-chrome-fg"
      style={phone ? { width: '100%', maxWidth: 'none' } : { width: panel.width }}
      aria-label="Comments"
      onKeyDownCapture={weighEscape}
      onKeyDown={escape}
    >
      <div className="flex h-11 flex-none items-center gap-2 border-b border-chrome-line pr-2 pl-4">
        <div className="min-w-0 flex-1 truncate text-[13px] font-semibold">
          Comments
          {count.n > 0 ? (
            <span className={`ml-1.5 font-normal ${count.shown === undefined ? 'text-chrome-muted' : 'text-chrome-fg/70'}`} data-testid="comments-count">
              {count.shown ?? (
                <>
                  {count.n} <span className="sr-only">{count.heard}</span>
                </>
              )}
            </span>
          ) : null}
        </div>
        <ChromeMenu
          align="end"
          tip={{ label: 'Filter' }}
          trigger={
            <ChromeButton square aria-label="Filter comments" pressed={filter === 'mine' || filter === 'resolved' || allTabs ? true : undefined} data-testid="comments-filter">
              <ListFilter className="size-4" strokeWidth={1.75} />
            </ChromeButton>
          }
        >
          {filters.map(each => (
            <ChromeMenuItem
              key={each.value}
              checked={filter === each.value}
              onSelect={() => {
                setCommentUi({ filter: each.value });
                announce(filterSaid(each.value, threads.filter(thread => inFilter(thread, each.value, me)).length));
              }}
            >
              {each.label}
            </ChromeMenuItem>
          ))}
          {tabs > 1 ? (
            <>
              <ChromeMenuSeparator />
              {SCOPES.map(each => (
                <ChromeMenuItem key={each.value} checked={(each.value === 'all') === allTabs} onSelect={() => setCommentUi({ scope: each.value })}>
                  {each.label}
                </ChromeMenuItem>
              ))}
            </>
          ) : null}
          {suggestions || !cardsShown ? (
            <>
              <ChromeMenuSeparator />
              <ChromeMenuCheckboxItem checked={cardsShown} onCheckedChange={shown => setSuggest({ cardsShown: shown })}>
                Show suggestion cards
              </ChromeMenuCheckboxItem>
            </>
          ) : null}
        </ChromeMenu>
        <button
          type="button"
          aria-label="Close comments"
          onClick={closeCommentList}
          className="grid size-7 place-items-center rounded-md text-chrome-muted hover:bg-chrome-hover"
        >
          <X className="size-4" />
        </button>
      </div>
      <div ref={list} className="flex min-h-0 flex-1 flex-col divide-y divide-chrome-line overflow-y-auto pb-6">
        {writing && <NewThreadCard flat />}
        {asides.map(aside => (
          <AsideCard key={aside.key} aside={aside} flat />
        ))}
        {groups.length === 0 && !writing && !asides.length ? (
          <div className="py-10 text-center text-[13px] text-chrome-muted">{EMPTY_FILTER[filter]}</div>
        ) : (
          groups.map(group => (
            <section key={group.tab ?? ''} className="flex flex-col divide-y divide-chrome-line" aria-label={group.name ?? 'Doc'}>
              {several && group.name ? <h3 className="px-4 pt-3 pb-1.5 text-[11px] font-medium uppercase tracking-wide text-chrome-muted">{group.name}</h3> : null}
              {group.threads.map(thread => {
                const open = thread.id === active;
                const onOpen = () => void revealThread(thread);
                const hold = holds.tab !== null && holds.tab === group.tab ? holds.holds[thread.id] : undefined;
                return isReactionThread(thread) ? (
                  <div key={thread.id} className={open ? 'bg-chrome-pressed px-4 py-3' : 'px-4 py-3 hover:bg-chrome-hover'}>
                    <ReactionChip thread={thread} open={open} onOpen={onOpen} />
                  </div>
                ) : (
                  <ThreadCard
                    key={thread.id}
                    thread={thread}
                    hold={hold}
                    open={open}
                    inList
                    elsewhere={group.tab !== null && group.tab !== activeTab}
                    tabName={!several && group.tab !== activeTab ? group.name : null}
                    onOpen={onOpen}
                  />
                );
              })}
            </section>
          ))
        )}
      </div>
      <PanelEdge label="Resize comments" side="left" width={panel.width} min={LIST_MIN} max={LIST_MAX} onResize={panel.resize} onReset={panel.reset} />
    </aside>
  );
}
