/**
 * What the snapshot camera (./snapshot.ts) sees of a page shown inside a viewer. The page's own frames are those of
 * {@link InnerPage.origins}; the viewer around them is left out.
 *
 * - Trouble: a file the page asked for that did not load (an answer of 400 or more, or a failure: refused, or not
 *   reached), and a console error, from before the page loads until the last picture. It is read over DevTools, so the
 *   page is not changed for it, the status and the reason are known, and a file only a stylesheet names (a font, a
 *   background) counts too.
 * - What can be clicked in the page's frame: one selector a line, ready to be clicked.
 * - Clicks: real mouse clicks, in turn, on what each selector finds in the page's frame, with a picture after each.
 *
 * The page's frame is another site than the viewer's, so Chrome runs it in a process of its own: the camera attaches to
 * it (`Target.setAutoAttach`), and a click goes to the viewer's page at the frame's place on it, as a person's would.
 *
 * Node only, like the camera. The scripts it runs in the page are strings, untouched by a bundler.
 */

/** A DevTools connection as the camera holds it. */
export interface DevTools {
  /** A command to a session (the browser's without one). */
  send(method: string, params?: Record<string, unknown>, sessionId?: string): Promise<Record<string, unknown>>;
  /** Every event of every session; the answer stops listening. */
  listen(listener: (method: string, params: Record<string, unknown>, sessionId: string | undefined) => void): () => void;
}

/** The page inside the viewer, as the camera is told of it. */
export interface InnerPage {
  /** The page's own origins: their frames are the page, everything else is the viewer's. */
  origins: readonly string[];
  /** Addresses the host serves itself (its runtime): their failures are not the page's. */
  skip?: (url: URL) => boolean;
  /** Scroll the page before the first picture: pixel offset from top, or a selector scrolled to center. */
  scroll?: number | string;
  /** Photograph the page screen by screen from the top, at most this many screens (1..12). */
  screens?: number;
  /** Explicit vertical scroll offsets to photograph (used by `compare_capture`). */
  scrollOffsets?: readonly number[];
  /** Selectors hovered in turn in the page's frame with real mouse movement, a picture after each. */
  hovers?: readonly string[];
  /** Selectors clicked in turn in the page's frame, a picture after each ({@link MAX_CLICKS} at most). */
  clicks?: readonly string[];
  /** Extra wait in ms before the first picture (after scroll) and after each hover/click. */
  waitMs?: number;
  /** Wait this many ms after the last picture and take one extra picture to check whether animations move. */
  afterMs?: number;
}

/** A file the page asked for that did not load, or a console error; `count` is how many times it came. */
export type Trouble =
  | { kind: 'load'; url: string; type: string; status?: number; statusText?: string; error?: string; blocked?: string; cors?: string; offline?: boolean; count: number }
  | { kind: 'console'; text: string; url?: string; line?: number; count: number };

/** What the camera saw of the page, beside its first picture. */
export interface InnerLook {
  trouble: Trouble[];
  /** Troubles past those kept: files that did not load, console errors. */
  leftOut: { loads: number; console: number };
  /** Distinct http(s) addresses the page's own frames asked for (excluding skipped runtime URLs), capped at 200. */
  requested: string[];
  /** What can be clicked in the page's frame, a selector a line; empty when there is nothing, or no frame. */
  clickable: string;
  /** Extra pictures taken after the first (screens, hovers, clicks, or `afterMs`), in order, as Chrome gave them (base64). */
  pictures: string[];
  /** Scroll offsets captured in multi-screen / compare mode (including the first picture's offset). */
  screenOffsets?: number[];
  /** Why `scroll` failed when a selector did not match. */
  scrollFailed?: string;
  /** The first hover or click that did not work: its kind, number (from 1), selector and why. It ended the list. */
  failed?: { kind: 'hover' | 'click'; n: number; selector: string; why: string };
  /** Result of `afterMs`: whether pixels changed between the picture before and after waiting. */
  motion?: { afterMs: number; changed: boolean };
  /** The camera's `read` once more after the last click/hover that worked; undefined without one. */
  readAfter?: unknown;
}

/** What {@link watchInnerPage} answers: optional pre-picture setup, then the watch finished after the first picture. */
export interface InnerWatch {
  /** Scrolls/waits inside the page's frame before the first picture and `read` are taken. */
  prepare(): Promise<void>;
  /**
   * Lists what can be clicked, runs screens/hovers/clicks/afterMs with `capture`, reads `read` again after the
   * last action that worked, and stops watching.
   */
  finish(capture: () => Promise<string>, read?: () => Promise<unknown>, firstPicture?: string): Promise<InnerLook>;
}

/** The most clicks/hovers one snapshot makes. */
export const MAX_CLICKS = 10;
/** The most screens one multi-screen snapshot takes. */
export const MAX_SCREENS = 12;

/**
 * Vertical scroll offsets for photographing a page of height `totalHeight` through a `viewportHeight` window in at
 * most `maxScreens` shots. Pages that fit within `maxScreens` step screen by screen (`0, vh, 2*vh, …`); longer pages
 * space the `maxScreens` offsets evenly from `0` to `totalHeight - vh` so the bottom of the page is never left out.
 */
export function screenOffsetsFor(totalHeight: number, viewportHeight: number, maxScreens: number): number[] {
  const step = Math.max(1, Math.round(viewportHeight));
  const limit = Math.max(1, Math.round(maxScreens));
  const needed = Math.max(1, Math.ceil(Math.max(0, totalHeight) / step));
  if (needed <= limit) return Array.from({ length: needed }, (_, i) => i * step);
  if (limit === 1) return [0];
  const maxY = Math.max(0, Math.ceil(totalHeight - step));
  return Array.from({ length: limit }, (_, i) => Math.round((i * maxY) / (limit - 1)));
}
/** The most files that did not load, and console errors, told one by one; past them they are only counted. */
const MAX_LOADS = 15;
const MAX_CONSOLE = 10;
/** How long a click waits for its selector to find something on screen that can be clicked, ms. */
const AIM_MS = 2500;
/** How long the page has to answer to a click before its picture, ms. */
const AFTER_CLICK_MS = 700;

/** Chrome's reasons for a request that never reached its site: this computer's network, not the page. */
const NOT_REACHED = new Set([
  'net::ERR_INTERNET_DISCONNECTED',
  'net::ERR_NAME_NOT_RESOLVED',
  'net::ERR_NAME_RESOLUTION_FAILED',
  'net::ERR_ADDRESS_UNREACHABLE',
  'net::ERR_NETWORK_CHANGED',
  'net::ERR_NETWORK_ACCESS_DENIED',
  'net::ERR_CONNECTION_REFUSED',
  'net::ERR_CONNECTION_RESET',
  'net::ERR_CONNECTION_CLOSED',
  'net::ERR_CONNECTION_FAILED',
  'net::ERR_CONNECTION_TIMED_OUT',
  'net::ERR_TIMED_OUT',
  'net::ERR_PROXY_CONNECTION_FAILED',
  'net::ERR_TUNNEL_CONNECTION_FAILED',
  'net::ERR_SOCKS_CONNECTION_FAILED',
]);

const sleep = (ms: number): Promise<void> => new Promise((done) => setTimeout(done, ms));
const originOf = (address: unknown): string | null => {
  if (typeof address !== 'string') return null;
  try {
    return new URL(address).origin;
  } catch {
    return null;
  }
};

// ---- text from the page -------------------------------------------------------------------------------------------

/**
 * Characters that show nothing, or turn the text around them: C0 controls but tab and line feed, DEL and the C1
 * controls, the soft hyphen, zero-width and direction marks, line and paragraph separators, the byte order mark,
 * interlinear annotation, a lone half of a surrogate pair, and the tag characters (U+E0000 to U+E007F).
 */
const UNSEEN = /[\u0000-\u0008\u000b-\u001f\u007f-\u009f\u00ad\u061c\u180e\u200b-\u200f\u2028-\u202e\u2060-\u206f\ufeff\ufff9-\ufffb\ud800-\udfff\u{e0000}-\u{e007f}]/gu;

/** `text` with every character that shows nothing written as its escape (`\u200b`, `\u{e0041}`), so none can hide words. */
export function visible(text: string): string {
  return text.replace(UNSEEN, (c) => {
    const code = c.codePointAt(0)!;
    return code > 0xffff ? `\\u{${code.toString(16)}}` : `\\u${code.toString(16).padStart(4, '0')}`;
  });
}

/** What one problem says about a trouble; `nameOf` names an address the way the agent knows it. */
export function describeTrouble(trouble: Trouble, nameOf: (url: URL) => string = (url) => url.href): string {
  const times = trouble.count > 1 ? ` (${trouble.count} times)` : '';
  if (trouble.kind === 'console') {
    const at = trouble.url ? ` (at ${placeOf(trouble.url, nameOf)}${trouble.line ? `:${trouble.line}` : ''})` : '';
    return `console error: ${trouble.text}${at}${times}`;
  }
  let why: string;
  if (trouble.status !== undefined) why = `${trouble.status}${trouble.statusText ? ` ${trouble.statusText}` : ''}`;
  else if (trouble.blocked === 'csp') why = "refused by the page's Content-Security-Policy";
  else if (trouble.blocked) why = `refused: ${trouble.blocked}`;
  else if (trouble.cors) why = `refused by CORS: ${trouble.cors}`;
  else if (trouble.offline) why = `${trouble.error}: this computer did not reach that site, which says nothing about the page; offline, or refused on this network`;
  else why = trouble.error ?? 'failed';
  return `failed to load: ${trouble.type} ${placeOf(trouble.url, nameOf)} (${why})${times}`;
}

function placeOf(address: string, nameOf: (url: URL) => string): string {
  try {
    const url = new URL(address);
    url.search = '';
    url.hash = '';
    return nameOf(url);
  } catch {
    return address;
  }
}

/** A request's kind, as a person names it. */
const KINDS: Record<string, string> = {
  Image: 'image',
  Font: 'font',
  Stylesheet: 'stylesheet',
  Script: 'script',
  Media: 'media',
  Fetch: 'request',
  XHR: 'request',
  Document: 'frame',
  Manifest: 'manifest',
  TextTrack: 'text track',
};

/** A console argument as text: a string as it is, an object by its description (an Error: its message and stack). */
function argText(arg: Record<string, unknown>): string {
  if (arg.type === 'string') return String(arg.value);
  if (arg.type === 'undefined') return 'undefined';
  if (typeof arg.unserializableValue === 'string') return arg.unserializableValue;
  if (arg.value !== undefined) return JSON.stringify(arg.value);
  if (typeof arg.description === 'string') return arg.description;
  return String(arg.type ?? '');
}

// ---- scripts run in the page's frame ------------------------------------------------------------------------------

/**
 * Shared by the outline and the aim: what role and name an element has (a short form of the browser's own), whether
 * it shows, and how a selector finds it. A selector is `role=<role>`, with `[name="<words>"]` (any part of the name,
 * case ignored; `[name="<words>" s]`: the whole name, case kept), or any CSS selector; either may end in `>> nth=<n>`,
 * the n-th (from 0) of what it finds on screen. Anything after ` — ` outside quotes is an outline line's note.
 */
const FINDING = String.raw`
  const squash = (text) => String(text ?? '').replace(/\s+/g, ' ').trim();
  const cut = (text) => (text.length > 40 ? text.slice(0, 39) + '…' : text);
  const shown = (el) => el.getClientRects().length > 0 && (el.checkVisibility ? el.checkVisibility({ visibilityProperty: true }) : true);
  const FIELD = /^(input|select|textarea)$/;
  const BUTTON_INPUT = /^(button|submit|reset|image)$/;
  const roleOf = (el) => {
    const given = squash(el.getAttribute('role')).split(' ')[0];
    if (given) return given.toLowerCase();
    const tag = el.localName;
    if (tag === 'button' || tag === 'summary') return 'button';
    if (tag === 'a') return el.hasAttribute('href') ? 'link' : '';
    if (tag === 'select') return el.multiple || el.size > 1 ? 'listbox' : 'combobox';
    if (tag === 'textarea') return 'textbox';
    if (tag === 'option') return el.closest('select') ? '' : 'option';
    if (tag !== 'input') return '';
    const type = (el.getAttribute('type') || 'text').toLowerCase();
    if (type === 'checkbox') return el.hasAttribute('switch') ? 'switch' : 'checkbox';
    if (type === 'radio') return 'radio';
    if (BUTTON_INPUT.test(type)) return 'button';
    if (type === 'range') return 'slider';
    if (type === 'hidden') return '';
    return el.hasAttribute('list') ? 'combobox' : 'textbox';
  };
  const nameOf = (el) => {
    const by = el.getAttribute('aria-labelledby');
    if (by) {
      const text = squash(by.split(/\s+/).map((id) => document.getElementById(id)?.innerText ?? '').join(' '));
      if (text) return text;
    }
    const label = squash(el.getAttribute('aria-label'));
    if (label) return label;
    if (el.labels && el.labels.length) {
      const text = squash([...el.labels].map((l) => l.innerText).join(' '));
      if (text) return text;
    }
    if (el.localName === 'input' && BUTTON_INPUT.test(el.type)) return squash(el.type === 'image' ? el.alt : el.value || el.type);
    if (!FIELD.test(el.localName)) {
      const text = squash(el.innerText);
      if (text) return text;
      const inner = el.querySelector('[aria-label],img[alt],svg title');
      const own = inner ? squash(inner.getAttribute('aria-label') || inner.getAttribute('alt') || inner.textContent) : '';
      if (own) return own;
    }
    return squash(el.getAttribute('title') || el.getAttribute('placeholder') || '');
  };
  const pathOf = (start) => {
    const steps = [];
    for (let el = start; el && el !== document.documentElement && steps.length < 12; el = el.parentElement) {
      if (el.id && /^[A-Za-z][\w-]*$/.test(el.id)) {
        steps.unshift('#' + el.id);
        break;
      }
      let nth = 1;
      for (let sib = el.previousElementSibling; sib; sib = sib.previousElementSibling) if (sib.tagName === el.tagName) nth++;
      steps.unshift(el.localName + ':nth-of-type(' + nth + ')');
    }
    return steps.join(' > ') || 'html';
  };
  /** The selector part of a line: what comes before ' — ' outside quotes. */
  const selectorPart = (line) => {
    let quote = '';
    for (let i = 0; i < line.length; i++) {
      const c = line[i];
      if (quote) {
        if (c === '\\') i++;
        else if (c === quote) quote = '';
      } else if (c === '"' || c === "'") quote = c;
      else if (line.startsWith(' — ', i)) return line.slice(0, i);
    }
    return line;
  };
  const ROLE = /^role=([a-z]+)(?:\[name=(?:"((?:[^"\\]|\\.)*)"|'((?:[^'\\]|\\.)*)')(?:\s*([is]))?\])?$/i;
  /** Everything the selector finds on screen, in the page's order; throws on a selector that is not one. */
  const findAll = (raw) => {
    let selector = selectorPart(String(raw)).trim();
    let nth = null;
    const tail = /\s*>>\s*nth=(\d+)\s*$/.exec(selector);
    if (tail) {
      nth = Number(tail[1]);
      selector = selector.slice(0, tail.index).trim();
    }
    let found;
    const role = ROLE.exec(selector);
    if (role) {
      const want = role[2] ?? role[3];
      const name = want === undefined ? null : want.replace(/\\(.)/g, '$1').replace(/…$/, '');
      const exact = role[4] === 's';
      found = [...document.querySelectorAll('*')].filter((el) => {
        if (roleOf(el) !== role[1].toLowerCase() || !shown(el)) return false;
        if (name === null) return true;
        const has = nameOf(el);
        return exact ? has === squash(name) : has.toLowerCase().includes(squash(name).toLowerCase());
      });
    } else {
      found = [...document.querySelectorAll(selector)].filter(shown);
    }
    return { found, nth };
  };
  const find = (raw) => {
    const { found, nth } = findAll(raw);
    return found[nth ?? 0] ?? null;
  };
`;

/** The roles a person clicks: no links that leave the page, headings or text. */
const CLICKABLE_ROLES = 'tab button checkbox radio switch option menuitem menuitemcheckbox menuitemradio treeitem combobox gridcell';

/** What can be clicked in the page, a line each: a selector for it, then after ' — ' what it says and its state. */
export const CLICKABLE_SCRIPT = String.raw`(() => {
  ${FINDING}
  const ROLES = new Set('${CLICKABLE_ROLES}'.split(' '));
  const quoted = (text) => '"' + text.replace(/\\/g, '\\\\').replace(/"/g, '\\"') + '"';
  const until = performance.now() + 400;
  const lines = [];
  const listed = [];
  const counted = new Map();
  for (const el of document.querySelectorAll('body *')) {
    if (lines.length >= 60 || performance.now() > until) break;
    let role = roleOf(el);
    // A link that only moves within the page (a table of contents, a "next" arrow) is clicked like a button.
    if (role === 'link' && !/^#./.test(el.getAttribute('href') || '')) continue;
    if (!ROLES.has(role) && role !== 'link') {
      // No role, but drawn to be clicked: the outermost element with a pointer cursor, not inside something listed.
      if (role || getComputedStyle(el).cursor !== 'pointer' || (el.parentElement && getComputedStyle(el.parentElement).cursor === 'pointer')) continue;
      if (!shown(el) || listed.some((other) => other.contains(el) || el.contains(other))) continue;
      const name = cut(nameOf(el));
      listed.push(el);
      lines.push(pathOf(el) + (name ? ' — ' + quoted(name) : ''));
      continue;
    }
    if (!shown(el)) continue;
    const name = cut(nameOf(el));
    let selector = 'role=' + role + (name ? '[name=' + quoted(name) + ']' : '');
    const { found } = findAll(selector);
    const nth = found.indexOf(el);
    if (nth > 0) selector += ' >> nth=' + nth;
    const states = [];
    if (el.getAttribute('aria-selected') === 'true') states.push('selected');
    if (el.getAttribute('aria-checked') === 'true' || el.checked === true) states.push('checked');
    if (el.getAttribute('aria-pressed') === 'true') states.push('pressed');
    if (el.getAttribute('aria-expanded') === 'true') states.push('expanded');
    if (el.getAttribute('aria-expanded') === 'false') states.push('collapsed');
    if (el.getAttribute('aria-current') && el.getAttribute('aria-current') !== 'false') states.push('current');
    if (el.matches(':disabled') || el.getAttribute('aria-disabled') === 'true') states.push('disabled');
    listed.push(el);
    lines.push(selector + (states.length ? ' — ' + states.join(', ') : ''));
  }
  return lines.join('\n').slice(0, 3000);
})()`;

/**
 * Finds what a selector names, brings it on screen, and says where to point at it in the frame's viewport, or why it
 * cannot be reached (`wait`: it may still come, as a dialog or a slide moves in). With `allowDisabled`, skips the
 * disabled check (for hover targets that may not be interactive controls).
 */
export function aimScript(selector: string, allowDisabled = false): string {
  return String.raw`(() => {
  ${FINDING}
  let el;
  try {
    el = find(${JSON.stringify(selector)});
  } catch (error) {
    return { why: 'it is not a selector (' + String(error && error.message || error).slice(0, 120) + ')' };
  }
  if (!el) return { wait: true, why: 'nothing on screen matches it' };
  if (${allowDisabled ? 'false' : 'true'} && (el.matches(':disabled') || el.getAttribute('aria-disabled') === 'true')) return { wait: true, why: 'it is disabled' };
  const initialBox = el.getBoundingClientRect();
  if (initialBox.top < 0 || initialBox.bottom > innerHeight || initialBox.left < 0 || initialBox.right > innerWidth) {
    // inline: 'nearest' avoids horizontally scrolling overflow:hidden ancestors when aiming at edge controls.
    el.scrollIntoView({ block: 'center', inline: 'nearest', behavior: 'instant' });
  }
  const box = el.getBoundingClientRect();
  const left = Math.max(0, box.left);
  const top = Math.max(0, box.top);
  const right = Math.min(innerWidth, box.right);
  const bottom = Math.min(innerHeight, box.bottom);
  if (right - left < 1 || bottom - top < 1) return { wait: true, why: 'it has no size on screen' };
  const x = (left + right) / 2;
  const y = (top + bottom) / 2;
  const hit = document.elementFromPoint(x, y);
  const label = hit && hit.closest('label');
  const reached = hit && (hit === el || el.contains(hit) || (label && label.control === el));
  if (!reached) return { wait: true, why: 'it is covered by ' + (hit ? pathOf(hit) : 'nothing') };
  return { x, y, width: innerWidth };
})()`;
}

/** Scrolls `selector` to the center of the page's viewport; returns `{ok: true, y}` or `{why}`. */
export function scrollSelectorScript(selector: string): string {
  return String.raw`(() => {
  ${FINDING}
  let el;
  try {
    el = find(${JSON.stringify(selector)});
  } catch (error) {
    return { why: 'it is not a selector (' + String(error && error.message || error).slice(0, 120) + ')' };
  }
  if (!el) return { why: 'nothing on screen matches it' };
  el.scrollIntoView({ block: 'center', inline: 'nearest', behavior: 'instant' });
  return { ok: true, y: Math.round(scrollY) };
})()`;
}

const TWO_FRAMES = 'new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(() => done(true))))';

// ---- the watch ----------------------------------------------------------------------------------------------------

/**
 * Starts watching the page inside the viewer on the camera's page session `top`, before it navigates: attaches to every
 * frame Chrome runs in a process of its own (each paused until watched), and notes what goes wrong in the page's own.
 */
export async function watchInnerPage(cdp: DevTools, top: string, page: InnerPage): Promise<InnerWatch> {
  const origins = new Set(page.origins.map(originOf).filter((o): o is string => !!o));
  const ours = (address: unknown): boolean => {
    const origin = originOf(address);
    return !!origin && origins.has(origin);
  };
  /** The frames in a process of their own: their target (the frame's id) and session. */
  const frames = new Map<string, string>();
  /** Each script context's origin, by session and context id. */
  const contexts = new Map<string, string>();
  /** The page's requests by session and id: their address and kind. A request reported once is dropped. */
  const requests = new Map<string, { url: string; type: string }>();
  /** Distinct http(s) URLs the page's own frames requested (capped at 200), for carry-over checks. */
  const requested = new Set<string>();
  const loads = new Map<string, Trouble>();
  const consoles = new Map<string, Trouble>();
  const leftOut = { loads: 0, console: 0 };
  let scrollFailed: string | undefined;

  const note = (into: Map<string, Trouble>, key: string, trouble: Trouble, max: number, kind: 'loads' | 'console'): void => {
    const known = into.get(key);
    if (known) known.count++;
    else if (into.size < max) into.set(key, trouble);
    else leftOut[kind]++;
  };
  const watchSession = async (sessionId: string | undefined): Promise<void> => {
    await Promise.all([
      cdp.send('Network.enable', {}, sessionId),
      cdp.send('Runtime.enable', {}, sessionId),
      cdp.send('Target.setAutoAttach', { autoAttach: true, waitForDebuggerOnStart: true, flatten: true }, sessionId),
    ]).catch(() => undefined);
  };

  const stop = cdp.listen((method, params, sessionId) => {
    const key = (id: unknown): string => `${sessionId ?? ''}:${String(id)}`;
    switch (method) {
      case 'Target.attachedToTarget': {
        const child = params.sessionId as string;
        const info = (params.targetInfo ?? {}) as { targetId?: string; type?: string };
        void (async () => {
          try {
            if (info.type === 'iframe' && info.targetId) {
              frames.set(info.targetId, child);
              await watchSession(child);
            }
          } finally {
            // Every target waits until it is told to run: a worker too, which is not watched.
            await cdp.send('Runtime.runIfWaitingForDebugger', {}, child).catch(() => undefined);
          }
        })();
        return;
      }
      case 'Target.detachedFromTarget':
        for (const [target, session] of frames) if (session === params.sessionId) frames.delete(target);
        return;
      case 'Runtime.executionContextCreated': {
        const context = (params.context ?? {}) as { id?: number; origin?: string };
        if (context.id !== undefined && typeof context.origin === 'string') contexts.set(key(context.id), context.origin);
        return;
      }
      case 'Network.requestWillBeSent': {
        const request = (params.request ?? {}) as { url?: string };
        if (typeof request.url !== 'string' || !/^https?:/i.test(request.url) || !ours(params.documentURL)) return;
        try {
          if (page.skip?.(new URL(request.url))) return;
        } catch {
          return;
        }
        requests.set(key(params.requestId), { url: request.url, type: KINDS[String(params.type)] ?? 'file' });
        if (requested.size < 200) requested.add(request.url);
        return;
      }
      case 'Network.responseReceived': {
        const asked = requests.get(key(params.requestId));
        const response = (params.response ?? {}) as { status?: number; statusText?: string };
        if (!asked || typeof response.status !== 'number' || response.status < 400) return;
        requests.delete(key(params.requestId));
        note(loads, `${asked.url} ${response.status}`, { kind: 'load', url: asked.url, type: asked.type, status: response.status, statusText: response.statusText || undefined, count: 1 }, MAX_LOADS, 'loads');
        return;
      }
      case 'Network.loadingFailed': {
        const asked = requests.get(key(params.requestId));
        requests.delete(key(params.requestId));
        const error = typeof params.errorText === 'string' ? params.errorText : 'failed';
        // Dropped by the page itself (a new src, a navigation, an abort): not a failure.
        if (!asked || params.canceled === true || error === 'net::ERR_ABORTED') return;
        const blocked = typeof params.blockedReason === 'string' ? params.blockedReason : undefined;
        const cors = (params.corsErrorStatus as { corsError?: string } | undefined)?.corsError;
        const offline = NOT_REACHED.has(error) && !ours(asked.url);
        note(loads, `${asked.url} ${error}`, { kind: 'load', url: asked.url, type: asked.type, error, ...(blocked ? { blocked } : {}), ...(cors ? { cors } : {}), ...(offline ? { offline } : {}), count: 1 }, MAX_LOADS, 'loads');
        return;
      }
      case 'Runtime.consoleAPICalled': {
        if (params.type !== 'error' && params.type !== 'assert') return;
        const frame = ((params.stackTrace as { callFrames?: { url?: string; lineNumber?: number }[] } | undefined)?.callFrames ?? [])[0];
        const origin = contexts.get(key(params.executionContextId)) ?? originOf(frame?.url);
        if (!origin || !origins.has(origin)) return;
        const args = Array.isArray(params.args) ? (params.args as Record<string, unknown>[]) : [];
        const text = (params.type === 'assert' ? 'Assertion failed: ' : '') + args.map(argText).join(' ').replace(/\s+/g, ' ').trim().slice(0, 400);
        const url = frame?.url && /^https?:/i.test(frame.url) ? frame.url : undefined;
        note(consoles, text, { kind: 'console', text, ...(url ? { url, line: (frame?.lineNumber ?? 0) + 1 } : {}), count: 1 }, MAX_CONSOLE, 'console');
        return;
      }
      default:
    }
  });
  await watchSession(top);

  /** The page's frame: a frame of its own origin under the viewer's page, its session and its id. */
  const pageFrame = async (): Promise<{ session: string; frameId: string } | null> => {
    for (const [frameId, session] of frames) {
      const out = (await cdp.send('Runtime.evaluate', { expression: 'location.origin', returnByValue: true }, session).catch(() => null)) as { result?: { value?: unknown } } | null;
      if (origins.has(String(out?.result?.value))) return { session, frameId };
    }
    return null;
  };
  const evaluate = async (session: string, expression: string, awaitPromise = false): Promise<unknown> => {
    const out = (await cdp.send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise }, session).catch(() => null)) as { result?: { value?: unknown } } | null;
    return out?.result?.value;
  };

  /** Aims at `selector` in the page's frame and dispatches a hover (`mouseMoved`) or real click. */
  const pointAt = async (selector: string, mode: 'hover' | 'click'): Promise<string | null> => {
    const frame = await pageFrame();
    if (!frame) return "the page's frame was not found";
    const until = Date.now() + AIM_MS;
    const allowDisabled = mode === 'hover';
    let aimed: { x?: number; y?: number; width?: number; wait?: boolean; why?: string } = { why: 'it was not found in time' };
    for (;;) {
      aimed = ((await evaluate(frame.session, aimScript(selector, allowDisabled))) ?? { wait: true, why: 'the page did not answer' }) as typeof aimed;
      if (!aimed.why) {
        // Brought on screen: once it is drawn there, where it is now.
        await evaluate(frame.session, TWO_FRAMES, true);
        aimed = ((await evaluate(frame.session, aimScript(selector, allowDisabled))) ?? { why: 'the page did not answer' }) as typeof aimed;
      }
      if (!aimed.why || !aimed.wait || Date.now() > until) break;
      await sleep(150);
    }
    if (aimed.why) return aimed.why;
    // Where the frame's viewport is on the viewer's page, and how much it is scaled there.
    const owner = (await cdp.send('DOM.getFrameOwner', { frameId: frame.frameId }, top).catch(() => null)) as { backendNodeId?: number } | null;
    const model = owner?.backendNodeId === undefined ? null : ((await cdp.send('DOM.getBoxModel', { backendNodeId: owner.backendNodeId }, top).catch(() => null)) as { model?: { content?: number[] } } | null);
    const quad = model?.model?.content;
    if (!quad || quad.length < 8) return "the page's frame has no place on the page";
    const scale = aimed.width ? (quad[2]! - quad[0]!) / aimed.width : 1;
    const x = quad[0]! + aimed.x! * scale;
    const y = quad[1]! + aimed.y! * scale;
    await cdp.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x, y }, top);
    if (mode === 'click') {
      await cdp.send('Input.dispatchMouseEvent', { type: 'mousePressed', x, y, button: 'left', buttons: 1, clickCount: 1 }, top);
      await cdp.send('Input.dispatchMouseEvent', { type: 'mouseReleased', x, y, button: 'left', buttons: 0, clickCount: 1 }, top);
    }
    return null;
  };

  /** Scrolls the page's frame to pixel offset `y` and waits two animation frames. */
  const scrollFrameTo = async (session: string, y: number): Promise<void> => {
    await evaluate(session, `window.scrollTo({ top: ${Math.max(0, Math.round(y))}, behavior: 'instant' }), 1`);
    await evaluate(session, TWO_FRAMES, true);
  };

  return {
    prepare: async () => {
      const initialOffset = page.scrollOffsets?.length ? page.scrollOffsets[0]! : undefined;
      if (page.scroll !== undefined) {
        const frame = await pageFrame();
        if (!frame) {
          scrollFailed = "the page's frame was not found";
        } else if (typeof page.scroll === 'number') {
          await scrollFrameTo(frame.session, page.scroll);
        } else {
          const out = ((await evaluate(frame.session, scrollSelectorScript(page.scroll))) ?? { why: 'the page did not answer' }) as { ok?: boolean; why?: string };
          if (out.why) scrollFailed = `scroll selector ${page.scroll} did not match (${out.why})`;
          else await evaluate(frame.session, TWO_FRAMES, true);
        }
        await sleep(Math.max(250, page.waitMs ?? 0));
      } else if (initialOffset !== undefined && initialOffset > 0) {
        const frame = await pageFrame();
        if (frame) await scrollFrameTo(frame.session, initialOffset);
        await sleep(Math.max(300, page.waitMs ?? 0));
      } else if (page.waitMs && page.waitMs > 0) {
        await sleep(page.waitMs);
      }
    },
    finish: async (capture, read, firstPicture) => {
      try {
        const frame = await pageFrame();
        const clickable = frame ? String((await evaluate(frame.session, CLICKABLE_SCRIPT)) ?? '') : '';
        const pictures: string[] = [];
        let screenOffsets: number[] | undefined;
        let failed: InnerLook['failed'];
        let motion: InnerLook['motion'];
        const said = (error: unknown): string => (error instanceof Error ? error.message : String(error));
        const actionWait = page.waitMs ?? AFTER_CLICK_MS;

        if (page.scrollOffsets?.length || page.screens) {
          let offsets: number[];
          if (page.scrollOffsets?.length) {
            offsets = [...page.scrollOffsets];
          } else {
            const dims = frame
              ? ((await evaluate(frame.session, '({ h: Math.max(document.documentElement.scrollHeight, document.body ? document.body.scrollHeight : 0), vh: Math.max(1, innerHeight) })')) as { h?: number; vh?: number } | null)
              : null;
            const totalH = dims?.h ?? 0;
            const step = dims?.vh ?? 900;
            offsets = screenOffsetsFor(totalH, step, Math.min(page.screens!, MAX_SCREENS));
          }
          screenOffsets = offsets;
          if (frame) {
            for (const y of offsets.slice(1)) {
              await scrollFrameTo(frame.session, y);
              await sleep(Math.max(350, page.waitMs ?? 0));
              pictures.push(await capture());
            }
          }
        } else {
          const hovers = (page.hovers ?? []).slice(0, MAX_CLICKS);
          const clicks = (page.clicks ?? []).slice(0, Math.max(0, MAX_CLICKS - hovers.length));
          const runList = async (kind: 'hover' | 'click', list: readonly string[]): Promise<boolean> => {
            for (const [i, selector] of list.entries()) {
              let why = await pointAt(selector, kind).catch(said);
              if (!why) {
                await sleep(actionWait);
                why = await capture().then(
                  (picture) => {
                    pictures.push(picture);
                    return null;
                  },
                  (error: unknown) => `the picture after it failed: ${said(error)}`,
                );
              }
              if (why) {
                failed = { kind, n: i + 1, selector, why };
                return false;
              }
            }
            return true;
          };
          const hoveredOk = await runList('hover', hovers);
          if (hoveredOk) await runList('click', clicks);
          if (!failed && page.afterMs) {
            const before = pictures.at(-1) ?? firstPicture ?? '';
            await sleep(page.afterMs);
            const after = await capture();
            pictures.push(after);
            motion = { afterMs: page.afterMs, changed: after !== before };
          }
        }
        const readAfter = !screenOffsets && pictures.length && read ? await read() : undefined;
        return {
          trouble: [...loads.values(), ...consoles.values()],
          leftOut,
          requested: [...requested],
          clickable,
          pictures,
          ...(screenOffsets ? { screenOffsets } : {}),
          ...(scrollFailed ? { scrollFailed } : {}),
          ...(failed ? { failed } : {}),
          ...(motion ? { motion } : {}),
          ...(readAfter === undefined ? {} : { readAfter }),
        };
      } finally {
        stop();
      }
    },
  };
}
