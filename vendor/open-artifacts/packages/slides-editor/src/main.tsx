/** Entry point of the Slides editor page. */

// First: values kept under the names from before the rename move to their new keys before any module reads them.
import '@openartifactsai/runtime/legacy-storage';
import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { Toaster, TooltipProvider, ControlLanguage } from '@openartifactsai/ui';
import { App } from './App.tsx';
import { uiFormat, uiText } from './i18n/locale.ts';
import { InlineView } from './components/InlineView.tsx';
import { shellOrigin } from '@openartifactsai/runtime';
import { deckSurface, watchCardFocus } from './lib/inline-view.ts';
import { ThumbnailView } from './components/ThumbnailView.tsx';
import { addTextScaleMeta } from './lib/text-scale.ts';
import './styles.css';

addTextScaleMeta(document, navigator.userAgent);
const surface = deckSurface(window.parent !== window, !!shellOrigin(), location.hash,
  new URLSearchParams(location.search).get('open_artifacts_card'), document.documentElement.hasAttribute('data-frame-capture'));
if (surface === 'editor') watchCardFocus();

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <ControlLanguage value={{ uiText, uiFormat, lang: document.documentElement.lang }}>
      <TooltipProvider>
        {surface === 'thumbnail' ? <ThumbnailView /> : surface === 'inline' ? <InlineView /> : <App />}
        <Toaster />
      </TooltipProvider>
    </ControlLanguage>
  </StrictMode>,
);
