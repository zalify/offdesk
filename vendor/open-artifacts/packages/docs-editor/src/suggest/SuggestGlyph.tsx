/** Suggesting's mark: a pencil in a speech bubble, drawn like the other icons (24-unit box, stroked). */
import type { ReactNode } from 'react';

export function SuggestGlyph({ className, strokeWidth = 1.75 }: { className?: string; strokeWidth?: number }): ReactNode {
  return (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={strokeWidth}
      strokeLinecap="round"
      strokeLinejoin="round"
      className={className}
      aria-hidden="true"
      data-suggest-glyph=""
    >
      <path d="M12 20H6a2 2 0 0 1-2-2v-6a8 8 0 1 1 8 8Z" />
      <path d="m10.5 15.5-3 1 1-3 4.6-4.6a1.4 1.4 0 0 1 2 2Z" />
    </svg>
  );
}
