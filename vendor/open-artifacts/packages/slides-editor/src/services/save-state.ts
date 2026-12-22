/** Progress reported to the Shell and the person editing a deck. */
import { uiText } from '../i18n/locale.ts';
import type { ChromeReport } from '@openartifactsai/runtime';
import type { ProjectSaveState } from '@openartifactsai/editor-kit';
import { isArtifactError } from '@openartifactsai/runtime';

export type SaveProblem = 'invalid' | 'rate' | 'conflict' | 'offline' | 'denied';

export function saveProblem(error: unknown): SaveProblem {
  if (isArtifactError(error)) {
    if (error.code === 'conflict') return 'conflict';
    if (error.code === 'not_writer' || error.code === 'not_granted') return 'denied';
    if (error.code === 'invalid') return 'invalid';
  }
  const message = error instanceof Error ? error.message : String(error);
  if (/\b429\b|rate limit|too many requests/i.test(message)) return 'rate';
  if (/\b(401|403)\b/.test(message)) return 'denied';
  if (/\b(400|413|422)\b/.test(message)) return 'invalid';
  return 'offline';
}

export function autoRetry(problem: SaveProblem | null): boolean {
  return problem !== 'invalid' && problem !== 'denied';
}

export function problemSummary(problem: SaveProblem): string {
  switch (problem) {
    case 'rate': return uiText('The server asked us to slow down. Saving will resume automatically.');
    case 'conflict': return uiText('Another copy was saved first. Trying to sync your changes again.');
    case 'offline': return uiText('The server is unreachable. Your changes will be sent when it reconnects.');
    case 'invalid': return uiText('The server rejected this edit. Undo the last change or reduce its size before retrying.');
    case 'denied': return uiText('Saving is blocked. Check that you have permission to edit.');
  }
}

export function recoveryHint(persisted: boolean): string {
  return persisted ? uiText('This browser can recover your edits for up to 3 days.') : uiText('Keep this tab open and copy your changes before reloading.');
}


/** The Shell's save badge for a deck's save state. */
export function shellSaved(save: ProjectSaveState, problem: SaveProblem | null = null): NonNullable<ChromeReport['saved']> {
  switch (save) {
    case 'saved':
      return 'saved';
    case 'saving':
      return 'saving';
    // Edits waiting out the save debounce: on their way, not failed (a failed save is `offline`).
    case 'dirty':
      return 'saving';
    case 'offline':
      return autoRetry(problem) ? 'reconnecting' : 'unsaved';
    case 'readonly':
      return 'readonly';
  }
}
