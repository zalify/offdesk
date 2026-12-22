/** Entry point of the Whiteboard editor page. */

// First: values kept under the names from before the rename move to their new keys before any module reads them.
import '@openartifactsai/runtime/legacy-storage';
import { loadLanguage } from './i18n/locale.ts';

// Controls include static menu and accessibility labels. Load them after the dictionary.
await loadLanguage();
await import('./mount.tsx');
