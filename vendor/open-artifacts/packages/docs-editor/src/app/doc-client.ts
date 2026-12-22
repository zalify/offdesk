/**
 * The page's side of the doc: its writing session, one sync per open tab, and the doc's name, tabs and dropdown lists
 * as the server announces them.
 */
import type { DocState, Session as WriteSession } from '@openartifactsai/docs-core';
import { type DocCapability, isArtifactError } from '@openartifactsai/runtime';
import type { DocCallAnswer, DocEnum, DocFile, DocFrame, DocMember, DocProject, DocSessionResponse } from '@openartifactsai/runtime/doc-api';
import { announce } from '@openartifactsai/editor-kit';
import { showNotice } from '../suggest/store.ts';
import { TabBinding } from '../editor/binding.ts';
import { type DocTransport, type ShadowCause, TabSync } from '../sync/tab-sync.ts';
import { type OwnRun, type PutBack, ownRuns, putBackOps, takenRuns } from '../sync/kept-text.ts';
import { learnNames } from './people.ts';
import { getDocs, orderedTabs, setDocs, useDocs } from './store.ts';
import { markTabChanged } from '../tabs/changed.ts';

type Json = Record<string, unknown>;

/** Hears words of the person's an agent's write took out, with what puts them back (null: the tab is still saving). */
export type TakenListener = (runs: readonly OwnRun[], putBack: (runs: readonly OwnRun[]) => PutBack | null) => void;

const takenListeners = new Set<TakenListener>();

/** Hears words of the person's that an agent's write took out. */
export function onTakenText(listener: TakenListener): () => void {
  takenListeners.add(listener);
  return () => takenListeners.delete(listener);
}

const withdrawnListeners = new Set<(ids: readonly string[]) => void>();

/** Hears the suggestions an agent's write withdrew. */
export function onAgentWithdrew(listener: (ids: readonly string[]) => void): () => void {
  withdrawnListeners.add(listener);
  return () => withdrawnListeners.delete(listener);
}

/** Words the person typed this recently are ones an agent's write may not have seen. */
const JUST_TYPED_MS = 5 * 60_000;

/** How long the page waits for its writes to land before it goes on without them (a comment naming typed words). */
export const SETTLE_MS = 3_000;

/** How often, while a tab can't save, the page asks its server whether it is back or no longer has the page open. */
export const PROBE_MS = 2_000;

export interface OpenTab {
  id: string;
  sync: TabSync;
  binding: TabBinding;
}

export interface ShadowListener {
  (tab: string, doc: DocState, cause: ShadowCause): void;
}

export class DocClient {
  readonly doc: DocCapability;
  /** The writing session every tab's sync shares; renewed in place. */
  readonly writer: WriteSession;
  /** Per tab, the person's words in blocks an agent's write named, until that write is read. */
  private readonly watched = new Map<string, OwnRun[]>();
  private readonly opening = new Map<string, Promise<OpenTab>>();
  private readonly open = new Map<string, OpenTab>();
  private readonly shadowListeners = new Set<ShadowListener>();
  private readonly answerListeners = new Set<(tab: string, answer: DocCallAnswer & Json, ops: Json[]) => void>();
  private stopFrames: () => void = () => undefined;
  private calls = 0;
  private renewing: Promise<boolean> | null = null;
  private checkingGone: Promise<boolean> | null = null;
  private probe: ReturnType<typeof setTimeout> | null = null;
  /** Every session this page has written under. */
  private readonly sessions = new Set<string>();
  /** Whether this page wrote the character or block with that id. */
  wroteHere(id: string): boolean {
    const dot = id.lastIndexOf('.');
    return dot > 0 && this.sessions.has(id.slice(0, dot));
  }
  /** The session may write; the doc's lock may still keep it from writing. */
  private mayWrite = false;

  private constructor(doc: DocCapability, started: DocSessionResponse) {
    this.doc = doc;
    this.writer = { sess: started.sess ?? 'reader', next: started.next };
    this.sessions.add(this.writer.sess);
    this.adopt(started);
  }

  static async start(doc: DocCapability): Promise<DocClient> {
    const client = new DocClient(doc, await doc.session());
    client.stopFrames = doc.onFrame(frame => client.heard(frame));
    return client;
  }

  get writable(): boolean {
    return getDocs().writable;
  }

  /** A tab's sync and binding, opened on first use. */
  tab(id: string): Promise<OpenTab> {
    const known = this.opening.get(id);
    if (known) return known;
    const made = this.openTab(id);
    this.opening.set(id, made);
    made.catch(() => this.opening.delete(id));
    return made;
  }

  /** A tab that is open already. */
  openTabOf(id: string): OpenTab | null {
    return this.open.get(id) ?? null;
  }

  onShadow(listener: ShadowListener): () => void {
    this.shadowListeners.add(listener);
    return () => this.shadowListeners.delete(listener);
  }

  onAnswer(listener: (tab: string, answer: DocCallAnswer & Json, ops: Json[]) => void): () => void {
    this.answerListeners.add(listener);
    return () => this.answerListeners.delete(listener);
  }

  /** A call on the doc itself (its name, tabs, dropdown lists). Rejects with the refusal's words when it is denied. */
  async call(request: { member: DocMember } | { batch: DocMember[] }): Promise<Json> {
    const answer = await this.doc.call({ sess: this.writer.sess, opId: `${this.writer.sess}.p${++this.calls}`, ...request });
    if (answer.verdict === 'deny') {
      if (answer.reason === 'not_your_session' && (await this.renew())) return this.call(request);
      throw new CallDenied(answer.reason, answer.detail);
    }
    return answer as Json;
  }

  /** Lets every write sent so far land. */
  async settled(): Promise<void> {
    await Promise.all([...this.open.values()].map(tab => tab.sync.settled()));
  }

  /** Lets every write sent so far land, waiting at most `ms`: a server that can't be reached holds nothing up. */
  async settledWithin(ms: number = SETTLE_MS): Promise<void> {
    let timer: ReturnType<typeof setTimeout> | undefined;
    await Promise.race([this.settled(), new Promise<void>(done => (timer = setTimeout(done, ms)))]);
    clearTimeout(timer);
  }

  stop(): void {
    this.stopFrames();
    for (const tab of this.open.values()) {
      tab.sync.stop();
      tab.binding.detach();
    }
    this.open.clear();
    this.opening.clear();
  }

  private async openTab(id: string): Promise<OpenTab> {
    const file = await listedFile(id);
    if (!file) throw new Error(`no tab ${id}`);
    const read = await this.doc.read(id);
    const transport: DocTransport = {
      call: request => this.doc.call(request),
      read: tab => this.doc.read(tab),
      renew: () => this.renew(),
      gone: error => this.gone(error),
    };
    let binding: TabBinding | null = null;
    const sync = new TabSync(
      {
        tab: id,
        node: file.content.id,
        session: this.writer,
        transport,
        events: {
          shadow: (doc, cause) => {
            binding?.showShadow(doc);
            if (cause === 'remote') this.checkTaken(id, doc);
            for (const listener of this.shadowListeners) listener(id, doc, cause);
          },
          status: status => {
            setDocs(state => ({ saving: { ...state.saving, [id]: status } }));
            this.watchSaving();
          },
          suggestions: suggestions => {
            learnNames(Object.fromEntries(suggestions.flatMap(suggestion => (suggestion.name ? [[suggestion.by, suggestion.name]] : []))));
            setDocs(state => ({ suggestions: { ...state.suggestions, [id]: suggestions } }));
          },
          answered: (answer, ops) => {
            for (const listener of this.answerListeners) listener(id, answer, ops);
          },
        },
      },
      read,
    );
    binding = new TabBinding(sync, {
      writable: this.writable,
      events: {
        failed() {
          const line = 'That isn’t supported yet, so it wasn’t saved.';
          showNotice(line);
          announce(line);
        },
      },
    });
    const open = { id, sync, binding };
    this.open.set(id, open);
    return open;
  }

  private heard(frame: DocFrame): void {
    switch (frame.kind) {
      case 'tab': {
        if (frame.by === 'agent') markTabChanged(frame.tab);
        if (frame.by === 'agent' && frame.withdrawn?.length) for (const listener of withdrawnListeners) listener(frame.withdrawn);
        const open = this.open.get(frame.tab);
        // The person's own words in the blocks an agent's write names, to see once it is read whether it took them out.
        // A frame already read is in the shadow: its words are gone from it by now.
        if (open && frame.by === 'agent' && frame.blocks?.length && frame.rev > open.sync.serverRev) {
          // Words that reached the server after the rev the write read went unseen; without one, words just typed.
          const base = frame.base;
          const unseen = base !== undefined ? (char: string) => open.sync.madeAfter(char, base) : (char: string) => open.sync.madeWithin(char, JUST_TYPED_MS);
          const runs = ownRuns(open.sync.shadow, frame.blocks, unseen);
          if (runs.length) this.watched.set(frame.tab, [...(this.watched.get(frame.tab) ?? []), ...runs]);
        }
        open?.sync.heard(frame);
        return;
      }
      case 'project':
        this.setProject(frame.project);
        return;
      case 'enums':
        this.setEnums(frame.enums);
        return;
      case 'stream':
        void this.reconnected();
        return;
    }
  }

  /** After an agent's write is read: offers back the person's words it took out. */
  private checkTaken(tab: string, doc: DocState): void {
    const runs = this.watched.get(tab);
    if (!runs) return;
    this.watched.delete(tab);
    const taken = takenRuns(runs, doc);
    if (taken.length) for (const listener of takenListeners) listener(taken, chosen => this.putBack(tab, chosen));
  }

  /** Puts taken words back where they stood: null while the tab is still saving. */
  private putBack(tab: string, runs: readonly OwnRun[]): PutBack | null {
    const open = this.open.get(tab);
    if (!open || !this.writable) return 'failed';
    if ((getDocs().saving[tab] ?? 'saved') !== 'saved') return null;
    const plan = putBackOps(runs, open.sync.shadow);
    if ('outcome' in plan) return plan.outcome;
    try {
      open.sync.write(plan.ops);
      return 'laid';
    } catch {
      return 'failed';
    }
  }

  /** The event stream opened again: the session may be gone, and writes may have been missed. */
  private async reconnected(): Promise<void> {
    await this.renew();
    for (const tab of this.open.values()) tab.sync.reconnected();
  }

  /**
   * Whether a rejected call means the page's server no longer has this page open: it said `not_found`, and so does
   * its session. A server that still has the page answers the session (the call named something gone, such as a tab);
   * one that can't be reached answers nothing, and is tried again. Once gone, every open tab stops.
   */
  private async gone(error: unknown): Promise<boolean> {
    if (getDocs().outdated) return true;
    if (!isArtifactError(error, 'not_found')) return false;
    this.checkingGone ??= (async () => {
      try {
        await this.doc.session();
        return false;
      } catch (answer) {
        return isArtifactError(answer, 'not_found');
      } finally {
        this.checkingGone = null;
      }
    })();
    if (!(await this.checkingGone)) return false;
    this.outdated();
    return true;
  }

  /** The page's server no longer has this page open: every open tab stops, and the page says to reload. */
  private outdated(): void {
    if (getDocs().outdated) return;
    const open = [...this.open.values()];
    for (const tab of open) tab.sync.closed();
    setDocs({ outdated: { kept: open.every(tab => tab.sync.keepsEdits) } });
  }

  /**
   * While a tab can't save, asks the server every {@link PROBE_MS} whether it answers: a tab waiting out a long retry
   * sends at once when it does, and the page learns at once when the server came back without the page open (a
   * restart), instead of after its longest wait.
   */
  private watchSaving(): void {
    const waiting = () => !getDocs().outdated && Object.values(getDocs().saving).some(status => status === 'unsaved' || status === 'reconnecting');
    if (this.probe || !waiting()) return;
    this.probe = setTimeout(async () => {
      try {
        await this.doc.session();
        for (const tab of this.open.values()) tab.sync.retryNow();
      } catch (error) {
        if (isArtifactError(error, 'not_found')) this.outdated();
      }
      this.probe = null;
      this.watchSaving();
    }, PROBE_MS);
  }

  /** Loads the page again once its edits are in the write-ahead log, so the page that opens sends them. */
  async reload(): Promise<void> {
    await Promise.all([...this.open.values()].map(tab => tab.sync.logged()));
    location.reload();
  }

  /** Takes the session again: the same one while the server still holds it, else a new one. */
  private renew(): Promise<boolean> {
    this.renewing ??= (async () => {
      try {
        const answer = await this.doc.session();
        if (answer.sess === this.writer.sess) this.writer.next = Math.max(this.writer.next, answer.next);
        else if (answer.sess) {
          this.writer.sess = answer.sess;
          this.writer.next = answer.next;
          this.sessions.add(answer.sess);
        }
        this.adopt(answer);
        return answer.sess !== null;
      } catch {
        return false;
      } finally {
        this.renewing = null;
      }
    })();
    return this.renewing;
  }

  private adopt(answer: DocSessionResponse): void {
    learnNames(answer.people);
    this.mayWrite = answer.writable && answer.sess !== null;
    setDocs({ me: answer.me, commentable: answer.commentable });
    this.setProject(answer.project);
  }

  /** Writable while the session may write and no owner locked the doc. */
  private applyWritable(): void {
    const writable = this.mayWrite && !getDocs().project?.locked;
    if (getDocs().writable !== writable) setDocs({ writable });
    for (const tab of this.open.values()) tab.binding.setWritable(writable);
  }

  private setProject(project: DocProject): void {
    const enums = project.enums ?? getDocs().project?.enums ?? [];
    const next = { ...project, enums };
    const active = getDocs().activeTab;
    const files = orderedTabs(next.files);
    const stillThere = active && files.some(file => file.id === active);
    const live = new Set(files.map(file => file.id));
    setDocs(state => ({
      project: next,
      saving: Object.fromEntries(Object.entries(state.saving).filter(([tab]) => live.has(tab))),
      suggestions: Object.fromEntries(Object.entries(state.suggestions).filter(([tab]) => live.has(tab))),
      ...(stillThere ? {} : { activeTab: files[0]?.id ?? null }),
    }));
    this.applyWritable();
    for (const [id, tab] of this.open) {
      if (files.some(file => file.id === id)) continue;
      tab.sync.stop();
      tab.binding.detach();
      this.open.delete(id);
      this.opening.delete(id);
    }
  }

  private setEnums(enums: DocEnum[]): void {
    const project = getDocs().project;
    if (!project) return;
    const byId = new Map(project.enums.map(item => [item.id, item]));
    for (const item of enums) byId.set(item.id, item);
    setDocs({ project: { ...project, enums: [...byId.values()] } });
  }
}

export class CallDenied extends Error {
  readonly reason: string;
  constructor(reason: string, detail: string) {
    super(detail || reason);
    this.reason = reason;
  }
}

let current: DocClient | null = null;

export const docClient = (): DocClient => {
  if (!current) throw new Error('the doc is not open yet');
  return current;
};

/** The doc's client, or `null` before the doc is open. */
export const maybeDocClient = (): DocClient | null => current;

export const setDocClient = (client: DocClient) => {
  current = client;
};

const LISTING_WAIT_MS = 5000;

/** The tab `id` once the doc lists it: a tab just made may be named before the doc's new listing arrives. */
function listedFile(id: string): Promise<DocFile | null> {
  const find = () => getDocs().project?.files.find(item => item.id === id) ?? null;
  const now = find();
  if (now) return Promise.resolve(now);
  return new Promise(resolve => {
    const timer = setTimeout(() => {
      stop();
      resolve(find());
    }, LISTING_WAIT_MS);
    const stop = useDocs.subscribe(() => {
      const file = find();
      if (!file) return;
      clearTimeout(timer);
      stop();
      resolve(file);
    });
  });
}
