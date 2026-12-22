/**
 * The page's connection to its host: installs `window.openartifacts` (unless
 * a host already did) and resolves every capability the board uses.
 *
 * Only `db` is required: a board is its document store. Everything else is
 * optional and its absence turns the matching feature off (no `comments`: no
 * comment mode; no `agent`: Ask is hidden; no `room`: no live cursors; no
 * `history`: no version history; no `sample`: stickers are not drawn on
 * request). What the viewer may do follows their role
 * (`roleAbilities`, `@openartifactsai/editor-kit`): guests never get the owner's agent or host downloads.
 */

import type {
  AgentCapability,
  ArtifactCapability,
  AssetsCapability,
  CommentsCapability,
  DbCapability,
  DownloadsCapability,
  HistoryCapability,
  RoomCapability,
  SampleCapability,
  ShellConnection,
  Viewer,
} from '@openartifactsai/runtime';
import { connectHost, sessionSlot, type RoleAbilities } from '@openartifactsai/editor-kit';
import { setVideoLimit } from '@openartifactsai/editor-kit/video-shrink';
import { MAX_VIDEO_UPLOAD_BYTES } from '../lib/media.ts';

/** Everything the board talks to. Missing capabilities are `null`. */
export interface Session extends RoleAbilities {
  db: DbCapability;
  comments: CommentsCapability | null;
  assets: AssetsCapability | null;
  agent: AgentCapability | null;
  room: RoomCapability | null;
  /** Saving files to the sharing computer: the owner's alone (`null` for guests, who get browser downloads). */
  downloads: DownloadsCapability | null;
  /** The board's version history, when the host keeps one. */
  history: HistoryCapability | null;
  /** Asking the person's model (stickers the agent draws): the owner's, on a computer that serves a model. */
  sample: SampleCapability | null;
  /** The host's record of the artifact: what it calls the board, for the names of exports. */
  artifact: ArtifactCapability | null;
  viewer: Viewer;
  /** This page's own peer id (`viewer.id` when there is no room). */
  peerId: string;
  /** The Open Artifacts Shell framing this page, if any. */
  shell: ShellConnection | null;
}

const slot = sessionSlot<Session>();

/** The session; throws before {@link startSession} resolved. */
export const session = slot.session;

/** The session, or `null` before it started (for code that may run early). */
export const maybeSession = slot.maybeSession;

/**
 * Connects to the host. Rejects when the document store is unavailable. `shell`: the Shell connection the boot
 * already opened (`null` outside a Shell), so the page keeps one connection; omitted, the session opens its own.
 */
export async function startSession(shell?: ShellConnection | null): Promise<Session> {
  const connected = await connectHost(['db', 'comments', 'assets', 'agent', 'room', 'downloads', 'history', 'sample', 'artifact'], shell);
  const { caps, viewer, abilities } = connected;
  const { db, comments, assets, agent, room, downloads, history, sample, artifact } = caps;
  if (!db) throw new Error('This page could not reach its board. Open it again from your agent.');
  // Videos up to what the host stores go in as they are; larger ones are shrunk to fit first.
  setVideoLimit(assets?.maxBytes ?? MAX_VIDEO_UPLOAD_BYTES);
  const peerId = (await room?.self().catch(() => null)) ?? viewer.id;
  return slot.set({ db, comments, assets, agent, room, downloads: abilities.canSaveToHost ? downloads : null, history, sample: viewer.role === 'owner' ? sample : null, artifact, viewer, peerId, ...abilities, shell: connected.shell });
}
