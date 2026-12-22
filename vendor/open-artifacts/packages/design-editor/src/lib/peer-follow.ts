import { uiFormat, uiText } from '../i18n/locale.ts';
/** Following another person on the canvas: the words, and the view a peer shares. */

/** The part of the canvas a person has on screen (world px). */
export interface PeerViewRect {
  x: number;
  y: number;
  w: number;
  h: number;
}

export const FOLLOW_WORDS = {
  follow: (name: string) => uiFormat`Follow ${name}`,
  stop: (name: string) => uiFormat`Stop following ${name}`,
  chip: (name: string) => uiFormat`Following ${name}`,
  started: (name: string) => uiFormat`Following ${name}. Press Escape to stop.`,
  left: uiText('The person you were following left.'),
  gone: (name: string) => uiFormat`No longer following ${name}.`,
  stopped: (name: string) => uiFormat`Stopped following ${name}.`,
  onPage: (names: readonly string[], more: number) => more > 0
    ? uiFormat`On this page: ${names.join(', ')}, and ${more} more`
    : uiFormat`On this page: ${names.join(', ')}`,
};

const finite = (value: unknown): number | null => (typeof value === 'number' && Number.isFinite(value) ? value : null);

/** A peer's view rect, when it is a sane one. */
export function readPeerView(value: unknown): PeerViewRect | null {
  if (!value || typeof value !== 'object') return null;
  const v = value as Record<string, unknown>;
  const [x, y, w, h] = [finite(v.x), finite(v.y), finite(v.w), finite(v.h)];
  if (x === null || y === null || w === null || h === null || !(w > 0 && h > 0) || w > 1e6 || h > 1e6) return null;
  return { x, y, w, h };
}

/** People grouped by the page they are on; the agent and anyone sharing nothing are left out. */
export function peersByPage<P extends { kind: string; state: { page: string | null } | null }>(peers: readonly P[]): Map<string | null, P[]> {
  const out = new Map<string | null, P[]>();
  for (const peer of peers) {
    if (peer.kind !== 'person' || !peer.state) continue;
    const page = peer.state.page;
    out.set(page, [...(out.get(page) ?? []), peer]);
  }
  return out;
}

/** The camera that shows `rect` in a window of `size`, no closer than `minZoom` and no further than 8×. */
export function cameraShowing(rect: PeerViewRect, size: { width: number; height: number }, minZoom: number) {
  const zoom = Math.max(minZoom, Math.min(size.width / rect.w, size.height / rect.h, 8));
  return { zoom, x: size.width / 2 - (rect.x + rect.w / 2) * zoom, y: size.height / 2 - (rect.y + rect.h / 2) * zoom };
}
