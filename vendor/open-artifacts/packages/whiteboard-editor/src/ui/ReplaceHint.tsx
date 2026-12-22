/**
 * Over a picture a dragged file can replace: a hint to hold ⌥ (Alt), or,
 * while it is held, a ring round the picture (see `lib/replace-drop.ts`).
 * Neither catches the pointer, and screen readers skip both.
 */

import { isApplePlatform } from '@openartifactsai/editor-kit';
import { placeReplaceHint, replaceHintText } from '../lib/replace-drop.ts';
import { useReplaceHint } from '../state/replace-hint.ts';

export function ReplaceHint() {
  const spot = useReplaceHint((state) => state.spot);
  if (spot === null) return null;
  const { hint, ring } = placeReplaceHint(spot);
  const { view } = spot;
  if (spot.held) {
    return (
      <div
        aria-hidden="true"
        className="pointer-events-none fixed z-40 overflow-hidden"
        style={{ left: view.left, top: view.top, width: view.right - view.left, height: view.bottom - view.top }}
      >
        <div
          data-wb-replace-ring=""
          className="absolute shadow-[0_0_0_2px_var(--color-chrome-accent)]"
          style={{ left: ring.left, top: ring.top, width: ring.width, height: ring.height, ...(ring.rotate !== undefined ? { rotate: `${ring.rotate}deg` } : {}) }}
        />
      </div>
    );
  }
  return (
    <div
      aria-hidden="true"
      data-wb-replace-hint=""
      className="pointer-events-none fixed z-40 -translate-x-1/2 -translate-y-1/2 whitespace-nowrap rounded-[6px] bg-chrome-accent px-2 py-0.5 text-[12px] font-medium text-white"
      style={{ left: hint.left, top: hint.top }}
    >
      {replaceHintText(isApplePlatform())}
    </div>
  );
}
