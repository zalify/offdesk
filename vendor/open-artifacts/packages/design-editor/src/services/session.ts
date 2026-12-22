/**
 * The page's connection to its host: installs `window.openartifacts` (unless
 * a host already did) and resolves the capabilities the editor uses.
 */

import { uiText } from '../i18n/locale.ts';
import type { AgentCapability, ArtifactCapability, AssetsCapability, DownloadsCapability, RoomCapability, SampleCapability, ShellConnection, Viewer } from '@openartifactsai/runtime';
import { connectHost, sessionSlot } from '@openartifactsai/editor-kit';
import { setVideoLimit } from '@openartifactsai/editor-kit/video-shrink';
import { isPartView } from './part-view.ts';

export { artifactPath, projectPath } from '@openartifactsai/editor-kit';

/** Everything the editor talks to. Missing capabilities are `null`. */
export interface Session {
  artifact: ArtifactCapability;
  assets: AssetsCapability | null;
  agent: AgentCapability | null;
  sample: SampleCapability | null;
  room: RoomCapability | null;
  downloads: DownloadsCapability | null;
  viewer: Viewer;
  canEdit: boolean;
  canRemoveComments: boolean;
  /** The Open Artifacts Shell framing this page, if any. */
  shell: ShellConnection | null;
}

const slot = sessionSlot<Session>();

/** The session; throws before {@link startSession} resolved. */
export const session = slot.session;

/** The session, or `null` before it started. */
export const maybeSession = slot.maybeSession;

/** Connects to the host. Rejects when the artifact capability is unavailable. */
export async function startSession(): Promise<Session> {
  const { caps, viewer, abilities, shell } = await connectHost(['artifact', 'assets', 'agent', 'room', 'downloads', 'sample']);
  const { artifact, assets, agent, room, downloads } = caps;
  if (!artifact) throw new Error(uiText('This page could not reach its artifact. Open it again from your agent.'));
  // Videos up to what the host stores go in as they are; larger ones are shrunk to fit first.
  setVideoLimit(assets?.maxBytes);
  // A canvas framed at one artboard, or a preview, only shows it: nothing to edit, ask or meet others in.
  if (isPartView()) {
    return slot.set({ artifact, assets, agent: null, sample: null, room: null, downloads, viewer, canEdit: false, canRemoveComments: false, shell });
  }
  const sample = viewer.role === 'owner' ? caps.sample : null;
  return slot.set({ artifact, assets, agent, sample, room, downloads, viewer, canEdit: abilities.canEdit, canRemoveComments: abilities.canRemoveComments, shell });
}
