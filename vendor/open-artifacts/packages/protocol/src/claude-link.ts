/**
 * The links Open Artifacts copies an artifact from, read without fetching anything: the copy link of an artifact
 * shared to the web (`share.ts`, {@link parseWebShareCopyLink}) and the link of an artifact shared on claude.ai
 * ({@link parseClaudeArtifactLink}). The daemon copies from either (`artifacts.import` with `{ url }`); the home page
 * reads them here too, so it offers a copy only of a link the daemon takes. No Node or DOM APIs: browsers run it.
 */

import { isLoopbackHostName } from './network.ts';
import { parseWebShareCopyLink } from './share.ts';

/** claude.ai's own origin: its artifact pages. */
export const CLAUDE_SITE = 'https://claude.ai';

/** The domain of claude.ai's content origins: `<uuid>.frame.claudeusercontent.com`. */
export const CLAUDE_FRAME_DOMAIN = 'frame.claudeusercontent.com';

/** A link to an artifact of claude.ai. */
export interface ClaudeArtifactLink {
  /** The page the copy is of: the link without its query or fragment. */
  pageUrl: string;
  /** The content origin when the link is that origin; `null`: the page names it. */
  frame: string | null;
}

/** A content origin's name before {@link CLAUDE_FRAME_DOMAIN}: a lowercase uuid. */
export const CLAUDE_FRAME_UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

/** The id of an artifact page (`/artifact/<id>`). */
const PAGE_ID = /^[A-Za-z0-9_-]{6,64}$/;

/** A loopback address with plain http (tests). */
const isLoopbackHttp = (url: URL): boolean => url.protocol === 'http:' && isLoopbackHostName(url.hostname);

/**
 * Reads a link to an artifact of claude.ai: `https://claude.ai/artifact/<id>` or `https://claude.ai/code/artifact/<id>`
 * (with or without a trailing slash, any query or fragment ignored), or a page of its content origin
 * `https://<uuid>.frame.claudeusercontent.com`. Plain http only on a loopback host, as a page (tests). `null` for
 * anything else.
 */
export function parseClaudeArtifactLink(link: string): ClaudeArtifactLink | null {
  let url: URL;
  try {
    url = new URL(String(link).trim());
  } catch {
    return null;
  }
  if (url.username || url.password) return null;
  if (url.protocol === 'https:' && url.hostname.endsWith(`.${CLAUDE_FRAME_DOMAIN}`)) {
    const uuid = url.hostname.slice(0, -(CLAUDE_FRAME_DOMAIN.length + 1));
    if (!CLAUDE_FRAME_UUID.test(uuid) || url.port) return null;
    return { pageUrl: `${CLAUDE_SITE}/artifact/${uuid}`, frame: `https://${uuid}.${CLAUDE_FRAME_DOMAIN}` };
  }
  const page = url.protocol === 'https:' && url.hostname === 'claude.ai' && !url.port;
  if (!page && !isLoopbackHttp(url)) return null;
  const match = /^\/(code\/)?artifact\/([^/]+)\/?$/.exec(url.pathname);
  const id = match?.[2];
  if (!id || !PAGE_ID.test(id)) return null;
  return { pageUrl: `${url.origin}/${match[1] ?? ''}artifact/${id}`, frame: null };
}

/**
 * Which kind of link Open Artifacts can copy an artifact from `link` is: `'share'`, the copy link of an artifact shared
 * to the web or its share page ({@link parseWebShareCopyLink}); `'claude'`, the link of an artifact shared on claude.ai
 * ({@link parseClaudeArtifactLink}); `null`, neither. Which links the daemon copies (only a design canvas, a slide
 * deck, a design system or a page of claude.ai's, only a share whose owner allows copies) it says when it reads what
 * they point at.
 */
export function importLinkKind(link: string): 'share' | 'claude' | null {
  if (parseWebShareCopyLink(link)) return 'share';
  if (parseClaudeArtifactLink(link)) return 'claude';
  return null;
}
