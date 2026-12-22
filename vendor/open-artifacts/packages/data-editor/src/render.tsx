import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { ControlLanguage, Toaster, TooltipProvider } from '@openartifactsai/ui';
import { uiFormat, uiLocale, uiText } from './i18n/locale.ts';
import { App } from './App.tsx';
import { bootDataApp } from './app/start.ts';
import './styles.css';

const root = document.getElementById('root');
if (root === null) throw new Error('missing #root');

bootDataApp();
createRoot(root).render(
  <StrictMode>
    <ControlLanguage.Provider value={{ uiText, uiFormat, lang: uiLocale() }}>
      <TooltipProvider>
        <App />
        <Toaster />
      </TooltipProvider>
    </ControlLanguage.Provider>
  </StrictMode>,
);
