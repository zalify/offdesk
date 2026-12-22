import { usePanelWidth } from '@openartifactsai/editor-kit/react';
import { createContext, type CSSProperties, type ReactNode, useContext, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { NARROW_QUERY, PHONE_QUERY, useMedia } from '../app/media.ts';
import { useDisplay, useDocs } from '../app/store.ts';
import { writeDisplay } from '../page/display.ts';
import { rememberTabFolds, setTabsUi, useTabsUi } from './state.ts';
import { useZoom } from '../page/zoom.ts';
import { TAB_MIN, tabsHaveRoom, tabsWidths } from './layout.ts';
import { useOutline } from './outline.ts';

type Mode = 'menu' | 'edge' | 'aside';
interface Layout {
  mode: Mode;
  width: number;
  max: number;
  resize: (width: number) => void;
  reset: () => void;
}

const Context = createContext<Layout | null>(null);
export const useTabsLayout = () => useContext(Context);

export function useTabsFitOnPage(): boolean {
  const count = useDocs(state => state.project?.files.length ?? 0);
  const tab = useDocs(state => state.activeTab);
  const headings = useOutline(count < 2 ? tab : null);
  return count >= 2 || headings.length >= 2;
}

/** Share one measurement between the trigger, the list and the text, even when panels resize without a window resize. */
export function TabsFrame({ children }: { children: ReactNode }): ReactNode {
  const frame = useRef<HTMLDivElement>(null);
  const phone = useMedia(PHONE_QUERY);
  const narrow = useMedia(NARROW_QUERY);
  const display = useDisplay();
  const id = useDocs(state => state.project?.id);
  const second = useTabsUi(state => state.busy || state.renaming || state.pickerOpen ? null : state.secondTab);
  const project = useDocs(state => second ? state.project : null);
  useLayoutEffect(() => id ? rememberTabFolds(id) : undefined, [id]);
  useEffect(() => {
    if (!second || !project || !project.files.some(file => file.id === second)) return;
    setTabsUi({ secondTab: null });
    if (!phone && project.files.length >= 2 && project.display?.tabsLocation === undefined) void writeDisplay('tabsLocation', 'left');
  }, [second, project, phone]);
  const zoom = useZoom(state => state.zoom);
  const icons = useDocs(state => state.comments === 'margin');
  const fits = useTabsFitOnPage();
  const [size, setSize] = useState<{ width: number; room: boolean | null }>({ width: 0, room: null });
  useLayoutEffect(() => {
    const node = frame.current!;
    const measure = () => {
      const width = node.clientWidth;
      const height = node.clientHeight;
      setSize(last => {
        const room = tabsHaveRoom(width, height, last.room, icons);
        return last.room === room && last.width === width ? last : { width, room };
      });
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(node);
    return () => observer.disconnect();
  }, [icons]);
  const { auto, max } = tabsWidths(size.width, display.pageWidth === 'wide', zoom, icons);
  const panel = usePanelWidth('docs.tabs.left.width', auto, TAB_MIN, max);
  const mode: Mode = phone || narrow || !fits ? 'menu' : display.tabsLocation === 'left' && size.room ? 'aside' : 'edge';
  const inset = mode === 'aside' ? Math.max(176, panel.width) + 20 : 0;
  return (
    <Context.Provider value={{ mode, ...panel, max }}>
      <div ref={frame} className="relative flex min-w-0 flex-1" data-tabs-mode={mode}
        style={{ '--tabs-inset': `${inset}px`, '--doc-bar-height': phone ? '0px' : '36px' } as CSSProperties}>
        {children}
      </div>
    </Context.Provider>
  );
}
