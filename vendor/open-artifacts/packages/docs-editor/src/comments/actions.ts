/**
 * What people do with comments: start a thread on the selection, a cell or a paragraph; reply, edit, react, resolve,
 * delete, copy a link; and open a thread where it is. Messages that @mention the agent are addressed to it and hand it
 * the thread.
 */
import type { CommentAnnotationInput, CommentReplyOptions, CommentThread, JsonRecord } from '@openartifactsai/runtime';
import { COMMENT_TEXT_BYTES, COMMENT_TOO_LONG, announce, commentTextBytes } from '@openartifactsai/editor-kit';
import { toast } from '@openartifactsai/ui';
import { type EditorState, NodeSelection } from 'prosemirror-state';
import { leafLabel } from '../editor/node-views.ts';
import { views as visuals } from '../visuals/view.ts';
import { CellSelection } from 'prosemirror-tables';
import type { EditorView } from 'prosemirror-view';
import { docClient, maybeDocClient } from '../app/doc-client.ts';
import { maybeSession } from '../app/session.ts';
import { showTab } from '../app/start.ts';
import { getDocs, setDocs, useDocs } from '../app/store.ts';
import { currentView, useEditor } from '../editor/format.ts';
import { rangesOf as suggestionRanges } from '../suggest/positions.ts';
import { type SuggestionReplyTarget, keepReplyDraft, takeReplyDraft } from '../suggest/reply.ts';
import { commentCells, mixesCellsAndText } from '../tables/comment-cells.ts';
import { type DocAnchor, anchorLocation, cellsDetail, cellsLabel, parseAnchor, quoteDetail, quoteLabel, withoutPlace } from './anchor.ts';
import { blockIdAt, idsOfRange, rangeOfBlock, rangeOfIds, textUnits, unitRange } from './anchor-map.ts';
import { assignText, assigneeOf, assignedLabel } from './assign.ts';
import { judgeComment, replyWakes } from './judge.ts';
import { AGENT_KEY, mentionsIn } from './mentions.ts';
import { CommentOutbox, type OutboxEntry, type OutboxItem, indexedDbOutboxStore, isNetworkError, outboxText } from './outbox.ts';
import { rangesOf } from './plugin.ts';
import { type SuggestionReplyPlace, refusalReason, showRefused, suggestionReplyAdvice } from './refused.ts';
import { docsSelectionSnapshot, sendParts, tabWhere } from './send-parts.ts';
import { TargetGone, goneTarget } from './target.ts';
import { docPlace } from './doc-space.ts';
import {
  type Composer,
  NEW_THREAD,
  agentName,
  canAskAgent,
  canComment,
  docComments,
  mentionCandidates,
  myName,
  putThread,
  setActive,
  setComposerAside,
  setCommentUi,
  threadById,
  useCommentUi,
} from './store.ts';
import { docLinkBase } from '../selbar/navigate.ts';
import { commentLink, isOwn, reactedByMe } from './threads.ts';

const failed = (title: string) => (error: unknown) => {
  toast.add({ title, description: error instanceof Error ? error.message : String(error) });
};

const capability = () => maybeSession()?.comments ?? null;

/** The text as sent: trimmed, never cut (a longer one is refused, {@link refusedAsTooLong}). */
const bodyOf = (text: string) => text.trim();

/**
 * Whether a message is over the comment limit ({@link COMMENT_TEXT_BYTES}, UTF-8 bytes, the `@agent` in front
 * included): then the page says {@link COMMENT_TOO_LONG} and nothing is sent, so the draft stays for the person to
 * shorten.
 */
function refusedAsTooLong(body: string): boolean {
  if (commentTextBytes(body) <= COMMENT_TEXT_BYTES) return false;
  toast.add({ title: COMMENT_TOO_LONG });
  return true;
}

/** Who a message is addressed to, from its @mentions. */
function addressees(text: string): string[] {
  const { threads } = docComments.store.getState();
  const { peers } = useCommentUi.getState();
  return mentionsIn(text, mentionCandidates(threads, peers, myName(), canAskAgent() ? { name: agentName() } : null));
}

type SendParts = ReturnType<typeof sendParts>;

/** What a new thread's send to the agent shows: the words typed, and what the thread is on (its tab, when several). */
function newThreadParts(typed: string, composer: Composer): SendParts {
  const files = getDocs().project?.files ?? [];
  const tab = composer.anchor.tab;
  const where = files.length > 1 ? tabWhere(files.find(file => file.id === tab)?.name) : undefined;
  const block = typeof composer.location.block === 'string' ? composer.location.block : null;
  const place = { anchor: composer.anchor, label: composer.label, block, ...(composer.quote ? { quote: composer.quote } : {}), ...(composer.chip ? { chip: true } : {}) };
  return sendParts(typed, docsSelectionSnapshot(place, where));
}

/** The one person the text @mentions, whom sending it can assign the thread to; `null` when it names none or several. */
export function assignableIn(text: string): string | null {
  if (!myName()) return null;
  const people = addressees(text).filter(key => key !== AGENT_KEY);
  return people.length === 1 ? people[0]! : null;
}

/** The text @mentions the agent: it goes to the agent whatever "Send to agent" says. */
export const mentionsAgent = (text: string): boolean => canAskAgent() && addressees(text).includes(AGENT_KEY);

/** Whether the reply box's "Send to agent" starts checked: the reply would go on a talk with the agent. */
export function replyGoesToAgent(thread: CommentThread, text: string): boolean {
  if (!canAskAgent()) return false;
  if (mentionsAgent(text)) return true;
  return replyWakes(thread, text, myName() ?? '', addressees(text));
}

/** The text addressed to the agent: an `@agent` in front unless it already names it. */
const toAgent = (text: string): string => (mentionsAgent(text) ? text : `@${agentName()} ${text}`);

/** The comment an Ask posts for `text` (what the agent chip's thread says), to check its length before the chip goes in. */
export const askedComment = (text: string): string => toAgent(bodyOf(text));

/** Whether an Ask's comment is over the comment limit; says so when it is (see {@link refusedAsTooLong}). */
export const askRefusedAsTooLong = (text: string): boolean => refusedAsTooLong(askedComment(text));

/** Margin comments come back into view when a comment is started. */
function showMargin(): void {
  if (getDocs().comments === 'hidden') setDocs({ comments: 'margin' });
}

/** The words around a range: its paragraph, for the agent's context. */
function aroundText(state: EditorState, from: number, to: number): string {
  const $from = state.doc.resolve(from);
  const $to = state.doc.resolve(to);
  if ($from.parent !== $to.parent || !$from.parent.isTextblock) return '';
  return $from.parent.textBetween(0, $from.parent.content.size, ' ', leafLabel);
}

/** The most characters a thread hangs on; a longer selection keeps its beginning. */
const SELECTION_MAX = 4096;

/** Where a selection of more than {@link SELECTION_MAX} characters is cut, or `null` when it fits. */
function clampedEnd(state: EditorState, from: number, to: number): number | null {
  const units = textUnits(state.doc, from, to);
  let kept = 0;
  for (let index = 0; index < units.starts.length; index++) {
    if (units.starts[index] === -1) continue;
    if (kept === SELECTION_MAX) return unitRange(units, 0, index)?.to ?? null;
    kept += 1;
  }
  return null;
}

/** A composer for the words between two positions of the open tab (`null` when they have no words). */
function wordsComposer(view: EditorView, tab: string, from: number, until: number): Composer | null {
  const open = docClient().openTabOf(tab);
  if (!open) return null;
  const cut = clampedEnd(view.state, from, until);
  const to = cut ?? until;
  const range = idsOfRange(view.state.doc, open.binding.shadow, from, to);
  if (!range) return null;
  const words = view.state.doc.textBetween(from, to, '\n', leafLabel);
  const anchor: DocAnchor = { kind: 'words', tab, range, places: [] };
  return {
    anchor,
    label: quoteLabel(words),
    detail: quoteDetail(words, aroundText(view.state, from, to)),
    location: anchorLocation(anchor, blockIdAt(view.state.doc, from)),
    text: '',
    quote: words,
    ...(cut !== null ? { clamped: true } : {}),
  };
}

/** A composer for the text block holding a position: on its words, or on the block itself while it has none. */
function blockComposer(view: EditorView, tab: string, pos: number): Composer | null {
  const $pos = view.state.doc.resolve(pos);
  const block = $pos.parent;
  if (!block.isTextblock) return null;
  const start = $pos.start();
  const end = $pos.end();
  if (block.content.size > 0) return wordsComposer(view, tab, start, end);
  const bid = block.attrs.bid as string | null;
  if (!bid) return null;
  const anchor: DocAnchor = { kind: 'block', tab, block: bid };
  return { anchor, label: 'Empty paragraph', location: anchorLocation(anchor, bid), text: '' };
}

/** A composer for the selected cells: one cell, or several of one table (a range, a row, a column, the table). */
function cellComposer(tab: string, selection: CellSelection): Composer | null {
  const picked = commentCells(selection);
  if (!picked) return null;
  if (picked.cells.length === 1) {
    const cell = selection.$anchorCell.nodeAfter;
    const words = cell?.textContent ?? '';
    const anchor: DocAnchor = { kind: 'cell', tab, cell: picked.cells[0]! };
    return {
      anchor,
      label: words ? quoteLabel(words) : 'Table cell',
      detail: words ? quoteDetail(words, '') : 'An empty table cell',
      location: anchorLocation(anchor, null),
      text: '',
      ...(words ? { quote: words } : {}),
    };
  }
  const anchor: DocAnchor = { kind: 'cells', tab, cells: picked.cells, ...(picked.table ? { table: picked.table } : {}) };
  return {
    anchor,
    label: cellsLabel(picked.shape),
    detail: cellsDetail(picked.shape, picked.words),
    location: anchorLocation(anchor, null),
    text: '',
    ...(picked.words ? { quote: picked.words } : {}),
  };
}

/** Why a selection that takes in table cells and text around them (or two tables) gets no comment. */
const CELLS_AND_TEXT = 'Comments attach to text or to table cells; select some text, or cells inside one table, and comment again.';

/** What a selection gets: a composer, a refusal saying why not (a string), nothing to comment on (`null`). */
type Picked = Composer | string | null;

function openComposer(composer: Picked): boolean {
  if (!composer || typeof composer === 'string') {
    toast.add({ title: 'Couldn’t comment on this', description: composer || 'Select some words, table cells or a paragraph with text.' });
    return false;
  }
  showMargin();
  docComments.store.getState().setActive(null);
  setComposerAside();
  setCommentUi(state => ({ composer, composerOpened: state.composerOpened + 1, activePlace: null, editing: null }));
  return true;
}

/**
 * The editor shown now and its tab. A thread takes the selection as it is when the person asks for it: what they
 * typed is in the model already (each edit goes in as it is made), so its words have ids before they reach the server.
 */
function shownView(): { view: EditorView; tab: string } | null {
  const tab = useEditor.getState().tab;
  const view = currentView();
  return tab && view ? { view, tab } : null;
}

/** Whether the selection can take a comment: words, a cell. */
export function selectionCommentable(state: EditorState | null): boolean {
  if (!state || !canComment()) return false;
  if (state.selection instanceof CellSelection) return true;
  return !state.selection.empty;
}

/** A composer for the selection: its words, its cells, or the paragraph of the caret. */
function selectionComposer(): Picked | undefined {
  if (!canComment()) return undefined;
  const found = shownView();
  if (!found) return undefined;
  const { view, tab } = found;
  const { selection } = view.state;
  if (selection instanceof CellSelection) return cellComposer(tab, selection);
  if (selection instanceof NodeSelection && selection.node.type.name === 'embed') {
    const block = selection.node.attrs.bid;
    const dom = view.nodeDOM(selection.from);
    if (!(dom instanceof HTMLElement) || !block) return null;
    const drawing = visuals.get(dom)?.store.getState();
    const anchor: DocAnchor = { kind: 'block', tab, block, visual: drawing?.part };
    const label = drawing?.label || drawing?.title || 'Widget';
    return { anchor, label: quoteLabel(label), detail: quoteDetail(label, drawing?.title ?? ''), text: '', location: anchorLocation(anchor, block) };
  }
  if (selection.empty) return blockComposer(view, tab, selection.from);
  if (mixesCellsAndText(view.state.doc, selection.from, selection.to)) return CELLS_AND_TEXT;
  return wordsComposer(view, tab, selection.from, selection.to);
}

/**
 * A composer for a thread on `anchor` in the shown tab, as a comment begun there would have (marks drawn on their
 * own hang on words, a cell, cells or a block): its label, what the agent reads about it, and where it is.
 */
export function composerForAnchor(anchor: DocAnchor): Composer {
  const found = shownView();
  const plain: Composer = { anchor, label: anchor.kind === 'doc' ? 'Whole document' : 'Comment', location: anchorLocation(anchor, null), text: '' };
  if (!found || found.tab !== anchor.tab) return plain;
  const { view, tab } = found;
  const doc = view.state.doc;
  switch (anchor.kind) {
    case 'words': {
      const open = docClient().openTabOf(tab);
      const at = open && open.binding.doc === doc ? rangeOfIds(doc, open.binding.shadow, anchor.range) : null;
      const made = at ? wordsComposer(view, tab, at.from, at.to) : null;
      return made ? { ...made, anchor } : plain;
    }
    case 'cell': {
      const at = rangeOfBlock(doc, anchor.cell);
      const words = at ? at.node.textBetween(0, at.node.content.size, ' ', leafLabel).trim() : '';
      return { anchor, label: words ? quoteLabel(words) : 'Table cell', detail: words ? quoteDetail(words, '') : 'An empty table cell', location: anchorLocation(anchor, null), text: '', ...(words ? { quote: words } : {}) };
    }
    case 'cells': {
      const words = anchor.cells
        .map(cell => rangeOfBlock(doc, cell))
        .map(at => (at ? at.node.textBetween(0, at.node.content.size, ' ', leafLabel).trim() : ''))
        .filter(Boolean)
        .join(' | ');
      const shape = { kind: 'cells' as const, n: anchor.cells.length };
      return { anchor, label: cellsLabel(shape), detail: cellsDetail(shape, words), location: anchorLocation(anchor, null), text: '', ...(words ? { quote: words } : {}) };
    }
    case 'block': {
      const at = rangeOfBlock(doc, anchor.block);
      const node = at?.node;
      let alt = '';
      node?.descendants(child => {
        if (!alt && child.type.name === 'media') alt = String(child.attrs.alt ?? '');
        return !alt;
      });
      const words = node ? node.textBetween(0, node.content.size, ' ', leafLabel).trim() : '';
      const kind = node?.type.name === 'table' ? 'Table' : node?.type.name === 'figure' ? 'Picture' : node?.type.name === 'embed' ? 'Chart' : node?.type.name === 'horizontalRule' ? 'Divider' : node?.type.name === 'codeBlock' ? 'Code' : 'Block';
      const label = words ? quoteLabel(words) : alt ? quoteLabel(alt) : node?.isTextblock ? 'Empty paragraph' : kind;
      return { anchor, label, ...(words ? { detail: quoteDetail(words, '') } : {}), location: anchorLocation(anchor, anchor.block), text: '' };
    }
    case 'doc':
      return plain;
  }
}

/** Starts a thread on the selection. */
export async function commentOnSelection(): Promise<boolean> {
  const composer = selectionComposer();
  return composer === undefined ? false : openComposer(composer);
}

/** Starts a thread on a suggestion's words: a reply on its card. */
export async function commentOnSuggestion(target: SuggestionReplyTarget): Promise<boolean> {
  if (!canComment()) return false;
  const found = shownView();
  if (!found || found.tab !== target.tab) return false;
  const { view, tab } = found;
  const ranges = suggestionRanges(view.state.doc, target.suggestId);
  const first = ranges[0];
  const last = ranges.at(-1);
  if (!first || !last) return openComposer(null);
  const from = first.block ? first.from + 1 : first.from;
  const to = last.block ? last.to - 1 : last.to;
  const composer = wordsComposer(view, tab, from, to) ?? blockComposer(view, tab, from);
  if (!composer) return openComposer(null);
  return openComposer({ ...composer, suggestion: target.suggestId, text: takeReplyDraft(tab, target.suggestId) ?? '' });
}

/** Where a refused reply's words are, for the composer Reply on a suggestion opened. */
function suggestionReplyPlace(composer: Composer & { suggestion: string }): SuggestionReplyPlace {
  if (useCommentUi.getState().composer?.suggestion === composer.suggestion) return 'box';
  const tab = composer.anchor.tab;
  const view = currentView();
  // On another tab now: the suggestion is taken to be there still (its card can be opened again).
  const there = !tab || !view || useEditor.getState().tab !== tab || suggestionRanges(view.state.doc, composer.suggestion).length > 0;
  return there ? 'card' : 'gone';
}

/**
 * Hands a thread to the agent when its newest message is addressed to it, or (judge.ts) when it is a reply going on
 * a talk with the agent, unasked. `edited`: the message was changed, not written. `quiet`: the person unchecked
 * "Send to agent", so only an @mention hands it over.
 */
async function handOver(thread: CommentThread, to: readonly string[], edited = false, quiet = false, parts?: SendParts): Promise<void> {
  if (!canAskAgent()) return;
  const { choice } = judgeComment({ thread, to, edited });
  // "Send to agent" unchecked on a reply: it stays with people, unless it @mentions the agent.
  if (quiet && choice !== 'asked') return;
  if (choice === 'asked') await docComments.sendToAgent(thread.id, parts);
  // A reply going on a talk with the agent reaches it unasked: no "Sent" notice, and a host that refuses it is no error.
  else if (choice === 'wake') await capability()?.sendToAgent(thread.id, { unasked: true }).then(putThread, () => undefined);
}

// ---- comments kept while the server can't be reached -------------------------------------------------------------

const outbox = new CommentOutbox({ store: indexedDbOutboxStore() });

/** Whose kept comments are whose: the doc and the viewer. */
function outboxScope(): string | null {
  const doc = getDocs().project?.id;
  const viewer = maybeSession()?.viewer.id;
  return doc && viewer ? `${doc}|${viewer}` : null;
}

/** Posts a kept comment, as if it had just been written. */
async function sendKept(entry: OutboxEntry): Promise<void> {
  const comments = capability();
  if (!comments) throw new TypeError('comments are not connected yet');
  if (entry.kind === 'create') {
    const gone = await goneOnPosting(parseAnchor(entry.input.anchor));
    if (gone) throw new TargetGone(gone);
    const thread = await comments.create(entry.input);
    putThread(thread);
    await handOver(thread, entry.input.to ?? [], false, false, entry.parts).catch(() => undefined);
    return;
  }
  let thread = await comments.reply(entry.threadId, entry.text, replyOptions(entry.to ?? [], entry.assignee ?? null));
  if (thread.status === 'resolved') thread = await comments.setResolved(entry.threadId, false);
  putThread(thread);
  await handOver(thread, entry.to ?? [], false, entry.quiet === true, entry.parts).catch(() => undefined);
}

/**
 * Whether what a new thread is on went while its comment was written: why not to post it, or `null`. This page's
 * writes go first (a little while at most), so typed words are on the server before a thread names them. A tab this
 * page doesn't have open (or none yet) is not looked into: posted as it is.
 */
async function goneOnPosting(anchor: DocAnchor): Promise<string | null> {
  const client = maybeDocClient();
  if (!client) return null;
  await client.settledWithin();
  const open = anchor.tab ? client.openTabOf(anchor.tab) : null;
  return open ? goneTarget(anchor, open.binding.doc, open.binding.shadow) : null;
}

const outboxHandlers = {
  scope: outboxScope,
  send: sendKept,
  refused: (entry: OutboxEntry, error: unknown) => {
    showRefused(`A ${entry.kind === 'create' ? 'comment' : 'reply'} that waited to be sent could not be saved`, outboxText(entry), entry.kind === 'create' ? 'comment' : 'reply', error);
  },
};

let outboxStarted = false;

/** Starts sending kept comments once the page knows its doc and viewer and has its comments. */
function startOutbox(): boolean {
  if (outboxStarted) return true;
  if (!capability() || !outboxScope()) return false;
  outboxStarted = true;
  void outbox.start(outboxHandlers);
  return true;
}

/** A comment the connection failed is kept and sent later; answers whether it was. */
async function keepForLater(error: unknown, item: OutboxItem): Promise<boolean> {
  if (!isNetworkError(error) || !startOutbox()) return false;
  const kept = await outbox.keep(item).catch(() => null);
  if (!kept) return false;
  toast.add({ title: 'Couldn’t reach the server', description: `Your ${item.kind === 'create' ? 'comment' : 'reply'} is kept and will be sent when the connection is back.` });
  return true;
}

// What an earlier page kept goes out once this page has its doc.
if (typeof window !== 'undefined' && !startOutbox()) {
  const stop = useDocs.subscribe(() => {
    if (startOutbox()) stop();
  });
}

/** Marks posted with a new thread: the annotation (with its picture) and the marks in words for the agent. */
export interface MarksToPost {
  annotation: CommentAnnotationInput;
  detail?: string;
}

/**
 * Saves the composer's thread (or another new thread's); resolves whether it was saved. `send`: "Send to agent" was
 * checked, so the comment goes out addressed to the agent (an `@agent` in front).
 */
export async function createThread(text: string, composer: Composer | null = useCommentUi.getState().composer, send = false, assign: string | null = null, marks?: MarksToPost): Promise<boolean> {
  const comments = capability();
  const typed = bodyOf(text);
  // With marks the words may be left out.
  const marked = !!marks?.annotation.marks.length;
  if (!comments || !composer || (!typed && !marked)) return false;
  const body = send && canAskAgent() ? toAgent(typed).trim() : typed;
  if (refusedAsTooLong(body)) return false;
  // The words stay in the box: the person can copy them, and comment on other text.
  const gone = await goneOnPosting(composer.anchor);
  if (gone) {
    toast.add({ title: 'Couldn’t post comment', description: gone });
    return false;
  }
  const to = addressees(body);
  const parts = newThreadParts(typed, composer);
  // Started as a reply on a suggestion's card: the thread keeps which one, to say later how it went.
  const anchor = composer.suggestion ? { ...composer.anchor, talk: { suggestion: composer.suggestion } } : composer.anchor;
  const detail = [composer.detail, marked ? marks?.detail : undefined].filter((part): part is string => !!part).join('\n');
  const place = docPlace(composer.anchor, composer.quote);
  const input = {
    anchor: docComments.adapter.serialize(anchor),
    label: composer.label,
    ...(detail ? { detail } : {}),
    location: { ...composer.location, ...(place.target ? { target: place.target } : {}), ...(place.space ? { space: place.space } : {}) } as JsonRecord,
    text: body,
    ...(to.length ? { to } : {}),
    ...(assign ? { assignee: assign } : {}),
    ...(marked ? { annotation: marks!.annotation } : {}),
  };
  try {
    const thread = await comments.create(input);
    putThread(thread);
    if (useCommentUi.getState().composer === composer) setCommentUi({ composer: null });
    setActive(thread.id);
    await handOver(thread, to, false, false, parts);
    if (assign) announce(assignedLabel(assign, myName()));
    return true;
  } catch (error) {
    if (await keepForLater(error, { kind: 'create', input, parts })) {
      if (useCommentUi.getState().composer === composer) setCommentUi({ composer: null });
      return true;
    }
    if (isNetworkError(error)) failed('The comment could not be saved')(error);
    else if (composer.suggestion && refusalReason(error) === 'other') refusedSuggestionReply({ ...composer, suggestion: composer.suggestion }, text.trim(), error);
    else showRefused('The comment could not be saved', text.trim(), 'comment', error);
    return false;
  }
}

/** A reply on a suggestion the server refused: its words go back where it can find them, and the note says where. */
function refusedSuggestionReply(composer: Composer & { suggestion: string }, text: string, error: unknown): void {
  const place = suggestionReplyPlace(composer);
  const open = useCommentUi.getState().composer;
  // Its box opened again meanwhile, still empty: the words go back in.
  if (place === 'box' && open && !open.text.trim()) setCommentUi({ composer: { ...open, text } });
  if (place === 'card' && composer.anchor.tab) keepReplyDraft(composer.anchor.tab, composer.suggestion, text);
  showRefused('The reply could not be saved', text, 'reply', error, suggestionReplyAdvice(place));
}

/** Asks the agent about the selection (a picture, words): a thread on it, sent to the agent. False when it could not go. */
export async function askAgentOnSelection(text: string): Promise<boolean> {
  const composer = selectionComposer();
  if (!composer || typeof composer === 'string' || !canAskAgent()) return false;
  showMargin();
  return createThread(text, composer, true);
}

/** Reacts to the selection: a thread whose only message is the emoji. */
export async function reactOnSelection(emoji: string): Promise<boolean> {
  const composer = selectionComposer();
  if (!composer || typeof composer === 'string') {
    if (composer !== undefined) openComposer(composer);
    return false;
  }
  showMargin();
  return createThread(emoji, composer);
}

/**
 * Saves a reply. A checked "Send to agent" addresses it to the agent, including when the box started checked.
 * An unchecked reply stays with people. If the caller omits the choice, judge.ts decides where it goes.
 */
export async function reply(threadId: string, text: string, send?: boolean, assign: string | null = null): Promise<boolean> {
  const comments = capability();
  const typed = bodyOf(text);
  if (!comments || !typed) return false;
  const body = send === true && canAskAgent() ? toAgent(typed) : typed;
  if (refusedAsTooLong(body)) return false;
  const quiet = send === false;
  const to = addressees(body);
  const parts = sendParts(typed);
  try {
    let thread = await comments.reply(threadId, body, replyOptions(to, assign));
    if (thread.status === 'resolved') thread = await comments.setResolved(threadId, false);
    putThread(thread);
    docComments.store.setState(state => {
      const { [threadId]: _sent, ...replies } = state.replies;
      return { replies };
    });
    await handOver(thread, to, false, quiet, parts);
    if (assign) announce(assignedLabel(assign, myName()));
    return true;
  } catch (error) {
    if (await keepForLater(error, { kind: 'reply', threadId, text: body, parts, ...(to.length ? { to } : {}), ...(assign ? { assignee: assign } : {}), ...(quiet ? { quiet } : {}) })) {
      docComments.store.setState(state => {
        const { [threadId]: _kept, ...replies } = state.replies;
        return { replies };
      });
      return true;
    }
    if (isNetworkError(error)) failed('The reply could not be saved')(error);
    else showRefused('The reply could not be saved', text.trim(), 'reply', error);
    return false;
  }
}

/** What a reply carries besides its text: who it asks, and whom it assigns the thread to. */
function replyOptions(to: readonly string[], assignee: string | null): CommentReplyOptions | undefined {
  if (!to.length && !assignee) return undefined;
  return { ...(to.length ? { to: [...to] } : {}), ...(assignee ? { assignee } : {}) };
}

/**
 * Assigns the thread to `name` (`null`: to nobody) with a reply that says so and names them. It stays with people: the
 * agent reads it with the thread, and is not handed the thread for it.
 */
export async function assignThread(thread: CommentThread, name: string | null): Promise<boolean> {
  const comments = capability();
  const current = assigneeOf(thread);
  if (!comments || name === current) return false;
  try {
    putThread(await comments.reply(thread.id, assignText(name, current), name === null ? { assignee: null } : { to: [name], assignee: name }));
    announce(name === null ? 'Comment unassigned' : assignedLabel(name, myName()));
    return true;
  } catch (error) {
    failed('Couldn’t change who this comment is assigned to. Reload the page and try again.')(error);
    return false;
  }
}

export async function editMessage(threadId: string, messageId: string, text: string): Promise<boolean> {
  const comments = capability();
  const body = bodyOf(text);
  if (!comments || !body || refusedAsTooLong(body)) return false;
  const to = addressees(body);
  try {
    const thread = await comments.edit(threadId, messageId, body, to.length ? { to } : undefined);
    putThread(thread);
    setCommentUi({ editing: null });
    if (thread.messages.at(-1)?.id === messageId) await handOver(thread, to, true);
    return true;
  } catch (error) {
    failed('The comment could not be changed')(error);
    return false;
  }
}

/** Adds the viewer's reaction to a message, or takes it back. */
export async function toggleReaction(threadId: string, messageId: string, emoji: string): Promise<void> {
  const comments = capability();
  const message = threadById(threadId)?.messages.find(item => item.id === messageId);
  if (!comments || !message || !canComment()) return;
  const mine = message.reactions?.some(reaction => reaction.emoji === emoji && reactedByMe(reaction, myName())) ?? false;
  try {
    putThread(await comments.react(threadId, messageId, emoji, !mine));
  } catch (error) {
    failed('The reaction could not be saved')(error);
  }
}

/** Deletes a whole thread (`messageId` left out) or one of its messages. */
export async function remove(threadId: string, messageId?: string): Promise<void> {
  const comments = capability();
  const thread = threadById(threadId);
  if (!comments || !thread || !docComments.canRemove(thread)) return;
  try {
    await comments.remove(threadId, messageId);
    if (!messageId) {
      docComments.store.setState(state => ({ threads: state.threads.filter(thread => thread.id !== threadId), active: state.active === threadId ? null : state.active }));
    } else {
      const thread = threadById(threadId);
      if (thread) putThread({ ...thread, messages: thread.messages.filter(message => message.id !== messageId) });
    }
  } catch (error) {
    failed('The comment could not be deleted')(error);
  }
}

export function resolve(threadId: string, resolved: boolean): Promise<void> {
  return docComments.resolve(threadId, resolved);
}

/**
 * A press on a reaction made on words: the viewer's own reaction is taken back (the thread goes, or is resolved when
 * they may not delete it, and stays while others joined in); anyone else's is joined or left.
 */
export async function pressReactionThread(thread: CommentThread): Promise<void> {
  const root = thread.messages[0];
  if (!root || !canComment()) return;
  const emoji = root.text.trim();
  if (!isOwn(root.author, myName())) return toggleReaction(thread.id, root.id, emoji);
  const others = root.reactions?.find(reaction => reaction.emoji === emoji)?.authors.some(author => !isOwn(author, myName())) ?? false;
  if (others) {
    toast.add({ title: 'Others reacted too, so this stays. Resolve the thread to clear it.' });
    return;
  }
  if (docComments.canRemove(thread)) await remove(thread.id);
  else await resolve(thread.id, true);
}

export async function copyLink(thread: CommentThread): Promise<void> {
  const tab = docComments.anchorOf(thread).tab;
  try {
    await navigator.clipboard.writeText(commentLink(docLinkBase().href, thread.id, tab));
    toast.add({ title: 'Link copied', type: 'success' });
  } catch {
    toast.add({ title: 'Couldn’t copy the link' });
  }
}

/** Takes a thread off one of its places: the words it was pasted onto, or its first words. */
export async function removePlace(thread: CommentThread, place: string | null): Promise<void> {
  const anchor = docComments.anchorOf(thread);
  const next = withoutPlace(anchor, place);
  if (next === anchor) return;
  if (!(await docComments.move(thread.id, next, { failed: () => {} }))) {
    toast.add({ title: 'Couldn’t remove the comment from these words. Try again.', type: 'error' });
    return;
  }
  setCommentUi({ activePlace: null });
  toast.add({ title: 'Comment removed from these words' });
}

const NOT_COPIED = 'comment-not-copied';
const NOT_MOVED = 'comment-did-not-move';

/** Pasted words came without a thread their words carried: copied ones say so, cut ones offer the thread. */
export function sayCommentKeptOff(id: string, cut: boolean): void {
  if (!cut) {
    toast.close(NOT_COPIED);
    toast.add({ id: NOT_COPIED, title: 'A comment wasn’t copied with the text' });
    return;
  }
  toast.close(NOT_MOVED);
  toast.add({
    id: NOT_MOVED,
    title: 'A comment didn’t move with the text',
    actionProps: {
      children: 'Open comment',
      onClick: () => {
        const thread = threadById(id);
        if (!thread) return;
        setDocs({ comments: 'all' });
        void revealThread(thread);
      },
    },
  });
}

function scrollElement(): HTMLElement | null {
  return document.querySelector<HTMLElement>('[data-doc-scroll]');
}

/** Scrolls the open tab to a thread's words (a third of the way down the page). */
export function scrollToThread(id: string): boolean {
  const view = currentView();
  const scroller = scrollElement();
  if (!view || !scroller) return false;
  const range = rangesOf(view.state, id)[0];
  if (!range) return false;
  let top: number;
  try {
    top = view.coordsAtPos(Math.min(range.from + (range.kind === 'words' ? 0 : 1), view.state.doc.content.size)).top;
  } catch {
    return false;
  }
  const box = scroller.getBoundingClientRect();
  const target = top - box.top + scroller.scrollTop - scroller.clientHeight / 3;
  scroller.scrollTo({ top: Math.max(0, target), behavior: 'smooth' });
  return true;
}

/** Waits until the shown editor is `tab`'s and its marks are found (or a few seconds pass). */
function editorReady(tab: string): Promise<boolean> {
  const ready = () => useEditor.getState().tab === tab && !!useEditor.getState().view && useCommentUi.getState().placed.tab === tab;
  if (ready()) return Promise.resolve(true);
  return new Promise(resolveReady => {
    const stops: Array<() => void> = [];
    const done = (value: boolean) => {
      for (const stop of stops) stop();
      resolveReady(value);
    };
    const check = () => ready() && done(true);
    stops.push(useEditor.subscribe(check), useCommentUi.subscribe(check));
    const timer = setTimeout(() => done(false), 5000);
    stops.push(() => clearTimeout(timer));
  });
}

/** Opens a thread where it is: its tab shown, its words scrolled to, its card open. */
export async function revealThread(thread: CommentThread): Promise<void> {
  const tab = docComments.anchorOf(thread).tab;
  if (getDocs().comments === 'hidden') setDocs({ comments: 'margin' });
  if (tab && getDocs().project?.files.some(file => file.id === tab)) {
    showTab(tab);
    await editorReady(tab);
  }
  setActive(thread.id);
  // The card opened: the marks are drawn for it before the scroll measures them.
  requestAnimationFrame(() => requestAnimationFrame(() => scrollToThread(thread.id)));
}

/** Drops the composer's thread. */
export function cancelComposer(): void {
  setCommentUi({ composer: null });
  if (docComments.store.getState().active === NEW_THREAD) docComments.store.getState().setActive(null);
}
