/** Thin strokes on a common grid keep the marks and paragraph controls legible at toolbar size. */
import type { ReactNode } from 'react';

const paths = {
  bold: 'M4.5 9h5.2a3.25 3.25 0 0 1 0 6.5H5.5a1 1 0 0 1-1-1v-11a1 1 0 0 1 1-1h3.4a3.25 3.25 0 0 1 0 6.5',
  italic: 'M8.5 2.5h5M11 2.5l-4 13M4.5 15.5h5',
  underline: 'M4.5 2.5V8a4.5 4.5 0 0 0 9 0V2.5M4.5 15.5h9',
  spacing: 'M9.5 4.5h6M9.5 9h4M9.5 13.5h6M5 2.5v13M3 4.5l2-2 2 2M3 13.5l2 2 2-2',
  list: 'M7.5 4h8M7.5 9h8M7.5 14h8',
  left: 'M2.5 3.5h13M2.5 9h8M2.5 14.5h12',
  comment: 'M2 14V9a7 7 0 1 1 7 7H4a2 2 0 0 1-2-2Z',
};

export function ToolbarIcon({ name }: { name: keyof typeof paths }): ReactNode {
  return (
    <svg viewBox="0 0 18 18" className="size-[18px] shrink-0" fill="none" stroke="currentColor" strokeWidth={1.2} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d={paths[name]} />
      {name === 'list' && <path d="M3 4h.01M3 9h.01M3 14h.01" strokeWidth={2} />}
    </svg>
  );
}
