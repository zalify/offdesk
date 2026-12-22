/**
 * Imported first by an editor's entry, for its side effect: values an editor from before the rename kept in this
 * origin's `localStorage` and `sessionStorage` (`open-artifact…` keys) move to their `open-artifacts…` keys before any
 * module reads them (`adoptLegacyBrowserStorage`).
 */
import { adoptLegacyBrowserStorage } from '@openartifactsai/protocol/legacy-wire';

adoptLegacyBrowserStorage();
