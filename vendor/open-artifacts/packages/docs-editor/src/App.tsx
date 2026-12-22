/** The Docs page: the top bar, the open tab's text on its page with the cards over it and the toolbar at its foot, and the panels beside it. */
import { isDeviceFont, themeCssVars, themeTypographyCss } from '@openartifactsai/docs-core';
import { type CSSProperties, type ReactNode, useEffect, useMemo, useRef } from 'react';
import { editorActions } from './app/actions.ts';
import { useDisplay, useDocs } from './app/store.ts';
import { FOOT_ROOM, FootBar, useFootShown } from './chrome/FootBar.tsx';
import { PageBar } from './chrome/PageBar.tsx';
import { TabsCard, ViewCard } from './chrome/PageCards.tsx';
import { Slot } from './chrome/Slot.tsx';
import { TopBar } from './chrome/TopBar.tsx';
import { DocEditor } from './editor/DocEditor.tsx';
import { fontCss } from './editor/schema.ts';
import { VersionPreview, useVersionPreviewing } from './history/index.ts';
import { LockBanner } from './saving/SaveBanner.tsx';
import { useFinalText, useViewing } from './suggest/mode.ts';
import { ViewingPane } from './suggest/ViewingPane.tsx';
import { useZoom, useZoomFactor, watchFit, watchPagePinches } from './page/zoom.ts';
import { useDocumentWebFonts } from './page/web-fonts.ts';
import { useDarkMode } from './theme/store.ts';
import { TabsFrame } from './tabs/TabsFrame.tsx';
import { ExportScopeDialog } from './topbar/ExportScopeDialog.tsx';

export function App(): ReactNode {
  const phase = useDocs(state => state.phase);
  if (phase.kind === 'opening') return <div className="grid h-full place-items-center text-sm text-chrome-muted">Opening…</div>;
  if (phase.kind === 'failed')
    return (
      <div className="grid h-full place-items-center p-6 text-center">
        <div className="max-w-sm">
          <div className="mb-1 text-sm font-medium">This doc could not be opened</div>
          <div className="text-sm text-chrome-muted">{phase.message}</div>
        </div>
      </div>
    );
  return <DocShell />;
}

function DocShell(): ReactNode {
  const activeTab = useDocs(state => state.activeTab);
  const display = useDisplay();
  const dark = useDarkMode();
  const previewing = useVersionPreviewing();
  const viewing = useViewing() && !previewing;
  const finalText = useFinalText() && !previewing;
  const foot = useFootShown();
  const zoom = useZoomFactor();
  const fitting = useZoom(state => state.zoom === 'fit');
  const area = useRef<HTMLDivElement>(null);
  const scroller = useRef<HTMLElement>(null);
  const page = useRef<HTMLDivElement>(null);
  useDocumentWebFonts(display.headingFont, display.textFont, display.theme);
  const typography = useMemo(() => themeTypographyCss(display.theme, fontCss, '.doc-page[data-doc-theme] .doc-text'), [display.theme]);
  const themeVars = useMemo(() => themeCssVars(display.theme, dark, fontCss), [display.theme, dark]);
  useEffect(() => area.current && scroller.current ? watchPagePinches(area.current, scroller.current) : undefined, []);
  useEffect(() => (fitting && scroller.current && page.current ? watchFit(scroller.current, page.current) : undefined), [fitting]);
  return (
    <div className="flex h-full flex-col" data-tabs-location={display.tabsLocation}>
      {typography && <style>{typography}</style>}
      <TopBar />
      <PageBar />
      <div ref={area} className="relative flex min-h-0 flex-1" style={{ '--doc-foot': foot ? FOOT_ROOM : '0px' } as CSSProperties}>
        <TabsFrame>
          <Slot name="aside" />
          <TabsCard />
          <main ref={scroller} className="doc-scroll relative min-w-0 flex-1 overflow-y-auto" data-doc-scroll="" style={themeVars['--doc-page'] ? { background: themeVars['--doc-page'] } : undefined}>
            <LockBanner />
            <div
              ref={page}
              className="doc-page relative mx-auto px-[52px] pt-16 pb-[40vh]"
              data-text-font={display.textFont}
              data-heading-font={display.headingFont}
              data-device-headings={isDeviceFont(display.headingFont) ? '' : undefined}
              data-doc-theme={display.theme ? (display.theme.id ?? 'original') : undefined}
              data-width={display.pageWidth}
              data-zoomed={zoom === 1 ? undefined : ''}
              data-final-text={finalText ? '' : undefined}
              style={{
                ...themeVars,
                '--doc-page-width': `calc(var(--doc-width) * ${zoom} + 104px)`,
                '--doc-text-font': themeVars['--doc-theme-body-font'] ?? fontCss(display.textFont),
                '--doc-heading-font': themeVars['--doc-theme-h1-font'] ?? fontCss(display.headingFont),
              } as CSSProperties}
            >
              {/* Only the text is drawn bigger or smaller: what sits over it measures it where it shows. */}
              <div data-doc-zoom="" style={{ zoom }}>{previewing ? <VersionPreview /> : !activeTab ? null : viewing ? <ViewingPane key={activeTab} tab={activeTab} /> : <DocEditor key={activeTab} tabId={activeTab} actions={editorActions} />}</div>
              {previewing || viewing ? null : <Slot name="layer" />}
            </div>
          </main>
          <ViewCard />
          <FootBar />
          {viewing ? null : <Slot name="margin" />}
        </TabsFrame>
        <Slot name="float" />
        <Slot name="rail" />
      </div>
      <Slot name="overlay" />
      <ExportScopeDialog />
    </div>
  );
}
