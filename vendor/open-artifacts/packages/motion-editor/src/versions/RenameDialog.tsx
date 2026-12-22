import { useState, type ReactElement } from 'react';
import { create } from 'zustand';
import { Button, Dialog, isComposingKey } from '@openartifactsai/ui';
import { MAX_CHAPTER_LABEL_CHARS } from '@openartifactsai/motion-core';
import { renameVersion } from './actions.ts';
import * as words from './words.ts';

const useRenaming = create<{ id: string | null; name: string } | null>()(() => null);

/**
 * Opens the dialog once the menu that asked for it has closed: a menu gives the keyboard back to where it was as it
 * goes, which would otherwise take it from the name field the dialog has just focused.
 */
export const openRename = (id: string | null, name: string): void => void setTimeout(() => useRenaming.setState({ id, name }, true));
const close = (): void => useRenaming.setState(null, true);

function RenameForm({ id, name }: { id: string | null; name: string }): ReactElement {
  const [value, setValue] = useState(name);
  const trimmed = value.trim();
  const save = (): void => {
    if (trimmed === '') return;
    renameVersion(id, trimmed);
    close();
  };
  return (
    <Dialog
      open
      onOpenChange={(open) => void (open || close())}
      title={words.RENAME_VERSION}
      footer={
        <>
          <Button variant="ghost" onClick={close}>
            {words.CANCEL}
          </Button>
          <Button variant="primary" disabled={trimmed === ''} onClick={save}>
            {words.SAVE}
          </Button>
        </>
      }
    >
      <input
        autoFocus
        aria-label={words.NAME}
        maxLength={MAX_CHAPTER_LABEL_CHARS}
        value={value}
        onChange={(event) => setValue(event.target.value)}
        onKeyDown={(event) => {
          if (event.key !== 'Enter' || isComposingKey(event.nativeEvent)) return;
          event.preventDefault();
          save();
        }}
        className="h-8 w-full rounded-md border border-line bg-surface px-2 text-[14px] outline-none focus-visible:border-accent"
      />
    </Dialog>
  );
}

/** The dialog that renames a version, while one is being renamed. */
export function RenameDialog(): ReactElement | null {
  const renaming = useRenaming();
  return renaming === null ? null : <RenameForm key={renaming.id ?? 'first'} id={renaming.id} name={renaming.name} />;
}
