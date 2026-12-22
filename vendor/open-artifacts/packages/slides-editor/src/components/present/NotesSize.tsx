/**
 * The notes text size of the presenter views: − Aa + steps through a fixed
 * set of sizes, kept on this device, and says the new size.
 */

import { uiText } from '../../i18n/locale.ts';
import { useState, type ReactNode } from 'react';
import { Minus, Plus, Type } from 'lucide-react';
import { Button } from '@openartifactsai/ui';
import { NOTES_SIZES, notesSizeStep, notesSizeWords } from '../../lib/notes-size.ts';

const NOTES_SIZE_KEY = 'open-artifacts.slides.notesSize';

function storedNotesSize(): number {
  try {
    const stored = Number(localStorage.getItem(NOTES_SIZE_KEY));
    return NOTES_SIZES.some((size) => size === stored) ? stored : 1;
  } catch {
    return 1;
  }
}

/** The notes size factor and its setter (which keeps it for this device). */
export function useNotesSize(): [number, (size: number) => void] {
  const [size, setSize] = useState(storedNotesSize);
  return [
    size,
    (next) => {
      setSize(next);
      try {
        localStorage.setItem(NOTES_SIZE_KEY, String(next));
      } catch {
        // Kept for this view only.
      }
    },
  ];
}

function StepButton({ label, off, onPress, children }: { label: string; off: boolean; onPress(): void; children: ReactNode }): ReactNode {
  return (
    <Button
      size="sm"
      variant="ghost"
      aria-label={label}
      title={label}
      aria-disabled={off || undefined}
      className="aria-disabled:opacity-40"
      onMouseDown={(event) => event.preventDefault()}
      onClick={() => {
        if (!off) onPress();
      }}
    >
      {children}
    </Button>
  );
}

/** − Aa +: the notes text size. */
export function NotesSizeControl({ size, onSize }: { size: number; onSize(size: number): void }): ReactNode {
  const [said, setSaid] = useState('');
  const step = (direction: 1 | -1): void => {
    const next = notesSizeStep(size, direction);
    if (next === undefined) return;
    onSize(next);
    setSaid(notesSizeWords(next));
  };
  return (
    <span role="group" aria-label={uiText('Notes text size')} data-notes-size="" className="inline-flex flex-none items-center gap-1">
      <StepButton label={uiText('Make text smaller')} off={notesSizeStep(size, -1) === undefined} onPress={() => step(-1)}>
        <Minus className="size-3.5" />
      </StepButton>
      <Type className="size-4 opacity-60" aria-hidden />
      <StepButton label={uiText('Make text larger')} off={notesSizeStep(size, 1) === undefined} onPress={() => step(1)}>
        <Plus className="size-3.5" />
      </StepButton>
      <span role="status" className="sr-only">
        {said}
      </span>
    </span>
  );
}
