import { elementKind, isTextEditable, type HtmlElement } from '@openartifactsai/dc';
import { uiText } from '../i18n/locale.ts';

/** Names shared by the text style button and the artboard presets in Properties. */
export const TEXT_PRESET_TAGS = new Map([
  ['h1', uiText('Heading 1')],
  ['h2', uiText('Heading 2')],
  ['h3', uiText('Heading 3')],
  ['h4', uiText('Heading 4')],
  ['h5', uiText('Heading 5')],
  ['h6', uiText('Heading 6')],
  ['p', uiText('Body')],
  ['small', uiText('Caption')],
]);

/** Inline formatting can make a text box look like a group in the template.
 * A flex or grid row of labels, however, is a layout until editing starts. */
export function hasTextControls(element: HtmlElement, display: string | undefined): boolean {
  return elementKind(element) === 'text' || (!/flex|grid/.test(display ?? '') && isTextEditable(element));
}
