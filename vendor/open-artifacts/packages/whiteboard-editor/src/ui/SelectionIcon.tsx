/** The selection strip uses a 20px icon grid and a separate 8px slot for the small caret. */
import type { ReactNode } from 'react';

const paths = {
  bold: 'M5.625 9.875h5.5a3.25 3.25 0 0 1 0 6.5h-4.5a1 1 0 0 1-1-1V4.625a1 1 0 0 1 1-1h3.75a3.125 3.125 0 0 1 0 6.25',
  italic: 'M9.75 3.625h5M12.25 3.625l-4.5 12.75m-2.5 0h5',
  underline: 'M5.625 3.625v5.5a4.375 4.375 0 0 0 8.75 0v-5.5M5.5 16.375h9',
  strike: 'M14 5.5c-.7-1.3-2.1-2-4-2-2.4 0-4 1.2-4 3 0 4.5 8 2.5 8 7 0 1.8-1.7 3-4 3-2 0-3.5-.8-4.25-2.25M3 10h14',
  border: 'M3.625 3.625h12.75M3.625 7.25h12.75',
  list: 'M8.5 4.75h8M8.5 10h8M8.5 15.25h8',
  numbered: 'M8.5 6h8M8.5 14h8M3 4.75l1.5-1v4.5M3 12.5c0-1.7 3-1.7 3 0 0 1-1 1.75-3 3.75h3',
  left: 'M3.5 4.625h13M3.5 10h8M3.5 15.375h13',
  center: 'M3.5 4.625h13M6 10h8M3.5 15.375h13',
  right: 'M3.5 4.625h13M8.5 10h8M3.5 15.375h13',
  link: 'M10.25 5.5l1.1-1.1a3.25 3.25 0 0 1 4.6 4.6l-2.5 2.5a3.25 3.25 0 0 1-4.6 0M9.75 14.5l-1.1 1.1a3.25 3.25 0 0 1-4.6-4.6l2.5-2.5a3.25 3.25 0 0 1 4.6 0',
  lock: 'M6.5 7V6a3.5 3.5 0 0 1 7 0v1M5.5 7h9a2 2 0 0 1 2 2v5.5a2 2 0 0 1-2 2h-9a2 2 0 0 1-2-2V9a2 2 0 0 1 2-2ZM10 11v2',
  comment: 'M3.125 15.5V10A6.875 6.875 0 1 1 10 16.875H4.5A1.375 1.375 0 0 1 3.125 15.5Z',
};

export function SelectionIcon({ name }: { name: keyof typeof paths | 'rect' }) {
  return (
    <svg viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth={1.25} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      {name === 'rect' ? <rect x="3.125" y="3.125" width="13.75" height="13.75" rx="1.375" /> : <path d={paths[name]} />}
      {name === 'border' && <rect x="3.625" y="10.875" width="12.75" height="5.5" rx="1.375" />}
      {name === 'list' && <path d="M4 4.75h.01M4 10h.01M4 15.25h.01" strokeWidth={2} />}
      {name === 'lock' && <circle cx="10" cy="11" r="1" stroke="none" fill="currentColor" />}
    </svg>
  );
}

export function SelectionCaret() {
  return (
    <svg data-caret="" viewBox="0 0 8 12" fill="none" stroke="currentColor" strokeWidth={1.2} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M1.75 4.875 4 7.125l2.25-2.25" />
    </svg>
  );
}

/** The glyph and caret share one button, including the space between them. */
export function CaretFace({ children }: { children: ReactNode }) {
  return (
    <span className="inline-flex items-center gap-px pointer-coarse:gap-1">
      {children}
      <SelectionCaret />
    </span>
  );
}
