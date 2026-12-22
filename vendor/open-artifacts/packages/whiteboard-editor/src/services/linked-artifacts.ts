/** Resolve local links through the active host. An address alone never creates a frame. */
import { create } from 'zustand';
import { NO_LINKED_ARTIFACTS, watchLinkedArtifacts, type LinkedArtifacts } from '@openartifactsai/editor-kit';
import { artifactAddressParts, isArtifactLink, isLinkKind, type LinkElement, type LinkKind } from '@openartifactsai/whiteboard-core';
import type { LinkedArtifact } from '@openartifactsai/runtime';
import { useBoard } from '../state/board.ts';
import { maybeSession } from './session.ts';

const known = create<{ links: LinkedArtifacts }>(() => ({ links: NO_LINKED_ARTIFACTS }));

export function useLinkInfo(href: string | undefined): LinkedArtifact | undefined {
  return known((state) => href ? state.links.get(href) : undefined);
}

export function followArtifactCards(): () => void {
  const artifact = maybeSession()?.artifact;
  if (!artifact?.info) return () => {};
  let current = true;
  const watcher = watchLinkedArtifacts({
    lookup: () => artifact.info?.bind(artifact),
    publish: (links) => { if (current) known.setState({ links }); },
  });
  const read = () => watcher.links(useBoard.getState().board.content.elements.flatMap((item) =>
    item.type === 'link' && isArtifactLink(item.href) ? [item.href] : []));
  const refresh = () => { if (document.visibilityState === 'visible') watcher.cameBack(); };
  const stop = useBoard.subscribe((state, old) => {
    if (state.board.content.elements !== old.board.content.elements) read();
  });
  document.addEventListener('visibilitychange', refresh);
  read();
  return () => {
    current = false;
    stop();
    known.setState({ links: NO_LINKED_ARTIFACTS });
    document.removeEventListener('visibilitychange', refresh);
  };
}

const kinds: Readonly<Record<string, LinkKind>> = { data: 'dashboard', docs: 'doc', sheets: 'sheet' };
export function linkedKind(type: string): LinkKind | undefined {
  return isLinkKind(type) ? type : Object.hasOwn(kinds, type) ? kinds[type] : undefined;
}

interface HostFrame {
  origin: string;
  artifactId?: string | null;
}

export function cardSource(item: LinkElement, info: LinkedArtifact | undefined, host: HostFrame | null | undefined, canEdit: boolean): { url: string; editing: boolean } | undefined {
  const address = artifactAddressParts(item.href);
  if (!host || !address || !info || item.look || host.artifactId === address.artifact) return;
  // Never nest one board inside another, even indirectly. Only known document
  // editors and plain pages with a local host view can appear in a card.
  if (!['slides', 'sheets', 'docs', 'data', 'design', 'motion', 'page'].includes(info.type)) return;
  const editing = canEdit && item.preview?.editable === true;
  try {
    const url = new URL('/a/' + encodeURIComponent(address.artifact), host.origin);
    if (!['http:', 'https:'].includes(url.protocol) || url.origin !== host.origin) return;
    url.searchParams.set('ask', '0');
    url.searchParams.set('toolbar', '0');
    if (!editing) url.searchParams.set('open_artifacts_card', 'read');
    url.hash = address.place || (!editing && ['slides', 'data'].includes(info.type) ? '#view-inline' : '');
    return { url: url.href, editing };
  } catch {
    return;
  }
}
