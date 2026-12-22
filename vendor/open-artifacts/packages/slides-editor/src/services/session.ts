/**
 * The page's connection to its host: installs `window.openartifacts` (unless
 * a host already did) and resolves the capabilities the editor uses.
 */

import type { AgentCapability, ArtifactCapability, AssetsCapability, CommentsCapability, DownloadsCapability, MediaCapability, RoomCapability, ShellConnection, Viewer } from '@openartifactsai/runtime';
import { connectHost, sessionSlot } from '@openartifactsai/editor-kit';

export { artifactPath, projectPath } from '@openartifactsai/editor-kit';

/** Everything the editor talks to. Missing capabilities are `null`. */
export interface Session {
  artifact: ArtifactCapability;
  assets: AssetsCapability | null;
  agent: AgentCapability | null;
  room: RoomCapability | null;
  downloads: DownloadsCapability | null;
  comments: CommentsCapability | null;
  /** The person's media sources (the owner's only): pictures made again from how they were made. */
  media: MediaCapability | null;
  viewer: Viewer;
  canEdit: boolean;
  canRemoveComments: boolean;
  /** The Open Artifacts Shell framing this page, if any. */
  shell: ShellConnection | null;
}

const slot = sessionSlot<Session>();

/** The session; throws before {@link startSession} resolved. */
export const session = slot.session;

/** The session, or null before it started (for code that may run early). */
export const maybeSession = slot.maybeSession;

/** Connects to the host. Rejects when the artifact capability is unavailable. */
let connecting: Promise<Session> | undefined;

export function startSession(): Promise<Session> {
  if (!connecting) connecting = connect().catch(error => { connecting = undefined; throw error; });
  return connecting;
}

async function connect(): Promise<Session> {
  const { caps, viewer, abilities, shell } = await connectHost(['artifact', 'assets', 'agent', 'room', 'downloads', 'comments', 'media']);
  const { artifact, assets, agent, room, downloads, comments } = caps;
  if (!artifact) throw new Error('This page could not reach its artifact. Open it again from your agent.');
  const media = viewer.role === 'owner' ? caps.media : null;
  return slot.set({ artifact, assets, agent, room, downloads, comments, media, viewer, canEdit: abilities.canEdit, canRemoveComments: abilities.canRemoveComments, shell });
}

/**
 * Turns an asset reference into a URL the page can load: uploads are served
 * at the origin root, design-system files beside the editor page.
 */
export function resolveSrc(src: string): string {
  if (src.startsWith('/_blob/') || /^(data|blob|https?):/i.test(src)) return src;
  if (src.startsWith('project/')) return new URL(src, document.baseURI).href;
  return src;
}
