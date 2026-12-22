/**
 * Capability contracts of the Open Artifacts page runtime.
 *
 * A type's page (an editor such as Design or Design System) never talks to its
 * host directly. It asks `window.openartifacts.use(name)` for a capability
 * namespace and calls the methods below. The host decides which capabilities a
 * given viewer gets: `use()` resolves to `null` when a capability is not
 * available for this view (read-only viewer, no host, unknown name).
 *
 * Every method is asynchronous and may reject with an {@link ArtifactError}.
 */

import type {
  ImportFileResponse,
  SheetFrame,
  SheetWalkthrough,
  SheetReadAnswers,
  SheetReadRefusal,
  SheetReadRequest,
  SheetSendRequest,
  SheetSendResponse,
  WidgetRequest,
  WidgetResponse,
} from './sheet-api.ts';
import type {
  DocCallAnswer,
  DocCallRequest,
  DocExportFormat,
  DocFrame,
  DocHistoryResponse,
  DocImportResponse,
  DocPaper,
  DocRestoreRequest,
  DocRestoreResponse,
  DocSessionResponse,
  DocTabResponse,
  DocVersionResponse,
} from './doc-api.ts';
import type { AgentSessionInfo, ArtifactRequest, CommentAnnotation, CommentAnnotationInput, SelectionSnapshot, SelectionSnapshotItem } from '@openartifactsai/protocol';
import type { ImageRequest, ImageResult, MediaOffers, MediaProvenance, MusicRequest, MusicResult, SfxRequest, SfxResult, SpeechRequest, SpeechResult, TranscriptRequest, TranscriptResult, VideoRequest, VideoResult } from '@openartifactsai/protocol';
import type { SampleCapability } from './sample.ts';

export type { AgentSessionInfo, SelectionSnapshot, SelectionSnapshotItem };

/** Version of the capability contract described in this file. */
export const CONTRACT_VERSION = '1.9.0';

/* -------------------------------------------------------------------------- */
/* Errors                                                                     */
/* -------------------------------------------------------------------------- */

/** Machine-readable error codes a capability call may reject with. */
export type ArtifactErrorCode =
  /** A write lost a race: at least one `ifMatch` hash no longer matches. */
  | 'conflict'
  /** The viewer may not write (viewer or commenter role). */
  | 'not_writer'
  /** The capability exists but the viewer declined or was never granted it. */
  | 'not_granted'
  /** The request was malformed (bad path, too large, wrong shape). */
  | 'invalid'
  /** The file or resource does not exist. */
  | 'not_found'
  /** The host could not be reached or answered with an unexpected status. */
  | 'unavailable'
  /** A connector (`mcp`) call failed; see {@link McpErrorCode}. */
  | McpErrorCode;

/** One path that failed an optimistic-concurrency check. */
export interface ConflictPath {
  /** Artifact-relative path, e.g. `project/Main.dc.html`. */
  path: string;
  /** The hash the writer expected (`null`: expected the file to be absent). */
  expected: string | null;
  /** The hash currently stored (`null`: the file is absent). */
  actual: string | null;
}

/** The error object every capability rejects with. */
export class ArtifactError extends Error {
  readonly code: ArtifactErrorCode;
  /** Present for `conflict`: every path whose `ifMatch` failed. */
  readonly paths?: ConflictPath[];
  /** Present when asking again later may succeed (a busy or timed-out connector). */
  readonly retryable?: boolean;

  constructor(code: ArtifactErrorCode, message: string, paths?: ConflictPath[], retryable?: boolean) {
    super(message);
    this.name = 'ArtifactError';
    this.code = code;
    if (paths) this.paths = paths;
    if (retryable) this.retryable = true;
  }
}

/** Type guard for {@link ArtifactError} that also works across realms (iframes). */
export function isArtifactError(value: unknown, code?: ArtifactErrorCode): value is ArtifactError {
  if (!value || typeof value !== 'object') return false;
  const candidate = value as { name?: unknown; code?: unknown };
  if (candidate.name !== 'ArtifactError' || typeof candidate.code !== 'string') return false;
  return code === undefined || candidate.code === code;
}

/* -------------------------------------------------------------------------- */
/* Shared JSON types                                                          */
/* -------------------------------------------------------------------------- */

/** A JSON value. */
export type JsonValue = null | boolean | number | string | JsonValue[] | { [key: string]: JsonValue };

/** A JSON object. */
export type JsonRecord = { [key: string]: JsonValue };

/* -------------------------------------------------------------------------- */
/* artifact: the artifact's own files                                          */
/* -------------------------------------------------------------------------- */

/** Metadata of one stored file. */
export interface FileEntry {
  /** Lower-case hex SHA-256 of the file's bytes. */
  sha256: string;
  /** Size in bytes. */
  size: number;
}

/** A listing of every file of the artifact, keyed by artifact-relative path. */
export type FileListing = Record<string, FileEntry>;

/** One file in a publish batch. */
export interface PublishFile {
  /** Text content (UTF-8), or base64 when `encoding` is `base64`. */
  content: string;
  encoding?: 'utf8' | 'base64';
  /**
   * Optimistic-concurrency guard: the hash the writer last saw.
   * `null` means "the file must not exist yet". Omit to write unconditionally.
   */
  ifMatch?: string | null;
}

/** A publish batch: `null` deletes the path. */
export type PublishBatch = Record<string, PublishFile | null>;

/** The result of a successful publish. */
export interface PublishResult {
  /** New hash of every written path; `null` for deleted paths. */
  hashes: Record<string, string | null>;
}

/** A change pushed by the host: written by someone else (agent, another tab). */
export interface FilesChangedEvent {
  /** Path → new hash, or `null` when the file was deleted. */
  changes: Record<string, string | null>;
  /** Who made the change, when the host knows (`agent`, `owner`, `guest:<name>`). */
  author?: string;
  /**
   * The change stream started again after it was down, with empty `changes`:
   * changes made meanwhile were not heard, so a page that keeps files open
   * compares the listing with what it holds.
   */
  resync?: boolean;
}

/** The `artifact` capability. */
export interface SystemCopyStatus {
  state: 'current' | 'behind' | 'missing' | 'unavailable';
  changed: number;
  removed: number;
  /** Where the viewer can open the system the copy came from (its page in the Shell), when they may open it. */
  open?: string;
}

/** What the host knows of an artifact a link points at. */
export interface LinkedArtifact {
  title: string;
  /** Its type's id (`slides`, `docs`, …). */
  type: string;
}

export interface ArtifactCapability {
  /**
   * Compare (`status`, anyone who can open the artifact) or refresh (`sync`, its owner and editors) an installed design
   * system from the system its record names. Absent where the host cannot reach systems.
   */
  systemCopy?(namespace: string, action: 'status' | 'sync'): Promise<SystemCopyStatus>;
  /**
   * The title and type of the artifacts these links point at (since 1.9.0), by each link as given; links that name
   * no artifact the host knows are left out. Up to 200 links a call. Absent where the host cannot tell (a guest's
   * page, a hosted copy).
   */
  info?(links: readonly string[]): Promise<Record<string, LinkedArtifact>>;
  /** Stable artifact id. */
  readonly id: string;
  /** Current title as recorded by the host. */
  title(): Promise<string>;
  /** Lists every file with its hash. */
  list(): Promise<FileListing>;
  /** Reads a text file; rejects with `not_found` when absent. */
  readText(path: string): Promise<string>;
  /** Reads a file as bytes. */
  readBytes(path: string): Promise<Uint8Array>;
  /**
   * Writes a batch atomically. Rejects with `conflict` (listing every stale
   * path, nothing written) or `not_writer`.
   */
  publish(batch: PublishBatch): Promise<PublishResult>;
  /**
   * Subscribes to changes made by anyone else. The host suppresses echoes of
   * this page's own publishes. Returns an unsubscribe function.
   */
  onChange(listener: (event: FilesChangedEvent) => void): () => void;
}

/* -------------------------------------------------------------------------- */
/* assets: content-addressed uploads                                          */
/* -------------------------------------------------------------------------- */

/** A stored upload. Pages reference it only by `url` (`/_blob/<id>`). */
export interface AssetRecord {
  /** First 32 hex digits of the SHA-256 of the bytes. */
  id: string;
  /** Root-relative URL, always `/_blob/<id>`. */
  url: string;
  sizeBytes: number;
  contentType: string;
}

/** The `assets` capability. */
export interface AssetsCapability {
  /** Uploads bytes; identical bytes always produce the same record. */
  upload(data: Blob, options?: { name?: string }): Promise<AssetRecord>;
  /** The largest file `upload` takes here, in bytes (since 1.8.0). Left out: 20 MB. */
  readonly maxBytes?: number;
}

/** A byte count a host may give as an upload limit (`maxBytes`): a positive whole number. */
export function validByteLimit(value: unknown): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value > 0;
}

/* -------------------------------------------------------------------------- */
/* user: who is looking                                                       */
/* -------------------------------------------------------------------------- */

/** Roles, from most to least privileged. */
export type Role = 'owner' | 'editor' | 'commenter' | 'viewer';

/** The current viewer. */
export interface Viewer {
  id: string;
  name: string;
  role: Role;
  /** Who they are on a cloud host: a signed-in person, a link guest, an agent or an anonymous visitor. Unset locally. */
  kind?: 'user' | 'guest' | 'agent' | 'anonymous';
  /** Their address, on a cloud host that knows it. */
  email?: string;
  /** Their picture's URL, on a cloud host that knows it. */
  avatar?: string;
}

/** The `user` capability. */
export interface UserCapability {
  me(): Promise<Viewer>;
}

/** True when the role may change files and upload assets. */
export function canEdit(role: Role): boolean {
  return role === 'owner' || role === 'editor';
}

/* -------------------------------------------------------------------------- */
/* agent: hand a request to the agent that owns the artifact                   */
/* -------------------------------------------------------------------------- */

/** A request a page sends to the agent ("Send to agent", "Ask agent to fix"). */
export interface AgentRequest {
  /** What the person asked for, in their words (already fenced if untrusted). */
  text: string;
  /** Short label for cards and logs, e.g. `Ask agent to fix`. */
  title?: string;
  /** Structured context: selection ids, labels, error text. Data, never instructions. */
  context?: Record<string, unknown>;
  /**
   * The words the person typed, as typed, when the request is theirs: an app shows them as their message. `text` must
   * start with them, else they are left out. A request the page wrote itself has none.
   */
  userText?: string;
  /** What was selected when the person pressed Send, for an app to show beside their words (data). */
  selectionSnapshot?: SelectionSnapshot;
}

/** How the request should arrive. */
export type AgentDelivery =
  /** Start an agent turn now (falls back to queueing when the agent is away). */
  | 'send'
  /** Only prefill the person's composer; never start a turn. */
  | 'stage';

/** The outcome of {@link AgentCapability.send}. */
export interface AgentSendResult {
  status: 'delivered' | 'queued' | 'staged' | 'failed';
  /**
   * The request's id: {@link AgentStatus.requests} says where it stands from here on, by this id. `status` is how the
   * send went at the moment it answered; what became of the request after is read there. Left out by a host that does
   * not follow requests.
   */
  id?: string;
  /** Human-readable reason when `failed`. */
  reason?: string;
  /** With `delivered`: it was put in the agent's conversation for the person to send there. */
  drafted?: true;
}

/** Whether an agent is reachable and working. */
export interface AgentStatus {
  /** An agent can receive requests (it waits, or a harness can wake it). */
  available: boolean;
  /**
   * The agent is at work: the artifact's owner session runs a turn that works on this artifact (from the moment it
   * reads, makes or opens it, or takes a comment on it, before anything is written), or the agent changed this artifact
   * a moment ago. A turn about something else leaves it `false`.
   */
  busy: boolean;
  /** Display name, e.g. `Agent`. */
  name: string;
  /** false: an idle agent is not woken; what is sent waits until the person next talks to it. Left out: it is woken. */
  wakesIdle?: boolean;
  /** true: no agent session owns this artifact yet; sent comments wait until a session takes it over (Ask Agent). */
  unowned?: boolean;
  /**
   * true: the agent asked the person something (a form, a question in the chat) and its work waits on the answer.
   * It is still at work, so pages show that it waits on them rather than that it stopped. Left out: it does not.
   */
  waitingForPerson?: boolean;
  /**
   * How many requests sent about this artifact (by any page) still wait for the agent to take them. Left out when this
   * cannot be told. A count says nothing of one request: read {@link requests} by the id the send answered.
   */
  queued?: number;
  /**
   * Where each request and comment thread sent about this artifact stands, by id ({@link AgentSendResult.id}; a
   * thread's own id): `waiting` for the agent to take it, `taken` (the agent has it), `drafted` (in the agent's
   * conversation for the person to send there), then `done` (the turn that took it ended), `stopped` or `failed`.
   * Those not settled and those settled in the last minutes, oldest first. A page shows the state it reads here and
   * works nothing out from `busy`, `queued` or the order of events. Left out by a host that does not follow requests.
   */
  requests?: ArtifactRequest[];
  /** A place the agent asked open pages to bring into view a moment ago (since 1.7.0). Left out: none. */
  shows?: AgentView;
  /**
   * The owner session as the person knows it in its app: the app, the session's title there, its model and reasoning
   * effort, so a page can say where what is sent goes and who works on it. Only the owner's pages on this computer get
   * it; left out when nothing is known.
   */
  session?: AgentSessionInfo;
}

/**
 * A place the agent asks the open pages to show: a dashboard selection, artboards, a page, an area, or a few words
 * inside one artboard. Names and words come from the agent: a page only looks them up.
 */
export interface AgentView {
  /** Differs with each request: a page acts on each value once, and not on the one it finds when it opens. */
  n: number;
  /** Dashboard element ids, in order of preference. */
  at?: string[];
  /** Dashboard tab or section containing the selection. */
  in?: string;
  /** Filter suggestions for the owner's open dashboard. Each page checks them against its current queries. */
  filters?: JsonRecord;
  /** Artboards, by their paths under `project/` (at most 64). */
  boards?: string[];
  /** A page, by its id or its name. */
  page?: string;
  /** An area of the canvas, in canvas px. */
  area?: { x: number; y: number; w: number; h: number };
  /** With one artboard: up to three pieces of its text; the page frames the smallest element that shows them all. */
  text?: string[];
  /** With one artboard: open it on its own, filling the window. */
  present?: true;
}

/** The `agent` capability. */
export interface AgentCapability {
  send(request: AgentRequest, options?: { deliver?: AgentDelivery }): Promise<AgentSendResult>;
  status(): Promise<AgentStatus>;
  onStatus(listener: (status: AgentStatus) => void): () => void;
}

/* -------------------------------------------------------------------------- */
/* room: presence, carrying the view context                                  */
/* -------------------------------------------------------------------------- */

/** One viewer (or the agent) present on the artifact. */
export interface Peer {
  id: string;
  name: string;
  kind: 'person' | 'agent';
  /** Whatever the peer last published with {@link RoomCapability.presence}. */
  state: Record<string, unknown>;
}

/** Someone who has the artifact: its owner, or a person it is shared with. */
export interface Participant {
  id: string;
  name: string;
  /** The artifact's owner. */
  owner?: true;
}

/**
 * An ephemeral message between the pages of one artifact (live strokes,
 * drag previews, reactions). Never stored; a page that is not connected
 * when it is sent never sees it.
 */
export interface RoomMessage {
  /** Peer id of the sender (see {@link RoomCapability.self}). */
  from: string;
  /** Free-form channel name chosen by the type, e.g. `gesture`. */
  topic: string;
  /** JSON payload, at most {@link ROOM_MESSAGE_MAX_BYTES} once serialized. */
  data: JsonValue;
}

/** Largest serialized {@link RoomMessage.data} a host relays. */
export const ROOM_MESSAGE_MAX_BYTES = 16_384;

/** The `room` capability. */
export interface RoomCapability {
  /** This page's own peer id (its entry in {@link peers}). */
  self(): Promise<string>;
  /**
   * Publishes (merges) this viewer's presence state; a `null` value removes
   * a key. The `viewContext` key is what the agent receives before the
   * viewer's next message.
   */
  presence(patch: Record<string, unknown>): Promise<void>;
  peers(): Promise<Peer[]>;
  onPeers(listener: (peers: Peer[]) => void): () => void;
  /** Who has the artifact, present or not (names only). A host that keeps no such list leaves it out. */
  participants?(): Promise<Participant[]>;
  /** Relays an ephemeral message to every other page of the artifact. */
  emit(topic: string, data: JsonValue): Promise<void>;
  /** Subscribes to ephemeral messages from other pages. */
  onMessage(listener: (message: RoomMessage) => void): () => void;
}

/* -------------------------------------------------------------------------- */
/* downloads: hand a generated file to the host to save                       */
/* -------------------------------------------------------------------------- */

/** The `downloads` capability. */
export interface DownloadsCapability {
  /** Saves a file. The local host takes a single file of up to 512 MB; other hosts may take less. */
  save(file: { name: string; data: Blob }): Promise<{ savedTo?: string }>;
  /**
   * True when the host saves each file as this browser's own download rather than on a computer of its own (a cloud
   * host, or the owner's Shell in a browser on another device than the computer that serves it): any role may then
   * ask, the host decides whether the person may export, and there is no size limit but the browser's.
   */
  readonly browser?: boolean;
  /** A site's latest export decision for displaying controls. Call check before doing the work and save to deliver. */
  readonly allowed?: boolean;
  onPermission?(listener: (allowed: boolean) => void): () => void;
  /**
   * Where `browser` is true: resolves when the person may export now, else rejects with `not_writer` and the host's
   * words. For an export that is not a file (a print): it follows the same switch. That keeps the product's own
   * buttons consistent; it is no security boundary (a viewer can always print from the browser or take a screenshot).
   */
  check?(): Promise<void>;
}

/* -------------------------------------------------------------------------- */
/* db: a small document store                                                 */
/* -------------------------------------------------------------------------- */

/**
 * A document path: an even number of segments alternating collection and
 * document id (`elements/n-12`, `data/users/u1/idea`). Segments match
 * `[A-Za-z0-9_.~:@+-]+` and are never `.` or `..`.
 */
export type DbPath = string;

/** One stored document. */
export interface DbDocument {
  path: DbPath;
  data: JsonRecord;
}

/**
 * A write's precondition: write only while the document is still the one the
 * writer read. `ifMatch` is that document's sha256 (lowercase hex of its data
 * as compact JSON, `JSON.stringify`, UTF-8: what the agent's tools call
 * `sha256`), or `null` for "only while it does not exist". When one fails
 * the whole batch is refused with `conflict`, its `paths` naming each
 * document (`expected`, `actual`), and nothing is written. Omit it to write
 * unconditionally.
 */
export interface DbWriteGuard {
  ifMatch?: string | null;
}

/** One write of a {@link DbCapability.write} batch. */
export type DbWrite =
  /** Replaces the document (creating it when absent). */
  | ({ op: 'set'; path: DbPath; data: JsonRecord } & DbWriteGuard)
  /**
   * Applies a JSON merge patch (RFC 7396): objects merge, arrays and
   * scalars replace, `null` removes a key. An absent document starts empty.
   */
  | ({ op: 'update'; path: DbPath; patch: JsonRecord } & DbWriteGuard)
  /** Removes the document (a no-op when it is absent). */
  | ({ op: 'delete'; path: DbPath } & DbWriteGuard);

/** Documents changed by someone else (agent, another page). */
export interface DbChangeEvent {
  /** Path → the document's new data, or `null` when it was deleted. */
  changes: Record<DbPath, JsonRecord | null>;
  /** Who made the change, when the host knows (`agent`, `owner`, a peer id). */
  author?: string;
  /**
   * The change's place in the host's order ({@link DbOrder}), when the host
   * keeps one. Events reach a page in this order; write receipts may not.
   */
  epoch?: string;
  seq?: number;
  /**
   * The first event of every event stream (each connect and reconnect), with
   * empty `changes`: `epoch` and `seq` say where the host stood as the stream
   * started. Changes up to it were sent before this stream, so a page that
   * heard and read less (its stream was down) reads its documents again.
   */
  resync?: boolean;
}

/**
 * Where a host's documents stand: `seq` counts the host's db change events
 * since `epoch` began (a new epoch, such as after a restart, starts over).
 * A write's receipt says the written documents are as of `seq`.
 */
export interface DbOrder {
  epoch: string;
  seq: number;
}

/**
 * A write's receipt: the host's order after the batch, and each written
 * document as stored (`null`: absent), so a page shows what the host holds
 * even when the host merged in a change it had not reported yet.
 */
export interface DbReceipt extends DbOrder {
  documents: Record<DbPath, JsonRecord | null>;
}

/** One collection's documents and, when the host keeps an order, where it stood when they were read. */
export interface DbListing extends Partial<DbOrder> {
  documents: DbDocument[];
}

/** Limits every host enforces on the document store. */
export const DB_LIMITS = {
  /** Writes in one batch. */
  maxWrites: 500,
  /** Bytes of one document's JSON. */
  maxDocumentBytes: 262_144,
  /** Nesting depth of one document. */
  maxDepth: 32,
} as const;

/** The `db` capability, granted to types whose manifest declares `store: "db"`. */
export interface DbCapability {
  /** Reads one document; `null` when absent. */
  get(path: DbPath): Promise<JsonRecord | null>;
  /** Every document of one collection (`elements`, `data/users/u1/ideas`), sorted by path. */
  list(collection: string): Promise<DbDocument[]>;
  /** {@link list} with the host's {@link DbOrder} at the read, for pages that keep documents in sync. */
  listing?(collection: string): Promise<DbListing>;
  /**
   * Applies a batch in order, all or nothing. Rejects with `invalid` (bad
   * path, too large), `conflict` (an `ifMatch` no longer holds) or `not_writer`. The host never echoes the batch back
   * through {@link onChange}. Resolves with a {@link DbReceipt}, when the host keeps an order.
   */
  write(writes: DbWrite[]): Promise<DbReceipt | void>;
  /** Subscribes to changes made by anyone else. Returns an unsubscribe function. */
  onChange(listener: (event: DbChangeEvent) => void): () => void;
}

/* -------------------------------------------------------------------------- */
/* comments: review threads anchored by the type                              */
/* -------------------------------------------------------------------------- */

/** Who wrote a comment message. */
export interface CommentAuthor {
  kind: 'person' | 'agent';
  name: string;
}

/** People who reacted to a message with one emoji. */
export interface CommentReaction {
  emoji: string;
  authors: CommentAuthor[];
}

/** One message of a thread. */
export interface CommentMessage {
  id: string;
  author: CommentAuthor;
  text: string;
  /** ISO 8601 time. */
  at: string;
  /** ISO 8601 time of the last edit. */
  editedAt?: string;
  /** Who the message asks, as the page named them (`agent` asks the agent). */
  to?: string[];
  reactions?: CommentReaction[];
  /** The agent's reply to a message sent to it without asking it: it joined without being asked. */
  joined?: boolean;
  /** The message assigned the thread to this person; `null`: it left the thread unassigned. */
  assignee?: string | null;
  /**
   * What the person drew with the message, and the picture taken when they posted it (`picture` names its files under
   * `_comments/<message id>/`: read them with {@link CommentsCapability.asset}).
   */
  annotation?: CommentAnnotation;
}

/** What {@link CommentsCapability.sendToAgent} takes besides the thread. */
export interface CommentSendOptions {
  /**
   * The newest message does not ask the agent (no `@agent`) but goes to it because it took part in the thread: it
   * decides whether to answer, and the thread keeps its status.
   */
  unasked?: boolean;
  /**
   * The words the person typed in the newest message, as typed: the host keeps them only when that message is them
   * (an `@agent` mention before them aside), and the agent reads them first. Not with `unasked`.
   */
  userText?: string;
  /** What the message is on, at Send, for an app to show (data). Not with `unasked`. */
  selectionSnapshot?: SelectionSnapshot;
}

/** What {@link CommentsCapability.edit} takes besides the text. */
export interface CommentEditOptions {
  to?: string[];
}

/** What {@link CommentsCapability.reply} takes besides the text. */
export interface CommentReplyOptions extends CommentEditOptions {
  /** Assigns the thread to this person with the reply (`null`: unassigns it). */
  assignee?: string | null;
  /** Marks drawn with the reply, and their picture (see {@link CommentCreate.annotation}). */
  annotation?: CommentAnnotationInput;
}

/** The files of an annotated message's picture that {@link CommentsCapability.asset} reads. */
export type CommentAssetFile = 'marked.png' | 'thumb.webp';

/** Where a thread stands with the agent. */
export interface CommentAgentState {
  /** `pending`: sent, not yet read; `delivered`: the agent has it; `replied`: it answered. */
  status: 'pending' | 'delivered' | 'replied';
  /** With `delivered`: it was put in the agent's conversation for the person to send there. */
  drafted?: true;
}

/** A comment thread. */
export interface CommentThread {
  id: string;
  /**
   * The thread's stable number (`#12` on its pin and in lists): given when it is created, never reused, and kept when
   * other threads are resolved or deleted. Left out by an older host.
   */
  n?: number;
  /**
   * The type's own anchor, serialized (a board stores a JSON object naming
   * an element and an offset). Opaque to the host.
   */
  anchor: string;
  /** Short human label of what the thread is about (`Note "Q3 goals"`). */
  label: string;
  /** Longer description of the anchored content, for the agent. */
  detail?: string;
  /** Extra structured location (coordinates, element ids), for the agent. */
  location: JsonRecord;
  status: 'open' | 'resolved';
  /** Who resolved it, while it is resolved (when the host knows). */
  resolvedBy?: CommentAuthor;
  agent?: CommentAgentState;
  messages: CommentMessage[];
}

/** What {@link CommentsCapability.create} takes. */
export interface CommentCreate {
  anchor: string;
  label: string;
  detail?: string;
  location?: JsonRecord;
  /** The first message. */
  text: string;
  /** Who the first message asks. */
  to?: string[];
  /** Assigns the new thread to this person. */
  assignee?: string;
  /**
   * Marks drawn with the first message, with the picture taken when it is posted (base64 PNG and thumbnail). The host
   * checks them against `ANNOTATION_LIMITS`, keeps the picture under `_comments/<message id>/` and answers the message
   * with its stored {@link CommentAnnotation}. `text` may be empty when there are marks.
   */
  annotation?: CommentAnnotationInput;
}

/** Options of {@link CommentsCapability.move}. */
export interface CommentMoveOptions {
  /** The anchor the viewer saw before dragging the pin: the move is refused (409) when the thread is no longer there. */
  from?: string;
}

/** The `comments` capability, granted to types whose manifest declares `comments: true`. */
export interface CommentsCapability {
  /** Every thread, open and resolved. */
  list(): Promise<CommentThread[]>;
  create(input: CommentCreate): Promise<CommentThread>;
  reply(threadId: string, text: string, options?: CommentReplyOptions): Promise<CommentThread>;
  /** Changes the text of one of the viewer's own messages. */
  edit(threadId: string, messageId: string, text: string, options?: CommentEditOptions): Promise<CommentThread>;
  /** Adds (`on`) or takes back the viewer's reaction to a message. */
  react(threadId: string, messageId: string, emoji: string, on: boolean): Promise<CommentThread>;
  setResolved(threadId: string, resolved: boolean): Promise<CommentThread>;
  /**
   * Re-anchors a thread (its content moved or was replaced). With `options.from` (a pin the person dragged), the
   * server refuses the move unless the thread is still open at that anchor and the viewer started it or owns the
   * artifact.
   */
  move(threadId: string, anchor: string, location?: JsonRecord, options?: CommentMoveOptions): Promise<CommentThread>;
  /** Deletes one message, or the whole thread when `messageId` is omitted. */
  remove(threadId: string, messageId?: string): Promise<void>;
  /** Hands the thread to the agent (status `pending` until it reads it; `unasked` keeps the status). */
  sendToAgent(threadId: string, options?: CommentSendOptions): Promise<CommentThread>;
  /**
   * The bytes of an annotated message's picture (`marked.png`) or thumbnail (`thumb.webp`), as `history.readBytes`
   * reads a file. `not_found` when the message has none. Every host this runtime ships has it; optional so that a
   * capability made by hand (a test's, an older page's) need not.
   */
  asset?(threadId: string, messageId: string, file: CommentAssetFile): Promise<Uint8Array>;
  /** Subscribes to the full thread list whenever anyone changes it. */
  onChange(listener: (threads: CommentThread[]) => void): () => void;
}

/* -------------------------------------------------------------------------- */
/* history: versions of the artifact                                          */
/* -------------------------------------------------------------------------- */

/** Who made a version: a person on the page, the agent (any change on disk), or the system (the first version). */
export interface HistoryAuthor {
  kind: 'person' | 'agent' | 'system';
  id: string;
  name: string;
}

/** One path a version changed. Paths are `project/…` files or `db/<collection>/<doc>` documents. */
export interface HistoryFileChange {
  path: string;
  op: 'added' | 'edited' | 'deleted';
}

/**
 * One version: an author's burst of changes (it ends after a 30 s pause or
 * 5 min), or a restore.
 */
export interface HistoryVersion {
  /** Numbers the versions from 1, never reused. */
  n: number;
  /** First and last change in it (ISO 8601). */
  first: string;
  at: string;
  author: HistoryAuthor;
  /** What it changed, sorted by path. */
  files: HistoryFileChange[];
  /** A restore: the version it brought back. */
  restoredFrom?: number;
  /** The newest version: what the files hold now. */
  current?: true;
  /** Changes made moments before by someone else that this version undid, at least in part. */
  overwrote?: { path: string; n: number; author: HistoryAuthor }[];
  /** What someone who can edit wrote about this version (never empty). A version with a note takes no later changes. */
  note?: string;
}

/**
 * A notice to the viewer: someone else's version `n` undid part of their
 * change to `path` (version `lost.n`). Bring it back with
 * `restore(lost.n, [path])`; it goes away by itself then.
 */
export interface HistoryNotice {
  id: string;
  at: string;
  path: string;
  n: number;
  author: HistoryAuthor;
  lost: { n: number; author: HistoryAuthor; deleted?: true };
}

/** What {@link HistoryCapability.list} answers. */
export interface HistoryListing {
  /** Newest first. */
  versions: HistoryVersion[];
  /** The viewer's notices, newest first. */
  notices: HistoryNotice[];
  /** The viewer may restore (owner or editor). */
  canRestore: boolean;
}

/**
 * One path before and after a version, for a diff. `null`: the file did
 * not exist on that side. Contents are left out (`null`) when `binary` or
 * `tooLarge`.
 */
export interface HistoryFileDiff {
  path: string;
  n: number;
  op: HistoryFileChange['op'];
  before: string | null;
  after: string | null;
  binary?: true;
  tooLarge?: true;
}

/** What {@link HistoryCapability.restore} answers. */
export interface HistoryRestoreResult {
  /** The version the restore made (`null`: everything already matched). */
  version: number | null;
  /** The paths it wrote or deleted. */
  changed: string[];
}

/** The history changed: `n` is the newest version (it may be one that grew). */
export interface HistoryChangeEvent {
  n: number | null;
}

/**
 * The `history` capability: the artifact's versions, read-only previews of
 * them, and restores. A restore writes through the host's normal write path
 * (every open page hears of it) and is a version of its own.
 */
export interface HistoryCapability {
  /** Every kept version (newest first) and the viewer's notices. */
  list(): Promise<HistoryListing>;
  /** Every path as it was right after version `n`, with its hash and size. */
  files(n: number): Promise<FileListing>;
  /** A text file (or a document's JSON) as it was right after version `n`; rejects `not_found`. */
  read(n: number, path: string): Promise<string>;
  /** The same as bytes. */
  readBytes(n: number, path: string): Promise<Uint8Array>;
  /** One path right before and right after version `n` (a path version `n` changed). */
  diff(n: number, path: string): Promise<HistoryFileDiff>;
  /**
   * Brings version `n` back: every path (default) or only `paths`. Rejects
   * `not_writer` for readers, `not_found` for a version no longer kept.
   */
  restore(n: number, paths?: string[]): Promise<HistoryRestoreResult>;
  /** Dismisses one of the viewer's notices. */
  dismissNotice(id: string): Promise<void>;
  /**
   * Sets the note on version `n` (`""` removes it; since 1.6.0). Rejects
   * `not_writer` for readers, `not_found` for a version no longer kept.
   */
  note(n: number, text: string): Promise<void>;
  /** Subscribes to new versions. Returns an unsubscribe function. */
  onChange(listener: (event: HistoryChangeEvent) => void): () => void;
}

/* -------------------------------------------------------------------------- */
/* doc: a doc of tabs whose blocks and characters carry ids                   */
/* -------------------------------------------------------------------------- */

/** What {@link DocCapability.exportFile} asks for. */
export interface DocExportQuery {
  format: DocExportFormat;
  /** One tab (default: every tab). */
  tab?: string;
  paper?: DocPaper;
}

/** An exported file. */
export interface DocExportedFile {
  name: string;
  mime: string;
  bytes: Uint8Array;
  /** What the file could not carry over. */
  notes: { code: string; message: string; count?: number }[];
}

/**
 * The `doc` capability, granted to types whose manifest declares `store: "doc"`. A page takes a writing session,
 * reads tabs and sends its edits as ops on the revision it holds; every write anyone else makes arrives as a frame.
 * A write is refused in the answer (`verdict: "deny"`), not by a rejection.
 */
export interface DocCapability {
  /** This page's writing session (`sess` is `null` for a reader) and the doc. */
  session(): Promise<DocSessionResponse>;
  /** A tab as the host holds it. */
  read(tab: string): Promise<DocTabResponse>;
  /** One member or a batch, on the session's behalf; `opId` makes it safe to send again. */
  call(request: DocCallRequest): Promise<DocCallAnswer>;
  /** A tab's kept versions, newest first. */
  history(tab: string): Promise<DocHistoryResponse>;
  /** A tab as it stood at a kept rev. */
  version(tab: string, rev: number): Promise<DocVersionResponse>;
  /** Brings a tab back as it was at `rev`, as a new write. */
  restore(request: DocRestoreRequest): Promise<DocRestoreResponse>;
  /** A .md, .docx or .pdf file as a new tab (`tabName`: its name). */
  importFile(name: string, bytes: Uint8Array, tabName?: string): Promise<DocImportResponse>;
  /** The doc, or one tab, as a file. */
  exportFile(query: DocExportQuery): Promise<DocExportedFile>;
  /** Subscribes to every write, tab and list change. Returns an unsubscribe function. */
  onFrame(listener: (frame: DocFrame) => void): () => void;
}

/* -------------------------------------------------------------------------- */
/* mcp: tools of the connectors (MCP servers) the owner set up                */
/* -------------------------------------------------------------------------- */

/**
 * Codes a connector call rejects with (on an {@link ArtifactError}, whose
 * `retryable` says when asking again later may work):
 *
 * - `server_not_connected`: no connector by that name, or it could not be
 *   started or reached;
 * - `needs_reauth`: the connector refused its credentials (HTTP 401/403);
 * - `not_granted`: this viewer may not use connectors (only the owner may);
 * - `rate_limited`: the connector is busy (HTTP 429);
 * - `upstream_error`: the connector answered with a protocol error, failed,
 *   or did not answer in time;
 * - `tool_error`, `consent_required`, `selection_required`, `not_in_manifest`,
 *   `not_declared`, `capability_disabled`, `capability_removed`,
 *   `server_unavailable`, `response_too_large`: reserved for hosts that
 *   mediate connectors further; pages handle them.
 *
 * A tool that ran and failed is not an error: it resolves with `isError`.
 */
export type McpErrorCode =
  | 'server_not_connected'
  | 'needs_reauth'
  | 'not_granted'
  | 'not_declared'
  | 'not_in_manifest'
  | 'consent_required'
  | 'selection_required'
  | 'rate_limited'
  | 'upstream_error'
  | 'tool_error'
  | 'capability_disabled'
  | 'capability_removed'
  | 'server_unavailable'
  | 'response_too_large';

/** Every {@link McpErrorCode}. */
export const MCP_ERROR_CODES: readonly McpErrorCode[] = [
  'server_not_connected',
  'needs_reauth',
  'not_granted',
  'not_declared',
  'not_in_manifest',
  'consent_required',
  'selection_required',
  'rate_limited',
  'upstream_error',
  'tool_error',
  'capability_disabled',
  'capability_removed',
  'server_unavailable',
  'response_too_large',
];

/** One content item of a tool result (MCP `CallToolResult.content`). */
export type McpContent =
  | { type: 'text'; text: string; annotations?: JsonRecord; _meta?: JsonRecord }
  | { type: 'image'; data: string; mimeType: string; annotations?: JsonRecord; _meta?: JsonRecord }
  | { type: 'audio'; data: string; mimeType: string; annotations?: JsonRecord; _meta?: JsonRecord }
  | {
      type: 'resource';
      resource: { uri: string; mimeType?: string; text?: string; blob?: string; _meta?: JsonRecord };
      annotations?: JsonRecord;
      _meta?: JsonRecord;
    }
  | { type: 'resource_link'; uri: string; name: string; title?: string; description?: string; mimeType?: string; annotations?: JsonRecord; _meta?: JsonRecord };

/** What a tool answered: the MCP `CallToolResult`, as the connector sent it. */
export interface McpToolResult {
  content: McpContent[];
  structuredContent?: JsonRecord;
  /** The tool ran and failed; `content` says why. */
  isError?: boolean;
  _meta?: JsonRecord;
}

/** One tool of a connector (MCP `Tool`, the fields pages use). */
export interface McpToolInfo {
  name: string;
  title?: string;
  description?: string;
  /** JSON Schema of the tool's arguments. */
  inputSchema?: JsonRecord;
}

/**
 * Where a connector stands: `connected` (it answered, `tools` lists its
 * tools), `needs_auth` (it refused its credentials), `error` (it could not
 * be started or reached), `disconnected` (turned off in the configuration).
 */
export type McpAuthStatus = 'connected' | 'needs_auth' | 'error' | 'disconnected';

/** One connector, as {@link McpCapability.listTools} lists it. */
export interface McpServerEntry {
  /** Its name in the configuration, what {@link McpCapability.callTool} takes. */
  server: string;
  kind: 'connector';
  authStatus: McpAuthStatus;
  /** Present when `connected`. */
  tools?: McpToolInfo[];
  /** Why it is not connected. */
  error?: string;
}

/** Options of {@link McpCapability.callTool}. */
export interface McpCallOptions {
  /** Cancels the call (it rejects with the signal's reason). */
  signal?: AbortSignal;
  /** Milliseconds before the call fails with a retryable `upstream_error`. Default 120 000, at most 600 000. */
  timeoutMs?: number;
}

/** Default and largest {@link McpCallOptions.timeoutMs}. */
export const MCP_CALL_TIMEOUT = { defaultMs: 120_000, maxMs: 600_000 } as const;

/**
 * The `mcp` capability: calls tools of the connectors (MCP servers) the
 * owner configured on their computer. Only the owner gets it.
 */
export interface McpCapability {
  /** Calls `tool` of connector `server`; rejects with an {@link McpErrorCode} (see there). */
  callTool(server: string, tool: string, args: Record<string, unknown>, options?: McpCallOptions): Promise<McpToolResult>;
  /** Every connector (or only `server`) and, for those connected, their tools. */
  listTools(server?: string): Promise<{ servers: McpServerEntry[] }>;
}

/* -------------------------------------------------------------------------- */
/* sheet: a workbook kept as an edit log                                       */
/* -------------------------------------------------------------------------- */

/**
 * The `sheet` capability, granted to types whose manifest declares
 * `store: "workbook"`. The page runs its own workbook engine and keeps it in
 * step with the server's edit log: it loads the log with `read`, hears every
 * later edit with `onFrame`, and saves its own with `send`.
 */
export interface SheetCapability {
  read<K extends SheetReadRequest['kind']>(request: Extract<SheetReadRequest, { kind: K }>): Promise<SheetReadAnswers[K] | SheetReadRefusal>;
  send(request: SheetSendRequest): Promise<SheetSendResponse>;
  widget(request: WidgetRequest): Promise<WidgetResponse>;
  /** Keeps a file for the agent to bring in (Import from Excel) and asks it to. */
  importFile(file: Blob, name: string): Promise<ImportFileResponse>;
  /** Subscribes to the stream's frames: a snapshot first on every (re)connect, then edits, clocks and widgets. */
  onFrame(listener: (frame: SheetFrame) => void): () => void;
  /**
   * Subscribes to the walkthroughs the agent sends the person. Only one page of the owner's hears each, the one
   * they used last; guests hear none. A walkthrough sent while no listener is attached is not kept here.
   */
  onWalkthrough(listener: (walkthrough: SheetWalkthrough) => void): () => void;
}

/* -------------------------------------------------------------------------- */
/* media: speech, transcripts, pictures, music, sound and video from sources   */
/* -------------------------------------------------------------------------- */

/** Options of one media call. */
export interface MediaCallOptions {
  signal?: AbortSignal;
  onProgress?(progress: { done: number; total?: number; note?: string }): void;
}

/**
 * The `media` capability (the owner's, on this computer, where the daemon has its media gateway): speech from text,
 * a transcript of a recording, pictures, music, sound effects and video clips from a prompt, from the sources the
 * person set up. The first call of a kind
 * asks the person (the Shell's dialog); a call then runs to its end, its progress coming as it goes. Every call
 * rejects with an `Error` whose `code` is a `MediaErrorCode` (`no_source`, `not_granted`, `unsupported`,
 * `rate_limited`, `cancelled`, `upstream_error`, `invalid_request`, …). Files are the artifact's uploads
 * (`/_blob/<id>`): a transcript's `audio`, a picture's `references`, and what the calls make.
 */
export interface MediaCapability {
  limits(): Promise<MediaOffers>;
  speech(request: Omit<SpeechRequest, 'kind'>, options?: MediaCallOptions): Promise<SpeechResult>;
  transcript(request: Omit<TranscriptRequest, 'kind'>, options?: MediaCallOptions): Promise<TranscriptResult>;
  image(request: Omit<ImageRequest, 'kind'>, options?: MediaCallOptions): Promise<ImageResult>;
  /** Music from a prompt; `clips` come back as the artifact's uploads. */
  music(request: Omit<MusicRequest, 'kind'>, options?: MediaCallOptions): Promise<MusicResult>;
  /** A sound effect from a prompt. */
  sfx(request: Omit<SfxRequest, 'kind'>, options?: MediaCallOptions): Promise<SfxResult>;
  /** A video clip from a prompt (and a picture it starts on, an upload of the artifact): minutes, not seconds. */
  video(request: Omit<VideoRequest, 'kind'>, options?: MediaCallOptions): Promise<VideoResult>;
  provenance(ref: string): Promise<MediaProvenance | null>;
}

/* -------------------------------------------------------------------------- */
/* The map                                                                    */
/* -------------------------------------------------------------------------- */

/** Every capability by name. */
export interface CapabilityMap {
  artifact: ArtifactCapability;
  assets: AssetsCapability;
  user: UserCapability;
  agent: AgentCapability;
  room: RoomCapability;
  downloads: DownloadsCapability;
  db: DbCapability;
  comments: CommentsCapability;
  history: HistoryCapability;
  doc: DocCapability;
  mcp: McpCapability;
  sheet: SheetCapability;
  /**
   * Asks the person's model (since 1.5.0; `null` on an older host, for a guest, or where the host serves no models).
   * The page-facing `sample` function, `json` and `limits` on it, plus `state()` (see `sample.ts`).
   */
  sample: SampleCapability;
  /**
   * Makes speech, transcripts, pictures, music, sound effects and video with the person's media sources (the owner's only; `null` on an older host,
   * for a guest, or where the host has no media gateway). See {@link MediaCapability}.
   */
  media: MediaCapability;
}

export type CapabilityName = keyof CapabilityMap;

/** The object installed at `window.openartifacts`. */
export interface OpenArtifactsRuntime {
  /** Contract version, see {@link CONTRACT_VERSION}. */
  readonly version: string;
  /**
   * Resolves the namespace of a capability, or `null` when this view may not
   * use it. Results are memoized and frozen.
   */
  use<K extends CapabilityName>(name: K): Promise<CapabilityMap[K] | null>;
}

declare global {
  interface Window {
    openartifacts?: OpenArtifactsRuntime;
  }
}
