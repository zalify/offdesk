import { uiText } from '../i18n/labels.ts';
export const STORE_UNREACHABLE = uiText('This page could not reach its film. Open it again from your agent.');
export const LIVE_SYNC_UNAVAILABLE = uiText('Live sync is unavailable here. Reload to retry.');
export const ASSET_UNREACHABLE = (name: string): string => uiText('The asset {0} could not be loaded.', name);
export const READ_ONLY_VIEWER = uiText('You can watch and comment on this animation, but not change it.');
/** Why an inline page (`#view-inline`) is read-only. */
export const EDITING_UNAVAILABLE = uiText('Editing isn\u2019t available in this view.');
/** What a write from an inline page is refused with. */
export const EMBEDDED_VIEW_ONLY = uiText('This embedded animation is view-only.');
