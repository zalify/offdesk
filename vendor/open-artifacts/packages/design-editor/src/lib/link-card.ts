/**
 * What a link card says. A card stores only where it points and, at most, what kind of artifact that is; its title
 * is what the host says the artifact is called now. Until then the card is titled by the kind and shows the
 * address under it.
 */

import { uiText } from '../i18n/locale.ts';
import type { CanvasNote, LinkKind } from '@openartifactsai/design-core';
import type { LinkedArtifact } from '@openartifactsai/runtime';

export const LINK_KIND_LABELS: Record<LinkKind, string> = {
  slides: uiText('Slide deck'),
  motion: uiText('Motion'),
  sheet: uiText('Spreadsheet'),
  doc: uiText('Doc'),
  design: uiText('Design'),
  dashboard: uiText('Dashboard'),
  whiteboard: uiText('Whiteboard'),
};

/** The kind of card for an artifact of this type (`docs` → `doc`), or undefined for a type cards have no kind for. */
export function linkKindOfType(type: string | undefined): LinkKind | undefined {
  switch (type) {
    case 'slides':
    case 'motion':
    case 'design':
    case 'whiteboard':
      return type;
    case 'sheets':
      return 'sheet';
    case 'docs':
      return 'doc';
    case 'data':
      return 'dashboard';
    default:
      return undefined;
  }
}

/** The kind a card shows: the linked artifact's own, else the stored one. */
export function linkCardKind(note: Pick<CanvasNote, 'linkKind'>, live?: LinkedArtifact): LinkKind | undefined {
  return linkKindOfType(live?.type) ?? note.linkKind;
}

/** The card's kind as words: `Artifact` when unknown. */
export function linkKindLabel(note: Pick<CanvasNote, 'linkKind'>, live?: LinkedArtifact): string {
  const kind = linkCardKind(note, live);
  return kind ? LINK_KIND_LABELS[kind] : uiText('Artifact');
}

/** A link without its query. */
export function linkWithoutQuery(href: string): string {
  return href.split('?')[0] ?? href;
}

/** An address short enough for the card's second line: an artifact's id keeps only its end. */
export function shortLink(href: string): string {
  return linkWithoutQuery(href).replace(/^(?:https?|open-artifacts):\/\/(.*?\b(?:a|artifact)\/)[^#]*([^#]{8})(#.*)?$/, '$1…$2');
}

/** The card's title: what the artifact is called now, else its kind. */
export function linkCardTitle(note: Pick<CanvasNote, 'linkKind'>, live?: LinkedArtifact): string {
  return live?.title ?? linkKindLabel(note, live);
}

/** The card's second line: its kind once the title is known, else its address. */
export function linkCardSubtitle(note: Pick<CanvasNote, 'linkKind' | 'href'>, live?: LinkedArtifact): string {
  return live === undefined ? shortLink(note.href ?? '') : linkKindLabel(note, live);
}

/**
 * Only a local page the current Shell recognizes can be shown in the canvas.
 * Never send credentials, a sharing key or an arbitrary address into a frame.
 */
export function inlinePage(href: string | undefined, origin: string | null, ownId: string): string | null {
  if (!href || !origin) return null;
  try {
    const url = new URL(href);
    const id = /^\/a\/(art_[A-Za-z0-9_-]+)\/?$/.exec(url.pathname)?.[1];
    if (!id || id === ownId || url.origin !== origin || url.username || url.password || url.search) return null;
    if (!/^https?:$/.test(url.protocol) || !['localhost', '127.0.0.1', '[::1]'].includes(url.hostname)) return null;
    return url.href;
  } catch {
    return null;
  }
}

/** Return to the card's dimensions after leaving the inline view. */
export function linkDisplay(note: CanvasNote): Partial<CanvasNote> {
  if (note.live) return { w: note.live.cardWidth ?? 640, h: note.live.cardHeight ?? 112, live: undefined };
  return {
    w: Math.max(880, note.w ?? 0), h: Math.max(560, note.h ?? 0),
    live: { editable: false, cardWidth: note.w ?? 640, cardHeight: note.h ?? 112 },
  };
}
