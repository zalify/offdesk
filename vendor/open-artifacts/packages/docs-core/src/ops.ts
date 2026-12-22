/**
 * Writes to a tab: a list of ops applied in order, all or nothing.
 *
 * Two spellings arrive. The page sends some ops in its "row" spelling (`mark`, `block_split`, `block_join`,
 * `block_move`, `wrap` with `block`/`from`, `unwrap` with `block`, `attr`, `block_del`); normalizeOp turns them into
 * the final words (`format`, `split`, `join`, `move`, `wrap`, `unwrap`, `set`, `delete`), the same mapping the page
 * itself uses. The CLI writes the final words directly, and may also name places by text (`find`) or table cell
 * (`cell`), and send markdown.
 *
 * Every created block and inline item gets an id: first from the op's own `ids` (`{from, count}`, a list, or `id`),
 * then from the writing session's counter. The page predicts those counter ids, so the order matters: a block's own id,
 * then its inline items, then its children; typed text one id per code point.
 */
import { applyMark, atomTypeOf, blocksFromJson, inlineFromJson, type IdSource, textToInline, colorAskedOf, unknownTextColor } from './content.ts';
import { footnoteAtomKey, footnoteKeysIn, footnoteNumberCounts, settleFootnotes, settleProposedNotes } from './footnotes.ts';
import { FootnoteBatch, MarkdownError, type MarkdownContext, parseMarkdown, parseMarkdownInline, type Chips } from './markdown.ts';
import { blockStyleValue, isParagraphStyle, isTableStyle, PARAGRAPH_STYLES, StyleError } from './styles.ts';
import { keepToggles } from './toggle-rewrite.ts';
import { breaksKeptApart, leadsHeld } from './decide-rules.ts';
import { afterDecide, beforeDecide, type Decision, type Undecided, undoDecision } from './decisions.ts';
import {
  type Block,
  type BlockType,
  type BlockPlace,
  type CharPlace,
  type DocState,
  type Inline,
  type Marks,
  type Proposal,
  type SuggestionInfo,
  ancestors,
  blockHash,
  blockText,
  clone,
  findBlock,
  findChar,
  highlightColorOf,
  PAGE_ONLY_COLORS,
  textColorOf,
  isAtom,
  isBreak,
  isFormatProposal,
  isContainer,
  isText,
  newBlock,
  splitId,
  subtreeIds,
  walk,
  shapeProblems,
  type ShapeProblem,
  proposalIds,
  proposalParts,
  SUGGEST_ID,
  sameMarks,
  sameProposal,
  suggestionAsOf,
} from './model.ts';
import { changesBetween, FORMAT_CHANGE_MARKS, formatChangeOp, marksWithChanges, readFormatChanges } from './format-changes.ts';
import { attrsWithSettings, BLOCK_SETTING_KEYS, isSettingProposal, MEDIA_SETTING_KEYS, readSettingChanges, type SettingKey, settingChanges, settingOp } from './settings.ts';

/** A style value a write can't have: a bad op, naming the attribute. */
const styleRefusal = ({ message, law, attr }: StyleError) => new Refusal('bad_op', message, { law, attr });

export class Refusal extends Error {
  code: string;
  opIndex: number | undefined;
  extra: Record<string, unknown>;
  constructor(code: string, message: string, extra: Record<string, unknown> = {}) {
    super(message);
    this.code = code;
    this.opIndex = undefined;
    this.extra = extra;
  }
}

export interface Session {
  sess: string;
  next: number;
}

export interface OpResult {
  changed: boolean;
  minted?: string[];
  retired?: string[];
  /** A `decide` that took a suggestion: which, and how. */
  decided?: { suggestId: string; verdict: string };
  /** An `undecide`: what came back of the decision it took back, as the page reads it. */
  undecided?: Undecided;
  /** The page wrote back words of a suggestion its own edit took out, and that suggestion is open again. */
  revived?: string;
  /** The same, without a record of that suggestion here: the words it struck went in plain, the words it added not at all. */
  notRevived?: string;
  /** Those words it added: written for the write's other ops to name, then taken out again. */
  leftOut?: string[];
}

export interface ApplyOptions {
  /** Agent writes (the CLI): replacing or deleting whole blocks needs `ifHash` + `ifRev`, or `force`. */
  guards?: boolean;
  /** The rev the request names (`ifRev`), checked with guards. */
  ifRev?: number;
  /** Chip definitions for markdown sources (`<?oa block k?>`), merged under each source's own `blocks`. */
  chips?: Chips;
  /** The writer (for `mention user: me`); chip keys → ids are collected in `markdown.keys`. */
  markdown?: MarkdownContext;
  /** The type of the stored file a `blob/<id>` names, read by the host from the file itself. */
  mediaType?: (ref: string) => string | null | undefined;
  /**
   * An agent's suggestion (`"suggest"` on the payload): every op proposes its change under this id, for the person to
   * accept or reject, instead of making it. `info` is recorded when the id is new.
   */
  suggest?: { id: string; info: SuggestionInfo };
  /**
   * The page's writes: suggestions the person's own edits took out whole, by id. An insert that says `bringsBack: <id>`
   * writes back words of one, with its marks: the suggestion opens again with its record.
   */
  erased?: (suggestId: string) => SuggestionInfo | undefined;
  /** The page's writes: the decisions an `undecide` may take back (see decisions.ts), by suggestion id. */
  decisions?: (suggestId: string) => Decision | undefined;
  /**
   * The person a page's write is by (the server names them). A suggestion the page starts in Suggesting mode (`suggest`
   * on an op) is recorded as theirs, and the page adds only to suggestions of their own. Left out (the page applying its
   * own ops), a new one is recorded with no one's name until the tab is read again.
   */
  author?: string;
}

type Json = Record<string, unknown>;
/** Wrappers that hold their blocks as they are. */
const GROUPING = new Set(['blockquote', 'figure']);
const isRecord = (value: unknown): value is Json => typeof value === 'object' && value !== null && !Array.isArray(value);
const isId = (value: unknown): value is string => typeof value === 'string' && value !== '';

// ---- row spelling → final words (the page's own mapping) -------------------------------------------------------

const blocksTarget = (ids: string[]) => ({ kind: 'blocks', ids });
const charsTarget = (from: string, to: string) => ({ kind: 'chars', range: [from, to] });
const blockList = (value: unknown): string[] | null =>
  isId(value) ? [value] : isRecord(value) && value.kind === 'blocks' && Array.isArray(value.ids) && value.ids.length > 0 && value.ids.every(isId) ? (value.ids as string[]) : null;
const withDetach = (op: Json, out: Json) => (op.allowDetach === true ? { ...out, allowDetach: true } : out);

export function normalizeOp(op: Json): Json {
  switch (op.op) {
    case 'block_split': {
      if (!isId(op.at)) return op;
      const ids = [op.item, op.id].filter(isId);
      return {
        op: 'split',
        target: charsTarget(op.at, op.at),
        side: op.side === 'before' ? 'before' : 'after',
        ...(ids.length ? { ids } : {}),
        ...(op.tail !== undefined ? { tail: op.tail } : isRecord(op.attrs) && 'suggestId' in op.attrs ? { tail: { attrs: op.attrs } } : {}),
        ...(isId(op.resurrect) ? { resurrect: op.resurrect } : {}),
      };
    }
    case 'block_join': {
      const ids = Array.isArray(op.block) && op.block.every(isId) ? (op.block as string[]) : blockList(op.block);
      if (!ids || ids.length !== 2) return op;
      return withDetach(op, { op: 'join', target: blocksTarget(ids), ...(op.dir === 'forward' || op.dir === 'backward' ? { dir: op.dir } : {}) });
    }
    case 'block_move': {
      const ids = blockList(op.block);
      if (!ids) return op;
      const place = (id: string) => (id === 'root' ? { kind: 'root' } : blocksTarget([id]));
      const to =
        isId(op.parent) && (op.after === 'head' || op.after === undefined || op.after === 'end') && op.before === undefined
          ? { target: place(op.parent), side: op.after === 'head' ? 'start' : 'end' }
          : isId(op.after) && op.after !== 'head' && op.after !== 'end'
            ? { target: place(op.after), side: 'after' }
            : isId(op.before)
              ? { target: place(op.before), side: 'before' }
              : null;
      if (!to) return op;
      return withDetach(op, { op: 'move', target: blocksTarget(ids), to, ...(isId(op.id) ? { ids: [op.id] } : {}) });
    }
    case 'wrap': {
      if (isRecord(op.target) || !isRecord(op.in) || (op.block === undefined && op.from === undefined && !Array.isArray(op.members))) return op;
      const fromTo = op.members === undefined && op.block === undefined;
      const members = Array.isArray(op.members) ? (op.members as string[]) : blockList(fromTo ? op.from : op.block);
      if (!members) return op;
      const thru = fromTo && op.to !== members[0] ? op.to : undefined;
      const ids = Array.isArray(op.ids) ? op.ids.filter(isId) : [];
      return { op: 'wrap', target: blocksTarget(members), ...(thru !== undefined ? { thru } : {}), in: op.in, ...(ids.length ? { ids } : {}) };
    }
    case 'unwrap': {
      if (isRecord(op.target)) return op;
      const ids = blockList(op.block);
      if (!ids) return op;
      return withDetach(op, { op: 'unwrap', target: blocksTarget(ids), ...(isId(op.id) ? { ids: [op.id] } : {}) });
    }
    case 'mark': {
      const range = Array.isArray(op.range) ? op.range : isRecord(op.range) && op.range.kind === 'chars' ? (op.range.range as unknown[]) : null;
      if (!range || !isId(range[0]) || !isId(range[1]) || !isId(op.style) || typeof op.on !== 'boolean') return op;
      const spec = { type: op.style, ...(isRecord(op.attrs) && Object.keys(op.attrs).length ? { attrs: op.attrs } : {}) };
      return { op: 'format', target: charsTarget(range[0], range[1]), [op.on ? 'add' : 'remove']: [spec] };
    }
    case 'attr': {
      if (!isRecord(op.set)) return op;
      const target = isId(op.at) ? charsTarget(op.at, op.at) : blockList(op.block) ? blocksTarget(blockList(op.block)!) : null;
      return target ? withDetach(op, { op: 'set', target, attrs: op.set }) : op;
    }
    case 'block_del': {
      const ids = blockList(op.block);
      return ids ? withDetach(op, { op: 'delete', target: blocksTarget(ids) }) : op;
    }
    default:
      return op;
  }
}

// ---- ids -------------------------------------------------------------------------------------------------------

function explicitIds(op: Json): string[] {
  const ids = op.ids;
  if (isRecord(ids) && isId(ids.from)) {
    const start = splitId(ids.from);
    const count = Number(ids.count ?? 1);
    if (!start || !Number.isInteger(count) || count < 1) return [];
    return Array.from({ length: count }, (_, offset) => `${start.sess}.${start.n + offset}`);
  }
  if (Array.isArray(ids)) return ids.filter(isId);
  return isId(op.id) ? [op.id] : [];
}

class OpIds implements IdSource {
  minted: string[] = [];
  private queue: string[];
  private session: Session;
  private used: Set<string>;
  constructor(op: Json, session: Session, used: Set<string>) {
    this.queue = explicitIds(op);
    this.session = session;
    this.used = used;
  }
  take(): string {
    let id = this.queue.shift();
    if (id === undefined || this.used.has(id)) {
      do id = `${this.session.sess}.${this.session.next++}`;
      while (this.used.has(id));
    }
    const parts = splitId(id);
    if (parts && parts.sess === this.session.sess && parts.n >= this.session.next) this.session.next = parts.n + 1;
    this.used.add(id);
    this.minted.push(id);
    return id;
  }
}

// ---- the writer ------------------------------------------------------------------------------------------------

interface Point {
  block: Block;
  index: number;
}

export interface ApplyResult {
  doc: DocState;
  results: OpResult[];
  notices: Json[];
  changed: boolean;
  /** What each `decide` in the write changed, for an undo to take back; never part of the doc or the answer. */
  decisions: Decision[];
  /** The page's write took these suggestions out whole (not by deciding them): their records, for its undo. */
  erased: Record<string, SuggestionInfo>;
}


/** The types of the stored files the tab's pictures and videos name, by their `blob/<id>`. */
function mediaTypesIn(blocks: Block[]): Map<string, string> {
  const types = new Map<string, string>();
  for (const { block } of walk(blocks))
    for (const item of block.inline ?? [])
      if (isAtom(item) && item.atom === 'media' && typeof item.attrs?.blob === 'string' && typeof item.attrs.mime === 'string') types.set(item.attrs.blob, item.attrs.mime);
  return types;
}
/** Applies ops to a copy of the doc. Throws a Refusal (with opIndex) and leaves the doc as it was. */
export function applyOps(source: DocState, ops: unknown[], session: Session, options: ApplyOptions = {}): ApplyResult {
  const doc = clone(source);
  const startNext = session.next;
  const used = new Set<string>();
  for (const { block } of walk(doc.blocks)) for (const id of subtreeIds(block)) used.add(id);
  const results: OpResult[] = [];
  const notices: Json[] = [];
  // Containers dropped because a write left them empty; a later op in the same write may still delete them.
  const pruned = new Set<string>();
  const decisions: Decision[] = [];
  // Suggestions the page started or added to in this write (`suggest` on an op).
  const proposed = new Set<string>();
  // A `blob/<id>` in markdown is a video when the tab already shows that file as one, or the host reads it as one.
  // Share a FootnoteBatch across ops of this call so `[^1]` in one op pairs with `[^1]: ...` in a later op.
  const host = options.mediaType;
  const footnoteBatch = new FootnoteBatch(footnoteKeysIn(doc.blocks));
  options = { ...options, markdown: { footnoteBatch, mediaType: ref => mediaTypesIn(doc.blocks).get(ref) ?? host?.(ref), ...options.markdown } };
  try {
    ops.forEach((raw, index) => {
      if (!isRecord(raw)) throw new Refusal('bad_op', `op ${index} is not an object`);
      try {
        results.push(new Writer(doc, normalizeOp(raw), session, used, options, notices, pruned, decisions, proposed).run());
      } catch (error) {
        const refusal = error instanceof MarkdownError ? new Refusal(error.code, error.message) : error instanceof StyleError ? styleRefusal(error) : error;
        if (refusal instanceof Refusal && refusal.opIndex === undefined) refusal.opIndex = index;
        throw refusal;
      }
    });
    if (doc.blocks.length === 0) throw new Refusal('last_block', 'a tab keeps at least one block; replace the last block instead of deleting it');
    if (options.guards && results.some(result => result.changed)) {
      const badKey = 'a footnote takes "footnote": a whole number from 1 to 4294967295 that no other footnote in the tab has';
      for (const { block } of walk(doc.blocks))
        for (const item of block.inline ?? [])
          if (isAtom(item) && item.atom === 'footnote' && footnoteAtomKey(item) === null) throw new Refusal('bad_attr', badKey);
      const before = footnoteNumberCounts(source.blocks);
      for (const [key, count] of footnoteNumberCounts(doc.blocks)) if (count > 1 && count > (before.get(key) ?? 0)) throw new Refusal('bad_attr', badKey);
      settleFootnotes(doc.blocks, () => {
        let id: string;
        do id = `${session.sess}.${session.next++}`;
        while (used.has(id));
        used.add(id);
        return id;
      });
    }
    const leftOut = new Set(results.flatMap(result => result.leftOut ?? []));
    if (leftOut.size) for (const { block } of walk(doc.blocks)) if (block.inline) block.inline = block.inline.filter(item => !leftOut.has(item.id));
    if (proposed.size || options.suggest) settleProposedNotes(source.blocks, doc.blocks);
    syncSuggestions(doc, options.suggest, proposed, options.author);
    // An agent's call is judged by what it leaves, not its steps. The page's own writes come from a document its schema
    // already holds to. A misfit that was there before this call doesn't stop the call (one may be mending it).
    if (options.guards && results.some(result => result.changed)) {
      const keyOf = (problem: ShapeProblem) => `${problem.id} ${problem.need} ${problem.got}`;
      const known = new Set(shapeProblems(source.blocks).map(keyOf));
      const problem = shapeProblems(doc.blocks).find(found => !known.has(keyOf(found)));
      if (problem) throw new Refusal('shape_mismatch', problem.message, { id: problem.id, need: problem.need, got: problem.got });
    }
  } catch (error) {
    session.next = startNext;
    throw error;
  }
  const changed = results.some(result => result.changed);
  if (changed) doc.rev = source.rev + 1;
  if (!options.suggest) markWrittenIn(source.blocks, doc.blocks);
  const erased: Record<string, SuggestionInfo> = {};
  if (!options.guards && !options.suggest) {
    const decided = new Set(results.flatMap(result => (result.decided ? [result.decided.suggestId] : [])));
    for (const [id, info] of Object.entries(source.suggestions ?? {})) if (!doc.suggestions?.[id] && !decided.has(id)) erased[id] = info;
  }
  return { doc, results, notices, changed, decisions, erased };
}

/**
 * The tab's suggestion records after a write: one for each suggestion with parts left, none for any without. One the
 * page started in this write is the author's.
 */
function syncSuggestions(doc: DocState, suggest: ApplyOptions['suggest'], proposed: ReadonlySet<string>, author: string | undefined): void {
  const open = proposalIds(doc.blocks);
  const records: Record<string, SuggestionInfo> = {};
  for (const id of open) {
    const known = doc.suggestions?.[id] ?? (suggest?.id === id ? suggest.info : undefined);
    records[id] = known ?? { by: proposed.has(id) ? (author ?? '') : '', at: new Date().toISOString() };
  }
  if (open.length) doc.suggestions = records;
  else delete doc.suggestions;
}

interface ProposalPart {
  id: string;
  block: boolean;
  sig: string;
}

/** Each open suggestion's parts in document order, with what a plain edit must leave as it is. */
function proposalSnapshot(blocks: Block[]): Map<string, ProposalPart[]> {
  const parts = new Map<string, ProposalPart[]>();
  const add = (suggestId: string, part: ProposalPart) => {
    const list = parts.get(suggestId);
    if (list) list.push(part);
    else parts.set(suggestId, [part]);
  };
  for (const { block, parent } of walk(blocks)) {
    if (block.suggest) add(block.suggest.id, { id: block.id, block: true, sig: JSON.stringify([block.id, parent?.id, block.type, block.attrs, block.suggest]) });
    for (const item of block.inline ?? []) if (item.suggest) add(item.suggest.id, { id: item.id, block: false, sig: JSON.stringify([block.id, item]) });
  }
  return parts;
}

/** A block node's attrs that name a suggestion, as the page writes a block it adds inside one. */
function suggestAttrs(value: Json): boolean {
  return isRecord(value.attrs) && ('suggestId' in value.attrs || 'suggestOp' in value.attrs);
}

/**
 * Whether any mark spec, inline node or block in an op is a suggestion's (`{type: 'suggest'}`, the row spelling's
 * `style`, or a block's `suggestId` / `suggestOp` attrs).
 */
function holdsSuggestMark(value: unknown, depth = 0): boolean {
  if (depth > 12) return false;
  if (Array.isArray(value)) return value.some(item => holdsSuggestMark(item, depth + 1));
  if (!isRecord(value)) return false;
  if (value.type === 'suggest' || value.style === 'suggest' || suggestAttrs(value)) return true;
  return ['marks', 'content', 'source', 'with', 'from', 'add', 'remove'].some(key => holdsSuggestMark(value[key], depth + 1));
}

class Writer {
  private doc: DocState;
  private op: Json;
  private ids: OpIds;
  private used: Set<string>;
  private options: ApplyOptions;
  private notices: Json[];
  private retired: string[] = [];
  private decided: OpResult['decided'];
  private undecided: OpResult['undecided'];
  private revived: OpResult['revived'];
  private notRevived: OpResult['notRevived'];
  /** The suggestion this op's words come back under (`bringsBack`), and whether they are its struck words. */
  private bringsBack: string | null = null;
  private struck = false;
  private pruned: Set<string>;
  private decisions: Decision[];
  private proposed: Set<string>;
  /** The suggestion this op proposes its change under: the agent's (on the payload) or the page's (on the op). */
  private proposal: string | null = null;
  constructor(
    doc: DocState,
    op: Json,
    session: Session,
    used: Set<string>,
    options: ApplyOptions,
    notices: Json[],
    pruned: Set<string>,
    decisions: Decision[],
    proposed: Set<string>,
  ) {
    this.pruned = pruned;
    this.decisions = decisions;
    this.proposed = proposed;
    this.doc = doc;
    this.op = op;
    this.ids = new OpIds(op, session, used);
    this.used = used;
    this.options = options;
    this.notices = notices;
  }

  run(): OpResult {
    // Only the agent which proposed an addition can revise it without a new suggestion.
    const watch = this.options.guards && !this.options.suggest && this.op.op !== 'decide' && this.op.op !== 'undecide' ? proposalSnapshot(this.doc.blocks) : null;
    const revision = watch?.size ? this.revising() : null;
    const changed = this.dispatch();
    if (revision && changed) this.tagMinted(revision);
    if (watch?.size) this.leftAlone(watch, revision);
    const result: OpResult = { changed };
    if (this.ids.minted.length) result.minted = this.ids.minted;
    if (this.retired.length) result.retired = this.retired;
    if (this.decided) result.decided = this.decided;
    if (this.undecided) result.undecided = this.undecided;
    if (this.revived) result.revived = this.revived;
    if (this.notRevived) result.notRevived = this.notRevived;
    if (this.notRevived && !this.struck && this.ids.minted.length) result.leftOut = this.ids.minted;
    return result;
  }

  private dispatch(): boolean {
    this.bringsBack = this.broughtBack();
    // Words typed inside words a suggestion adds take its mark on the page (the mark is inclusive): they join it.
    const joined = this.joinedSuggestion();
    // In Suggesting mode the page names its suggestion on the op (`suggest: "<id>"`), never as a mark in what it writes.
    const own = this.pageSuggestion();
    if (holdsSuggestMark(this.op))
      throw new Refusal(
        'suggest_not_here',
        this.options.guards ? 'a suggestion is "suggest": true on the update payload, not a mark' : 'a suggestion is "suggest": "<id>" on the op, not a mark; nothing was changed',
      );
    if (this.op.op === 'decide') return this.decide();
    if (this.op.op === 'undecide') return this.undecide();
    if (this.options.suggest) {
      this.proposal = this.options.suggest.id;
      return this.propose();
    }
    if (own) {
      this.proposal = own;
      this.proposed.add(own);
      return this.proposeOwn();
    }
    if (joined) {
      const changed = this.plain();
      if (this.notRevived) return changed;
      if (this.struck) this.strikeMinted(joined);
      else this.tagMinted(joined);
      return changed;
    }
    return this.plain();
  }

  /**
   * The page's own suggestion (Suggesting mode): `suggest: "<id>"` on an insert, delete or replace proposes the change
   * under that id, as the person's, instead of making it. A new id starts a suggestion; an open one is added to only
   * when it is the writer's own (not someone else's, nor an agent's). Takes the field off the op and answers the id.
   */
  private pageSuggestion(): string | null {
    const id = this.op.suggest;
    if (id === undefined) return null;
    if (this.options.guards) throw new Refusal('suggest_not_here', 'a suggestion is "suggest": true on the update payload, not on an op');
    if (this.options.suggest || this.op.op === 'decide' || this.op.op === 'undecide') throw new Refusal('bad_op', 'this op takes no suggest');
    if (!isId(id) || !SUGGEST_ID.test(id)) throw new Refusal('bad_op', 'suggest on an op names the suggestion it is part of');
    const author = this.options.author;
    const info = this.doc.suggestions?.[id];
    if (author !== undefined && info && proposalIds(this.doc.blocks).includes(id) && (info.via === 'agent' || (info.by !== '' && info.by !== author)))
      throw new Refusal('not_yours', `${id} is someone else's suggestion; a suggestion of your own takes a new id`, { suggestId: id });
    const { suggest: _suggest, ...rest } = this.op;
    this.op = rest;
    return id;
  }

  /** `bringsBack` on a page's insert: the suggestion its words come back under. Not an agent's to say. */
  private broughtBack(): string | null {
    const id = this.op.bringsBack;
    if (id === undefined) return null;
    if (this.options.guards || this.op.op !== 'insert' || !isId(id)) throw new Refusal('bad_op', 'bringsBack is not an op field');
    const { bringsBack: _id, ...rest } = this.op;
    this.op = rest;
    return id;
  }

  /** A suggestion the person's own edit took out whole is open again, with the record it had. */
  private revive(id: string, record: SuggestionInfo): void {
    const records = (this.doc.suggestions ??= {});
    records[id] = structuredClone(record);
    this.revived = id;
  }

  /** The words this op wrote are struck by suggestion `id` (its words an undo brings back). */
  private strikeMinted(id: string): void {
    const strike: Proposal = { id, op: 'del' };
    const written = this.ids.minted;
    [...walk(this.doc.blocks)]
      .flatMap(({ block }) => block.inline ?? [])
      .filter(item => written.includes(item.id))
      .forEach(item => {
        item.suggest = strike;
      });
  }

  /**
   * A page write that adds words or blocks inside an open suggestion's addition: words carry that suggestion's mark,
   * `{type: 'suggest', suggestId, op: 'ins'}`, and a block (Enter at the end of a suggested paragraph inserts the next
   * one) its `suggestId` and `suggestOp: 'ins'` attrs. Takes those off the op and answers the suggestion's id; null for
   * anything else.
   */
  private joinedSuggestion(): string | null {
    if (this.options.guards || (this.op.op !== 'insert' && this.op.op !== 'replace')) return null;
    const specs: Json[] = [];
    const collect = (value: unknown, depth: number): void => {
      if (depth > 12) return;
      if (Array.isArray(value)) value.forEach(item => collect(item, depth + 1));
      else if (isRecord(value)) {
        if (value.type === 'suggest') specs.push(isRecord(value.attrs) ? { ...value, ...value.attrs } : value);
        else if (suggestAttrs(value)) specs.push({ suggestId: (value.attrs as Json).suggestId, op: (value.attrs as Json).suggestOp });
        for (const key of ['marks', 'content', 'source', 'with', 'from']) collect(value[key], depth + 1);
      }
    };
    collect(this.op.source ?? this.op.with, 0);
    if (!specs.length) return null;
    const id = specs[0]!.suggestId;
    const op = specs[0]!.op;
    if (!isId(id) || (op !== 'ins' && op !== 'del') || specs.some(spec => spec.suggestId !== id || spec.op !== op)) return null;
    const open = proposalIds(this.doc.blocks).includes(id);
    if (this.bringsBack !== id) {
      if (op !== 'ins' || !open) return null;
    } else {
      // Words of a suggestion the person's own edit took out whole, written back by its undo: that suggestion again.
      // Without its record (the server restarted) the words it struck go in plain and those it added stay out.
      const record = this.options.erased?.(id);
      this.struck = op === 'del';
      if (record && (!open || this.doc.suggestions?.[id]?.at === record.at)) this.revive(id, record);
      else if (!open || this.struck) this.notRevived = id;
    }
    const strip = (value: unknown): unknown => {
      if (Array.isArray(value)) return value.map(strip);
      if (!isRecord(value)) return value;
      const out: Json = {};
      for (const [key, item] of Object.entries(value)) {
        if (key === 'marks' && Array.isArray(item)) out[key] = item.filter(mark => !(isRecord(mark) && mark.type === 'suggest')).map(strip);
        else if (key === 'attrs' && isRecord(item) && value.type !== 'suggest') {
          const { suggestId: _id, suggestOp: _op, ...rest } = item;
          if (Object.keys(rest).length) out[key] = strip(rest);
        } else out[key] = strip(item);
      }
      return out;
    };
    this.op = strip(this.op) as Json;
    return id;
  }

  private plain(): boolean {
    switch (this.op.op) {
      case 'insert':
        return this.insert();
      case 'delete':
        return this.remove();
      case 'replace':
        return this.replace();
      case 'split':
        return this.split();
      case 'join':
        return this.join();
      case 'format':
        return this.format();
      case 'set':
        return this.set();
      case 'wrap':
        return this.wrap();
      case 'unwrap':
        return this.unwrap();
      case 'move':
        return this.move();
      default:
        throw new Refusal('unknown_op', `unknown op ${JSON.stringify(this.op.op)}`);
    }
  }

  // -- targets --

  private target(): Json {
    const target = this.op.target;
    if (!isRecord(target)) throw new Refusal('bad_target', 'the op has no target');
    return target;
  }

  private char(id: unknown): CharPlace {
    if (!isId(id)) throw new Refusal('bad_target', 'a chars range names two char ids');
    const place = findChar(this.doc, id);
    if (!place) throw new Refusal('char_gone', `char ${id} is not in the tab`, { id });
    return place;
  }

  private block(id: unknown): BlockPlace {
    if (!isId(id)) throw new Refusal('bad_target', 'a blocks target names block ids');
    const place = findBlock(this.doc, id);
    if (!place) throw new Refusal('block_gone', `block ${id} is not in the tab`, { id });
    return place;
  }

  /** A chars range (two ends, inclusive), from `range`, `runs`, `find` or a one-char `at`. */
  private charRange(target: Json): [CharPlace, CharPlace] {
    if (target.kind === 'find') return this.find(target);
    if (Array.isArray(target.runs) && target.runs.length) {
      const flat = (target.runs as unknown[]).flat(2).filter(isId);
      if (flat.length) return this.ordered(this.char(flat[0]), this.char(flat[flat.length - 1]));
    }
    const range = Array.isArray(target.range) ? target.range : null;
    if (!range) throw new Refusal('bad_target', 'a chars target needs range: [fromId, toId]');
    return this.ordered(this.char(range[0]), this.char(range[1] ?? range[0]));
  }

  private ordered(a: CharPlace, b: CharPlace): [CharPlace, CharPlace] {
    if (a.block === b.block) return a.index <= b.index ? [a, b] : [b, a];
    const order = this.textBlocks();
    return order.indexOf(a.block) <= order.indexOf(b.block) ? [a, b] : [b, a];
  }

  private textBlocks(): Block[] {
    return [...walk(this.doc.blocks)].map(place => place.block).filter(isText);
  }

  /** `{kind:'find', text, block?, nth?}`: the nth (1-based) match of the text, in one block or the whole tab. */
  private find(target: Json): [CharPlace, CharPlace] {
    const text = String(target.text ?? '');
    if (!text) throw new Refusal('bad_target', 'find needs text');
    const scope = target.block ?? target.in;
    const blocks = scope ? [this.block(isRecord(scope) ? (scope.ids as string[] | undefined)?.[0] ?? scope.id : scope).block].flatMap(b => [...walk([b])].map(p => p.block).filter(isText)) : this.textBlocks();
    const matches: Array<[Block, number]> = [];
    for (const block of blocks) {
      const chars = block.inline!.map(item => (isAtom(item) ? '￼' : item.ch));
      const joined = chars.join('');
      let from = 0;
      for (;;) {
        const at = joined.indexOf(text, from);
        if (at < 0) break;
        // indexOf counts UTF-16 units; convert to item indexes.
        const index = Array.from(joined.slice(0, at)).length;
        matches.push([block, index]);
        from = at + Math.max(text.length, 1);
      }
    }
    if (!matches.length) throw new Refusal('find_none', `no text matches ${JSON.stringify(text)}`, { text });
    const nth = target.nth === undefined ? 1 : Number(target.nth);
    if (target.nth === undefined && matches.length > 1)
      throw new Refusal('find_many', `${matches.length} places match ${JSON.stringify(text)}; add nth (1-based) or narrow with block`, { text, count: matches.length });
    const match = matches[nth - 1];
    if (!match) throw new Refusal('find_none', `match ${nth} of ${JSON.stringify(text)} does not exist (${matches.length} found)`, { text, count: matches.length });
    const [block, index] = match;
    const length = Array.from(text).length;
    return [
      { block, index, item: block.inline![index]! },
      { block, index: index + length - 1, item: block.inline![index + length - 1]! },
    ];
  }

  /** `{kind:'cell', table, row, col}` (0-based row and column) to the cell block. */
  private cell(target: Json): BlockPlace {
    const table = this.block(target.table ?? target.id).block;
    if (table.type !== 'table') throw new Refusal('cell_none', `${table.id} is not a table`);
    const row = table.children?.[Number(target.row)];
    const cell = row?.children?.[Number(target.col)];
    if (!cell) throw new Refusal('cell_none', `table ${table.id} has no cell at row ${target.row}, col ${target.col}`);
    return this.block(cell.id);
  }

  private targetBlocks(target: Json): BlockPlace[] {
    if (target.kind === 'cell') return [this.cell(target)];
    const ids = blockList(target) ?? (isId(target.id) ? [target.id] : null);
    if (!ids) throw new Refusal('bad_target', 'a blocks target needs ids');
    return ids.map(id => this.block(id));
  }

  // -- guards (agent writes) --

  private guard(places: BlockPlace[]): void {
    if (!this.options.guards || this.op.force === true) return;
    const ifHash = this.op.ifHash;
    const ifRev = this.op.ifRev ?? this.options.ifRev;
    if (ifHash === undefined || ifRev === undefined)
      throw new Refusal('missing_guard', 'replacing or deleting whole blocks needs ifHash (from an outline read) and ifRev, or force: true', {
        hashes: Object.fromEntries(places.map(place => [place.block.id, blockHash(place.block)])),
        rev: this.doc.rev,
      });
    const expected = isRecord(ifHash) ? ifHash : Object.fromEntries(places.map(place => [place.block.id, ifHash]));
    const stale = places.filter(place => expected[place.block.id] !== undefined && expected[place.block.id] !== blockHash(place.block));
    if (Number(ifRev) !== this.doc.rev && stale.length)
      throw new Refusal('guard_mismatch', `the block changed since rev ${ifRev}; read it again`, {
        rev: this.doc.rev,
        hashes: Object.fromEntries(stale.map(place => [place.block.id, blockHash(place.block)])),
      });
    if (Number(ifRev) === this.doc.rev && stale.length)
      throw new Refusal('guard_mismatch', 'ifHash does not match the block', { hashes: Object.fromEntries(stale.map(place => [place.block.id, blockHash(place.block)])) });
  }

  // -- content --

  private source(): Json {
    const source = this.op.source ?? this.op.with;
    if (!isRecord(source)) throw new Refusal('bad_source', 'the op needs source: {from: {kind: "inline", content}, as}');
    return source;
  }

  private sourceContent(source: Json): unknown {
    const from = source.from;
    if (isRecord(from)) return from.content ?? from.text ?? from.markdown;
    return source.content ?? source.text ?? source.markdown;
  }

  private sourceAs(source: Json): string {
    if (typeof source.as === 'string') return source.as;
    const from = isRecord(source.from) ? source.from : source;
    return typeof from.markdown === 'string' ? 'markdown' : typeof from.content === 'string' || typeof from.text === 'string' ? 'text' : 'blocks';
  }

  /** How this write reads markdown: its footnotes get keys of their own beside the tab's. */
  private markdownContext(): MarkdownContext {
    return { ...this.options.markdown, footnoteKeys: footnoteKeysIn(this.doc.blocks) };
  }

  /** The source as inline items, or null when it is block content. */
  private sourceInline(source: Json): Inline[] | null {
    const as = this.sourceAs(source);
    const content = this.sourceContent(source);
    if (as === 'text') return textToInline(String(content ?? ''), this.ids);
    if (as === 'inline') return inlineFromJson(content, this.ids);
    if (as === 'markdown') {
      return parseMarkdownInline(String(content ?? ''), this.ids, this.chips(source), this.markdownContext());
    }
    return null;
  }

  private sourceBlocks(source: Json): Block[] {
    const blocks = this.readSource(source);
    if (this.options.guards) refusePageOnlyColors(blocks);
    return blocks;
  }

  private readSource(source: Json): Block[] {
    const content = this.sourceContent(source);
    // The paragraph's id first, then its text's.
    const paragraph = (fill: () => NonNullable<Block['inline']>): Block => Object.assign(newBlock('paragraph', this.ids.take()), { inline: fill() });
    switch (this.sourceAs(source)) {
      case 'markdown':
        return parseMarkdown(String(content ?? ''), this.ids, this.chips(source), this.markdownContext());
      case 'text':
        // A paragraph a line.
        return String(content ?? '').split('\n').map(line => paragraph(() => textToInline(line, this.ids)));
      case 'inline':
        return [paragraph(() => inlineFromJson(content, this.ids))];
      default:
        // Block JSON; the page's own writes may hold values only the page sets (a table across the page).
        return blocksFromJson(content, this.ids, undefined, !this.options.guards);
    }
  }

  private chips(source: Json): Chips {
    const own = isRecord(source.blocks) ? (source.blocks as Chips) : isRecord(source.from) && isRecord(source.from.blocks) ? (source.from.blocks as Chips) : {};
    return { ...(this.options.chips ?? {}), ...own };
  }

  // -- tree edits --

  private removeBlock(place: BlockPlace): void {
    place.siblings.splice(place.siblings.indexOf(place.block), 1);
    this.retired.push(...subtreeIds(place.block));
    this.prune(place.parent);
  }

  /** After a removal: drop containers left empty (a cell gets an empty paragraph instead). */
  private prune(parent: Block | null): void {
    let current = parent;
    while (current && current.children && current.children.length === 0) {
      if (current.type === 'cell') {
        current.children.push(newBlock('paragraph', this.ids.take()));
        return;
      }
      const place = findBlock(this.doc, current.id);
      if (!place) return;
      place.siblings.splice(place.index, 1);
      this.retired.push(current.id);
      this.pruned.add(current.id);
      current = place.parent;
    }
  }

  private insertInline(point: Point, items: Inline[]): void {
    if (!point.block.inline) throw new Refusal('bad_target', `${point.block.type} ${point.block.id} holds no text`);
    point.block.inline.splice(point.index, 0, ...items);
  }

  // -- ops --

  private insert(): boolean {
    const target = this.target();
    const side = String(this.op.side ?? (target.kind === 'root' ? 'end' : 'after'));
    const source = this.source();
    if (target.kind === 'chars' || target.kind === 'find') {
      const [from, to] = this.charRange(target);
      const point: Point = side === 'before' ? { block: from.block, index: from.index } : { block: to.block, index: to.index + 1 };
      const items = this.sourceInline(source);
      if (items) {
        this.insertInline(point, items);
        return items.length > 0;
      }
      // Blocks at a char: split the block there and put them between the halves.
      const blocks = this.sourceBlocks(source);
      this.insertBlocksAtPoint(point, blocks);
      return blocks.length > 0;
    }
    if (target.kind === 'root') {
      const blocks = this.sourceBlocks(source);
      if (side === 'start') this.doc.blocks.unshift(...blocks);
      else this.doc.blocks.push(...blocks);
      return blocks.length > 0;
    }
    const places = this.targetBlocks(target);
    const anchor = side === 'before' || side === 'start' ? places[0]! : places[places.length - 1]!;
    const as = this.sourceAs(source);
    if ((side === 'start' || side === 'end') && isText(anchor.block) && as !== 'blocks') {
      const items = this.sourceInline(source);
      if (items) {
        this.insertInline({ block: anchor.block, index: side === 'start' ? 0 : anchor.block.inline!.length }, items);
        return items.length > 0;
      }
    }
    const blocks = this.sourceBlocks(source);
    if (side === 'start' || side === 'end') {
      if (!isContainer(anchor.block)) {
        // start/end of a text or leaf block: before or after it.
        anchor.siblings.splice(anchor.index + (side === 'end' ? 1 : 0), 0, ...blocks);
      } else {
        const children = anchor.block.children!;
        const fitted = this.fitChildren(anchor.block, blocks);
        if (side === 'start') children.unshift(...fitted);
        else children.push(...fitted);
      }
    } else {
      const fitted = anchor.parent ? this.fitChildren(anchor.parent, blocks) : blocks;
      anchor.siblings.splice(anchor.index + (side === 'before' ? 0 : 1), 0, ...fitted);
    }
    return blocks.length > 0;
  }

  /** Blocks going into a list become list items; into a table row, cells; elsewhere as they are. */
  private fitChildren(parent: Block, blocks: Block[]): Block[] {
    if (parent.type === 'list') {
      let wrapped = false;
      const fitted = blocks.flatMap(block => {
        if (block.type === 'listItem') return [block];
        if (block.type === 'list') return block.children ?? [];
        const item = newBlock('listItem', this.ids.take(), parent.attrs?.kind === 'check' ? { checked: false } : undefined);
        item.children = [block];
        wrapped = true;
        return [item];
      });
      if (wrapped) this.inDocumentOrder(fitted);
      return fitted;
    }
    return blocks;
  }

  /**
   * Deals the ids this op minted in `blocks` again in document order. The page numbers what it adds that way, a list
   * item before the paragraph in it (Enter at the end of a suggested item inserts `[{type: 'paragraph'}]` after it with
   * two ids, then types into the second); a list item wrapped here took its id after its paragraph's.
   */
  private inDocumentOrder(blocks: Block[]): void {
    const order = new Map(this.ids.minted.map((id, index) => [id, index]));
    const nodes: { id: string }[] = [];
    const visit = (block: Block): void => {
      if (order.has(block.id)) nodes.push(block);
      for (const item of block.inline ?? []) if (order.has(item.id)) nodes.push(item);
      block.children?.forEach(visit);
    };
    blocks.forEach(visit);
    const ids = nodes.map(node => node.id).sort((a, b) => order.get(a)! - order.get(b)!);
    nodes.forEach((node, index) => (node.id = ids[index]!));
  }

  private insertBlocksAtPoint(point: Point, blocks: Block[]): void {
    const place = findBlock(this.doc, point.block.id)!;
    const inline = point.block.inline!;
    if (point.index === 0) {
      place.siblings.splice(place.index, 0, ...blocks);
      return;
    }
    if (point.index >= inline.length) {
      place.siblings.splice(place.index + 1, 0, ...blocks);
      return;
    }
    const tail = newBlock(point.block.type, this.ids.take(), point.block.attrs);
    tail.inline = inline.splice(point.index);
    place.siblings.splice(place.index + 1, 0, ...blocks, tail);
  }

  private remove(): boolean {
    const target = this.target();
    if (target.kind === 'chars' || target.kind === 'find') {
      const [from, to] = this.charRange(target);
      this.deleteChars(from, to);
      return true;
    }
    // The page deletes a container its own move just emptied; here that container is already gone.
    const ids = blockList(target);
    if (ids && ids.every(id => this.pruned.has(id) && !findBlock(this.doc, id))) return false;
    const places = this.targetBlocks(ids ? { kind: 'blocks', ids: ids.filter(id => !(this.pruned.has(id) && !findBlock(this.doc, id))) } : target);
    this.guard(places);
    for (const place of places) {
      const current = findBlock(this.doc, place.block.id);
      if (current) this.removeBlock(current);
    }
    return places.length > 0;
  }

  /** Deletes the chars from one end to the other, inclusive; across blocks, the last block's rest joins the first. */
  private deleteChars(from: CharPlace, to: CharPlace): void {
    if (from.block === to.block) {
      this.retired.push(...from.block.inline!.splice(from.index, to.index - from.index + 1).map(item => item.id));
      return;
    }
    const order = this.textBlocks();
    const first = order.indexOf(from.block);
    const last = order.indexOf(to.block);
    this.retired.push(...from.block.inline!.splice(from.index).map(item => item.id));
    for (const block of order.slice(first + 1, last)) {
      const place = findBlock(this.doc, block.id);
      if (place) this.removeBlock(place);
    }
    this.retired.push(...to.block.inline!.splice(0, to.index + 1).map(item => item.id));
    this.joinBlocks(from.block, to.block);
  }

  /** Moves b's inline items to the end of a and removes b; b's later siblings in its list item follow a. */
  private joinBlocks(a: Block, b: Block): void {
    const bPlace = findBlock(this.doc, b.id);
    if (!bPlace) return;
    if (a.inline && b.inline) a.inline.push(...b.inline.splice(0));
    const aParent = findBlock(this.doc, a.id)?.parent ?? null;
    if (bPlace.parent && bPlace.parent !== aParent && bPlace.parent.type === 'listItem' && aParent?.type === 'listItem') {
      const rest = bPlace.siblings.splice(bPlace.index + 1);
      aParent.children!.push(...rest);
    }
    const again = findBlock(this.doc, b.id)!;
    again.siblings.splice(again.index, 1);
    this.retired.push(b.id);
    this.prune(again.parent);
  }

  private replace(): boolean {
    const target = this.target();
    const source = this.source();
    if (target.kind === 'chars' || target.kind === 'find') {
      const [from, to] = this.charRange(target);
      const block = from.block;
      const index = from.index;
      const items = this.sourceInline(source);
      if (!items) throw new Refusal('bad_source', 'replacing chars takes text, inline content or one-paragraph markdown');
      this.deleteChars(from, to);
      this.insertInline({ block, index }, items);
      return true;
    }
    const places = this.targetBlocks(target);
    // Filling a pending block (the plan planted for a section) needs no guard; anything else does.
    const pending = places.every(place => place.block.type === 'pending');
    if (!pending) this.guard(places);
    else for (const place of places) this.notices.push({ code: 'pending_ended', id: place.block.id, intent: place.block.attrs?.intent ?? '' });
    const only = places.length === 1 ? places[0]!.block : null;
    if (only && isText(only) && this.sourceAs(source) === 'text') {
      // Re-wording one text block: same block, same kind and level, new words.
      const items = this.sourceInline(source)!;
      this.retired.push(...only.inline!.map(item => item.id));
      only.inline = items;
      return true;
    }
    const blocks = this.sourceBlocks(source);
    if (!blocks.length) throw new Refusal('empty_source', 'replace with nothing is refused; delete the block instead');
    const first = places[0]!;
    const fitted = first.parent ? this.fitChildren(first.parent, blocks) : blocks;
    if (this.sourceAs(source) === 'markdown') keepToggles(places.map(place => place.block), fitted);
    first.siblings.splice(first.index, 0, ...fitted);
    for (const place of places) {
      const current = findBlock(this.doc, place.block.id);
      if (current) {
        current.siblings.splice(current.index, 1);
        this.retired.push(...subtreeIds(current.block));
        this.prune(current.parent);
      }
    }
    return true;
  }

  private split(): boolean {
    const target = this.target();
    const [at] = this.charRange(target);
    const block = at.block;
    const cut = this.op.side === 'before' ? at.index : at.index + 1;
    const ids = explicitIds(this.op);
    const place = findBlock(this.doc, block.id)!;
    const atEnd = cut >= block.inline!.length;
    const parentItem = place.parent?.type === 'listItem' ? place.parent : null;
    const makeItem = ids.length >= 2 && parentItem;
    let item: Block | null = null;
    if (makeItem) item = newBlock('listItem', this.ids.take(), this.splitItemAttrs(parentItem));
    const { type, attrs: tailAttrs } = this.tailOf(block, atEnd);
    let attrs: Record<string, unknown> | undefined = tailAttrs;
    // A suggestion on a block is not an attribute: the page names it in the tail's attrs when the block it splits is one a
    // suggestion adds. The new half is that suggestion's too.
    const proposal = this.tailProposal(block, attrs);
    if ('suggestId' in attrs || 'suggestOp' in attrs) {
      const { suggestId: _id, suggestOp: _op, ...rest } = attrs;
      attrs = rest;
    }
    const tail = newBlock(type, this.ids.take(), attrs);
    if (proposal) tail.suggest = proposal;
    tail.inline = block.inline!.splice(cut);
    if (item && parentItem) {
      const itemPlace = findBlock(this.doc, parentItem.id)!;
      item.children = [tail, ...place.siblings.splice(place.index + 1)];
      itemPlace.siblings.splice(itemPlace.index + 1, 0, item);
    } else {
      place.siblings.splice(place.index + 1, 0, tail);
    }
    return true;
  }

  /**
   * The new half of a split block: the type and attributes `tail` names (`{type, attrs}`, or attributes on their own),
   * over what it carries on from the block. Cut inside a block, it keeps all the block's attributes; at the end of a
   * paragraph or heading, the next paragraph keeps its indentation, line spacing and alignment (and a paragraph's
   * spacing too, not a heading's).
   */
  private tailOf(block: Block, atEnd: boolean): { type: BlockType; attrs: Record<string, unknown> } {
    const spec: Json = isRecord(this.op.tail) ? this.op.tail : {};
    const named = spec.type;
    const asked: Json = isRecord(spec.attrs) ? spec.attrs : Object.fromEntries(Object.entries(spec).filter(([key]) => key !== 'type' && key !== 'attrs'));
    const type: BlockType = named === 'heading' || named === 'paragraph' ? 'paragraph' : named === 'codeBlock' ? 'codeBlock' : block.type;
    const attrs: Record<string, unknown> = {};
    if (type === block.type && block.attrs) {
      if (!atEnd || type === 'codeBlock') Object.assign(attrs, block.attrs);
      else if (type === 'paragraph') {
        const carried = block.attrs.heading ? PARAGRAPH_STYLES.filter(key => key !== 'spaceBefore' && key !== 'spaceAfter') : PARAGRAPH_STYLES;
        for (const key of carried) if (block.attrs[key] !== undefined && block.attrs[key] !== null) attrs[key] = block.attrs[key];
      }
    }
    for (const [key, given] of Object.entries(asked)) {
      const value = type === 'paragraph' && isParagraphStyle(key) ? blockStyleValue('paragraph', key, given) : given;
      if (value === null || value === undefined) delete attrs[key];
      else attrs[key] = value;
    }
    if (named === 'heading') {
      attrs.heading = asked.level ?? asked.heading ?? 1;
      delete attrs.level;
    }
    return { type, attrs };
  }

  /** The suggestion the new half of a split block belongs to: the block's own added one, or an open one the tail names. */
  private tailProposal(block: Block, attrs: Record<string, unknown> | undefined): Proposal | undefined {
    if (block.suggest?.op === 'ins') return { ...block.suggest };
    const id = attrs?.suggestId;
    if (id === undefined || id === null) return undefined;
    if (!isId(id) || attrs?.suggestOp !== 'ins' || !proposalIds(this.doc.blocks).includes(id))
      throw new Refusal('suggest_not_here', this.options.guards ? 'a suggestion is "suggest": true on the update payload, not an attribute' : 'a suggestion is "suggest": "<id>" on the op, not an attribute; nothing was changed');
    return { id, op: 'ins' };
  }

  private splitItemAttrs(item: Block): Record<string, unknown> | undefined {
    if (item.attrs?.checked !== undefined) return { checked: false };
    if (item.attrs?.toggle === true) return { toggle: true };
    return undefined;
  }

  private join(): boolean {
    const places = this.targetBlocks(this.target());
    if (places.length !== 2) throw new Refusal('bad_target', 'join takes two blocks');
    const [a, b] = [places[0]!.block, places[1]!.block];
    if (!isText(a) || !isText(b)) {
      // Joining into a non-text block (a rule, an embed) removes that block.
      const leaf = !isText(a) ? a : b;
      const place = findBlock(this.doc, leaf.id)!;
      this.removeBlock(place);
      return true;
    }
    if (this.op.dir === 'backward' && a.inline!.length === 0 && b.inline!.length > 0 && a.attrs === undefined) {
      // An empty block before: it goes, the second keeps its id.
      const place = findBlock(this.doc, a.id)!;
      this.removeBlock(place);
      return true;
    }
    this.joinBlocks(a, b);
    return true;
  }

  private set(): boolean {
    const target = this.target();
    const attrs = isRecord(this.op.attrs) ? this.op.attrs : isRecord(this.op.set) ? this.op.set : null;
    if (!attrs) throw new Refusal('bad_op', 'set needs attrs');
    if (target.kind === 'chars') {
      const [at] = this.charRange(target);
      if (!isAtom(at.item)) throw new Refusal('bad_target', 'set on a char works on chips (a date, a mention, a dropdown, an image)');
      const next = { ...(at.item.attrs ?? {}) };
      for (const [key, value] of Object.entries(attrs)) {
        // The page names the chip it means (`{type: 'mention', label}`, the node's name on every chip it edits): a
        // check, not an attribute. A name we do not know is passed over.
        if (key === 'type') {
          const named = atomTypeOf(value);
          if (named && named !== at.item.atom) throw new Refusal('bad_target', `set names a ${named}; that char is a ${at.item.atom}`);
          continue;
        }
        const stored = key === 'value' && at.item.atom === 'date' ? 'ts' : key === 'user' && at.item.atom === 'mention' ? 'principal' : key;
        if (value === null || value === undefined) delete next[stored];
        else next[stored] = value;
      }
      at.item.attrs = next;
      return true;
    }
    let changed = false;
    for (const place of this.targetBlocks(target)) changed = this.setBlock(place.block, attrs) || changed;
    return changed;
  }

  /** Attribute changes, each applied to the block it belongs to: kind → the list, checked → the item, background → the cell. */
  private setBlock(block: Block, attrs: Json): boolean {
    let changed = false;
    const owner = (type: string): Block | null => {
      if (block.type === type) return block;
      const chain = ancestors(this.doc, block.id);
      for (let index = chain.length - 1; index >= 0; index--) if (chain[index]!.type === type) return chain[index]!;
      return null;
    };
    const put = (target: Block, key: string, value: unknown) => {
      const next = { ...(target.attrs ?? {}) };
      if (value === null || value === undefined || (key === 'heading' && !value)) delete next[key];
      else next[key] = value;
      if (JSON.stringify(next) !== JSON.stringify(target.attrs ?? {})) changed = true;
      if (Object.keys(next).length) target.attrs = next;
      else delete target.attrs;
    };
    for (const [key, value] of Object.entries(attrs)) {
      if (key === 'suggestId' || key === 'suggestOp')
        throw new Refusal('suggest_not_here', this.options.guards ? 'a suggestion is "suggest": true on the update payload, not an attribute' : 'a suggestion is "suggest": "<id>" on the op, not an attribute; nothing was changed');
      if (key === 'type') {
        changed = this.retype(block, String(value), attrs) || changed;
        continue;
      }
      if (key === 'kind') {
        const list = owner('list');
        if (!list) throw new Refusal('bad_target', `${block.id} is not in a list`);
        put(list, 'kind', value);
        for (const item of list.children ?? []) {
          if (value === 'check' && item.attrs?.checked === undefined) put(item, 'checked', false);
          if (value !== 'check' && item.attrs?.checked !== undefined) put(item, 'checked', null);
          if (value !== 'bullet' && item.attrs?.toggle !== undefined) put(item, 'toggle', null);
        }
        continue;
      }
      if (key === 'toggle') {
        const item = owner('listItem');
        if (!item) throw new Refusal('bad_target', `${block.id} is not a list item: a toggle is a bullet, so make a list first`);
        const list = owner('list');
        if (value && list?.attrs?.kind !== 'bullet')
          throw new Refusal('bad_target', `${item.id} is in a ${String(list?.attrs?.kind ?? '')} list: a toggle is a bullet; set "kind": "bullet" first`);
        put(item, 'toggle', value ? true : null);
        continue;
      }
      if (key === 'checked') {
        const item = owner('listItem');
        if (!item) throw new Refusal('bad_target', `${block.id} is not a list item`);
        put(item, 'checked', value === null ? null : !!value);
        continue;
      }
      // A paragraph's and a table's own styles come first; an alignment on anything else is its cell's.
      if (block.type === 'embed' && key === 'align') {
        put(block, key, value);
        continue;
      }
      if (block.type === 'paragraph' && isParagraphStyle(key)) {
        put(block, key, blockStyleValue('paragraph', key, value));
        continue;
      }
      if (block.type === 'table' && isTableStyle(key)) {
        put(block, key, blockStyleValue('table', key, value, !this.options.guards));
        continue;
      }
      if (isParagraphStyle(key) && key !== 'align') throw new Refusal('bad_target', `${key} belongs to a paragraph`);
      if (key === 'borders') throw new Refusal('bad_target', 'borders belongs to a table');
      if (key === 'background' || key === 'header' || key === 'align' || key === 'colwidth' || key === 'colspan' || key === 'rowspan') {
        const cell = owner('cell');
        if (cell) {
          put(cell, key, value);
          continue;
        }
      }
      put(block, key, value);
    }
    return changed;
  }

  private retype(block: Block, type: string, attrs: Json): boolean {
    if (type === block.type || (type === 'heading' && block.type === 'paragraph')) {
      if (type === 'heading') this.setBlock(block, { heading: attrs.level ?? 1 });
      return false;
    }
    if ((type === 'paragraph' || type === 'codeBlock') && isText(block)) {
      block.type = type;
      if (type === 'codeBlock') {
        block.attrs = attrs.language ? { language: attrs.language } : undefined;
        if (!block.attrs) delete block.attrs;
        // Plain text only (the schema): marks go, a line break becomes a new line. A chip stays, and the call is refused.
        block.inline = block.inline!.map(item => (isAtom(item) && item.atom === 'hardBreak' ? { id: item.id, ch: '\n' } : item));
        for (const item of block.inline) if (!isAtom(item)) delete item.marks;
      } else delete block.attrs;
      return true;
    }
    if (type === 'cell' || type === 'tableHeader' || type === 'tableCell') {
      return this.setBlock(block, { header: type === 'tableHeader' });
    }
    throw new Refusal('bad_op', `cannot turn a ${block.type} into ${type}`);
  }

  private wrap(): boolean {
    const places = this.targetBlocks(this.target());
    const first = places[0]!;
    let members = places.map(place => place.block);
    if (isId(this.op.thru)) {
      const last = this.block(this.op.thru);
      if (last.siblings !== first.siblings) throw new Refusal('bad_target', 'wrap takes sibling blocks');
      members = first.siblings.slice(first.index, last.index + 1);
    }
    if (members.some(block => !first.siblings.includes(block))) throw new Refusal('bad_target', 'wrap takes sibling blocks');
    const into = this.op.in as Json;
    const name = String(into.type ?? '');
    const attrs = isRecord(into.attrs) ? { ...into, ...into.attrs } : into;
    const indexes = members.map(block => first.siblings.indexOf(block)).sort((x, y) => x - y);
    const at = indexes[0]!;
    const isList = ['list', 'bulletList', 'orderedList', 'taskList', 'ul', 'ol'].includes(name);
    if (isList && members.every(block => block.type === 'listItem')) {
      // Indenting list items: they go into a new list at the end of the item before them.
      const before = first.siblings[at - 1];
      if (!before || before.type !== 'listItem') throw new Refusal('shape_mismatch', 'a list item indents only under the item before it');
      const kind = String(attrs.kind ?? first.parent?.attrs?.kind ?? 'bullet');
      for (const index of [...indexes].reverse()) first.siblings.splice(index, 1);
      const list = newBlock('list', this.ids.take(), { kind });
      list.children = members;
      before.children!.push(list);
      return true;
    }
    for (const index of indexes.reverse()) first.siblings.splice(index, 1);
    let wrapper: Block;
    if (GROUPING.has(name)) {
      wrapper = newBlock(name === 'figure' ? 'figure' : 'blockquote', this.ids.take());
      wrapper.children = members;
    } else if (['list', 'bulletList', 'orderedList', 'taskList', 'ul', 'ol'].includes(name)) {
      const kind = String(attrs.kind ?? (name === 'orderedList' || name === 'ol' ? 'ordered' : name === 'taskList' ? 'check' : 'bullet'));
      wrapper = newBlock('list', this.ids.take(), { kind, ...(attrs.start && attrs.start !== 1 ? { start: attrs.start } : {}) });
      const itemAttrs = kind === 'check' ? { checked: false } : kind === 'bullet' && attrs.toggle === true ? { toggle: true } : undefined;
      wrapper.children = members.flatMap(block => {
        if (block.type === 'listItem') return [block];
        if (block.type === 'list') return block.children ?? [];
        const item = newBlock('listItem', this.ids.take(), itemAttrs && { ...itemAttrs });
        item.children = [block];
        return [item];
      });
    } else if (name === 'listItem') {
      wrapper = newBlock('listItem', this.ids.take());
      wrapper.children = members;
    } else throw new Refusal('bad_op', `cannot wrap in ${name || 'nothing'}`);
    first.siblings.splice(at, 0, wrapper);
    return true;
  }

  private unwrap(): boolean {
    const [place] = this.targetBlocks(this.target());
    if (!place) return false;
    let block = place.block;
    // A text block in a list item: lift the item.
    if (!isContainer(block) && place.parent?.type === 'listItem') block = place.parent;
    const current = findBlock(this.doc, block.id)!;
    if (block.type === 'listItem' && current.parent?.type === 'list') {
      const list = current.parent;
      const listPlace = findBlock(this.doc, list.id)!;
      const after = list.children!.splice(current.index + 1);
      list.children!.splice(current.index, 1);
      this.retired.push(block.id);
      const lifted = block.children ?? [];
      const out: Block[] = [...lifted];
      if (after.length) {
        const rest = newBlock('list', this.ids.take(), list.attrs);
        rest.children = after;
        out.push(rest);
      }
      listPlace.siblings.splice(listPlace.index + 1, 0, ...out);
      if (list.children!.length === 0) {
        const again = findBlock(this.doc, list.id)!;
        again.siblings.splice(again.index, 1);
        this.retired.push(list.id);
      }
      return true;
    }
    if (!isContainer(block)) throw new Refusal('bad_target', `${block.id} is not inside anything to unwrap`);
    const children = block.type === 'list' ? (block.children ?? []).flatMap(item => item.children ?? []) : (block.children ?? []);
    current.siblings.splice(current.index, 1, ...children);
    this.retired.push(block.id);
    if (block.type === 'list') for (const item of block.children ?? []) this.retired.push(item.id);
    this.prune(current.parent);
    return true;
  }

  private move(): boolean {
    const places = this.targetBlocks(this.target());
    const to = isRecord(this.op.to) ? this.op.to : null;
    if (!to || !isRecord(to.target)) throw new Refusal('bad_op', 'move needs to: {target, side}');
    const side = String(to.side ?? 'after');
    const moving = places.map(place => place.block);
    const destination = to.target.kind === 'root' ? null : this.targetBlocks(to.target)[0]!;
    if (destination && moving.some(block => block === destination.block || subtreeIds(block).includes(destination.block.id)))
      throw new Refusal('bad_target', 'cannot move a block next to or into itself');
    for (const block of moving) {
      const place = findBlock(this.doc, block.id)!;
      place.siblings.splice(place.index, 1);
      this.prune(place.parent);
    }
    if (!destination) {
      if (side === 'start') this.doc.blocks.unshift(...moving);
      else this.doc.blocks.push(...moving);
      return true;
    }
    const anchor = findBlock(this.doc, destination.block.id)!;
    if (side === 'start' || side === 'end') {
      const parent = anchor.block;
      if (!parent.children) throw new Refusal('bad_target', `${parent.id} holds no blocks`);
      const fitted = this.fitChildren(parent, moving);
      if (side === 'start') parent.children.unshift(...fitted);
      else parent.children.push(...fitted);
    } else {
      const fitted = anchor.parent ? this.fitChildren(anchor.parent, moving) : moving;
      anchor.siblings.splice(anchor.index + (side === 'before' ? 0 : 1), 0, ...fitted);
    }
    return true;
  }

  // -- suggestions --

  private get mine(): string {
    return this.proposal!;
  }

  private pending(id: string, suggestId: string): Refusal {
    return new Refusal('others_pending', `${id} is part of suggestion ${suggestId}, still open; it has to be accepted or rejected first`, { id, suggestId });
  }

  private inSuggestion(id: string, suggestId: string): Refusal {
    return new Refusal('in_suggestion', `${id} is inside suggestion ${suggestId}, still open; write before or after it`, { id, suggestId });
  }

  /**
   * A suggestion: insert, delete and replace are proposed, not made. An agent's has ifRev on the payload as its only
   * guard; the page's (`page`) names the ids of what it adds, as every page write does.
   */
  private propose(page = false): boolean {
    if (this.op.ifHash !== undefined || this.op.force !== undefined || (!page && (this.op.id !== undefined || this.op.ids !== undefined)))
      throw new Refusal('bad_op', 'a suggestion takes no ifHash, force or ids; ifRev on the payload is its only guard');
    const ifRev = this.options.ifRev;
    if (ifRev !== undefined && Number(ifRev) !== this.doc.rev) throw new Refusal('guard_mismatch', `the tab is at rev ${this.doc.rev}, not ${ifRev}; read it again`, { rev: this.doc.rev });
    switch (this.op.op) {
      case 'insert':
        return this.proposeInsert();
      case 'delete':
        return this.proposeDelete();
      case 'replace':
        return this.proposeReplace();
      case 'set': {
        // Where its own added blocks are still open, a suggestion may set their attributes (a heading level, a list kind).
        const target = this.target();
        const own = target.kind !== 'chars' && this.targetBlocks(target).every(place => place.block.suggest?.id === this.mine && place.block.suggest.op === 'ins');
        if (own) return this.set();
        return target.kind === 'chars' ? this.proposeSetting() : this.proposeBlockSetting();
      }
    }
    throw new Refusal('op_not_proposable', `${JSON.stringify(this.op.op)} cannot be suggested; a suggestion inserts, deletes or replaces (format, move, split and join are plain edits)`);
  }

  /** Marks every block and inline item this op made as the suggestion's addition. */
  private tagMinted(id = this.mine): void {
    const minted = new Set(this.ids.minted);
    const tag: Proposal = { id, op: 'ins' };
    for (const { block } of walk(this.doc.blocks)) {
      if (minted.has(block.id)) block.suggest = tag;
      for (const item of block.inline ?? []) if (minted.has(item.id)) item.suggest = tag;
    }
  }

  private proposeInsert(): boolean {
    const changed = this.insert();
    const minted = new Set(this.ids.minted);
    for (const { block, parent } of walk(this.doc.blocks)) {
      if (minted.has(block.id)) {
        if (block.inline?.some(item => !minted.has(item.id)))
          throw new Refusal('op_not_proposable', 'a suggestion does not split a block; suggest the blocks before or after it, or words inside it');
        if (parent && !minted.has(parent.id)) this.openHost(parent);
        continue;
      }
      const inline = block.inline ?? [];
      for (let index = 0; index < inline.length; index++) {
        if (!minted.has(inline[index]!.id)) continue;
        this.openHost(block);
        let end = index;
        while (end < inline.length && minted.has(inline[end]!.id)) end++;
        const before = inline[index - 1]?.suggest;
        const after = inline[end]?.suggest;
        if (before && after && before.id === after.id && before.id !== this.mine) throw this.inSuggestion(inline[index - 1]!.id, before.id);
        index = end;
      }
    }
    this.tagMinted();
    return changed;
  }

  /** Strikes chars in one block; this suggestion's own added words go outright. Returns where added words after them go. */
  private strikeChars(from: CharPlace, to: CharPlace): { changed: boolean; at: number } {
    if (from.block !== to.block) throw new Refusal('op_not_proposable', 'a suggested change to words stays inside one block; suggest whole blocks with a blocks target');
    const block = from.block;
    this.openHost(block);
    const inline = block.inline!;
    for (let index = from.index; index <= to.index; index++) {
      const item = inline[index]!;
      if (item.suggest && item.suggest.id !== this.mine) throw this.pending(item.id, item.suggest.id);
    }
    let changed = false;
    const out = inline.slice(0, from.index);
    for (let index = from.index; index <= to.index; index++) {
      const item = inline[index]!;
      if (item.suggest?.op === 'ins') {
        this.retired.push(item.id);
        changed = true;
        continue;
      }
      if (!item.suggest) {
        item.suggest = { id: this.mine, op: 'del' };
        changed = true;
      }
      out.push(item);
    }
    const at = out.length;
    out.push(...inline.slice(to.index + 1));
    block.inline = out;
    return { changed, at };
  }

  /** Strikes whole blocks; this suggestion's own added blocks go outright. Refused over anyone else's open suggestion. */
  private strikeBlocks(places: BlockPlace[]): boolean {
    for (const place of places)
      for (const { block } of walk([place.block])) {
        if (block.suggest && block.suggest.id !== this.mine) throw this.pending(block.id, block.suggest.id);
        for (const item of block.inline ?? []) if (item.suggest && item.suggest.id !== this.mine) throw this.pending(item.id, item.suggest.id);
      }
    let changed = false;
    for (const place of places) {
      const current = findBlock(this.doc, place.block.id);
      if (!current) continue;
      if (current.block.suggest?.op === 'ins') {
        this.removeBlock(current);
        changed = true;
      } else changed = this.strikeTree(current.block) || changed;
    }
    return changed;
  }

  private strikeTree(block: Block): boolean {
    let changed = false;
    const del: Proposal = { id: this.mine, op: 'del' };
    if (!block.suggest) {
      block.suggest = del;
      changed = true;
    }
    if (block.inline) {
      block.inline = block.inline.filter(item => {
        if (item.suggest?.op !== 'ins') return true;
        this.retired.push(item.id);
        changed = true;
        return false;
      });
      for (const item of block.inline)
        if (!item.suggest) {
          item.suggest = del;
          changed = true;
        }
    }
    if (block.children) {
      block.children = block.children.filter(child => {
        if (child.suggest?.op !== 'ins') return true;
        this.retired.push(...subtreeIds(child));
        changed = true;
        return false;
      });
      for (const child of block.children) changed = this.strikeTree(child) || changed;
    }
    return changed;
  }

  private proposeDelete(): boolean {
    const target = this.target();
    if (target.kind === 'chars' || target.kind === 'find') {
      const [from, to] = this.charRange(target);
      return this.strikeChars(from, to).changed;
    }
    if (target.kind === 'cell') throw new Refusal('op_not_proposable', 'a cell stays; suggest deleting the blocks in it');
    return this.strikeBlocks(this.targetBlocks(target));
  }

  private proposeReplace(): boolean {
    const target = this.target();
    const source = this.source();
    if (target.kind === 'chars' || target.kind === 'find') {
      const [from, to] = this.charRange(target);
      const items = this.sourceInline(source);
      if (!items) throw new Refusal('bad_source', 'replacing chars takes text, inline content or one-paragraph markdown');
      return this.replaceWords(from.block, from.index, to.index, items);
    }
    const places = this.targetBlocks(target);
    const only = places.length === 1 ? places[0]!.block : null;
    if (target.kind !== 'cell' && only && isText(only) && this.sourceAs(source) === 'text')
      // Re-wording one text block: the same block keeps its kind and level; its words are struck and the new ones added.
      return this.replaceWords(only, 0, only.inline!.length - 1, this.sourceInline(source)!);
    const blocks = this.sourceBlocks(source);
    if (!blocks.length) throw new Refusal('empty_source', 'replace with nothing is refused; suggest deleting the block instead');
    if (target.kind === 'cell') {
      const cell = places[0]!.block;
      const old = (cell.children ?? []).map(child => findBlock(this.doc, child.id)!);
      if (this.sourceAs(source) === 'markdown') keepToggles(cell.children ?? [], blocks);
      cell.children!.push(...blocks);
      this.tagMinted();
      this.strikeBlocks(old);
      return true;
    }
    // The new blocks go after the last one replaced, then the replaced ones are struck.
    const last = places[places.length - 1]!;
    const fitted = last.parent ? this.fitChildren(last.parent, blocks) : blocks;
    if (this.sourceAs(source) === 'markdown') keepToggles(places.map(place => place.block), fitted);
    last.siblings.splice(last.index + 1, 0, ...fitted);
    this.tagMinted();
    this.strikeBlocks(places);
    return true;
  }

  /** Strikes items from..to (inclusive; to < from for an empty block) and adds the new items after them. */
  private replaceWords(block: Block, from: number, to: number, items: Inline[]): boolean {
    const words = (list: Inline[]) => JSON.stringify(list.map(({ id: _id, suggest: _suggest, ...rest }) => rest));
    if (words(block.inline!.slice(from, to + 1)) === words(items)) {
      this.notices.push({ code: 'no_op', id: block.id, message: 'the new words are the words already there; nothing was suggested' });
      return false;
    }
    let at = from;
    if (to >= from) at = this.strikeChars({ block, index: from, item: block.inline![from]! }, { block, index: to, item: block.inline![to]! }).at;
    else this.openHost(block);
    for (const item of items) item.suggest = { id: this.mine, op: 'ins' };
    block.inline!.splice(at, 0, ...items);
    return true;
  }

  /**
   * Takes a suggestion: accept keeps its additions and drops what it struck; reject (or withdraw, by whoever made it) does
   * the opposite. Either way its parts become plain. An agent only withdraws its own, and names the suggestion as it read it.
   */
  private decide(): boolean {
    const id = this.op.suggestId;
    if (!isId(id) || !SUGGEST_ID.test(id)) throw new Refusal('bad_op', 'decide needs suggestId');
    const verdict = String(this.op.verdict ?? '');
    if (verdict !== 'accept' && verdict !== 'reject' && verdict !== 'withdraw') throw new Refusal('bad_op', 'decide takes verdict: accept, reject or withdraw');
    if (!proposalParts(this.doc.blocks, id).length) {
      this.notices.push({ code: 'nothing_open', suggestId: id });
      return false;
    }
    if (this.options.guards) {
      const info = this.doc.suggestions?.[id];
      if (verdict !== 'withdraw' || info?.via !== 'agent' || (this.options.author !== undefined && info.by !== this.options.author))
        throw new Refusal('decide_needs_a_person', `accepting or rejecting ${id} is the person's call; an agent withdraws only its own suggestion`, { suggestId: id });
      const asOf = suggestionAsOf(this.doc.blocks, id);
      if (this.op.asOf !== asOf) throw new Refusal('suggestion_changed', `${id} is not as it was read (or asOf is missing); read it again`, { suggestId: id, asOf });
    } else if (verdict === 'withdraw' && this.options.author !== undefined) {
      const maker = this.doc.suggestions?.[id]?.by;
      if (maker && maker !== this.options.author) throw new Refusal('not_yours', `${id} is someone else's suggestion: accept or reject it instead`, { suggestId: id });
    }
    const leads = verdict === 'accept' ? leadsHeld(this.doc.blocks, id) : [];
    if (leads.length)
      throw new Refusal('lead_delete_takes_item', `accepting ${id} would take a list item's first line while the item holds more; move that content first, or decide the other suggestion`, { suggestId: id, items: leads });
    const taken = this.settle(id, verdict);
    if (!this.doc.blocks.length) {
      // A tab keeps a block to type in, as delete's last_block refusal does: what the decision emptied gets a blank paragraph.
      const blank: Block = { ...newBlock('paragraph', this.ids.take()), inline: [] };
      this.doc.blocks.push(blank);
    }
    this.decided = { suggestId: id, verdict };
    this.decisions.push(afterDecide(this.doc.blocks, id, verdict, taken));
    return true;
  }

  /**
   * The page's undo of a decision it made (`{op: 'undecide', suggestId, opId}`): the blocks the decide changed go back
   * as they were, where nothing was written since, and the suggestion is open again with who made it. The answer is
   * `undecided`: `restored` (with `kept` for blocks written since) or `not_restored` with why (`already_open`,
   * `all_written_since`, `journal_out_of_reach`). An agent takes back nothing: deciding is the person's.
   */
  private undecide(): boolean {
    const id = this.op.suggestId;
    if (!isId(id) || !SUGGEST_ID.test(id)) throw new Refusal('bad_op', 'undecide needs suggestId');
    if (this.options.guards) throw new Refusal('decide_needs_a_person', `taking back a decision on ${id} is the person's call`, { suggestId: id });
    const opId = isId(this.op.opId) ? this.op.opId : '';
    const decision = this.options.decisions?.(id);
    const notRestored = (why: string): false => {
      this.undecided = { suggestId: id, opId, ...(decision ? { verdict: decision.verdict } : {}), outcome: 'not_restored', why };
      return false;
    };
    if (proposalParts(this.doc.blocks, id).length) return notRestored('already_open');
    if (!decision || (opId && decision.opId && decision.opId !== opId)) return notRestored('journal_out_of_reach');
    const open = new Set(proposalIds(this.doc.blocks));
    const { restored, kept, removed } = undoDecision(this.doc.blocks, decision);
    if (!restored.length) return notRestored('all_written_since');
    const reopened = proposalIds(this.doc.blocks).filter(suggestId => !open.has(suggestId));
    const records = { ...(this.doc.suggestions ?? {}) };
    for (const suggestId of reopened) if (decision.infos[suggestId] && !records[suggestId]) records[suggestId] = structuredClone(decision.infos[suggestId]!);
    this.doc.suggestions = records;
    this.undecided = {
      suggestId: id,
      opId: decision.opId ?? opId,
      verdict: decision.verdict,
      outcome: 'restored',
      restored,
      ...(kept.length ? { kept } : {}),
      ...(removed.length ? { removed } : {}),
      reread: 'whole',
      reopened,
    };
    return true;
  }

  /** A plain edit confined to one of the agent's additions keeps that addition pending. */
  private revising(): string | null {
    if (!['replace', 'insert', 'delete', 'set', 'format'].includes(String(this.op.op)) || !this.options.author) return null;
    const target = this.target();
    let parts: Array<Block | Inline>;
    if (target.kind === 'find' || target.kind === 'chars') {
      const [first, last] = this.charRange(target);
      if (first.block !== last.block) return null;
      const line = first.block.inline!;
      if (this.op.op === 'insert') {
        const at = this.op.side === 'before' ? first.index : last.index + 1;
        // A plain insertion at an outside edge is ordinary text.
        if (!at || at === line.length) return null;
        parts = [line[at - 1]!, line[at]!];
      } else parts = line.slice(first.index, last.index + 1);
    } else if (target.kind === 'blocks' && this.op.op !== 'insert') {
      parts = this.targetBlocks(target).map(place => place.block);
    } else return null;
    const id = parts[0]?.suggest?.id;
    const info = id && this.doc.suggestions?.[id];
    if (!id || !info || info.via !== 'agent' || info.by !== this.options.author) return null;
    return parts.every(part => part.suggest?.id === id && part.suggest.op === 'ins') ? id : null;
  }

  private leftAlone(before: Map<string, ProposalPart[]>, revision: string | null): void {
    const after = proposalSnapshot(this.doc.blocks);
    for (const [suggestId, parts] of before) {
      if (suggestId === revision) continue;
      const now = after.get(suggestId) ?? [];
      const index = parts.findIndex((part, at) => part.sig !== now[at]?.sig);
      if (index < 0 && now.length === parts.length) continue;
      const part = parts[index < 0 ? parts.length - 1 : index]!;
      throw part.block ? this.pending(part.id, suggestId) : this.inSuggestion(part.id, suggestId);
    }
    const minted = new Set(this.ids.minted);
    for (const { block, parent } of walk(this.doc.blocks)) {
      if (minted.has(block.id) && parent?.suggest && parent.suggest.id !== revision && !minted.has(parent.id)) throw this.inSuggestion(parent.id, parent.suggest.id);
      const inline = block.inline ?? [];
      for (let index = 0; index < inline.length; index++) {
        if (!minted.has(inline[index]!.id)) continue;
        if (block.suggest && block.suggest.id !== revision && !minted.has(block.id)) throw this.inSuggestion(block.id, block.suggest.id);
        let end = index;
        while (end < inline.length && minted.has(inline[end]!.id)) end++;
        const prior = inline[index - 1]?.suggest;
        const next = inline[end]?.suggest;
        if (prior && next && prior.id !== revision && prior.id === next.id) throw this.inSuggestion(inline[index - 1]!.id, prior.id);
        index = end;
      }
    }
  }

  /** format: marks added and taken away on the words of a chars or find target, or on all of one block's words. */
  private format(): boolean {
    const target = this.target();
    const [from, to] = target.kind === 'blocks' ? this.allWordsOf(target) : this.charRange(target);
    const { add, remove } = this.op;
    const adding: unknown[] = Array.isArray(add) ? add : [];
    const removing: unknown[] = Array.isArray(remove) ? remove : [];
    for (const spec of adding) refuseUnknownMark(spec, !!this.options.guards);
    const blocks = this.textBlocks();
    const span = from.block === to.block ? [from.block] : blocks.slice(blocks.indexOf(from.block), blocks.indexOf(to.block) + 1);
    const words = span.flatMap((block, n) => block.inline!.slice(n === 0 ? from.index : 0, n === span.length - 1 ? to.index + 1 : undefined));
    let changed = false;
    for (const word of words) {
      const before = JSON.stringify(word.marks ?? null);
      const marks = adding.reduce<Marks | undefined>((m, spec) => applyMark(m, spec, true), removing.reduce<Marks | undefined>((m, spec) => applyMark(m, spec, false), word.marks));
      if (marks) word.marks = marks;
      else delete word.marks;
      changed ||= JSON.stringify(marks ?? null) !== before;
    }
    return changed;
  }

  /** The first and last character of the one paragraph or heading a blocks target names. */
  private allWordsOf(target: Json): [CharPlace, CharPlace] {
    const named = blockList(target) ?? [];
    if (named.length !== 1) throw new Refusal('bad_target', 'format names one paragraph or heading by id (all its words), or words by find or chars: one op for each block');
    const { block } = this.block(named[0]);
    if (!isText(block) || block.type === 'codeBlock') throw new Refusal('bad_target', `${block.id} is a ${block.type}: format takes a paragraph or heading id, or words by find or chars`);
    const words = block.inline ?? [];
    if (words.length === 0) throw new Refusal('bad_target', `${block.id} has no words to format`);
    return [this.char(words[0]!.id), this.char(words[words.length - 1]!.id)];
  }

  // -- the person's own suggestions: formatting, paragraph breaks, joins --

  /** An op of the page in Suggesting mode: words in and out as an agent's are, and the changes only a person suggests. */
  private proposeOwn(): boolean {
    if (this.op.op === 'format') return this.proposeFormat();
    if (this.op.op === 'split') return this.proposeBreak();
    if (this.op.op === 'join') return this.proposeJoin();
    if (this.op.op === 'wrap') return this.proposeWrap();
    if (this.op.op === 'unwrap') return this.proposeUnwrap();
    if (this.op.op === 'set') return this.target().kind === 'chars' ? this.proposeSetting() : this.proposeBlockSetting();
    if (this.op.op === 'delete' || this.op.op === 'replace') this.unstyleStruck();
    return this.propose(true);
  }

  /**
   * Words this suggestion restyles that it now strikes drop the format change first, and are struck as plain words: the
   * change would go with them anyway.
   */
  private unstyleStruck(): void {
    let words: Inline[];
    try {
      words = this.struckWords();
    } catch (error) {
      if (error instanceof Refusal) return; // propose answers a target it can't read
      throw error;
    }
    for (const word of words) if (word.suggest?.id === this.mine && isFormatProposal(word.suggest)) delete word.suggest;
  }

  /** The words a delete or replace names: a run in one block, or every word of whole blocks. */
  private struckWords(): Inline[] {
    const target = this.target();
    const run = target.kind === 'chars' || target.kind === 'find' ? this.charRange(target) : null;
    if (!run) return this.targetBlocks(target).flatMap(place => [...walk([place.block])].flatMap(({ block }) => block.inline ?? []));
    const [first, last] = run;
    return first.block === last.block ? first.block.inline!.slice(first.index, last.index + 1) : [];
  }

  /** Only a person's own pending deletion of a text block can take further proposed words inside it. */
  private openHost(block: Block): void {
    const held = block.suggest;
    if (!held) return;
    if (held.id === this.mine) {
      if (held.op === 'ins' || held.op === 'join' || held.op === 'wrap') return;
      if (held.op === 'del' && isText(block) && this.proposed.has(held.id)) return;
    }
    throw this.inSuggestion(block.id, held.id);
  }

  /**
   * A format change (`format` with `suggest`). Words in the doc keep their look and carry the change until the
   * suggestion is taken; words the suggestion itself adds take the look at once; struck words are passed by.
   */
  private proposeFormat(): boolean {
    const target = this.target();
    const [from, to] = target.kind === 'blocks' ? this.allWordsOf(target) : this.charRange(target);
    const adding: unknown[] = Array.isArray(this.op.add) ? this.op.add : [];
    const removing: unknown[] = Array.isArray(this.op.remove) ? this.op.remove : [];
    const named = new Set<string>(FORMAT_CHANGE_MARKS);
    if (![...adding, ...removing].every(spec => isRecord(spec) && named.has(String(spec.type))))
      throw new Refusal('op_not_proposable', 'a suggested format change is bold, italic, underline, strike, code, a link, a highlight or a text colour');
    for (const spec of adding) refuseUnknownMark(spec, !!this.options.guards);
    const restyle = (marks: Marks | undefined) =>
      adding.reduce<Marks | undefined>((m, spec) => applyMark(m, spec, true), removing.reduce<Marks | undefined>((m, spec) => applyMark(m, spec, false), marks));
    const texts = this.textBlocks();
    const span = texts.slice(texts.indexOf(from.block), texts.indexOf(to.block) + 1);
    let changed = false;
    for (const block of span) {
      if (block.suggest && block.suggest.id !== this.mine) throw this.inSuggestion(block.id, block.suggest.id);
      const first = block === from.block ? from.index : 0;
      const last = block === to.block ? to.index : block.inline!.length - 1;
      for (const word of block.inline!.slice(first, last + 1)) changed = this.restyleWord(word, restyle) || changed;
    }
    return changed;
  }

  /** One word of a format suggestion; answers whether it changed. */
  private restyleWord(word: Inline, restyle: (marks: Marks | undefined) => Marks | undefined): boolean {
    const held = word.suggest;
    if (held && held.id !== this.mine) throw this.pending(word.id, held.id);
    if (held?.op === 'del') return false;
    if (held?.op === 'ins') {
      const marks = restyle(word.marks);
      const same = sameMarks(marks, word.marks);
      if (marks) word.marks = marks;
      else delete word.marks;
      return !same;
    }
    // Counted from the look the word has in the doc, over any change of this suggestion it carries already.
    const shown = held ? marksWithChanges(word.marks, readFormatChanges(held.op) ?? []) : word.marks;
    const op = formatChangeOp(changesBetween(word.marks, restyle(shown)));
    if (op === (held?.op ?? null)) return false;
    if (op) word.suggest = { id: this.mine, op };
    else delete word.suggest;
    return true;
  }

  /**
   * Enter inside a paragraph (`split` with `suggest`): the new half, holding the words after the caret, is the
   * suggestion's paragraph break. In a paragraph or heading, never making a list item.
   */
  private proposeBreak(): boolean {
    const [at] = this.charRange(this.target());
    const host = at.block;
    if (host.suggest && host.suggest.id !== this.mine) throw this.inSuggestion(host.id, host.suggest.id);
    if (host.type !== 'paragraph' || host.suggest?.op === 'join' || explicitIds(this.op).length > 1)
      throw new Refusal('op_not_proposable', 'a paragraph break is suggested inside a paragraph or heading, without a new list item');
    const cut = this.op.side === 'before' ? at.index : at.index + 1;
    const left = host.inline![cut - 1];
    if (left?.suggest && left.suggest.id !== this.mine && sameProposal(left.suggest, host.inline![cut]?.suggest)) throw this.inSuggestion(left.id, left.suggest.id);
    const changed = this.split();
    const made = new Set(this.ids.minted);
    for (const { block } of walk(this.doc.blocks)) if (made.has(block.id) && !block.suggest) block.suggest = { id: this.mine, op: 'ins' };
    return changed;
  }

  /**
   * Backspace at a paragraph's start (`join` with `suggest`, the two blocks): the later one is marked to join the text
   * block just before it, which accepting does. Two paragraphs, or headings of one level, in one container or in two
   * items of a list.
   */
  private proposeJoin(): boolean {
    const [into, joining, ...more] = this.targetBlocks(this.target());
    if (!into || !joining || more.length) throw new Refusal('bad_target', 'join takes two blocks');
    const level = (block: Block) => Number(block.attrs?.heading ?? 0);
    const home = (place: BlockPlace) => (place.parent?.type === 'listItem' ? 'a list item' : (place.parent?.id ?? ''));
    const fits =
      into.block.type === 'paragraph' &&
      joining.block.type === 'paragraph' &&
      level(into.block) === level(joining.block) &&
      home(into) === home(joining) &&
      this.textBefore(joining.block.id) === into.block;
    if (!fits) throw new Refusal('op_not_proposable', 'joining is suggested for two paragraphs, or headings of one level, one right after the other');
    if (into.block.suggest && into.block.suggest.id !== this.mine) throw this.pending(into.block.id, into.block.suggest.id);
    const held = joining.block.suggest;
    if (held && held.id !== this.mine) throw this.pending(joining.block.id, held.id);
    if (held?.op === 'join') return false;
    if (held?.op === 'ins') {
      // A block this suggestion added (a paragraph break, a new paragraph) goes back into the one before: it was never in the doc.
      this.joinBlocks(into.block, joining.block);
      return true;
    }
    if (held) throw new Refusal('op_not_proposable', `${joining.block.id} is struck by this suggestion`);
    joining.block.suggest = { id: this.mine, op: 'join' };
    return true;
  }

  /** A block held by someone else's open suggestion, or struck: no quote, list or caption is proposed round or off it. */
  private refuseHeld(block: Block): void {
    this.refuseOthersIn([...walk([block])].map(place => place.block));
    if (block.suggest?.op === 'del') throw new Refusal('op_not_proposable', `${block.id} is struck by this suggestion`);
  }

  /**
   * A quote, list or caption proposed round sibling blocks (`wrap` with `suggest`): the new container (and a list's new
   * items) carry the suggestion as `wrap`, and the blocks keep theirs. Rejected, the blocks stand where they did. Items
   * of a list going under the item before them are not proposed.
   */
  private proposeWrap(): boolean {
    const places = this.targetBlocks(this.target());
    for (const place of places) {
      this.refuseHeld(place.block);
      if (place.block.type === 'listItem') throw new Refusal('op_not_proposable', 'a list item is not suggested into a list of its own; suggest the list or quote round whole blocks');
    }
    for (const place of places) if (place.parent?.suggest && place.parent.suggest.id !== this.mine) throw this.inSuggestion(place.parent.id, place.parent.suggest.id);
    const name = String(isRecord(this.op.in) ? this.op.in.type : '');
    if (!['blockquote', 'figure', 'list', 'bulletList', 'orderedList', 'taskList'].includes(name)) throw new Refusal('op_not_proposable', 'a suggestion wraps blocks in a quote, a list or a figure');
    const changed = this.wrap();
    const minted = new Set(this.ids.minted);
    for (const { block } of walk(this.doc.blocks)) if (minted.has(block.id) && isContainer(block)) block.suggest = { id: this.mine, op: 'wrap' };
    return changed;
  }

  /**
   * A quote, list or caption proposed to go while its blocks stay (`unwrap` with `suggest`, naming the container): it
   * carries the suggestion as `unwrap`. One this suggestion proposed itself goes at once, its blocks standing where they
   * were. A list item lifted out of its list is not proposed.
   */
  private proposeUnwrap(): boolean {
    const [place, ...more] = this.targetBlocks(this.target());
    if (!place || more.length) throw new Refusal('bad_target', 'unwrap names one quote, list or figure');
    const block = place.block;
    if (!['blockquote', 'figure', 'list'].includes(block.type)) throw new Refusal('op_not_proposable', 'a suggestion takes off a whole quote, list or figure; a list item is not lifted out as a suggestion');
    const held = block.suggest;
    if (held && held.id !== this.mine) throw this.pending(block.id, held.id);
    if (held?.op === 'unwrap') return false;
    if (held?.op === 'wrap') {
      // Never in the doc: it goes, and its blocks stand as they did.
      this.lift(block);
      return true;
    }
    if (held) throw new Refusal('op_not_proposable', `${block.id} is part of this suggestion`);
    if (block.type === 'list') this.refuseOthersIn(block.children ?? []);
    block.suggest = { id: this.mine, op: 'unwrap' };
    return true;
  }

  /** Refuses when any of these blocks is part of someone else's open suggestion. */
  private refuseOthersIn(blocks: readonly Block[]): void {
    const other = blocks.find(each => each.suggest !== undefined && each.suggest.id !== this.mine);
    if (other) throw this.pending(other.id, other.suggest!.id);
  }

  /** Takes a container out, its blocks (a list's items' blocks) standing in its place. */
  private lift(block: Block): void {
    const items = block.type === 'list' ? (block.children ?? []) : [];
    const freed = items.length ? items.flatMap(item => item.children ?? []) : (block.children ?? []);
    const where = findBlock(this.doc, block.id);
    if (!where) return;
    this.retired.push(block.id, ...items.map(item => item.id));
    where.siblings.splice(where.index, 1, ...freed);
    this.prune(where.parent);
  }

  /**
   * A picture's crop, size or alignment proposed (`set` with `suggest`, on its char): the picture keeps its attrs and
   * carries the new values until the suggestion is taken. One the suggestion itself adds takes them at once; values
   * back to the picture's own drop the change.
   */
  private proposeSetting(): boolean {
    const attrs = [this.op.attrs, this.op.set].find(isRecord);
    if (!attrs) throw new Refusal('bad_op', 'set needs attrs');
    const at = this.charRange(this.target())[0];
    const item = at.item;
    if (!(isAtom(item) && item.atom === 'media')) throw new Refusal('op_not_proposable', 'a suggested setting is a picture\'s crop, size or alignment');
    const { type: _type, ...asked } = attrs;
    if (Object.keys(asked).some(key => !(MEDIA_SETTING_KEYS as readonly string[]).includes(key))) throw new Refusal('op_not_proposable', 'a suggested setting is a picture\'s crop, size or alignment');
    const held = item.suggest;
    if (held && held.id !== this.mine) throw this.pending(item.id, held.id);
    if (held?.op === 'del') throw new Refusal('op_not_proposable', `${item.id} is struck by this suggestion`);
    if (at.block.suggest && at.block.suggest.id !== this.mine) throw this.inSuggestion(at.block.id, at.block.suggest.id);
    if (held?.op === 'ins') {
      if (!settingChanges(item.attrs, asked)) throw new Refusal('op_not_proposable', 'a suggested setting is a picture\'s crop, size or alignment');
      item.attrs = attrsWithSettings(item.attrs, asked);
      return true;
    }
    const shown = attrsWithSettings(item.attrs, readSettingChanges(held?.op) ?? {});
    const changes = settingChanges(item.attrs, { ...Object.fromEntries(Object.keys(readSettingChanges(held?.op) ?? {}).map(key => [key, shown[key] ?? null])), ...asked });
    if (!changes) throw new Refusal('op_not_proposable', 'a suggested setting is a picture\'s crop, size or alignment');
    const op = settingOp(changes);
    if (op === (held?.op ?? null)) return false;
    if (op) item.suggest = { id: this.mine, op };
    else delete item.suggest;
    return true;
  }

  /**
   * A block's setting proposed (`set` with `suggest`, at one block): a heading level, a paragraph turned into a code
   * block or back, a list's kind or numbering, a task's tick, a code block's language. The block keeps its own until the
   * suggestion is taken; a block the suggestion itself adds takes the setting at once. One open change per block.
   */
  private proposeBlockSetting(): boolean {
    const asked = [this.op.attrs, this.op.set].find(isRecord);
    if (!asked) throw new Refusal('bad_op', 'set needs attrs');
    const named = this.targetBlocks(this.target());
    // Several blocks in one set: only cells (a column's or a selection's), each with its own proposal.
    if (named.length > 1 && !named.every(place => place.block.type === 'cell')) throw new Refusal('op_not_proposable', 'a suggested setting changes one block, or several cells: a set for each other block');
    const values = Object.fromEntries(Object.entries(asked).map(([key, value]) => [key, (key === 'heading' || key === 'header') && !value ? null : value]));
    if (values.toggle === false) values.toggle = null;
    let changed = false;
    for (const place of named) if (this.proposeOneSetting(place.block, values)) changed = true;
    return changed;
  }

  private proposeOneSetting(target: Block, values: Record<string, unknown>): boolean {
    const block = this.settingHolder(target, Object.keys(values));
    if (values.toggle != null) {
      if (values.toggle !== true) throw new Refusal('bad_attr', 'a toggle takes true or null');
      const list = findBlock(this.doc, block.id)?.parent;
      const proposed = list?.suggest?.id === this.mine ? readSettingChanges(list.suggest.op) : null;
      if ((proposed?.kind ?? list?.attrs?.kind) !== 'bullet') throw new Refusal('bad_target', 'a toggle needs a bulleted list');
    }
    const held = block.suggest;
    if (held && held.id !== this.mine) throw this.pending(block.id, held.id);
    if (held?.op === 'ins') return this.setBlock(block, values);
    if (held && !isSettingProposal(held)) throw new Refusal('op_not_proposable', `${block.id} is part of this suggestion: one open change per block`);
    if ('type' in values && [...walk([block])].some(({ block: inner }) => (inner !== block && inner.suggest) || inner.inline?.some(item => item.suggest)))
      throw new Refusal('op_not_proposable', `${block.id} holds a pending suggestion, so it can't be turned into or out of a code block until that suggestion is accepted or rejected`);
    const own = { ...(block.attrs ?? {}), type: block.type };
    const already = readSettingChanges(held?.op) ?? {};
    const shown = attrsWithSettings(own, already);
    const carried = Object.fromEntries(Object.keys(already).map(key => [key, shown[key] ?? null]));
    const changes = settingChanges(own, { ...carried, ...values });
    if (!changes) throw new Refusal('op_not_proposable', 'a suggested setting is a heading level, a code block, a list\'s kind or numbering, a task\'s tick, a toggle, a code block\'s language or a cell\'s header, alignment, colour or width');
    const op = settingOp(changes);
    if (op === (held?.op ?? null)) return false;
    if (op) block.suggest = { id: this.mine, op };
    else delete block.suggest;
    return true;
  }

  /** The block a setting belongs to (a list's kind is the list's, a tick its item's), when every key named is one it holds. */
  private settingHolder(block: Block, keys: readonly string[]): Block {
    const holds = (candidate: Block) => keys.every(key => (BLOCK_SETTING_KEYS[candidate.type] as readonly string[] | undefined)?.includes(key as SettingKey));
    if (keys.includes('type') && !(block.type === 'paragraph' || block.type === 'codeBlock')) throw new Refusal('op_not_proposable', `${block.id} is a ${block.type}: only a paragraph and a code block turn into each other as a suggestion`);
    if (keys.length && holds(block)) return block;
    const chain = ancestors(this.doc, block.id);
    for (let at = chain.length - 1; at >= 0; at--) if (keys.length && holds(chain[at]!)) return chain[at]!;
    throw new Refusal('op_not_proposable', 'a suggested setting is a heading level, a code block, a list\'s kind or numbering, a task\'s tick, a toggle, a code block\'s language or a cell\'s header, alignment, colour or width, all on one block');
  }

  /** The text block right before this one, reading the tab in order. */
  private textBefore(id: string): Block | null {
    const texts = [...walk(this.doc.blocks)].map(place => place.block).filter(isText);
    const at = texts.findIndex(block => block.id === id);
    return at > 0 ? texts[at - 1]! : null;
  }

  /**
   * Makes suggestion `id`'s change (verdict `accept`) or leaves the doc as it was without it, and its parts plain. Accepted: what
   * it adds stays, what it strikes goes, its words take their format changes, its joins are made. Rejected: what it adds
   * goes, and the words of a paragraph break it made go back onto the end of the text block before. Answers what the
   * undo journal keeps of the blocks before (beforeDecide).
   */
  private settle(id: string, verdict: string): ReturnType<typeof beforeDecide> {
    const accept = verdict === 'accept';
    const taken = beforeDecide(this.doc.blocks, id, this.doc.suggestions);
    // A block's kind is read while its words still carry the suggestion: a break holds words it did not add.
    const marked = [...walk(this.doc.blocks)].filter(place => place.block.suggest?.id === id).map(place => ({ block: place.block, op: place.block.suggest!.op, broke: isBreak(place.block), written: !!place.block.suggest!.written }));
    const captions = accept ? keptCaptionIds(marked) : new Set<string>();
    const apart = new Set(accept ? breaksKeptApart(this.doc.blocks, id) : []);
    if (apart.size) this.notices.push({ code: 'kept_apart', suggestId: id, ids: [...apart] });
    // Struck blocks someone wrote in since stay, unstruck: what was written is compared before anything goes.
    const written = accept ? marked.filter(part => part.op === 'del' && part.written).map(part => part.block) : [];
    if (written.length) this.notices.push({ code: 'accept_kept', suggestId: id, ids: written.map(block => block.id), rows: written.every(block => block.type === 'tableRow') ? written.length : 0 });
    const keptWhole = new Set(written.flatMap(block => [...walk([block])].map(({ block: inner }) => inner.id)));
    for (const { block } of walk(this.doc.blocks)) {
      if (!block.inline) continue;
      const keepTyped = verdict === 'reject' && block.suggest?.id === id && block.suggest.op === 'del';
      const take = accept && !captions.has(block.id) && !keptWhole.has(block.id);
      block.inline = block.inline.filter(item => this.settleWord(item, id, take, keepTyped));
    }
    const emptied: Block[] = [];
    const rejoin: Block[] = [];
    for (const { block, op, broke } of marked) {
      delete block.suggest;
      if (captions.has(block.id)) continue;
      if (op.startsWith('set:')) {
        if (accept) this.setBlock(block, readSettingChanges(op) ?? {});
        continue;
      }
      if (op === 'wrap' || op === 'unwrap') {
        // A list's new items carry the wrap too: they go with the list.
        if ((op === 'wrap') !== accept && block.type !== 'listItem') this.lift(block);
        continue;
      }
      if (accept && op === 'del' && written.includes(block)) continue;
      if (accept ? op === 'join' && !apart.has(block.id) : broke) rejoin.push(block);
      else if (accept ? op === 'del' : op === 'ins') {
        const place = findBlock(this.doc, block.id);
        if (!place) continue;
        if (accept && block.type === 'figure') {
          this.captionsStay(block);
          continue;
        }
        place.siblings.splice(place.index, 1);
        this.retired.push(...subtreeIds(block));
        if (place.parent) emptied.push(place.parent);
      }
    }
    // Last first: a block joins the one before it, which may be joining too.
    for (const block of rejoin.reverse()) {
      const into = this.textBefore(block.id);
      if (into) this.joinBlocks(into, block);
    }
    for (const parent of emptied) if (findBlock(this.doc, parent.id)) this.prune(parent);
    if (accept) for (const { block } of [...walk(this.doc.blocks)]) if (block.type === 'figure' && !this.holdsPicture(block)) this.captionsStay(block);
    return taken;
  }

  /** Whether a captioned block's first line still holds what the caption is for. */
  private holdsPicture(figure: Block): boolean {
    const first = figure.children?.[0];
    return first?.type === 'embed' || !!first?.inline?.some(item => isAtom(item) && item.atom === 'media');
  }

  /** A captioned block whose picture goes: its caption lines stay, as text where it stood. */
  private captionsStay(figure: Block): void {
    const place = findBlock(this.doc, figure.id);
    if (!place) return;
    const [picture, ...captions] = figure.children ?? [];
    place.siblings.splice(place.index, 1, ...captions);
    this.retired.push(figure.id, ...(picture ? subtreeIds(picture) : []));
    if (place.parent) this.prune(place.parent);
  }

  /** A word of a suggestion being settled; false when it goes. */
  private settleWord(word: Inline, id: string, accept: boolean, keepTyped: boolean): boolean {
    if (word.suggest?.id !== id) return true;
    const { op } = word.suggest;
    delete word.suggest;
    if (keepTyped && op === 'ins') return true;
    if (op === (accept ? 'del' : 'ins')) {
      this.retired.push(word.id);
      return false;
    }
    if (accept) {
      const settings = readSettingChanges(op);
      if (settings && isAtom(word)) word.attrs = attrsWithSettings(word.attrs, settings);
      else restyle(word, marksWithChanges(word.marks, readFormatChanges(op) ?? []));
    }
    return true;
  }
}

/** The caption lines of the captioned blocks a deletion takes: accepted, they stay as text (and keep their words). */
function keptCaptionIds(marked: ReadonlyArray<{ block: Block; op: string }>): Set<string> {
  const figures = marked.filter(({ block, op }) => op === 'del' && block.type === 'figure').map(({ block }) => block);
  return new Set(figures.flatMap(figure => (figure.children ?? []).slice(1).flatMap(line => subtreeIds(line))));
}

/** Puts marks on a word; none at all leaves it without. */
function restyle(word: Inline, marks: Marks | undefined): void {
  word.marks = marks;
  if (!marks) delete word.marks;
}

/** The colour a mark spec asks for when only the page's colour menu sets it. */
function pageOnlyColor(spec: unknown, mark: keyof typeof PAGE_ONLY_COLORS): string | undefined {
  const asked = colorAskedOf(spec, mark);
  const name = asked === null ? undefined : mark === 'textColor' ? textColorOf(asked.color) : highlightColorOf(asked.color);
  return name !== undefined && (PAGE_ONLY_COLORS[mark] as readonly string[]).includes(name) ? String(asked!.color) : undefined;
}

/** Words an agent writes in a colour only the page's colour menu sets are refused, as a format op asking for it is. */
function refusePageOnlyColors(blocks: Block[]): void {
  for (const { block } of walk(blocks))
    for (const item of block.inline ?? []) {
      const marks = isAtom(item) ? undefined : item.marks;
      if (marks?.textColor !== undefined) refuseUnknownMark({ type: 'textColor', color: marks.textColor }, true);
      if (marks?.highlight) refuseUnknownMark({ type: 'highlight', color: marks.highlight }, true);
    }
}

/** A mark the page could not show is refused before any word changes: a colour it lacks, or a spec it cannot read. */
function refuseUnknownMark(spec: unknown, byAgent: boolean): void {
  const text = unknownTextColor(spec) ?? (byAgent ? pageOnlyColor(spec, 'textColor') : undefined);
  if (text !== undefined) throw new Refusal('bad_op', `textColor takes "color": red, yellow, green, teal or purple (got ${JSON.stringify(text)}); remove [{"type": "textColor"}] takes it off`);
  const asked = colorAskedOf(spec, 'highlight');
  if (asked !== null && (highlightColorOf(asked.color) === undefined || (byAgent && pageOnlyColor(spec, 'highlight') !== undefined))) {
    throw new Refusal('bad_op', `highlight takes "color": yellow (the default), green, blue, pink, purple or grey (got ${JSON.stringify(String(asked.color))})`);
  }
  applyMark(undefined, spec, true);
}

/** What each block struck whole holds, to tell after a plain edit whether someone wrote in it. */
function struckWords(blocks: Block[]): Map<string, string> {
  const held = new Map<string, string>();
  for (const { block } of walk(blocks)) {
    if (block.suggest?.op !== 'del' || block.suggest.written) continue;
    // Adding words to the deletion itself is still a proposal, not a plain edit that protects the block.
    const deletion = block.suggest.id;
    const parts = [...walk([block])].map(({ block: inner }) => {
      const visible = inner.inline?.filter(item => item.suggest?.id !== deletion || item.suggest.op !== 'ins');
      return [inner.id, inner.type, inner.attrs, visible];
    });
    held.set(block.id, JSON.stringify(parts));
  }
  return held;
}

/** Blocks struck whole that a plain write wrote in: accepting their deletion keeps them. */
function markWrittenIn(before: Block[], after: Block[]): void {
  const was = struckWords(before);
  if (!was.size) return;
  const now = struckWords(after);
  for (const { block } of walk(after)) {
    const words = was.get(block.id);
    if (words !== undefined && block.suggest?.op === 'del' && now.get(block.id) !== words) block.suggest.written = true;
  }
}
