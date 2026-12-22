import { isComposingKey } from '@openartifactsai/ui/keys';
import { IS_ANDROID_SHEET_BROWSER } from '../agent/changes-by-agent-marks.tsx';
/** A key press that belongs to text being composed: as `isAddressKeyComposing`, and also a Hangul syllable still open before the caret. */
export function isAddressComposing(event: Pick<KeyboardEvent, 'key' | 'code' | 'keyCode' | 'isComposing' | 'target'>, isAndroid = IS_ANDROID_SHEET_BROWSER): boolean {
  if (isAddressKeyComposing(event, isAndroid)) return !0;
  if (!isComposingKey(event)) return !1;
  let value: unknown = Reflect.get(Object(event.target), 'value'),
    selectionEnd: unknown = Reflect.get(Object(event.target), 'selectionEnd');
  return /\p{sc=Hangul}$/u.test(String(value).slice(0, typeof selectionEnd === 'number' ? selectionEnd : void 0));
}
/** A key pressed while text is being composed, except Android's Enter that ends composing and should go to the address. */
export const isAddressKeyComposing = (
  { key, code, keyCode, isComposing }: Pick<KeyboardEvent, 'key' | 'code' | 'keyCode' | 'isComposing'>,
  isAndroid = IS_ANDROID_SHEET_BROWSER,
): boolean =>
  (isComposing || keyCode === 229) && !(isAndroid && key === 'Enter' && keyCode === 13 && code === '');
