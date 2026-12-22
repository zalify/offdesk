/**
 * Working with the agent: the view context it receives with the viewer's
 * next message, "Send to agent" and "Ask agent to fix".
 *
 * Everything taken from the artifact (element text, labels, error messages)
 * was written by someone and is fenced as untrusted data before it is sent.
 * Only what the viewer typed goes in as their own words.
 */

import { hasTranslation, uiFormat, uiText } from '../i18n/locale.ts';
import { boardsOnPage, buildViewContext, framesInView, type DesignViewContext, type SelectedElement } from '@openartifactsai/design-core';
import { elementKind, elementLabel, parseDcDocument, parseTemplate, resolveElement, type TemplateModel } from '@openartifactsai/dc';
import { fenceUntrusted, type AgentSendResult, type AgentStatus } from '@openartifactsai/runtime';
import { agentResultMessage, askTooLong, sendFailure, watchAgentStatus, writeClipboardText } from '@openartifactsai/editor-kit';
import { toast } from '@openartifactsai/ui';
import { create } from 'zustand';
import { isDirty, useDocument } from '../state/document.ts';
import { useView } from '../state/view.ts';
import { session } from './session.ts';
import { visibleBoards, visibleRect } from './viewport.ts';
import { errorsKey, fixRequest, type BoardProblem } from '../lib/board-errors.ts';
import { designSelectionSnapshot } from '../lib/selection-snapshot.ts';
import { elementGroupsOf, selectedBoardsOf, selectedNotesOf } from '../lib/selection.ts';
import { useFirstArtboard } from '../state/first-artboard.ts';

/** Live agent status. */
export const useAgent = create<{
  status: AgentStatus;
  /** The place the agent showed before this page heard from it (`null`: none; left out: no status yet). Not acted on. */
  shownBefore?: number | null;
  /** The artboards selected here when the agent started working, shown as being worked on until it stops. */
  workingOn: string[];
}>()(() => ({
  status: { available: false, busy: false, name: uiText('Agent') },
  workingOn: [],
}));

/** The artboards a selection is about: those selected, and those holding selected elements. */
export function boardsOfSelection(selection: ReturnType<typeof useView.getState>['selection']): string[] {
  return [...new Set([...selectedBoardsOf(selection), ...elementGroupsOf(selection).map((group) => group.board)])];
}

/** Template models by source, so labels do not re-parse on every change. */
const modelCache = new Map<string, TemplateModel>();

/** The parsed template of an artboard source. */
export function templateOf(source: string): TemplateModel {
  let model = modelCache.get(source);
  if (!model) {
    const doc = parseDcDocument(source);
    model = parseTemplate(doc.template?.text ?? '');
    if (modelCache.size > 64) modelCache.clear();
    modelCache.set(source, model);
  }
  return model;
}

/** The selected elements with their kinds and labels. */
export function selectedElements(): SelectedElement[] {
  const { selection } = useView.getState();
  const out: SelectedElement[] = [];
  for (const group of elementGroupsOf(selection)) {
    const source = useDocument.getState().boards[group.board]?.source;
    if (!source) continue;
    const model = templateOf(source);
    for (const item of group.items) {
      const element = resolveElement(model, item.tid, item.path);
      if (!element) continue;
      const label = elementLabel(element);
      out.push({ board: group.board, tid: item.tid, path: item.path, kind: elementKind(element), ...(label ? { label } : {}) });
    }
  }
  return out;
}

/** The highlighted words, while the one selected element is the one they were picked in. */
function pickedWordsIn(view: ReturnType<typeof useView.getState>): { text: string; at: number } | null {
  const words = view.pickedWords;
  const { selection } = view;
  if (!words || selection.kind !== 'elements' || selection.board !== words.board || selection.items.length !== 1 || selection.items[0]!.tid !== words.tid) return null;
  return { text: words.text, at: words.at };
}

/** The view context of this viewer right now. */
export function currentViewContext(): DesignViewContext {
  const view = useView.getState();
  const doc = useDocument.getState();
  const page = doc.canvas.pages.find((p) => p.id === view.page) ?? doc.canvas.pages[0] ?? null;
  const errored = Object.entries(view.frames)
    .filter(([, frame]) => frame.errors.length > 0)
    .map(([board, frame]) => ({ board, message: frame.errors[0]!.message }));
  const focused = view.mode === 'focused' && view.focused ? view.focused : null;
  const selectedBoards = selectedBoardsOf(view.selection);
  const placed = boardsOnPage(doc.canvas, view.page).map((path) => ({ path, ...doc.canvas.boards[path]! }));
  const focusedBoard = placed.find((board) => board.path === focused);
  const looking = focused ? [focused] : [...selectedBoards, ...elementGroupsOf(view.selection).map((group) => group.board)];
  return buildViewContext({
    mode: view.mode,
    page: page ? { id: page.id, name: page.name } : null,
    visible: focused ? [focused] : visibleBoards(),
    selectedBoards,
    pageNumber: page ? doc.canvas.pages.indexOf(page) + 1 : null,
    framesInView: framesInView(placed, focusedBoard ?? visibleRect(view.camera), looking),
    selectedElements: selectedElements(),
    selectedNotes: selectedNotesOf(view.selection),
    words: pickedWordsIn(view),
    errored,
    dirty: isDirty(doc),
    edits: doc.edits,
    editedFirst: useFirstArtboard.getState().editedFirst,
  });
}

/** Publishes the view context whenever what it describes changes. */
export function startPresence(): void {
  const { room, agent } = session();
  let timer: ReturnType<typeof setTimeout> | null = null;
  let last = '';
  const publish = (): void => {
    if (timer) clearTimeout(timer);
    timer = setTimeout(() => {
      const context = currentViewContext();
      const text = JSON.stringify(context);
      if (text === last || !room) return;
      last = text;
      room.presence({ viewContext: context }).catch(() => undefined);
    }, 400);
  };
  useView.subscribe((state, previous) => {
    if (
      state.selection !== previous.selection ||
      state.page !== previous.page ||
      state.mode !== previous.mode ||
      state.focused !== previous.focused ||
      state.frames !== previous.frames ||
      state.camera !== previous.camera ||
      state.pickedWords !== previous.pickedWords
    ) {
      publish();
    }
  });
  useDocument.subscribe((state, previous) => {
    if (state.edits !== previous.edits || state.save !== previous.save) publish();
  });
  useFirstArtboard.subscribe((state, previous) => {
    if (state.editedFirst !== previous.editedFirst) publish();
  });
  publish();

  watchAgentStatus(agent, (status) =>
    useAgent.setState((state) => ({
      status,
      shownBefore: state.shownBefore === undefined ? (status.shows?.n ?? null) : state.shownBefore,
      // Taken when the work starts: what the request sent from here was about.
      workingOn: !status.busy ? [] : state.status.busy ? state.workingOn : boardsOfSelection(useView.getState().selection),
    })),
  );
}

export function deliveryNotice(result: AgentSendResult) {
  return agentResultMessage(result, 'this design', useAgent.getState().status, hasTranslation() ? {
    delivered: uiText('Sent to the agent'),
    drafted: name => uiFormat`It is in the ${name || uiText('agent')} conversation now. Send it there.`,
    queued: {
      title: uiText('Queued for the agent'),
      description: uiText('It will see the request the next time it checks this design.'),
    },
    waiting: name => ({
      title: uiFormat`Queued for ${name || uiText('the agent')}`,
      description: uiText('Your agent will see this on its next turn. If it is idle, send it a message to start one.'),
    }),
    staged: {
      title: uiText('Request prepared'),
      description: uiText('Your agent will ask before acting on it.'),
    },
    failed: {
      title: uiText('Could not reach the agent'),
      description: uiText('Try again, or copy your request into the conversation.'),
    },
  } : undefined);
}

/** Describes a send result to the viewer. */
function reportResult(result: AgentSendResult): void {
  toast.add(deliveryNotice(result));
}

function requestNow(text: string) {
  const context = currentViewContext();
  const { notes } = useDocument.getState().canvas;
  const snapshot = designSelectionSnapshot(context, selectedElements().length, notes);
  const parts = [text];
  if (context.selection?.length) {
    const labels = context.selection.map(item => `${item.id} (${item.kind})${item.label ? `: ${item.label}` : ''}`);
    parts.push(fenceUntrusted(labels.join('\n'), { label: 'selected elements' }));
  } else if (context.selectedArtboards.length) {
    parts.push(`Selected artboards: ${context.selectedArtboards.join(', ')}`);
  }
  if (context.selectedNotes?.length) {
    const selected = context.selectedNotes.map(id => {
      const note = notes[id];
      // Refer to images by project id. Do not put their data or private links in the request.
      return { id, kind: note?.video ? 'video' : note?.kind ?? 'note', name: note?.name, alt: note?.alt };
    });
    parts.push(fenceUntrusted(JSON.stringify(selected), { label: 'selected objects in project/canvas.json' }));
  }
  return { context, snapshot, request: parts.join('\n\n') };
}

/** When the clipboard is blocked, return the whole request for a manual copy. */
export async function copyAgentRequest(message: string): Promise<string | null> {
  const { request } = requestNow(message.trim());
  try {
    await writeClipboardText(request, session().shell);
    toast.add({ title: uiText('Copied. Paste the request into your chat.') });
    return null;
  } catch {
    return request;
  }
}

/** Sends the viewer's request about the current selection; words over the Ask limit are refused, not cut. */
export async function sendToAgent(message: string): Promise<AgentSendResult | null> {
  const { agent } = session();
  const text = message.trim();
  if (!agent || !text) return null;
  if (askTooLong(text)) {
    toast.add({ title: uiText('That\u2019s too long to send.') });
    return null;
  }
  const { context, request, snapshot } = requestNow(text);
  try {
    const result = await agent.send({
      title: uiText('Send to agent'),
      text: request,
      context: { view: context },
      userText: text,
      ...(snapshot ? { selectionSnapshot: snapshot } : {}),
    });
    reportResult(result);
    return result;
  } catch (error) {
    reportResult(sendFailure(error));
    return null;
  }
}

/**
 * Hands the errors of the given artboards to the agent. When it cannot be
 * reached, the request waits in the list of artboards with errors for the
 * viewer to copy, and the list opens on the canvas.
 */
export async function askAgentToFix(problems: readonly BoardProblem[]): Promise<AgentSendResult | null> {
  const { agent } = session();
  if (!agent || problems.length === 0) return null;
  const text = fixRequest(problems);
  let result: AgentSendResult;
  try {
    result = await agent.send({ title: 'Ask agent to fix', text, context: { boards: problems.map((problem) => problem.path) } });
  } catch (error) {
    result = sendFailure(error);
  }
  const view = useView.getState();
  if (result.status === 'failed') {
    view.setUnsentFix({ key: problemsKey(problems), text });
    if (view.mode === 'canvas') {
      view.setErrorsOpen(true);
      const message = deliveryNotice(result);
      toast.add({ ...message, description: `${message.description ?? ''} ${uiText('The request is in the list of artboards with errors, to copy.')}`.trim() });
      return result;
    }
  } else if (view.unsentFix) {
    view.setUnsentFix(null);
  }
  reportResult(result);
  return result;
}

/** Changes whenever the artboards or their errors change. */
export function problemsKey(problems: readonly BoardProblem[]): string {
  return JSON.stringify(problems.map((problem) => [problem.path, errorsKey(problem.errors)]));
}

/** A broken index has no board selection to attach to a repair request. */
export async function askAgentToFixIndex(error: string): Promise<void> {
  const { agent } = session();
  if (!agent) return;
  const text = 'Fix project/canvas.json so that the design can open.\n\n' + fenceUntrusted(error.slice(0, 1800), { label: 'canvas.json parse error' });
  try {
    reportResult(await agent.send({ title: 'Ask agent to fix', text, context: { file: 'project/canvas.json' } }));
  } catch (error) {
    reportResult(sendFailure(error));
  }
}
