/** Entry point of the Design editor page. */

// First: values kept under the names from before the rename move to their new keys before any module reads them.
import '@openartifactsai/runtime/legacy-storage';
import { loadLanguage } from './i18n/locale.ts';

// Some control descriptions are built as their modules load.
await loadLanguage();
await import('./render.tsx');
