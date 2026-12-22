/**
 * Comment threads of a frame artifact, in the shared `comments.json` format
 * (version 1) the other Open Artifacts types write:
 * `{version: 1, next, threads: [{id: 'c_…', n, anchor, label, detail?, location, status, agent?, createdAt, updatedAt,
 * resolvedAt?, messages: [{id: 'm_…', author: {kind, name}, text, at, editedAt?, to?, reactions?, assignee?,
 * annotation?}]}]}`.
 *
 * Each thread has a stable number `n` (`#12` on its pin), taken from the file's `next` counter when it is made and
 * never reused. A file written before numbers numbers its threads in the order they were made, the same way on every
 * read, and keeps those numbers from its next write on.
 *
 * A message may carry an annotation (the marks a person drew, `@openartifactsai/protocol`'s `CommentAnnotation`). Its
 * picture is not in `comments.json`: it is `_comments/<message id>/marked.png` (and `thumb.webp`), written through a
 * temp file when the message is saved and removed with the message or its thread. A link at `_comments` that leads out
 * of the artifact folder is refused, as a link at `comments.json` is.
 *
 * An original page anchors a comment with its own object; it is kept whole
 * under `location.custom` and `anchor` is its stable JSON text, so the page
 * gets back exactly what it gave. Writes take `comments.json.lock` (O_EXCL)
 * and replace the file through a dot temp file; the file exists only once
 * there is a thread. A store whose process is the only writer of the folder
 * (`lock: 'process'`, a host's own storage) locks within the process instead,
 * never waits on a file, and removes a lock file a crash left behind.
 */

import {
  ANNOTATION_DIR,
  ANNOTATION_LIMITS,
  ANNOTATION_PICTURE_FILE,
  ANNOTATION_THUMB_FILE,
  annotationPicturePath,
  findCommentThread,
  isAnnotationMessageId,
  isWebp,
  pngSize,
  readAnnotationInput,
  readCommentPlace,
  readStoredAnnotation,
  type AgentAnnotation,
  type CommentAnnotation,
  type WakeThread,
} from '@openartifactsai/protocol';
import { randomBytes } from 'node:crypto';
import { closeSync, existsSync, mkdirSync, openSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { FrameError, LINK_GUARD, type PathGuard } from './files.ts';
import type { Author, CommentMessage, ThreadAgentState, Thread } from './page-values.ts';

export type { Author, MessageReaction, CommentMessage, ThreadAgentState, Thread } from './page-values.ts';

export const COMMENTS_FILE = 'comments.json';
export const TEXT_MAX = 10_000;
const LOCK_STALE_MS = 10_000;
const LOCK_WAIT_MS = 5_000;

export const AGENT_AUTHOR: Readonly<Author> = Object.freeze({ kind: 'agent', name: 'agent' });

/** At most this many recipients on a message: the 32 people a comment may name, and the agent. */
const TO_MAX = 33;
/** The longest emoji a reaction may be (a sequence with modifiers). */
const EMOJI_MAX = 32;

interface CommentsDoc {
  version: 1;
  /** The number the next new thread takes. */
  next?: number;
  threads: Thread[];
}

/** An annotation a page sent, checked, with its picture decoded: what {@link CommentStore} keeps of it. */
interface PreparedAnnotation {
  annotation: Omit<CommentAnnotation, 'picture' | 'capturedAt'>;
  picture?: { png: Buffer; thumb?: Buffer; width: number; height: number };
}

/** What `create` and `addMessage` take as an annotation: `CommentAnnotationInput`, unchecked. */
export type AnnotationArg = unknown;

/**
 * Numbers the threads that have no number yet (a file written before numbers, or by an older writer), in the order
 * they were made, from past the highest number there and the file's `next`; a number two threads share stays with the
 * first. Every read of the same file gives the same numbers, and the next write keeps them.
 */
function numberThreads(doc: CommentsDoc): void {
  const taken = new Set<number>();
  let top = 0;
  const unnumbered: { thread: Thread; index: number }[] = [];
  doc.threads.forEach((thread, index) => {
    if (!thread || typeof thread !== 'object') return;
    const n = thread.n;
    if (typeof n === 'number' && Number.isSafeInteger(n) && n > 0 && !taken.has(n)) {
      taken.add(n);
      top = Math.max(top, n);
    } else unnumbered.push({ thread, index });
  });
  const given = typeof doc.next === 'number' && Number.isSafeInteger(doc.next) && doc.next > 0 ? doc.next : 1;
  let next = Math.max(given, top + 1);
  unnumbered.sort((a, b) => String(a.thread.createdAt ?? '').localeCompare(String(b.thread.createdAt ?? '')) || a.index - b.index);
  for (const { thread } of unnumbered) thread.n = next++;
  doc.next = next;
}

/** Checks an annotation a page sent and decodes its picture; throws `invalid_argument` with what is wrong. */
function prepareAnnotation(value: AnnotationArg): PreparedAnnotation | undefined {
  if (value === undefined || value === null) return undefined;
  const read = readAnnotationInput(value);
  if (!read.ok) throw new FrameError('invalid_argument', `annotation: ${read.error}`);
  if (!read.picture) return { annotation: read.annotation };
  const png = Buffer.from(read.picture.png, 'base64');
  const size = pngSize(png);
  if (!size) throw new FrameError('invalid_argument', 'annotation: the picture is not a PNG.');
  if (size.width !== read.picture.width || size.height !== read.picture.height) {
    throw new FrameError('invalid_argument', `annotation: the picture is ${size.width}×${size.height}, not ${read.picture.width}×${read.picture.height} as given.`);
  }
  const thumb = read.picture.thumb === undefined ? undefined : Buffer.from(read.picture.thumb, 'base64');
  if (thumb && !isWebp(thumb) && !pngSize(thumb)) throw new FrameError('invalid_argument', 'annotation: the thumbnail is not a WebP or PNG.');
  return { annotation: read.annotation, picture: { png, ...(thumb ? { thumb } : {}), width: size.width, height: size.height } };
}

/** Whether a message's annotation draws something or carries a picture: such a message may have no words. */
const marksSomething = (prepared: PreparedAnnotation | undefined): boolean => !!prepared && (prepared.annotation.marks.length > 0 || !!prepared.picture);

/** The pictures `doc` keeps, counted by the messages that name one. */
const pictureCount = (doc: CommentsDoc): number =>
  doc.threads.reduce((sum, thread) => sum + (Array.isArray(thread?.messages) ? thread.messages.filter((m) => !!m?.annotation?.picture).length : 0), 0);

/** The media type of a picture's bytes. */
export function pictureContentType(bytes: Uint8Array): string {
  return pngSize(bytes) ? 'image/png' : isWebp(bytes) ? 'image/webp' : 'application/octet-stream';
}

/**
 * How a {@link CommentStore} keeps two writes apart: `file`, the O_EXCL lock file every process honours (the agent's
 * CLI and the type server write the same folder); `process`, within this process alone, for a store whose process is
 * the only writer (no file is made, and nothing waits).
 */
export type CommentLock = 'file' | 'process';

/** Files being written under the `process` lock, by path: a write that comes back to the same file while it runs. */
const writing = new Set<string>();

const newId = (prefix: string): string => `${prefix}${randomBytes(5).toString('hex')}`;
const now = (): string => new Date().toISOString();

/** What a checked {@link CommentStore.move} compares: the anchor the mover saw, who moves it, and whether they own the artifact. */
export interface CommentMoveCheck {
  from: string;
  by: Author;
  owner: boolean;
}

interface PageSend {
  operation: string;
  sender: string;
}

/** Associate the saved message with its send in the same locked write. */
function startDelivery(thread: Thread, send: PageSend, message?: CommentMessage): void {
  if (message) message.submission = send.operation;
  thread.delivery = { ...send, commentId: (message ?? thread.messages.at(-1)!).id, state: 'unknown' };
  // Keep the earlier receipt on disk until this send has a receipt of its own.
}

export class CommentStore {
  readonly root: string;
  readonly file: string;

  readonly lock: CommentLock;
  private readonly guard: PathGuard;

  /** `guard`: how it keeps inside the artifact folder (default {@link LINK_GUARD}: links followed). */
  constructor(root: string, options: { lock?: CommentLock; guard?: PathGuard } = {}) {
    this.root = root;
    this.file = join(root, COMMENTS_FILE);
    this.lock = options.lock ?? 'file';
    this.guard = options.guard ?? LINK_GUARD;
    // The only writer: a lock file here was left by a write that never finished (a crash), and nobody holds it.
    if (this.lock === 'process') rmSync(`${this.file}.lock`, { force: true });
  }

  /** The file's text as it is on disk (history compares it); throws when there is none or it leads out of the folder. */
  readText(): string {
    if (!this.guard.inside(this.root, this.file)) throw new FrameError('read_only_path', `${COMMENTS_FILE} leads out of the artifact folder (a link).`, 403);
    return readFileSync(this.file, 'utf8');
  }

  load(): CommentsDoc {
    try {
      // A comments.json that is a link to a file outside the artifact folder is not read (and a write replaces the link).
      if (!this.guard.inside(this.root, this.file)) return { version: 1, next: 1, threads: [] };
      const doc = JSON.parse(readFileSync(this.file, 'utf8')) as Partial<CommentsDoc> | null;
      if (doc && Array.isArray(doc.threads)) {
        const out: CommentsDoc = { ...doc, version: 1, threads: doc.threads };
        numberThreads(out);
        return out;
      }
    } catch {
      // none yet, or unreadable: an empty list
    }
    return { version: 1, next: 1, threads: [] };
  }

  threads({ all = false }: { all?: boolean } = {}): Thread[] {
    const list = this.load().threads.filter((t) => all || t.status !== 'resolved');
    return list.sort((a, b) => String(a.createdAt).localeCompare(String(b.createdAt)));
  }

  openCount(): number {
    return this.load().threads.filter((t) => t.status !== 'resolved').length;
  }

  find(doc: CommentsDoc, idOrPrefix: unknown): Thread {
    return findCommentThread(doc.threads, String(idOrPrefix ?? ''), (code, message, status) => new FrameError(code, message, status));
  }

  /** Runs `fn(doc)` under the lock and writes the result back. */
  mutate<T>(fn: (doc: CommentsDoc) => T): T {
    if (this.lock === 'process') {
      // A write runs to its end in one turn of this process, so the only other writer can be `fn` itself.
      if (writing.has(this.file)) throw new FrameError('unavailable', 'comments.json is being written.', 409);
      writing.add(this.file);
      try {
        return this.write(fn);
      } finally {
        writing.delete(this.file);
      }
    }
    const lock = `${this.file}.lock`;
    const started = Date.now();
    let fd: number;
    for (;;) {
      try {
        fd = openSync(lock, 'wx');
        break;
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error;
        try {
          if (Date.now() - statSync(lock).mtimeMs > LOCK_STALE_MS) {
            rmSync(lock, { force: true });
            continue;
          }
        } catch {
          continue;
        }
        if (Date.now() - started > LOCK_WAIT_MS) throw new FrameError('unavailable', 'comments.json is locked by another writer.', 409);
        Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 25);
      }
    }
    try {
      return this.write(fn);
    } finally {
      closeSync(fd);
      rmSync(lock, { force: true });
    }
  }

  /** Reads, applies `fn` and replaces the file (the caller holds the lock). */
  private write<T>(fn: (doc: CommentsDoc) => T): T {
    const doc = this.load();
    const out = fn(doc);
    if (doc.threads.length || existsSync(this.file)) {
      const tmp = join(this.root, `.${COMMENTS_FILE}.${randomBytes(4).toString('hex')}.tmp`);
      writeFileSync(tmp, `${JSON.stringify({ version: 1, next: doc.next, threads: doc.threads }, null, 2)}\n`, { flag: 'wx' });
      try {
        renameSync(tmp, this.file);
      } catch (error) {
        rmSync(tmp, { force: true });
        throw error;
      }
    }
    return out;
  }

  create(input: { anchor?: unknown; label?: unknown; detail?: unknown; location?: unknown; text: unknown; to?: unknown; assignee?: unknown; author?: Author; send?: PageSend; annotation?: AnnotationArg }): Thread {
    const prepared = prepareAnnotation(input.annotation);
    const body = checkText(input.text, marksSomething(prepared));
    const to = checkTo(input.to);
    const author = input.author ?? { ...AGENT_AUTHOR };
    const assignee = input.assignee === undefined || input.assignee === null ? undefined : checkAssignee(input.assignee, author);
    const messageId = newId('m_');
    return this.withPictures(messageId, prepared, () =>
      this.mutate((doc) => {
        const at = now();
        const annotation = prepared ? this.keepAnnotation(doc, messageId, prepared, at) : undefined;
        const n = doc.next ?? 1;
        doc.next = n + 1;
        const thread: Thread = {
          id: newId('c_'),
          n,
          anchor: typeof input.anchor === 'string' ? input.anchor : JSON.stringify(input.anchor ?? null),
          label: typeof input.label === 'string' && input.label ? input.label.slice(0, 200) : 'the page',
          ...(typeof input.detail === 'string' && input.detail ? { detail: input.detail.slice(0, 2000) } : {}),
          location: isObject(input.location) ? input.location : {},
          status: 'open',
          createdAt: at,
          updatedAt: at,
          messages: [{ id: messageId, author, text: body, at, ...(to ? { to } : {}), ...(assignee !== undefined ? { assignee } : {}), ...(annotation ? { annotation } : {}) }],
        };
        if (input.send) startDelivery(thread, input.send, thread.messages[0]);
        doc.threads.push(thread);
        return thread;
      }),
    );
  }

  addMessage(
    threadId: unknown,
    author: Author,
    text: unknown,
    { resolve = false, to, assignee, send, annotation: given }: { resolve?: boolean; to?: unknown; assignee?: unknown; send?: PageSend; annotation?: AnnotationArg } = {},
  ): { thread: Thread; message: CommentMessage } {
    const prepared = prepareAnnotation(given);
    const body = checkText(text, marksSomething(prepared));
    const recipients = checkTo(to);
    const assigns = assignee === undefined ? undefined : checkAssignee(assignee, author);
    const messageId = newId('m_');
    return this.withPictures(messageId, prepared, () =>
      this.mutate((doc) => {
        const thread = this.find(doc, threadId);
        const at = now();
        const annotation = prepared ? this.keepAnnotation(doc, messageId, prepared, at) : undefined;
        const message: CommentMessage = {
          id: messageId,
          author,
          text: body,
          at,
          ...(recipients ? { to: recipients } : {}),
          ...(assigns !== undefined ? { assignee: assigns } : {}),
          ...(annotation ? { annotation } : {}),
        };
        thread.messages.push(message);
        if (send) startDelivery(thread, send, message);
        thread.updatedAt = at;
        if (author.kind === 'agent') {
          if (thread.agent?.unaskedAt) message.joined = true;
          const { unaskedAt: _answered, ...agent } = thread.agent ?? { status: 'replied' as const };
          thread.agent = { ...agent, status: 'replied', repliedAt: at };
          if (thread.delivery) thread.delivery.state = 'delivered';
          if (resolve) setStatus(thread, 'resolved', at, author);
        } else if (thread.status === 'resolved') {
          setStatus(thread, 'open', at);
        }
        return { thread, message };
      }),
    );
  }

  /**
   * Runs a write that may keep a new message's picture: a write that fails takes the picture folder it made with it, so
   * no folder is left that no message names.
   */
  private withPictures<T>(messageId: string, prepared: PreparedAnnotation | undefined, write: () => T): T {
    try {
      return write();
    } catch (error) {
      if (prepared?.picture) this.dropPictures([messageId]);
      throw error;
    }
  }

  /** The stored annotation of a new message: its picture written under `_comments/<id>/` (the caller holds the lock). */
  private keepAnnotation(doc: CommentsDoc, messageId: string, prepared: PreparedAnnotation, at: string): CommentAnnotation {
    const annotation: CommentAnnotation = { ...prepared.annotation, capturedAt: at };
    const picture = prepared.picture;
    if (!picture) return annotation;
    if (pictureCount(doc) >= ANNOTATION_LIMITS.pictures) {
      throw new FrameError('too_large', `This artifact keeps at most ${ANNOTATION_LIMITS.pictures} annotation pictures: delete annotated comments it no longer needs, or post this one without its picture.`);
    }
    const dir = this.pictureDir(messageId);
    mkdirSync(dir, { recursive: true });
    // Made through a link that appeared meanwhile: refused all the same.
    if (!this.guard.inside(this.root, join(dir, ANNOTATION_PICTURE_FILE))) throw this.linkOut();
    writeReplacing(join(dir, ANNOTATION_PICTURE_FILE), picture.png);
    if (picture.thumb) writeReplacing(join(dir, ANNOTATION_THUMB_FILE), picture.thumb);
    annotation.picture = { file: ANNOTATION_PICTURE_FILE, ...(picture.thumb ? { thumb: ANNOTATION_THUMB_FILE } : {}), width: picture.width, height: picture.height };
    return annotation;
  }

  private linkOut(): FrameError {
    return new FrameError('read_only_path', `${ANNOTATION_DIR}/ leads out of the artifact folder (a link).`, 403);
  }

  /** The folder of a message's picture, once its id is one a folder may have and the folder stays inside the artifact's. */
  private pictureDir(messageId: unknown): string {
    if (!isAnnotationMessageId(messageId)) throw new FrameError('invalid_argument', 'That is not a message id.');
    const dir = join(this.root, ANNOTATION_DIR, messageId);
    if (!this.guard.inside(this.root, join(dir, ANNOTATION_PICTURE_FILE))) throw this.linkOut();
    return dir;
  }

  /** Removes the picture folders of these messages; one that is not there, or not inside the folder, is left alone. */
  private dropPictures(messageIds: readonly unknown[]): void {
    for (const id of messageIds) {
      try {
        rmSync(this.pictureDir(id), { recursive: true, force: true });
      } catch {
        // Not a folder name, or behind a link out of the artifact folder: nothing of this artifact's to remove.
      }
    }
  }

  /**
   * The bytes of an annotated message's picture (`marked.png`) or thumbnail (`thumb.webp`), with their media type.
   * `not_found` when the thread, the message or that file is not there; only the two names are read.
   */
  readPicture(threadId: unknown, messageId: unknown, file: unknown): { bytes: Buffer; contentType: string } {
    if (file !== ANNOTATION_PICTURE_FILE && file !== ANNOTATION_THUMB_FILE) throw new FrameError('invalid_argument', `file is ${ANNOTATION_PICTURE_FILE} or ${ANNOTATION_THUMB_FILE}.`);
    if (!isAnnotationMessageId(messageId)) throw new FrameError('invalid_argument', 'That is not a message id.');
    const thread = this.find(this.load(), threadId);
    const message = thread.messages.find((m) => m.id === messageId);
    if (!message) throw new FrameError('not_found', `No message ${messageId} in thread ${thread.id}.`, 404);
    const picture = message.annotation?.picture;
    const named = file === ANNOTATION_PICTURE_FILE ? picture?.file === ANNOTATION_PICTURE_FILE : picture?.thumb === ANNOTATION_THUMB_FILE;
    if (!named) throw new FrameError('not_found', `Message ${messageId} has no ${file}.`, 404);
    const path = join(this.pictureDir(messageId), file);
    if (!this.guard.inside(this.root, path)) throw this.linkOut();
    let bytes: Buffer;
    try {
      bytes = readFileSync(path);
    } catch {
      throw new FrameError('not_found', `${annotationPicturePath(messageId, file)} is not there.`, 404);
    }
    return { bytes, contentType: pictureContentType(bytes) };
  }

  /** Changes the text (and recipients, when given) of `author`'s own message. */
  editMessage(threadId: unknown, messageId: unknown, author: Author, text: unknown, to?: unknown): Thread {
    const body = checkText(text);
    const recipients = to === undefined ? undefined : checkTo(to);
    return this.mutate((doc) => {
      const thread = this.find(doc, threadId);
      const message = findMessage(thread, messageId);
      if (!sameAuthor(message.author, author)) throw new FrameError('forbidden', 'Only its author edits a comment.', 403);
      const at = now();
      message.text = body;
      message.editedAt = at;
      if (to !== undefined) {
        if (recipients) message.to = recipients;
        else delete message.to;
      }
      thread.updatedAt = at;
      return thread;
    });
  }

  /** Adds (`on`) or takes back `author`'s `emoji` on a message; adding one already there changes nothing. */
  react(threadId: unknown, messageId: unknown, author: Author, emoji: unknown, on: boolean): Thread {
    if (typeof emoji !== 'string' || !emoji.trim() || emoji.length > EMOJI_MAX) throw new FrameError('invalid_argument', 'A reaction is one emoji.');
    return this.mutate((doc) => {
      const thread = this.find(doc, threadId);
      const message = findMessage(thread, messageId);
      const reactions = message.reactions ?? [];
      const mine = reactions.findIndex((r) => r.emoji === emoji && sameAuthor(r.author, author));
      if (on && mine < 0) reactions.push({ emoji, author, at: now() });
      if (!on && mine >= 0) reactions.splice(mine, 1);
      if (reactions.length) message.reactions = reactions;
      else delete message.reactions;
      return thread;
    });
  }

  setResolved(threadId: unknown, resolved: boolean, by?: Author): Thread {
    return this.mutate((doc) => {
      const thread = this.find(doc, threadId);
      setStatus(thread, resolved ? 'resolved' : 'open', now(), by);
      return thread;
    });
  }

  /**
   * Re-anchors a thread. With `check` (a pin dragged in the page), the move is refused unless the one moving it
   * started the thread or owns the artifact (403), and unless the thread is still open at the anchor the page saw,
   * `check.from` (409 `comment_changed`): someone else moved, resolved or deleted it first.
   */
  move(threadId: unknown, anchor: unknown, location?: unknown, check?: CommentMoveCheck): Thread {
    return this.mutate((doc) => {
      const thread = this.find(doc, threadId);
      if (check) {
        const first = thread.messages[0];
        if (!check.owner && !(first && sameAuthor(first.author, check.by))) throw new FrameError('forbidden', 'Only the person who started this comment, or the owner, can move it.', 403);
        if (thread.anchor !== check.from || thread.status !== 'open') throw new FrameError('comment_changed', 'This comment changed before it could be moved.', 409);
      }
      thread.anchor = typeof anchor === 'string' ? anchor : JSON.stringify(anchor ?? null);
      if (isObject(location)) thread.location = location;
      thread.updatedAt = now();
      return thread;
    });
  }

  /** Deletes one message, or the whole thread; the pictures of what is deleted go with it. */
  remove(threadId: unknown, messageId?: unknown): { deleted: 'message' | 'thread' } {
    let removed: string[] = [];
    const out = this.mutate((doc) => {
      const thread = this.find(doc, threadId);
      if (messageId) {
        removed = thread.messages.filter((m) => m.id === messageId).map((m) => m.id);
        thread.messages = thread.messages.filter((m) => m.id !== messageId);
        if (thread.messages.length) {
          thread.updatedAt = now();
          return { deleted: 'message' as const };
        }
      }
      removed = [...removed, ...thread.messages.map((m) => m.id)];
      doc.threads = doc.threads.filter((t) => t !== thread);
      return { deleted: 'thread' as const };
    });
    this.dropPictures(removed);
    return out;
  }

  /** Start one Page handoff. The saved comment is visible immediately, without promising delivery. */
  startDelivery(id: string, send: PageSend): Thread {
    return this.mutate((doc) => {
      const thread = this.find(doc, id);
      startDelivery(thread, send);
      return thread;
    });
  }

  /** A late receipt cannot replace a reply, a later send, or a thread someone has removed. */
  finishDelivery(sent: Thread, state: NonNullable<Thread['delivery']>['state'], via: string): Thread {
    return this.mutate((doc) => {
      const thread = doc.threads.find((t) => t.id === sent.id);
      if (!thread) return sent;
      if (
        thread.agent?.status !== sent.agent?.status ||
        thread.agent?.repliedAt !== sent.agent?.repliedAt ||
        thread.delivery?.operation !== sent.delivery?.operation ||
        thread.delivery?.sender !== sent.delivery?.sender ||
        thread.delivery?.state !== sent.delivery?.state ||
        thread.agent?.sentAt !== sent.agent?.sentAt
      ) return thread;
      const at = now();
      const sentAt = sent.delivery?.state === 'unknown' ? at : thread.agent?.sentAt ?? at;
      if (thread.delivery) thread.delivery.state = state;
      if (state === 'inbox') thread.agent = { status: 'pending', sentAt };
      else if (state === 'delivered') thread.agent = { status: 'delivered', sentAt, deliveredAt: at, via };
      // A refusal or an uncertain handoff says nothing about a previous send or reply.
      return thread;
    });
  }

  markDelivered(threadId: unknown, via: string): Thread {
    return this.mutate((doc) => {
      const thread = this.find(doc, threadId);
      const at = now();
      thread.agent = { status: 'delivered', sentAt: thread.agent?.sentAt ?? at, deliveredAt: at, via };
      return thread;
    });
  }

  /**
   * Marks the thread sent to the agent. `unasked`: a reply that does not ask the agent, sent because it already took
   * part in the thread; only such a thread can be, and it keeps its status (nothing waits on the agent). One the agent
   * had answered remembers it (`unaskedAt`), so the agent's next reply there is marked `joined`.
   */
  markSent(threadId: unknown, { unasked = false }: { unasked?: boolean } = {}): Thread {
    return this.mutate((doc) => {
      const thread = this.find(doc, threadId);
      if (!unasked) {
        thread.agent = { status: 'pending', sentAt: now() };
        return thread;
      }
      if (!thread.agent && !thread.messages.some((m) => m.author?.kind === 'agent')) {
        throw new FrameError('invalid_argument', 'Only a thread the agent took part in is sent to it without asking it.');
      }
      const agent: ThreadAgentState = thread.agent ?? { status: 'replied' };
      thread.agent = agent.status === 'replied' ? { ...agent, unaskedAt: now() } : agent;
      return thread;
    });
  }
}

function setStatus(thread: Thread, status: Thread['status'], at: string, by?: Author): void {
  thread.status = status;
  thread.updatedAt = at;
  if (status === 'resolved') {
    thread.resolvedAt = at;
    if (by) thread.resolvedBy = { ...by };
    else delete thread.resolvedBy;
  } else {
    delete thread.resolvedAt;
    delete thread.resolvedBy;
  }
}

function findMessage(thread: Thread, messageId: unknown): CommentMessage {
  const message = thread.messages.find((m) => m.id === messageId);
  if (!message) throw new FrameError('not_found', `No message ${String(messageId)} in thread ${thread.id}.`, 404);
  return message;
}

const sameAuthor = (a: Author | undefined, b: Author): boolean => a?.kind === b.kind && a.name === b.name;

/** The recipients a message names: short non-empty strings, without repeats; none is `undefined`. */
function checkTo(to: unknown): string[] | undefined {
  if (to === undefined || to === null) return undefined;
  if (!Array.isArray(to) || to.length > TO_MAX || !to.every((name) => typeof name === 'string' && name && name.length <= 200)) {
    throw new FrameError('invalid_argument', `to is a list of at most ${TO_MAX} names.`);
  }
  const names = [...new Set(to as string[])];
  return names.length ? names : undefined;
}

/** Who a person's message assigns the thread to (`null`: no one). Only people assign, and only people are assigned. */
function checkAssignee(assignee: unknown, author: Author): string | null {
  if (author.kind === 'agent') throw new FrameError('invalid_argument', 'Only a person assigns a thread.');
  if (assignee === null) return null;
  if (typeof assignee !== 'string' || !assignee.trim() || assignee.length > 200 || assignee === AGENT_AUTHOR.name) {
    throw new FrameError('invalid_argument', 'assignee is the name of a person, or null.');
  }
  return assignee;
}

/** A message's words; none (`''`) only when `marked` (its annotation draws something). */
function checkText(text: unknown, marked = false): string {
  if (marked && (text === undefined || text === null || (typeof text === 'string' && !text.trim()))) return '';
  if (typeof text !== 'string' || !text.trim()) throw new FrameError('invalid_argument', 'A comment needs text.');
  if (text.length > TEXT_MAX) throw new FrameError('invalid_argument', `A comment is at most ${TEXT_MAX} characters.`);
  return text;
}

function isObject(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}

/** Writes `bytes` to `file` through a temp file beside it, so a reader never sees half of it. */
function writeReplacing(file: string, bytes: Uint8Array): void {
  const tmp = `${file}.${randomBytes(4).toString('hex')}.tmp`;
  writeFileSync(tmp, bytes, { flag: 'wx' });
  try {
    renameSync(tmp, file);
  } catch (error) {
    rmSync(tmp, { force: true });
    throw error;
  }
}

/** A message's annotation as a page sees it: as stored, when it is well formed (a hand-edited file may hold anything). */
export function pageAnnotation(message: Pick<CommentMessage, 'annotation'>): CommentAnnotation | undefined {
  return message.annotation === undefined ? undefined : readStoredAnnotation(message.annotation);
}

/** How {@link agentView} names a picture. */
export interface AgentViewOptions {
  /**
   * The artifact folder on the computer the agent works on: a picture is then its absolute path there. Left out (a
   * hosted artifact), the path under the artifact folder (`_comments/<message id>/marked.png`).
   */
  root?: string;
}

/** A message's annotation as the agent reads it: `picture` is the file to open. */
export function agentAnnotation(message: Pick<CommentMessage, 'id' | 'annotation'>, options: AgentViewOptions = {}): AgentAnnotation | undefined {
  const stored = pageAnnotation(message);
  if (!stored) return undefined;
  const { picture, ...rest } = stored;
  if (!picture || !isAnnotationMessageId(message.id)) return rest;
  return { ...rest, picture: options.root ? join(options.root, ANNOTATION_DIR, message.id, ANNOTATION_PICTURE_FILE) : annotationPicturePath(message.id) };
}

/**
 * What the agent reads of a thread: its stable number `n`, its place (`target` and `space`, lifted from `location`
 * when they are well formed) and each message's annotation, its picture named as `options` says.
 */
export function agentView(thread: Thread, options: AgentViewOptions = {}) {
  const place = readCommentPlace(thread.location);
  return {
    id: thread.id,
    ...(typeof thread.n === 'number' ? { n: thread.n } : {}),
    status: thread.status,
    ...(typeof thread.location?.file === 'string' ? { file: thread.location.file } : {}),
    where: thread.label,
    ...(thread.detail ? { detail: thread.detail } : {}),
    location: thread.location ?? {},
    // The label, as before: the anchor itself is the type's own string, which only its page reads.
    anchor: thread.label,
    ...(place.target ? { target: place.target } : {}),
    ...(place.space ? { space: place.space } : {}),
    ...(thread.agent ? { agent: thread.agent } : {}),
    messages: thread.messages.map((m) => {
      const annotation = agentAnnotation(m, options);
      return {
        from: m.author?.kind ?? 'user',
        name: m.author?.name ?? '',
        text: m.text,
        at: m.at,
        ...(m.editedAt ? { editedAt: m.editedAt } : {}),
        ...(m.to?.length ? { to: m.to } : {}),
        ...(m.reactions?.length ? { reactions: m.reactions.map((r) => `${r.emoji} ${r.author.kind === 'agent' ? 'agent' : r.author.name}`) } : {}),
        ...(m.joined ? { joined: true } : {}),
        ...(m.assignee !== undefined ? { assignee: m.assignee } : {}),
        ...(annotation ? { annotation } : {}),
      };
    }),
  } satisfies Record<string, unknown> & WakeThread;
}
