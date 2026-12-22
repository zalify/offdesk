/** Entry point of the Data editor page: starts the editor and renders it at once (it shows its own opening state). */

// First: values kept under the names from before the rename move to their new keys before any module reads them.
import '@openartifactsai/runtime/legacy-storage';
import { prepareFrame } from './platform/frame.ts';
import { loadLanguage } from './i18n/locale.ts';

prepareFrame(window);
await loadLanguage();
await import('./render.tsx');
