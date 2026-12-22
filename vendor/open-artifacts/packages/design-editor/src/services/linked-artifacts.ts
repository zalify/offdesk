/**
 * What the link cards on the canvas open, as the host says now: each card's title and kind come from here
 * (lib/link-card.ts). Every card on every page is asked about, so a card shows its title as soon as its page does.
 */

import { useEffect } from 'react';
import { create } from 'zustand';
import { toast } from '@openartifactsai/ui';
import { uiText } from '../i18n/locale.ts';
import { useView } from '../state/view.ts';
import { patchNote } from './video-note.ts';
import { NO_LINKED_ARTIFACTS, watchLinkedArtifacts, type LinkedArtifacts } from '@openartifactsai/editor-kit';
import { inlinePage, linkDisplay } from '../lib/link-card.ts';
import { shellOrigin, type LinkedArtifact } from '@openartifactsai/runtime';
import type { Canvas } from '@openartifactsai/design-core';
import { useDocument } from '../state/document.ts';
import { maybeSession } from './session.ts';

export const useLinkedArtifacts = create<{ known: LinkedArtifacts; pasted: string | null }>(() => ({ known: NO_LINKED_ARTIFACTS, pasted: null }));

/** What the card with this address opens, when the host has said. */
export function useLinkedArtifact(href: string | undefined): LinkedArtifact | undefined {
  return useLinkedArtifacts((state) => (href ? state.known.get(href) : undefined));
}

/** The addresses of the link cards on the canvas. */
function linksOn(canvas: Canvas): string[] {
  return Object.values(canvas.notes).flatMap((note) => (note.kind === 'link' && note.href ? [note.href] : []));
}

/** Follows the canvas's link cards for as long as the page is open. */
export function startLinkedArtifacts(): () => void {
  const watcher = watchLinkedArtifacts({
    lookup: () => {
      const artifact = maybeSession()?.artifact;
      return artifact?.info ? (links) => artifact.info!(links) : null;
    },
    publish: (known) => useLinkedArtifacts.setState({ known }),
  });
  let notes = useDocument.getState().canvas.notes;
  watcher.links(linksOn(useDocument.getState().canvas));
  const off = useDocument.subscribe((state) => {
    if (state.canvas.notes === notes) return;
    notes = state.canvas.notes;
    watcher.links(linksOn(state.canvas));
  });
  const cameBack = (): void => {
    if (document.visibilityState === 'visible') watcher.cameBack();
  };
  document.addEventListener('visibilitychange', cameBack);
  return () => {
    off();
    document.removeEventListener('visibilitychange', cameBack);
  };
}

/** Do not nest another canvas inside an already embedded editor. Guests keep the card. */
export function localPage(href: string | undefined): string | null {
  const host = maybeSession();
  if (!host?.shell || host.viewer.role !== 'owner' || window.parent !== window.top) return null;
  return inlinePage(href, shellOrigin(), host.artifact.id);
}

export function useInlinePage(href: string | undefined): string | null {
  return useLinkedArtifact(href) ? localPage(href) : null;
}

/** A paste creates only a card. Offer to expand it once the Shell has identified the target. */
export function usePastedLinkOffer(): void {
  const id = useLinkedArtifacts(s => s.pasted);
  const note = useDocument(s => id && !s.readOnly && !s.canvasError ? s.canvas.notes[id] : undefined);
  const selected = useView(s => !!id && s.selection.kind === 'objects' && s.selection.notes.includes(id));
  const page = useInlinePage(note?.href);
  useEffect(() => {
    if (!id) return;
    const dismiss = () => useLinkedArtifacts.setState({ pasted: null });
    if (!selected || note?.kind !== 'link' || note.live || note.locked) {
      dismiss();
      return;
    }
    const outside = (event: PointerEvent) => {
      if (!(event.target instanceof Element && event.target.closest('[data-toast]'))) dismiss();
    };
    document.addEventListener('pointerdown', outside, true);
    const timer = setTimeout(dismiss, 10_000);
    const message = page && toast.add({
      title: uiText('Show this artifact in the page?'),
      actionProps: {
        children: uiText('Show in page'),
        onClick: () => {
          const doc = useDocument.getState();
          if (!doc.readOnly && !doc.canvasError && doc.canvas.notes[id] === note && localPage(note.href) === page) {
            patchNote(id, linkDisplay(note), 'Link display');
          }
          dismiss();
        },
      },
    });
    return () => {
      clearTimeout(timer);
      document.removeEventListener('pointerdown', outside, true);
      if (message) toast.close(message);
    };
  }, [id, note, page, selected]);
}
