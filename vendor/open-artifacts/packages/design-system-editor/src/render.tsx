import { uiFormat, uiText } from './i18n/locale.ts';
import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { ControlLanguage, Toaster, TooltipProvider } from '@openartifactsai/ui';
import { Announcer } from '@openartifactsai/editor-kit/react';
import { App } from './App.tsx';
import './styles.css';

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <ControlLanguage.Provider value={{ uiText, uiFormat, lang: document.documentElement.lang }}>
      <TooltipProvider>
        <App />
        <Toaster />
        <Announcer />
      </TooltipProvider>
    </ControlLanguage.Provider>
  </StrictMode>,
);
