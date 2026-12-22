/** A fixed list in the page margin when it fits, otherwise the compact outline at the left edge. */
import { PanelEdge } from '@openartifactsai/editor-kit/react';
import type { ReactNode } from 'react';
import { TAB_MIN } from './layout.ts';
import { TabList } from './TabList.tsx';
import { useTabsLayout } from './TabsFrame.tsx';

export function TabsAside(): ReactNode {
  const layout = useTabsLayout();
  if (!layout || layout.mode === 'menu') return null;
  if (layout.mode === 'edge') return <TabList variant="edge" />;
  return (
    <aside aria-label="Tabs" data-tabs-aside="" className="absolute bottom-6 left-2.5 top-10 z-20 flex flex-col" style={{ width: layout.width }}>
      <TabList variant="aside" />
      <PanelEdge label="Resize tabs list" side="right" width={layout.width} min={TAB_MIN} max={layout.max} onResize={layout.resize} onReset={layout.reset} />
    </aside>
  );
}
