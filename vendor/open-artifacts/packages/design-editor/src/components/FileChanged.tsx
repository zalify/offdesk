/** Asks what to do with unsaved edits to an artboard that changed outside the editor. */

import { useEffect, useId, useState, type ReactNode } from 'react';
import { Button, Dialog, cn } from '@openartifactsai/ui';
import { uiFormat, uiText } from '../i18n/locale.ts';
import { useDocument } from '../state/document.ts';
import { answerFileChanged, useFileChanged, type FileChangedChoice } from '../services/file-changed.ts';

/** The question, by how many unsaved edits there are. */
export function fileChangedQuestion(edits: number): string {
  if (edits < 1) return uiText('It was updated outside this editor. What do you want to do with your unsaved edits?');
  if (edits === 1) return uiText('It was updated outside this editor. What do you want to do with your unsaved edit?');
  return uiFormat`It was updated outside this editor. What do you want to do with your ${edits} unsaved edits?`;
}

export function FileChangedDialog(): ReactNode {
  const board = useFileChanged((s) => s.board);
  const edits = useDocument((s) => (board === null ? 0 : (s.boards[board]?.pending.length ?? 0)));
  const [choice, setChoice] = useState<FileChangedChoice>('keep');
  const name = useId();

  useEffect(() => {
    if (board === null) setChoice('keep');
  }, [board]);

  const choices: { value: FileChangedChoice; label: string; description: string }[] = [
    { value: 'reload', label: uiText('Discard and reload'), description: uiText('Load the latest version. The edits from this session are removed.') },
    { value: 'keep', label: uiText('Keep them'), description: uiText('Your edits may replace the changes made outside this editor.') },
  ];

  return (
    <Dialog
      open={board !== null}
      onOpenChange={(open) => {
        if (!open) answerFileChanged('keep');
      }}
      title={uiText('This file changed')}
      description={fileChangedQuestion(edits)}
      className="w-[min(26rem,calc(100vw-2rem))]"
      footer={
        <Button variant="primary" onClick={() => answerFileChanged(choice)}>
          {uiText('Okay')}
        </Button>
      }
    >
      <div role="radiogroup" data-testid="file-changed-dialog" data-board={board ?? undefined} className="flex flex-col gap-1">
        {choices.map((one) => (
          <label
            key={one.value}
            className={cn('flex cursor-pointer items-start gap-2.5 rounded-lg px-2 py-1.5 hover:bg-chrome-hover', choice === one.value && 'bg-chrome-hover')}
          >
            <input
              type="radio"
              name={name}
              value={one.value}
              checked={choice === one.value}
              className="mt-[3px] size-3.5 shrink-0 accent-chrome-accent"
              onChange={() => setChoice(one.value)}
            />
            <span className="flex flex-col gap-0.5">
              <span className="text-[13px] text-chrome-fg">{one.label}</span>
              <span className="text-[12px] text-chrome-muted">{one.description}</span>
            </span>
          </label>
        ))}
      </div>
    </Dialog>
  );
}
