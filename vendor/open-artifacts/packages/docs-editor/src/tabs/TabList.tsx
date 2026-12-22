/**
 * The doc's tabs as a tree: subtabs indented under their tab, the open tab's headings under it, a menu on each row,
 * and rows dragged before, after or into one another. Drawn in the tab picker and, when the tabs show on the page,
 * beside the text.
 */
import { cn } from '@openartifactsai/ui';
import { ChevronRight } from 'lucide-react';
import { type DragEvent, type KeyboardEvent, type ReactNode, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { useDocs } from '../app/store.ts';
import { dropTab, dropTabAtEnd, openTab, stepTab } from './actions.ts';
import { jumpToHeading, type OutlineHeading, useCurrentHeading, useOutline } from './outline.ts';
import { TabEdge } from './TabEdge.tsx';
import type { EdgeRow } from './edge.ts';
import { NewTabButton, TabsError } from './TabExtras.tsx';
import { expandRow, setTabsUi, useTabsUi } from './state.ts';
import { TabRenameInput } from './TabRenameInput.tsx';
import { TabRowMenu } from './TabRowMenu.tsx';
import { canMove, displayNames, type DropZone, dropMove, flatten, type FlatTab, type TabNode, tabTree } from './tree.ts';
import { PeerDots } from '../presence/PeerDots.tsx';
import { CHANGED_DOT, TAB_CHANGED_WORDS, useChangedTabs } from './changed.ts';
import { TabCommentCount } from './TabCommentCount.tsx';

const DRAG_TYPE = 'application/x-docs-tab';
const INDENT_REM = 0.875;

interface DropHint {
  id: string;
  zone: DropZone;
}

export interface TabListProps {
  /** After a tab or heading is opened from the list (the picker closes). */
  onOpened?: () => void;
  variant: 'menu' | 'aside' | 'edge';
  className?: string;
}

/** What the toggle on a row folds: its subtabs, the open tab's headings, or both. */
type FoldKind = 'subtabs' | 'headings' | 'both';

const FOLD_WORDS: Record<FoldKind, string> = { subtabs: 'subtabs', headings: 'headings', both: 'headings and subtabs' };

function zoneAt(event: DragEvent<HTMLElement>): DropZone {
  const box = event.currentTarget.getBoundingClientRect();
  const offset = event.clientY - box.top;
  return offset < box.height * 0.25 ? 'before' : offset > box.height * 0.75 ? 'after' : 'into';
}

/** Rows hidden under a shut row are left out. */
function visibleRows(tree: readonly TabNode[], isOpen: (node: TabNode) => boolean): FlatTab[] {
  const rows: FlatTab[] = [];
  const walk = (nodes: readonly TabNode[], depth: number, parentId: string | undefined) => {
    for (const node of nodes) {
      rows.push({ node, depth, parentId });
      if (node.children.length && isOpen(node)) walk(node.children, depth + 1, node.id);
    }
  };
  walk(tree, 0, undefined);
  return rows;
}

export function TabList({ variant, onOpened, className }: TabListProps): ReactNode {
  const changed = useChangedTabs(state => state.tabs);
  const files = useDocs(state => state.project?.files);
  const activeTab = useDocs(state => state.activeTab);
  const writable = useDocs(state => state.writable);
  const compact = variant === 'menu';
  const edge = variant === 'edge';
  const [edgeOpen, setEdgeOpen] = useState(false);
  const [menuOpen, setMenuOpen] = useState(false);
  const busy = useTabsUi(state => state.busy);
  const expanded = useTabsUi(state => state.expanded);
  const renaming = useTabsUi(state => state.renaming?.id ?? null);
  const headings = useOutline(activeTab);
  const current = useCurrentHeading(headings);
  const top = headings.reduce((level, heading) => Math.min(level, heading.level), Infinity);
  // The edge opens on the full outline. The compact picker and pinned list start with just the tabs.
  const pinnedOutline = useTabsUi(state => state.outlineTab);
  const [toggled, setToggled] = useState<string | null>(null);
  useLayoutEffect(() => setToggled(null), [activeTab]);
  const showHeadings = variant === 'aside' ? pinnedOutline === activeTab : edge ? toggled !== activeTab : toggled === activeTab;
  const setOutline = (shown: boolean) => {
    if (variant === 'aside') setTabsUi({ outlineTab: shown ? activeTab : null });
    else setToggled(shown === edge ? null : activeTab);
  };
  const tree = useMemo(() => tabTree(files ?? []), [files]);
  const names = useMemo(() => displayNames(tree), [tree]);
  const [dragging, setDragging] = useState<string | null>(null);
  const [hint, setHint] = useState<DropHint | null>(null);
  const box = useRef<HTMLDivElement>(null);

  const isOpen = (node: TabNode) => node.children.length > 0 && expanded[node.id] !== false;
  const rows = visibleRows(tree, isOpen);
  const onlyTab = names.size <= 1;
  const hasHeadings = (node: TabNode) => node.id === activeTab && headings.length > 0;
  const foldOf = (node: TabNode) => {
    const outline = hasHeadings(node);
    const children = node.children.length > 0;
    if (!outline && !children) return null;
    const opened = (!outline || showHeadings) && (!children || isOpen(node));
    const toggleHeadings = outline && (opened || !showHeadings);
    const toggleChildren = children && (opened || !isOpen(node));
    const kind: FoldKind = toggleChildren ? (toggleHeadings ? 'both' : 'subtabs') : 'headings';
    return { opened, kind };
  };
  const toggle = (node: TabNode, next: boolean) => {
    if (hasHeadings(node)) setOutline(next);
    if (node.children.length) setTabsUi(state => ({ expanded: { ...state.expanded, [node.id]: next } }));
  };

  // A link, search or a move can take us into a folded branch.
  useLayoutEffect(() => {
    const all = flatten(tree);
    let parent = all.find(row => row.node.id === activeTab)?.parentId;
    while (parent) {
      expandRow(parent);
      parent = all.find(row => row.node.id === parent)?.parentId;
    }
  }, [activeTab, tree]);
  useLayoutEffect(() => {
    if (edge || !box.current) return;
    const target = box.current.querySelector<HTMLElement>('[aria-current="location"]') ?? box.current.querySelector<HTMLElement>('[aria-current="page"]');
    target?.scrollIntoView({ block: 'nearest' });
  }, [activeTab, current, showHeadings, edge]);

  useLayoutEffect(() => {
    const list = box.current;
    if (!list || compact) return;
    const measure = () => {
      list.toggleAttribute('data-more-above', list.scrollTop > 1);
      list.toggleAttribute('data-more-below', list.scrollTop + list.clientHeight < list.scrollHeight - 1);
    };
    measure();
    list.addEventListener('scroll', measure, { passive: true });
    const observer = new ResizeObserver(measure);
    observer.observe(list);
    observer.observe(list.firstElementChild!);
    return () => {
      observer.disconnect();
      list.removeEventListener('scroll', measure);
    };
  }, [compact, edgeOpen]);

  const finish = () => {
    if (edge) setEdgeOpen(false);
    onOpened?.();
  };
  const open = (node: TabNode) => {
    if (!compact && hasHeadings(node)) {
      setOutline(!showHeadings);
      return;
    }
    openTab(node.id);
    finish();
  };
  const jump = (heading: OutlineHeading) => {
    finish();
    requestAnimationFrame(() => jumpToHeading(heading));
  };

  const focusables = () => [...(box.current?.querySelectorAll<HTMLElement>('[data-tab-focus]') ?? [])];
  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (event.defaultPrevented || !event.currentTarget.contains(event.target as Node)) return;
    const items = focusables();
    const at = items.indexOf(document.activeElement as HTMLElement);
    const go = (index: number) => {
      event.preventDefault();
      items[Math.max(0, Math.min(items.length - 1, index))]?.focus();
    };
    const id = (document.activeElement as HTMLElement | null)?.dataset.tabRow;
    if (writable && id && event.altKey && event.shiftKey) {
      const step = event.key === 'ArrowUp' ? 'up' : event.key === 'ArrowDown' ? 'down' : event.key === 'ArrowRight' ? 'into' : event.key === 'ArrowLeft' ? 'out' : null;
      if (step) {
        event.preventDefault();
        void stepTab(id, step);
        return;
      }
    }
    if (event.key === 'ArrowDown') go(at + 1);
    else if (event.key === 'ArrowUp') go(at < 0 ? items.length - 1 : at - 1);
    else if (event.key === 'Home') go(0);
    else if (event.key === 'End') go(items.length - 1);
    else if (event.key === 'ArrowRight' || event.key === 'ArrowLeft') {
      const row = rows.find(row => row.node.id === id);
      const fold = row && foldOf(row.node);
      const right = event.key === 'ArrowRight';
      if (row && fold && right !== fold.opened) {
        event.preventDefault();
        toggle(row.node, right);
      } else if (right && fold) go(at + 1);
      else if (!right) {
        const parent = items.findIndex(button => button.dataset.tabRow === (id ? row?.parentId : activeTab));
        if (parent >= 0) go(parent);
      }
    } else if (id && ((event.key === 'F10' && event.shiftKey) || event.key === 'ContextMenu')) {
      event.preventDefault();
      (document.activeElement as HTMLElement).parentElement?.querySelector<HTMLButtonElement>('[data-tab-menu]')?.click();
    } else if (id && writable && event.key === 'F2') {
      event.preventDefault();
      setTabsUi({ renaming: { id, draft: files?.find(file => file.id === id)?.name ?? '' } });
    }
  };

  const dragProps = (id: string) =>
    writable && renaming !== id
      ? {
          draggable: true,
          onDragStart: (event: DragEvent<HTMLElement>) => {
            event.dataTransfer.setData(DRAG_TYPE, id);
            event.dataTransfer.effectAllowed = 'move';
            setDragging(id);
          },
          onDragEnd: () => {
            setDragging(null);
            setHint(null);
          },
          onDragOver: (event: DragEvent<HTMLElement>) => {
            if (!dragging || !event.dataTransfer.types.includes(DRAG_TYPE)) return;
            const zone = zoneAt(event);
            const move = dropMove(tree, id, zone);
            if (!move || dragging === id || !canMove(tree, dragging, move)) {
              setHint(null);
              return;
            }
            event.preventDefault();
            event.stopPropagation();
            event.dataTransfer.dropEffect = 'move';
            if (hint?.id !== id || hint.zone !== zone) setHint({ id, zone });
          },
          onDrop: (event: DragEvent<HTMLElement>) => {
            const moved = event.dataTransfer.getData(DRAG_TYPE);
            setDragging(null);
            setHint(null);
            if (!moved) return;
            event.preventDefault();
            event.stopPropagation();
            void dropTab(moved, id, zoneAt(event));
          },
        }
      : {};

  const list = edge && !edgeOpen ? null : (
    <div ref={box} data-tabs-list={variant} data-tabs-scroller=""
      className={cn('flex min-h-0 flex-col gap-px overflow-y-auto overscroll-contain', !compact && 'p-0.5 pb-2', className)}
      onKeyDown={onKeyDown}>
      <div role="tree" aria-label="Document tabs" className={cn('flex flex-col', !compact && 'gap-px')}>
        {rows.map(({ node, depth }) => {
          const id = node.id;
          const name = names.get(id) ?? node.file.name;
          const active = id === activeTab;
          const fold = foldOf(node);
          const zone = hint?.id === id ? hint.zone : null;
          return (
            <div
              key={id}
              role="treeitem"
              aria-level={depth + 1}
              aria-selected={active}
              aria-expanded={fold?.opened}
              aria-label={changed.has(id) ? TAB_CHANGED_WORDS.row(name) : name}
              className="relative"
              {...dragProps(id)}
            >
              <div
                data-tab-line=""
                data-selected={active ? '' : undefined}
                className={cn(
                  'group/row relative flex items-center rounded-[8px] hover:bg-chrome-hover',
                  compact ? 'h-7 pr-1 pointer-coarse:h-10' : 'h-8 pr-1',
                  zone === 'into' && 'ring-1 ring-chrome-accent',
                  dragging === id && 'opacity-40',
                )}
                style={{ paddingLeft: `${depth * INDENT_REM}rem` }}
                onContextMenu={event => {
                  if (event.shiftKey || renaming) return;
                  event.preventDefault();
                  event.currentTarget.querySelector<HTMLButtonElement>('[data-tab-menu]')?.click();
                }}
              >
                {zone === 'before' ? <span aria-hidden="true" className="absolute inset-x-1 -top-px h-0.5 rounded bg-chrome-accent" /> : null}
                {zone === 'after' ? <span aria-hidden="true" className="absolute inset-x-1 -bottom-px h-0.5 rounded bg-chrome-accent" /> : null}
                {fold && renaming !== id && (
                  <button
                    type="button"
                    tabIndex={-1}
                    aria-label={`${fold.opened ? 'Hide' : 'Show'} ${FOLD_WORDS[fold.kind]} in ${name}`}
                    data-tab-toggle=""
                    className={cn('absolute inset-y-0 z-10 flex items-center justify-center text-chrome-muted hover:text-chrome-fg', compact ? 'w-6' : 'w-[29px]')}
                    onClick={() => toggle(node, !fold.opened)}
                  >
                    <ChevronRight className={cn('size-3 transition-transform', fold.opened && 'rotate-90')} strokeWidth={2.4} />
                  </button>
                )}
                {renaming === id ? (
                  <TabRenameInput id={id} name={name} />
                ) : (
                  <button
                    type="button"
                    data-tab-focus=""
                    data-tab-row={id}
                    aria-current={active ? 'page' : undefined}
                    title={name}
                    className={cn('flex h-full min-w-0 flex-1 items-center rounded-[6px] pr-1 text-left outline-none focus-visible:outline-2 focus-visible:outline-chrome-focus',
                      compact ? 'pl-[26px]' : 'pl-[29px]', active && 'font-medium')}
                    onClick={() => open(node)}
                    onDoubleClick={writable ? () => setTabsUi({ renaming: { id, draft: node.file.name } }) : undefined}
                  >
                    <span data-tab-name="" dir="auto" className={cn(!changed.has(id) && 'flex-1')}>{name}</span>
                    {changed.has(id) && (
                      <span aria-hidden="true" className="flex flex-1 items-center pl-1.5" data-tab-changed="">
                        <span className={CHANGED_DOT} />
                      </span>
                    )}
                    <TabCommentCount tab={id} />
                    <PeerDots tabId={id} className="ml-1 inline-flex shrink-0" />
                  </button>
                )}
                {renaming !== id && <TabRowMenu tree={tree} id={id} name={name} writable={writable} onlyTab={onlyTab} onOpenChange={setMenuOpen} />}
              </div>
              {active && showHeadings && headings.length > 0 && (
                <HeadingRows headings={headings} top={top} depth={depth} tabName={name} onJump={jump} current={current} compact={compact} />
              )}
            </div>
          );
        })}
      </div>
      {writable && dragging ? (
        <div
          aria-hidden="true"
          className={cn('mt-0.5 h-6 rounded-[8px] border border-dashed border-chrome-line', hint?.id === '' && 'border-chrome-accent')}
          onDragOver={event => {
            if (!dragging) return;
            event.preventDefault();
            if (hint?.id !== '') setHint({ id: '', zone: 'after' });
          }}
          onDragLeave={() => setHint(null)}
          onDrop={event => {
            event.preventDefault();
            const moved = event.dataTransfer.getData(DRAG_TYPE);
            setDragging(null);
            setHint(null);
            if (moved) void dropTabAtEnd(moved);
          }}
        />
      ) : null}
      {!compact && writable && <NewTabButton />}
      {!compact && <TabsError />}
    </div>
  );
  if (!edge) return list;
  const marks: EdgeRow[] = [];
  for (const { node, depth } of rows) {
    const active = node.id === activeTab;
    marks.push({ kind: 'tab', depth, current: active, changed: changed.has(node.id) });
    if (active && showHeadings) {
      for (const heading of headings) marks.push({ kind: 'heading', depth: heading.level - top, current: heading.key === current });
    }
  }
  return (
    <TabEdge rows={marks} held={menuOpen || !!renaming || !!dragging || busy} open={edgeOpen} setOpen={setEdgeOpen}>
      {list}
    </TabEdge>
  );
}

interface HeadingRowsProps {
  headings: readonly OutlineHeading[];
  top: number;
  depth: number;
  tabName: string;
  current: string | null;
  compact: boolean;
  onJump: (heading: OutlineHeading) => void;
}

function HeadingRows({ headings, top, depth, tabName, current, compact, onJump }: HeadingRowsProps): ReactNode {
  return (
    <div role="group" aria-label={`Headings in ${tabName}`}
      className={cn('flex flex-col', !compact && 'mt-1 gap-px border-l border-chrome-line')}
      style={{ marginLeft: `calc(${depth * INDENT_REM}rem + ${compact ? 26 : 27}px)` }}>
      {headings.map(heading => (
        <button
          key={heading.key}
          type="button"
          data-tab-focus=""
          data-outline-row={heading.key}
          aria-current={current === heading.key ? 'location' : undefined}
          title={heading.text}
          className={cn('relative flex h-7 min-w-0 items-center pr-2 text-left outline-none hover:text-chrome-fg focus-visible:outline-2 focus-visible:outline-chrome-focus',
            compact ? 'rounded-[8px] hover:bg-chrome-hover aria-current:bg-chrome-hover' : 'text-[13px]',
            current === heading.key ? 'font-medium text-chrome-fg' : 'text-chrome-muted')}
          style={{ paddingLeft: 15 + (heading.level - top) * 16 }}
          onClick={() => onJump(heading)}
        >
          {current === heading.key && !compact && <span aria-hidden="true" className="absolute -left-px h-3.5 w-0.5 rounded-full bg-chrome-fg" />}
          <span data-outline-name="" dir="auto" className="flex-1">{heading.text}</span>
        </button>
      ))}
    </div>
  );
}
