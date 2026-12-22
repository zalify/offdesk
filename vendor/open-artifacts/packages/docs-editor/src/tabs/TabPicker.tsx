/** The page's tab readout and compact tab picker. A pinned list leaves just its placement switch in the menu. */
import { ChromeButton, ChromePopover, PanelEdge, usePanelWidth } from '@openartifactsai/editor-kit/react';
import { cn, SwitchInput } from '@openartifactsai/ui';
import { ChevronDown } from 'lucide-react';
import { type ReactNode, useMemo } from 'react';
import { PHONE_QUERY, useMedia } from '../app/media.ts';
import { useDisplay, useDocs } from '../app/store.ts';
import { writeDisplay } from '../page/display.ts';
import { NewTabButton, TabsError } from './TabExtras.tsx';
import { CHANGED_DOT, TAB_CHANGED_WORDS, useSomeTabChanged } from './changed.ts';
import { setTabsUi, useTabsUi } from './state.ts';
import { TabList } from './TabList.tsx';
import { useTabsFitOnPage, useTabsLayout } from './TabsFrame.tsx';
import { displayNames, tabTree } from './tree.ts';

const close = () => setTabsUi({ pickerOpen: false });
const PANEL_MIN = 224;
const PANEL_MAX = 480;

export function TabPicker(): ReactNode {
  const files = useDocs(state => state.project?.files);
  const activeTab = useDocs(state => state.activeTab);
  const writable = useDocs(state => state.writable);
  const phone = useMedia(PHONE_QUERY);
  const open = useTabsUi(state => state.pickerOpen);
  const panel = usePanelWidth('docs.tabs.width', 256, PANEL_MIN, PANEL_MAX, typeof window === 'undefined' ? Infinity : window.innerWidth - 32);
  const names = useMemo(() => displayNames(tabTree(files ?? [])), [files]);
  const onPage = useTabsLayout()?.mode === 'aside' && writable;
  const name = !onPage && activeTab ? names.get(activeTab) : undefined;
  const changed = useSomeTabChanged();

  const trigger = (
    <ChromeButton
      aria-label={name ? `Tabs, ${name}` : 'Tabs'}
      aria-description={changed ? (name ? TAB_CHANGED_WORDS.elsewhere(name) : TAB_CHANGED_WORDS.some) : undefined}
      title="Document tabs"
      data-testid="tab-rail-trigger"
      className="min-w-0 max-w-64 shrink gap-1.5 px-2 data-[popup-open]:bg-[color-mix(in_srgb,var(--doc-fg)_10%,transparent)]"
    >
      <span className="relative flex shrink-0">
        <svg aria-hidden="true" width="18" height="18" viewBox="0 0 18 18" fill="none" stroke="currentColor" strokeWidth="1.2" strokeLinecap="round">
          <path d="M2.5 3.5h13M2.5 9h13M2.5 14.5h6" />
        </svg>
        {changed && <span aria-hidden="true" data-tab-changed="" className={cn(CHANGED_DOT, 'absolute -right-0.5 -top-0.5')} />}
      </span>
      {name && names.size > 1 && (
        <span aria-hidden="true" data-tab-count="" className="inline-flex h-[18px] min-w-[18px] shrink-0 items-center justify-center rounded-full bg-chrome-hover px-1.5 text-[10px] tabular-nums text-chrome-muted">
          {names.size}
        </span>
      )}
      <span data-readout-name="" dir="auto" className="min-w-0 max-w-40 truncate">{name ?? 'Tabs'}</span>
      <ChevronDown className="size-3.5 shrink-0 text-chrome-muted" strokeWidth={2} />
    </ChromeButton>
  );

  return (
    <ChromePopover
      trigger={trigger}
      side="bottom"
      align="start"
      gap={3}
      label="Tabs panel"
      open={open}
      onOpenChange={next => setTabsUi(next ? { pickerOpen: true, error: null } : { pickerOpen: false, renaming: null })}
      initialFocus={by => by === 'keyboard' ? document.querySelector<HTMLElement>('[data-tabs-list="menu"] [aria-current="page"]') : false}
      className="relative flex max-h-[var(--available-height)] max-w-[calc(100vw-2rem)] flex-col"
      style={{ width: panel.width }}
    >
      {!onPage && (
        <>
          <TabList variant="menu" onOpened={close} className="max-h-[60vh] overflow-y-auto overscroll-contain" />
          <TabsError />
          {writable && <NewTabButton compact />}
          {writable && !phone && <div className="mx-2.5 my-1 h-px shrink-0 bg-chrome-line" />}
        </>
      )}
      {writable && !phone && <ShowOnPageRow />}
      <PanelEdge label="Resize tabs panel" side="right" width={panel.width} min={PANEL_MIN} max={PANEL_MAX} onResize={panel.resize} onReset={panel.reset} />
    </ChromePopover>
  );
}

function ShowOnPageRow(): ReactNode {
  const on = useDisplay().tabsLocation === 'left';
  const fits = useTabsFitOnPage();
  return (
    <div data-testid="tabs-place-row" className="shrink-0">
      <label className="flex h-7 cursor-pointer items-center justify-between gap-3 rounded-[8px] px-2.5 hover:bg-chrome-hover pointer-coarse:h-10">
        Show on page
        <SwitchInput aria-label="Show on page" checked={on} onChange={next => void writeDisplay('tabsLocation', next ? 'left' : 'menu')} />
      </label>
      {on && !fits && (
        <p role="status" className="px-2.5 pb-1 text-[12px] leading-4 text-chrome-muted">
          Tabs show beside the text once this Doc has two tabs or two headings.
        </p>
      )}
    </div>
  );
}
