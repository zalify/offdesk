/**
 * The bridge to an Open Artifacts Shell framing this page: the editor
 * reports its agent status and export formats, runs the exports the Shell's
 * Export tab asks for, and tells the Shell it applies file changes itself
 * (so the Shell never reloads the frame under the viewer).
 */

import { uiText } from '../i18n/locale.ts';
import type { ChromeReport, ShellConnection } from '@openartifactsai/runtime';
import { agentChrome, chromeReporter, mayExportHere } from '@openartifactsai/editor-kit';
import { exportFormats, exportJob, selectedArtboard, type ExportScene } from '../lib/export-formats.ts';
import { useDocument, type SaveState } from '../state/document.ts';
import { useView } from '../state/view.ts';
import { useAgent } from './agent.ts';
import { exportBusy, pageArtboards, pageOfBoard, pngOptions, runJob } from './export.ts';
import { useComments, canComment } from './comments.ts';
import { session } from './session.ts';
import { collabChromeReport, handleCollabCommand, subscribeCollab } from './collab.ts';
import { leadMember } from '../lib/selection.ts';
import { gotoAddress, watchAddress } from './page-link.ts';
import { gotoPart, isPartView, onPartPlace, partPlace } from './part-view.ts';

/** A page action the artifact menu lists. */
type ChromeAction = NonNullable<ChromeReport['actions']>[number];

/** What the Export tab (or, without a Shell, the focused view's Export menu) depends on now. */
export function exportScene(): ExportScene {
  const view = useView.getState();
  const { boards } = useDocument.getState().canvas;
  const path = selectedArtboard(view, boards);
  const entry = path ? boards[path] : undefined;
  const page = path ? pageOfBoard(path) : view.page;
  const sizes = entry ? pngOptions(entry.w, entry.h) : null;
  const width = view.mode === 'focused' ? view.focusedExportWidth : null;
  const preview = entry && width ? pngOptions(width, entry.h) : null;
  return {
    artboard: path && sizes ? { path, png: [sizes[0]!.fits, sizes[1]!.fits],
      ...(preview && width ? { preview: { width, fits: [preview[0]!.fits, preview[1]!.fits] } } : {}),
    } : null,
    page,
    pageArtboards: pageArtboards(page).length,
    canvasArtboards: Object.keys(boards).length,
  };
}

/** The Shell's save state of ours. */
function savedOf(save: SaveState): NonNullable<ChromeReport['saved']> {
  switch (save) {
    case 'saved':
      return 'saved';
    case 'saving':
      return 'saving';
    // Edits waiting out the save debounce: on their way, not failed (a failed save is `offline` or `error`).
    case 'dirty':
      return 'saving';
    case 'error':
      return 'unsaved';
    case 'offline':
      return 'reconnecting';
    case 'readonly':
      return 'readonly';
  }
}

/** Runs one `export_format` from the Shell and tells it what became of it. */
async function runFormat(shell: ShellConnection, request: string, format: string, variant: string | undefined): Promise<void> {
  if (!mayExportHere(session().viewer.role, session().downloads)) return shell.exportState(request, 'unsupported');
  if (exportBusy()) return shell.exportState(request, 'busy');
  const job = exportJob(exportScene(), format, variant);
  if (!job) return shell.exportState(request, 'unsupported');
  shell.exportState(request, 'started');
  const outcome = await runJob(job);
  if (outcome.state === 'failed') shell.exportState(request, 'failed', outcome.reason);
  else shell.exportState(request, outcome.state);
}

/** The artifact menu's item that moves the canvas toolbar between the top and the bottom (this browser's choice). */
const TOOLBAR_ACTION = 'toolbar_position';

/** The artifact menu's toolbar item, named for what it does next. */
export function toolbarAction(top: boolean): ChromeAction {
  return { id: TOOLBAR_ACTION, label: top ? uiText('Move toolbar to bottom') : uiText('Move toolbar to top') };
}

/** Starts reporting to the Shell, if there is one. */
export function startShellBridge(): void {
  const shell = session().shell;
  if (!shell) return;
  const part = isPartView();
  const report = chromeReporter(shell, () => {
    const doc = useDocument.getState();
    const { mode, selection, toolbarTop } = useView.getState();
    const hasSelection = leadMember(selection) !== null;
    const actions: ChromeAction[] = [];
    if (!part && mode === 'canvas' && hasSelection && useComments.getState().available && canComment()) actions.push({ id: 'comment_selection' });
    // The toolbar is on the canvas only: the focused view has none to move.
    if (!part && mode === 'canvas') actions.push(toolbarAction(toolbarTop));
    return {
      actions,
      agent: agentChrome(useAgent.getState().status),
      exports: false,
      formats: mayExportHere(session().viewer.role, session().downloads) ? exportFormats(exportScene()) : [],
      hasContent: doc.status === 'ready' && Object.keys(doc.canvas.boards).length > 0,
      ...(doc.status === 'ready' ? { saved: savedOf(doc.save) } : {}),
      ...collabChromeReport(),
    };
  });
  report();
  useAgent.subscribe(report);
  useDocument.subscribe(report);
  // The sync service merges remote changes live.
  shell.onFilesChanged(() => true);
  if (part) {
    // Framed at one artboard, or a preview: the place is that artboard, and a host's `goto` moves to another.
    const hash = partPlace();
    if (hash) shell.currentDesignPage(useView.getState().page, hash);
    onPartPlace((place) => shell.currentDesignPage(useView.getState().page, place));
    shell.onCommand((command) => {
      if (command.cmd === 'exports') return [];
      if (command.cmd === 'goto_design') gotoPart(command.hash);
    });
    return;
  }
  // The Shell's address follows the editor's: the page, or the artboard shown on its own (`#play-<name>`).
  watchAddress((page, hash) => shell.currentDesignPage(page, hash.startsWith('#play-') ? hash : undefined));
  subscribeCollab(report);
  // Not on every camera move: only what changes which artboards the tab exports.
  useView.subscribe((state, previous) => {
    if (state.selection !== previous.selection || state.page !== previous.page || state.mode !== previous.mode || state.focused !== previous.focused || state.focusedExportWidth !== previous.focusedExportWidth || state.toolbarTop !== previous.toolbarTop) report();
  });
  shell.onCommand((command) => {
    if (handleCollabCommand(command)) return;
    // Moved or not, the host hears where the canvas is (the address is written again).
    if (command.cmd === 'goto_design') {
      gotoAddress(command.hash);
      return;
    }
    if (command.cmd === 'action' && command.id === TOOLBAR_ACTION) {
      const view = useView.getState();
      view.setToolbarTop(!view.toolbarTop);
      return;
    }
    if (command.cmd === 'exports') return [];
    if (command.cmd === 'export_format') void runFormat(shell, command.request, command.format, command.variant);
  });
}
