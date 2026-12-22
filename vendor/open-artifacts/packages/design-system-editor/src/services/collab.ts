/**
 * Collaboration glue, the counterpart of the Design editor's
 * `services/collab.ts`: starts comments, version history and presence, and
 * connects them to the Shell (its Comment and History buttons) and to the
 * keyboard (Esc leaves comment mode).
 */

import { collabAside, createCollab } from '@openartifactsai/editor-kit';
import { maybeSession } from './session.ts';
import { useFiles } from '../state/files.ts';
import { canComment, startComments, systemComments, useComments } from './comments.ts';
import { startHistory, toggleHistory, useHistory } from './history.ts';
import { startCollabPresence } from './presence.ts';

let started = false;

/** Starts comments, history and presence. Runs once, after the system loaded. */
export function startCollab(): void {
  if (started) return;
  started = true;
  void startComments();
  startHistory();
  void startCollabPresence().catch(() => undefined);
}

/**
 * The shared glue (`createCollab`, `@openartifactsai/editor-kit`) over the
 * comments controller's store and this editor's history store. This editor
 * keeps its own shortcut handler ({@link runCollabShortcut}).
 */
const collab = createCollab({
  comments: { store: useComments, canComment, annotate: systemComments.annotate },
  history: { store: useHistory, toggle: toggleHistory },
  adapter: {
    onSurface: () => useFiles.getState().preview === null,
    readOnly: () => useFiles.getState().readOnly,
    requestCommentMode(on) {
      const shell = maybeSession()?.shell;
      if (shell) shell.requestCommentMode(on);
      else useComments.getState().setOn(on);
      return true;
    },
  },
});

/** What the Shell draws for comments and history. */
export const collabChromeReport = collab.chromeReport;

/** Calls `report` whenever {@link collabChromeReport} may have changed. */
export const subscribeCollab = collab.subscribe;

/** Runs a Shell command that belongs to comments or history; returns whether it did. */
export const handleCollabCommand = collab.handleCommand;

/** The right-hand panel collaboration owns, if one is open. */
export { collabAside };

/** Opens or closes the comment list (closing the history panel). */
export const toggleCommentList = collab.toggleCommentList;

/** Opens or closes the history panel (closing the comment list). */
export const toggleHistoryPanel = collab.toggleHistoryPanel;

/** Comment mode, dropping a draft and closing a thread share the editor shortcuts. */
export const runCollabShortcut = collab.runShortcut;
