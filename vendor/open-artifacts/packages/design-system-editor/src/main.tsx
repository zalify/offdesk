/** Entry point of the Design System page. */

// First: values kept under the names from before the rename move to their new keys before any module reads them.
import '@openartifactsai/runtime/legacy-storage';
import { loadLanguage } from './i18n/locale.ts';

// Some menu labels are defined when the views are first evaluated.
await loadLanguage();
await import('./render.tsx');
