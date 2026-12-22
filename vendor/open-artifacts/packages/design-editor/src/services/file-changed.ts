/**
 * An artboard changed outside the editor while this page still holds edits
 * to it that are not saved: the person chooses to keep them (merged onto the
 * new version) or to discard them and take the new version as it is. Until
 * they answer, the change waits and the artboard is not saved.
 */

import { create } from 'zustand';

export type FileChangedChoice = 'keep' | 'reload';

interface FileChangedState {
  /** The artboard asked about, by project path. */
  board: string | null;
}

export const useFileChanged = create<FileChangedState>()(() => ({ board: null }));

/** Changes waiting for an answer: artboard → the hash it changed to. */
const waiting = new Map<string, string | null>();
/** Answers given and not yet applied. */
const answers = new Map<string, FileChangedChoice>();
let release: (board: string, hash: string | null) => void = () => undefined;

/** How an answered change is applied again (sync passes its re-apply). */
export function onFileChangedAnswer(apply: (board: string, hash: string | null) => void): void {
  release = apply;
}

/**
 * Whether a change to `board` waits for the person: it does while edits to
 * the artboard are unsaved and nobody has answered yet. Asks on the first call.
 * `held` is the version this page already has: a save that went out before the
 * answer was applied is refused over that same version, which is nothing new.
 */
export function waitForAnswer(board: string, hash: string | null, held: string | null, unsavedEdits: number): boolean {
  if (answers.has(board)) return false;
  if (!waiting.has(board) && (unsavedEdits < 1 || hash === held)) return false;
  waiting.set(board, hash);
  if (useFileChanged.getState().board === null) useFileChanged.setState({ board });
  return true;
}

/** Whether `board` is held out of saves until the person answers. */
export const awaitingAnswer = (board: string): boolean => waiting.has(board);

/** Takes the answer for a change that was applied (`undefined`: none was asked). */
export function takeAnswer(board: string): FileChangedChoice | undefined {
  const answer = answers.get(board);
  answers.delete(board);
  return answer;
}

/** The person's answer. Closing the question keeps the edits. */
export function answerFileChanged(choice: FileChangedChoice): void {
  const { board } = useFileChanged.getState();
  if (board === null) return;
  const hash = waiting.get(board) ?? null;
  waiting.delete(board);
  answers.set(board, choice);
  useFileChanged.setState({ board: waiting.keys().next().value ?? null });
  release(board, hash);
}

/** Forgets every question (a new load). */
export function resetFileChanged(): void {
  waiting.clear();
  answers.clear();
  useFileChanged.setState({ board: null });
}
