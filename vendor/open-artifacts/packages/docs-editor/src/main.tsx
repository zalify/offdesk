/** Entry point of the Docs editor page. */

// First: values kept under the names from before the rename move to their new keys before any module reads them.
import '@openartifactsai/runtime/legacy-storage';
import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { Announcer } from '@openartifactsai/editor-kit/react';
import { Toaster, TooltipProvider } from '@openartifactsai/ui';
import { App } from './App.tsx';
import { bootDocsApp } from './app/start.ts';
import './features.ts';
import './styles.css';

const root = document.getElementById('root');
if (root === null) throw new Error('missing #root');

void bootDocsApp();
createRoot(root).render(
  <StrictMode>
    <TooltipProvider>
      <App />
      <Toaster />
      <Announcer />
    </TooltipProvider>
  </StrictMode>,
);
