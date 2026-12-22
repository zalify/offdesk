import { IS_APPLE_PLATFORM } from '../ui/dom-events.ts';
import { IS_APPLE_WEBKIT_DESKTOP, IS_FIREFOX_CSS, IS_APPLE_SYSTEM_FONT } from '../editor/text-looks.ts';
export const IS_IOS_BROWSER = typeof CSS < 'u' && CSS.supports('-webkit-touch-callout', 'none');
export const IS_MAC_SAFARI = IS_APPLE_PLATFORM && !IS_IOS_BROWSER && typeof CSS < 'u' && CSS.supports('font', '-apple-system-body');
/** Whether the grid's text is drawn for screen readers apart from what shows. */
export const useInvisibleGridText = IS_APPLE_WEBKIT_DESKTOP &&
  !IS_FIREFOX_CSS &&
  !IS_APPLE_SYSTEM_FONT;
