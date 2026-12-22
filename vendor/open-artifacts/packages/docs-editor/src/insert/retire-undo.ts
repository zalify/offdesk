/** After an edit retires one option, a toast says so and offers to bring it back. */
import type { DocEnum } from '@openartifactsai/runtime/doc-api';
import { toast } from '@openartifactsai/ui';
import { getDocs } from '../app/store.ts';
import { saveDropdown } from './dropdown-calls.ts';
import { retiredByEdit, toastOptionName } from './dropdown-model.ts';

/** Enables the options again in the list as the page knows it now; true when they are (or already were) back. */
async function bringBack(id: string, indexes: readonly number[]): Promise<boolean> {
  const list = getDocs().project?.enums.find(entry => entry.id === id);
  if (!list || indexes.some(index => !list.options[index])) return false;
  if (indexes.every(index => !list.options[index]!.disabled)) return true;
  const back = new Set(indexes);
  await saveDropdown(id, { name: list.name, options: list.options.map((entry, at) => (back.has(at) ? { ...entry, disabled: false } : entry)) });
  return true;
}

/** Says what an edit of a list deleted, with Undo. */
export function offerRetireUndo(before: DocEnum, after: DocEnum): void {
  const indexes = retiredByEdit(before.options, after.options);
  if (!indexes.length) return;
  const several = indexes.length > 1;
  const name = toastOptionName(after.options[indexes[0]!]!.name);
  let pressed = false;
  const undo = () => {
    if (pressed) return;
    pressed = true;
    bringBack(after.id, indexes)
      .catch(() => false)
      .then(back => {
        if (back) return;
        const title = several ? 'The deleted options weren’t brought back. Add them again from the dropdown’s menu.' : `“${name}” wasn’t brought back. Add it again from the dropdown’s menu.`;
        toast.add({ title, type: 'error' });
      });
  };
  toast.add({
    title: several ? `Deleted ${indexes.length} options` : `Deleted “${name}”`,
    description: several ? 'Chips that have one of them are now crossed out.' : 'Chips that have it are now crossed out.',
    actionProps: { children: 'Undo', onClick: undo },
  });
}
