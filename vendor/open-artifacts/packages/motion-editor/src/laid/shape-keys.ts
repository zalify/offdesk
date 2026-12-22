import type { LaidShape } from '@openartifactsai/motion-core';
import { isComposingKey, shortcutLetter } from '@openartifactsai/ui/keys';

/** The keys that pick a shape while the shapes are open (single-key shortcuts on). */
export const SHAPE_KEYS: Record<LaidShape, string> = { rect: 'R', oval: 'O', line: 'L', arrow: 'Shift+L' };
const IN_ORDER: readonly LaidShape[] = ['rect', 'oval', 'line', 'arrow'];

/** The shape a key press picks; none with a modifier other than Shift, on a held key, or while typing a character. */
export function shapeForKey(event: { key: string; code?: string; shiftKey: boolean; metaKey: boolean; ctrlKey: boolean; altKey: boolean; repeat: boolean; isComposing: boolean; keyCode?: number }): LaidShape | null {
  if (event.metaKey || event.ctrlKey || event.altKey || event.repeat || isComposingKey(event)) return null;
  const pressed = `${event.shiftKey ? 'Shift+' : ''}${shortcutLetter(event).toUpperCase()}`;
  return IN_ORDER.find((shape) => SHAPE_KEYS[shape] === pressed) ?? null;
}
