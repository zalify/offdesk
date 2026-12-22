import { ARTIFACT_ID, artifactUrl } from '@openartifactsai/protocol';
import type { ArtifactCard } from './model.ts';

export interface CardLink {
  id: string;
  hash: string;
  href: string;
}

/** Only a canonical artifact address or a page on this host can name a card.
 * Never pass an address from the slide directly to an iframe. */
export function cardLink(value: string, hostOrigin?: string): CardLink | undefined {
  const text = value.trim();
  if (!text || text.length > 512 || /[\s\\\p{Cc}]/u.test(text)) return;
  const ref = /^open-artifacts?:\/\/artifact\/([^/?#]+)(#.*)?$/u.exec(text);
  let id = ref?.[1], hash = ref?.[2] ?? '';
  if (!ref) {
    if (!hostOrigin || !/^(https?:\/\/|\/a\/)/.test(text)) return;
    try {
      const url = new URL(text, hostOrigin);
      if (!/^https?:$/.test(url.protocol) || url.origin !== hostOrigin || url.search || url.username || url.password) return;
      id = /^\/a\/([^/]+)\/?$/.exec(url.pathname)?.[1];
      hash = url.hash;
    } catch { return; }
  }
  if (!id || !ARTIFACT_ID.test(id) || (hash && !/^#[A-Za-z0-9_.~:@+=%&/-]{1,200}$/.test(hash))) return;
  return { id, hash, href: artifactUrl(id) + hash };
}

export function readCard(href: string, live?: string | null, size?: string | null, call?: string | null): ArtifactCard | undefined {
  const address = cardLink(href);
  if (!address) return;
  const card: ArtifactCard = { href: address.href };
  // The HTML reader distinguishes a bare attribute (null) from an absent one (undefined).
  if (live === null || live === '' || live === 'read' || live === 'edit') {
    card.live = live === 'edit' ? 'edit' : 'read';
    const [width, height, extra] = (size ?? '').trim().split(/\s+/).map(Number);
    if (width && height && extra === undefined && width > 0 && width <= 100_000 && height > 0 && height <= 100_000) card.size = [width, height];
  }
  const label = call?.trim();
  if (label) card.call = label.slice(0, 120);
  return card;
}
