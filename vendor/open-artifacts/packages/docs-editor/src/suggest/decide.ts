/**
 * Deciding suggestions: accept, reject or withdraw one or all of them, take the last decision back, and move between
 * them. A decision is the page's own write through the tab's sync, so the text shows it at once.
 */
import { announce } from '@openartifactsai/editor-kit';
import { type Block, breaksKeptApart, leadsHeld, proposalIds, proposalParts, readSettingChanges, suggestionAsOf, walk } from '@openartifactsai/docs-core';
import { toast } from '@openartifactsai/ui';
import { Selection } from 'prosemirror-state';
import { docClient } from '../app/doc-client.ts';
import { getDocs, setDocs } from '../app/store.ts';
import { currentView, useEditor } from '../editor/format.ts';
import { unfoldSuggestion } from './folded.ts';
import { refreshOpenSuggestions, useOpenSuggestions } from './model.ts';
import { markDecidedHere } from './focused-card.ts';
import { firstPosOf } from './positions.ts';
import { editSerialOf } from './plugin.ts';
import { getSuggest, setSuggest, showNotice, type Verdict } from './store.ts';
import { reviewVisuals } from '../visuals/review.ts';
import { closeTalks, reopenTalks } from './talks.ts';

type Json = Record<string, unknown>;

const PAST: Record<Verdict, string> = { accept: 'accepted', reject: 'rejected', withdraw: 'withdrawn' };
const RUNNING: Record<Verdict, string> = { accept: 'Accepting…', reject: 'Rejecting…', withdraw: 'Withdrawing…' };

const isRecord = (value: unknown): value is Json => typeof value === 'object' && value !== null && !Array.isArray(value);

/** Accepting a crop keeps the whole picture in the doc; only the view is cut. */
export const CROP_ACCEPTED = 'People who can view this document can still get the part that was cropped out. To remove that part, open Crop on the image while editing, then click outside the image.';

const cropsIn = (parts: ReturnType<typeof proposalParts>): boolean =>
  parts.some(part => {
    const changes = readSettingChanges(part.suggest?.op);
    return changes !== null && changes.crop !== null && changes.crop !== undefined;
  });

/** Accepting a struck first line of a list item that holds more is refused. */
export const ITEM_LEAD_HELD =
  'This would remove the list item\u2019s first line while the item still has other content or another open suggestion. Move that content first, or try again once that suggestion is accepted, rejected or withdrawn.';
/** An accepted join leaves a line break when another suggestion strikes one of the two lines. */
export const KEPT_APART =
  'The line break stays because another suggestion would delete one of the lines. If that deletion is rejected or withdrawn, you can join them yourself.';

/** Accepting a deletion keeps struck blocks someone wrote in since. */
export const KEPT_WRITTEN = {
  content: 'Someone changed some crossed-out content, so it wasn\u2019t removed. Compare it with what replaced it before you delete any.',
  row: 'Someone changed a crossed-out row, so it wasn\u2019t removed. Compare it with what replaced it before you delete either.',
  rows: 'Someone changed some crossed-out rows, so they weren\u2019t removed. Compare them with what replaced them before you delete any.',
} as const;

/** What accepting `ids` keeps of their struck blocks because someone wrote in them, as a sentence; null for none. */
function keptWritten(blocks: Block[], ids: readonly string[]): string | null {
  const kept = [...walk(blocks)].map(place => place.block).filter(block => block.suggest?.op === 'del' && block.suggest.written && ids.includes(block.suggest.id));
  if (!kept.length) return null;
  if (!kept.every(block => block.type === 'tableRow')) return KEPT_WRITTEN.content;
  return kept.length === 1 ? KEPT_WRITTEN.row : KEPT_WRITTEN.rows;
}

/** One card's decision says what happened to it; several say how many. */
function decidedLine(verdict: Verdict, count: number, many: boolean): string {
  if (!many) return `Suggestion ${PAST[verdict]}`;
  if (count === 0) return `Nothing ${PAST[verdict]}`;
  return `${count} ${count === 1 ? 'suggestion' : 'suggestions'} ${PAST[verdict]}`;
}

const needsLook = (count: number): string => `${count} ${count === 1 ? 'needs' : 'need'} a look`;
/** Parts of an outcome, each a sentence. */
const sentences = (parts: readonly string[]): string => (parts.length === 1 ? parts[0]! : parts.map(part => `${part}.`).join(' '));
const stays = (count: number, past: string): string => `${count} ${count === 1 ? 'stays' : 'stay'} ${past}`;

/** The suggestion after `id` in the shown tab (or before it, when it is the last), once `id` is decided. */
function neighbourOf(ids: readonly string[]): string | null {
  const order = useOpenSuggestions.getState().cards.map(card => card.id);
  const gone = new Set(ids);
  const at = order.findIndex(id => gone.has(id));
  if (at < 0) return null;
  return order.slice(at).find(id => !gone.has(id)) ?? order.slice(0, at).reverse().find(id => !gone.has(id)) ?? null;
}

/** The suggestions a call's answer says were no longer open when the decision reached the doc. */
function nothingOpenIn(answer: Json): string[] {
  const found: string[] = [];
  const read = (notices: unknown) => {
    if (!Array.isArray(notices)) return;
    for (const notice of notices) if (isRecord(notice) && notice.code === 'nothing_open' && typeof notice.suggestId === 'string') found.push(notice.suggestId);
  };
  read(answer.notices);
  if (Array.isArray(answer.results)) for (const result of answer.results) if (isRecord(result)) read(result.notices);
  return found;
}

export const NOTHING_OPEN = 'Nothing changed \u2014 that suggestion had already been accepted, rejected, withdrawn or removed. The page is refreshing it.';

/** Accepts, rejects or withdraws suggestions of a tab; one write, so one Undo takes them all back. */
export async function decide(tab: string, ids: readonly string[], verdict: Verdict): Promise<void> {
  if (!getDocs().writable || getSuggest().busy || !ids.length) return;
  const many = ids.length > 1;
  if (many) {
    setSuggest({ busy: true });
    showNotice(RUNNING[verdict]);
  }
  try {
    const open = await docClient().tab(tab);
    const shadow = open.sync.shadow;
    const live = ids.filter(id => proposalParts(shadow.blocks, id).length > 0);
    if (!live.length) {
      showNotice(NOTHING_OPEN);
      announce(NOTHING_OPEN);
      refreshOpenSuggestions();
      return;
    }
    const held = new Set(verdict === 'accept' ? live.filter(id => leadsHeld(shadow.blocks, id).length > 0) : []);
    const taken = live.filter(id => !held.has(id));
    if (!taken.length) {
      showNotice(ITEM_LEAD_HELD);
      return;
    }
    if (verdict === 'accept') {
      const approved = reviewVisuals(shadow, taken);
      if (approved !== true) {
        if (!await approved) return;
        if (!getDocs().writable || open.sync.shadow !== shadow || tab !== getDocs().activeTab) {
          sayKeys('This suggestion changed. Have another look.');
          return;
        }
      }
    }
    const apart = verdict === 'accept' && taken.some(id => breaksKeptApart(shadow.blocks, id).length > 0);
    const written = verdict === 'accept' ? keptWritten(shadow.blocks, taken) : null;
    const focused = getDocs().focusedSuggestion;
    const view = currentView();
    const editSerial = view && useEditor.getState().tab === tab ? editSerialOf(view.state) : -1;
    const next = focused && taken.includes(focused) ? neighbourOf(taken) : focused;
    const crops = new Set(verdict === 'accept' ? taken.filter(id => cropsIn(proposalParts(shadow.blocks, id))) : []);
    markDecidedHere(taken);
    // The doc answers which of them it no longer had open: someone else decided them first.
    const unopened = new Set<string>();
    const off = docClient().onAnswer((answered, answer) => {
      if (answered === tab) for (const id of nothingOpenIn(answer)) if (taken.includes(id)) unopened.add(id);
    });
    open.sync.write(taken.map(id => ({ op: 'decide', suggestId: id, verdict, asOf: suggestionAsOf(shadow.blocks, id) })));
    setSuggest({ last: { tab, ids: taken, verdict, editSerial }, hoveredCard: null, hoveredText: null });
    setDocs({ focusedSuggestion: next });
    refreshOpenSuggestions();
    const line = decidedLine(verdict, taken.length, many);
    const said = held.size ? ITEM_LEAD_HELD : [apart ? KEPT_APART : null, written].filter(Boolean).join(' ') || null;
    const told = said ? `${line}. ${said}` : line;
    showNotice(told, !said);
    announce(told);
    await open.sync.settled().finally(off);
    if (unopened.size === taken.length) {
      if (getSuggest().last?.ids === taken) setSuggest({ last: null });
      showNotice(NOTHING_OPEN);
      announce(NOTHING_OPEN);
      refreshOpenSuggestions();
      return;
    }
    // A suggestion that changed meanwhile is refused and stays open.
    const left = new Set(proposalIds(open.sync.shadow.blocks));
    const done = taken.filter(id => !left.has(id) && !unopened.has(id));
    void closeTalks(done, verdict);
    if (done.some(id => crops.has(id))) toast.add({ title: CROP_ACCEPTED });
    const stillOpen = taken.filter(id => left.has(id)).length;
    if (!stillOpen) return;
    if (!done.length) {
      if (getSuggest().last?.ids === taken) setSuggest({ last: null });
      showNotice(many ? sentences([decidedLine(verdict, 0, true), needsLook(stillOpen)]) : 'This suggestion changed. Have another look.');
    } else showNotice(sentences([decidedLine(verdict, done.length, many), needsLook(stillOpen)]), true);
  } catch (error) {
    showNotice(error instanceof Error ? `Couldn’t ${verdict}: ${error.message}` : `Couldn’t ${verdict}`);
  } finally {
    if (many) setSuggest({ busy: false });
  }
}

/** Every open suggestion of the shown tab. */
export function decideAll(verdict: Verdict): Promise<void> {
  const { tab, cards } = useOpenSuggestions.getState();
  if (!tab) return Promise.resolve();
  return decide(
    tab,
    cards.map(card => card.id),
    verdict,
  );
}

interface Undone {
  suggestId: string;
  outcome: string;
  why?: string;
  kept?: true;
}

function undoneIn(answer: Json, ids: ReadonlySet<string>): Undone[] {
  const found: Undone[] = [];
  const take = (value: unknown) => {
    if (!isRecord(value) || typeof value.suggestId !== 'string' || !ids.has(value.suggestId)) return;
    if (found.some(item => item.suggestId === value.suggestId)) return;
    found.push({
      suggestId: value.suggestId,
      outcome: String(value.outcome ?? ''),
      ...(typeof value.why === 'string' ? { why: value.why } : {}),
      ...(Array.isArray(value.kept) && value.kept.length ? { kept: true as const } : {}),
    });
  };
  if (Array.isArray(answer.results)) for (const result of answer.results) if (isRecord(result)) take(result.undecided);
  take(answer.undecided);
  return found;
}

/** Takes the last decision back: its suggestions open again where nothing was written over them since. */
export async function undoLastDecision(byKeys = false): Promise<void> {
  const last = getSuggest().last;
  if (!last || getSuggest().busy) return;
  if (!getDocs().writable) {
    if (byKeys) sayKeys(NOT_MADE.rights);
    return;
  }
  setSuggest({ busy: true, restoring: true, last: null });
  showNotice('Undoing…');
  const ids = new Set(last.ids);
  const outcomes: Undone[] = [];
  const off = docClient().onAnswer((tab, answer) => {
    if (tab === last.tab) outcomes.push(...undoneIn(answer, ids).filter(item => !outcomes.some(seen => seen.suggestId === item.suggestId)));
  });
  try {
    const open = await docClient().tab(last.tab);
    // The decision has to be on the server (and in its record) before it can be taken back.
    await open.sync.settled();
    // Last decided first: each decision is taken back over the text as the later ones left it.
    open.sync.write([...last.ids].reverse().map(id => ({ op: 'undecide', suggestId: id })));
    await open.sync.settled();
    // The page keeps no record of its decisions: the server restores them, and the tab is read again to show it.
    open.sync.reconnected();
    await open.sync.settled();
    refreshOpenSuggestions();
    const reopened = proposalIds(open.sync.shadow.blocks).filter(id => ids.has(id));
    void reopenTalks(reopened);
    const count = last.ids.length;
    const past = PAST[last.verdict];
    let line: string;
    const back = reopened.length;
    const backLine = `${back} ${back === 1 ? 'suggestion is' : 'suggestions are'} back`;
    const stopped = outcomes.some(item => item.why === 'all_written_since');
    if (back === count) line = backLine;
    else if (back) line = `${stopped ? 'Undo stopped, to keep your other changes. ' : ''}${backLine}. ${stays(count - back, past)}.`;
    else line = `${stopped ? 'Undo stopped, to keep your other changes' : 'Couldn’t undo'}. ${stays(count, past)}.`;
    if (byKeys) {
      line = keysLine(back, outcomes) ?? line;
      if (back) keepForRedo(last.tab, reopened, last.verdict);
    }
    showNotice(line);
    announce(line);
    if (reopened[0] && useEditor.getState().tab === last.tab) setDocs({ focusedSuggestion: reopened[0] });
  } catch (error) {
    if (byKeys) sayKeys(DECISION_NOT_UNDONE);
    else showNotice(error instanceof Error ? `Couldn’t undo: ${error.message}` : 'Couldn’t undo');
  } finally {
    off();
    setSuggest({ busy: false, restoring: false });
  }
}

/** The undo keys: take back the decision made right before, while the person has not edited since. */
export function undoDecisionByKeys(state: Parameters<typeof editSerialOf>[0], checkOnly = false): boolean {
  const { last, busy } = getSuggest();
  if (!last || busy || last.tab !== useEditor.getState().tab || last.editSerial !== editSerialOf(state)) return false;
  if (checkOnly) return true;
  redoable = null;
  void undoLastDecision(true);
  return true;
}

// ---- moving between suggestions --------------------------------------------------------------------------------

/**
 * Looks at a suggestion: raises its card, unfolds the sections hiding it, scrolls its words into sight and puts the
 * caret at its start. `focusText` also gives the text the keyboard.
 */
export function revealSuggestion(id: string, focusText = false): void {
  setDocs({ focusedSuggestion: id });
  const view = currentView();
  if (!view) return;
  const pos = firstPosOf(view.state.doc, id);
  if (pos === null) return;
  unfoldSuggestion(view, id);
  const selection = Selection.near(view.state.doc.resolve(Math.min(pos, view.state.doc.content.size)), 1);
  view.dispatch(view.state.tr.setSelection(selection).scrollIntoView().setMeta('addToHistory', false));
  if (focusText) view.focus();
}

/** The suggestion `step` away from the looked-at one (wrapping round); the first one when none is looked at. */
export function stepSuggestion(step: 1 | -1, focusText = false): string | null {
  const order = useOpenSuggestions.getState().cards.map(card => card.id);
  if (!order.length) return null;
  const current = getDocs().focusedSuggestion;
  const at = current ? order.indexOf(current) : -1;
  const next = at < 0 ? order[step > 0 ? 0 : order.length - 1]! : order[(at + step + order.length) % order.length]!;
  revealSuggestion(next, focusText);
  return next;
}

// ---- the undo keys over a decision -------------------------------------------------------------------------------

/** Said when the undo keys could not take a decision back, by what stopped it. */
export const NOT_MADE = {
  any: 'That undo couldn’t be made, so the page shows what’s saved.',
  rights: 'That undo couldn’t be made because you can no longer edit this document, so the page shows what’s saved.',
  since: 'That undo couldn’t be made because that part has changed, so the page shows what’s saved.',
} as const;
export const DECISION_NOT_UNDONE = 'That decision can’t be undone here, so this undo didn’t change anything.';
export const REOPENED_IN_PART = 'Only part of that decision was undone because some of its text has changed since; its card now covers just the undone part.';
export const REDO_NOT_MADE = 'That redo couldn’t be made, so the page shows what’s saved.';

function sayKeys(line: string): void {
  showNotice(line);
  announce(line);
}

/** The keys' own line for an undone decision, or null to keep the usual one. */
function keysLine(back: number, outcomes: readonly Undone[]): string | null {
  if (back) return outcomes.some(item => item.kept) ? REOPENED_IN_PART : null;
  const why = outcomes.find(item => item.outcome === 'not_restored')?.why;
  if (why === 'all_written_since' || why === 'written_since') return NOT_MADE.since;
  return NOT_MADE.any;
}

/** The decision the undo keys took back last, which the redo keys make again while the person has not edited since. */
let redoable: { tab: string; ids: string[]; verdict: Verdict; editSerial: number } | null = null;

function keepForRedo(tab: string, ids: string[], verdict: Verdict): void {
  const view = currentView();
  redoable = view && useEditor.getState().tab === tab ? { tab, ids, verdict, editSerial: editSerialOf(view.state) } : null;
}

/** The redo keys right after the undo keys took a decision back: the same decision again. */
export function redoDecisionByKeys(state: Parameters<typeof editSerialOf>[0], checkOnly = false): boolean {
  const kept = redoable;
  if (!kept || getSuggest().busy || kept.tab !== useEditor.getState().tab || kept.editSerial !== editSerialOf(state)) return false;
  if (checkOnly) return true;
  redoable = null;
  const open = new Set(proposalIds(docClient().openTabOf(kept.tab)?.sync.shadow.blocks ?? []));
  const still = kept.ids.filter(id => open.has(id));
  if (!still.length || !getDocs().writable) sayKeys(REDO_NOT_MADE);
  else void decide(kept.tab, still, kept.verdict);
  return true;
}
