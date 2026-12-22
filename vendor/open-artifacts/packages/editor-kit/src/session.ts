/**
 * An editor's connection to its host: installs `window.openartifacts` (unless
 * a host already did), resolves the capabilities the editor names, reads the
 * viewer and their role, and connects to the Open Artifacts Shell framing the
 * page. Each editor keeps its own `Session` shape (which capabilities it
 * needs, which one it cannot work without) and builds it from
 * {@link connectHost}. Pure (no DOM until called).
 */

import { ArtifactError, connectShell, createPageProvider, installRuntime, type CapabilityMap, type CapabilityName, type ShellConnection, type Viewer } from '@openartifactsai/runtime';
import { roleAbilities, type RoleAbilities } from './roles.ts';

/** The viewer a host that names no one gets: reads only. */
export const GUEST_VIEWER: Readonly<Viewer> = Object.freeze({ id: 'viewer', name: 'Viewer', role: 'viewer' });

async function refuseSiteExport(): Promise<never> {
  throw new ArtifactError('not_granted', 'The site could not confirm export permission. Reload the page to try again.');
}

const unavailableDownloads: CapabilityMap['downloads'] = Object.freeze({
  browser: true, allowed: false, check: refuseSiteExport, save: refuseSiteExport,
});

/** The named capabilities; a missing one is `null`. */
export type HostCapabilities<N extends CapabilityName> = { [K in N]: CapabilityMap[K] | null };

/** What {@link connectHost} resolves. */
export interface HostConnection<N extends CapabilityName> {
  caps: HostCapabilities<N>;
  viewer: Viewer;
  /** What the viewer's role allows. */
  abilities: RoleAbilities;
  /** The Open Artifacts Shell framing this page, if any. */
  shell: ShellConnection | null;
}

/**
 * Connects to the host and resolves `names` (plus `user`, for the viewer). `shell`: a Shell connection the page already
 * opened (`null` when it knows there is none); omitted, this connects to the Shell itself.
 */
export async function connectHost<const N extends Exclude<CapabilityName, 'user'>>(names: readonly N[], shell?: ShellConnection | null): Promise<HostConnection<N>> {
  const runtime = installRuntime(createPageProvider());
  const [user, ...granted] = await Promise.all([runtime.use('user'), ...names.map((name) => runtime.use(name))]);
  const caps = Object.fromEntries(names.map((name, i) => [name, granted[i] ?? null])) as HostCapabilities<N>;
  const person: Viewer = (await user?.me()) ?? { ...GUEST_VIEWER };
  const viewer = typeof window === 'undefined' ? person : viewerInCard(person, window.parent !== window, window.location?.search ?? '');
  // Only a site sets viewer.kind. If its Shell timed out, null or the local fallback would let
  // the editor start a browser download without the site's check. Keep both check and save closed.
  const requested = caps as Partial<HostCapabilities<CapabilityName>>;
  if (viewer.kind !== undefined && 'downloads' in requested && !requested.downloads?.browser) requested.downloads = unavailableDownloads;
  const abilities = hostAbilities(viewer.role, requested.downloads);
  return { caps, viewer, abilities, shell: shell === undefined ? connectShell() : shell };
}

/**
 * The role's abilities on this host. A host whose `downloads` saves in the browser (a cloud host) takes every role's
 * files and decides there whether the person may export (a viewer only when the owner allows it), so the page sends
 * them all through it instead of starting a download of its own.
 */
export function hostAbilities(role: Viewer['role'], downloads: Pick<CapabilityMap['downloads'], 'browser'> | null | undefined): RoleAbilities {
  const abilities = roleAbilities(role);
  return downloads?.browser === true ? { ...abilities, canSaveToHost: true } : abilities;
}

/**
 * Whether the person may start an export that the editor otherwise keeps for the owner: the owner, or anyone on a host
 * whose `downloads` saves in the browser (the host refuses a viewer there unless the owner allows it).
 */
export function mayExportHere(role: Viewer['role'], downloads: Pick<CapabilityMap['downloads'], 'browser'> | null | undefined): boolean {
  return role === 'owner' || downloads?.browser === true;
}

/**
 * A linked artifact can be presented without editing controls. The setting can
 * only reduce the editor's abilities. The host still authorizes every write.
 */
export function viewerInCard(viewer: Viewer, framed: boolean, search: string): Viewer {
  return framed && new URLSearchParams(search).get('open_artifacts_card') === 'read' ? { ...viewer, role: 'viewer' } : viewer;
}

/** Holds an editor's session once it started. */
export interface SessionSlot<S> {
  /** The session; throws before it started. */
  session(): S;
  /** The session, or `null` before it started (code that may run early). */
  maybeSession(): S | null;
  /** Stores the started session and returns it. */
  set(session: S): S;
}

/** A {@link SessionSlot}. */
export function sessionSlot<S>(): SessionSlot<S> {
  let current: S | null = null;
  return {
    session() {
      if (current === null) throw new Error('The session has not started.');
      return current;
    },
    maybeSession: () => current,
    set: (session) => (current = session),
  };
}

/** The artifact path of a project path. */
export const artifactPath = (path: string): string => `project/${path}`;

/** The project path of an artifact path, or `null` outside `project/`. */
export const projectPath = (path: string): string | null => (path.startsWith('project/') ? path.slice('project/'.length) : null);
