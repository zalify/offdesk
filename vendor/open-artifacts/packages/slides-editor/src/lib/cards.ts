import {
  SLIDE_HEIGHT, SLIDE_WIDTH, cardLink, countSlideEmbeds, pinNode, pinnedRectOf, type ArtifactCard, type BoxNode, type Slide,
} from '@openartifactsai/slides-core';
import type { LinkedArtifact } from '@openartifactsai/runtime';

const supported = new Set(['slides', 'docs', 'data', 'sheets', 'design', 'motion', 'whiteboard']);

export function makeCard(href: string): BoxNode {
  const short = href.replace('open-artifacts://artifact/', '');
  return {
    kind: 'box', group: true, artifact: { href },
    style: { display: 'flex', 'flex-direction': 'column', 'justify-content': 'center', padding: '12px 24px', gap: '4px',
      background: '#ffffff', border: '2px solid #dedede', 'border-radius': '16px' },
    children: [
      { kind: 'text', tag: 'p', style: { 'font-size': '30px', 'font-weight': '600', color: '#232323' }, runs: [{ text: 'Linked artifact' }] },
      { kind: 'text', tag: 'p', style: { 'font-size': '22px', color: '#595959' }, runs: [{ text: short }] },
    ],
  };
}

export interface CardHost { origin: string; self: string; nested: boolean; editable: boolean }

/** A host-resolved link can be opened in its own window. A live preview
 * points back to that host, carries only a validated place and starts read-only. */
export function cardDestination(card: ArtifactCard, host: CardHost | undefined, info?: LinkedArtifact) {
  const address = cardLink(card.href);
  if (!address || !host || !info || host.self === address.id) return;
  let page: URL;
  try {
    page = new URL('/a/' + address.id, host.origin);
    if (!/^https?:$/.test(page.protocol) || page.origin !== host.origin) return;
  } catch { return; }
  page.hash = address.hash;
  const href = page.href;
  if (host.nested || !supported.has(info.type)) return { href };
  page.searchParams.set('toolbar', '0');
  page.searchParams.set('ask', '0');
  const editable = card.live === 'edit' && host.editable;
  page.searchParams.set('open_artifacts_card', editable ? 'edit' : 'read');
  if (!page.hash && !editable && (info.type === 'slides' || info.type === 'data')) page.hash = '#view-inline';
  return { href, frame: page.href, editable };
}

export function previewAllowed(slide: Slide): boolean {
  return countSlideEmbeds(slide) === 0;
}

/** Switching between view and edit leaves the live frame at its current size. */
export function setCardMode(node: BoxNode, live?: ArtifactCard['live']): BoxNode {
  const card = node.artifact;
  if (!card || card.live === live) return node;
  const rect = pinnedRectOf(node);
  const next: BoxNode = { ...node, artifact: live ? { ...card, live } : { href: card.href } };
  if (!rect || !!card.live === !!live) return next;
  if (live) next.artifact!.size = [rect.w, rect.h];
  const [w, h] = live
    ? [Math.min(SLIDE_WIDTH, Math.max(960, rect.w)), Math.min(SLIDE_HEIGHT, Math.max(600, rect.h))]
    : card.size ?? [640, 112];
  const x = Math.max(0, Math.min(SLIDE_WIDTH - w, rect.x + (rect.w - w) / 2));
  const y = Math.max(0, Math.min(SLIDE_HEIGHT - h, rect.y + (rect.h - h) / 2));
  return pinNode(next, { x, y, w, h }, false) as BoxNode;
}
