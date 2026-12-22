import { uiText } from '../i18n/locale.ts';
import { create } from 'zustand';
import { NO_LINKED_ARTIFACTS, watchLinkedArtifacts, type LinkedArtifacts } from '@openartifactsai/editor-kit';
import { cardLink, isLocked, nodeAt, pinNode, updateNodeAt, walkNodes, type ArtifactCard, type BoxNode, type NodePath } from '@openartifactsai/slides-core';
import { toast } from '@openartifactsai/ui';
import { cardDestination, makeCard, previewAllowed, setCardMode, type CardHost } from '../lib/cards.ts';
import { editorInCard } from '../lib/inline-view.ts';
import { useDeck } from '../state/deck.ts';
import { useView } from '../state/view.ts';
import { centeredRect, changeSlide, editableEntry, insertPinned } from './commands.ts';
import { maybeSession } from './session.ts';

export const useLinkedCards = create<{ known: LinkedArtifacts }>(() => ({ known: NO_LINKED_ARTIFACTS }));

export function cardHost(presenting = false): CardHost | undefined {
  const host = maybeSession();
  if (!host?.shell) return;
  return {
    origin: host.shell.origin, self: host.shell.artifactId ?? host.artifact.id,
    nested: editorInCard(), editable: host.canEdit && !presenting && !useDeck.getState().readOnly,
  };
}

export function followCards(): void {
  const host = maybeSession();
  if (!host?.artifact.info || !host.shell) return;
  const watcher = watchLinkedArtifacts({
    lookup: () => host.artifact.info?.bind(host.artifact),
    publish: known => useLinkedCards.setState({ known }),
  });
  const refs = new Map<string, string[]>();
  const read = (id: string) => {
    const slide = useDeck.getState().slides[id]?.slide;
    if (!slide) { refs.delete(id); return; }
    const links: string[] = [];
    walkNodes(slide, node => {
      if (node.kind === 'box' && node.artifact) links.push(node.artifact.href);
    });
    if (links.length) refs.set(id, links);
    else refs.delete(id);
  };
  const publish = () => watcher.links([...refs.values()].flat());
  Object.keys(useDeck.getState().slides).forEach(read);
  publish();
  useDeck.subscribe((state, previous) => {
    if (state.slides === previous.slides) return;
    for (const id of new Set([...refs.keys(), ...Object.keys(state.slides)])) {
      if (state.slides[id]?.slide !== previous.slides[id]?.slide) read(id);
    }
    publish();
  });
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') watcher.cameBack();
  });
}

/** Re-check the target and its permissions on click. The page may have changed since paste. */
export function displayCard(id: string, path: NodePath, expected: BoxNode, mode?: ArtifactCard['live']): void {
  const slide = editableEntry(id)?.slide;
  const card = expected.artifact;
  if (!slide || !card || nodeAt(slide, path) !== expected || isLocked(slide, path)) return;
  if (mode && (!previewAllowed(slide) || !cardDestination(card, cardHost(), useLinkedCards.getState().known.get(card.href))?.frame)) return;
  changeSlide(id, uiText('Change link display'), s => updateNodeAt(s, path, () => setCardMode(expected, mode)));
}

export function pastedCardAddress(text: string): string | undefined {
  const host = cardHost();
  const link = cardLink(text, host?.origin);
  if (!link || link.id === host?.self) return;
  return link.href;
}

export function pasteCard(href: string): void {
  const id = useView.getState().current;
  if (!id || !editableEntry(id)) return;
  const [path] = insertPinned(uiText('Paste link'), [pinNode(makeCard(href), centeredRect(640, 112))]);
  if (!path) return;
  const slide = editableEntry(id)?.slide;
  const node = slide && nodeAt(slide, path);
  if (!slide || !node || node.kind !== 'box' || !node.artifact || !previewAllowed(slide) || !cardHost()) return;
  let message: string | undefined;
  const close = () => {
    clearTimeout(timer);
    off();
    stop();
    if (message) toast.close(message);
  };
  const offer = () => {
    if (message || !cardDestination(node.artifact!, cardHost(), useLinkedCards.getState().known.get(href))?.frame) return;
    message = toast.add({
      title: uiText('Show the linked artifact on this slide?'),
      actionProps: { children: uiText('Show in slide'), onClick: () => { displayCard(id, path, node, 'read'); close(); } },
    });
  };
  const off = useLinkedCards.subscribe(offer);
  const stop = useView.subscribe(view => {
    if (view.current !== id || view.selection.length !== 1 || view.selection[0]?.join('.') !== path.join('.')) close();
  });
  const timer = setTimeout(close, 10_000);
  offer();
}
