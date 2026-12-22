
























import type { ChromeAction, ChromeCommand, ChromeExportItem, ChromeFormat, ChromeReport, ChromeWhy, PageToShell, ShellToPage, TranslateStatus } from '@openartifactsai/protocol';
import type { CapErrorBody, FrameEmbedEvent, FrameEmbedOverlay, FrameEmbedRect, FrameEvent, FrameInit, FrameSession } from '../wire.ts';
import type { FrameCommentsUi, PageThread } from './comments-ui/main.tsx';
import type { McpShellHost, McpShellModule } from './mcp-shell.ts';
import type { MediaShellHost, MediaShellModule } from './media-shell.ts';

/* eslint-disable @typescript-eslint/no-explicit-any */
type Any = any;

(() => {
  'use strict';
  // ---- Names from before the rename (the protocol's legacy-wire.ts; this script imports types only, as it also runs
  // from source with its types stripped, so they are spelled here). A Shell or a page runtime from before the rename
  // puts its envelope's kind under `openArtifact` and names the Shell by `open_artifact_shell`.
  const LEGACY_SHELL_PARAM = 'open_artifact_shell';
  const LEGACY_ENVELOPE_KEY = 'openArtifact';
  /** An envelope from an older peer (only `openArtifact`) with `openArtifacts` set; anything else as it is. */
  const adoptLegacyEnvelope = <T,>(data: T): T => {
    if (!data || typeof data !== 'object' || Array.isArray(data)) return data;
    const record = data as Record<string, unknown>;
    if (record.openArtifacts !== undefined || typeof record[LEGACY_ENVELOPE_KEY] !== 'string') return data;
    return { ...record, openArtifacts: record[LEGACY_ENVELOPE_KEY] } as T;
  };
  /** An envelope to send with its kind under both keys. */
  const withLegacyEnvelope = <T extends { openArtifacts: string }>(message: T): T => ({ ...message, [LEGACY_ENVELOPE_KEY]: message.openArtifacts });

  const $ = <T extends HTMLElement = HTMLElement>(id: string): T => document.getElementById(id) as T;
  const params = new URLSearchParams(location.search);
  const LOCAL_ORIGIN = /^http:\/\/(127\.0\.0\.1|localhost|\[::1\]):\d{1,5}$/;
  const askedOuter = params.get('open_artifacts_shell') || params.get(LEGACY_SHELL_PARAM) || '';
  // A loopback Shell is taken at once; any other only when the session names it (a site's app origin), so a page
  // that frames this one under a made-up parameter speaks to no one. Its messages until then wait in `outerEarly`.
  let outerOrigin: string | null = LOCAL_ORIGIN.test(askedOuter) ? askedOuter : null;
  let outer: Window | null = outerOrigin && window.parent !== window ? window.parent : null;
  const outerPending = !outer && !!askedOuter && window.parent !== window;
  const outerEarly: unknown[] = [];
  /** A Shell of this computer frames this one: the Shell an embed's frame loads another artifact from. */
  const loopbackOuter = (): boolean => !!outer && !!outerOrigin && LOCAL_ORIGIN.test(outerOrigin);
  const embedAsked = params.get('open_artifacts_embed') === '1';
  /**
   * Another page artifact shows this one inside one of its elements (`open_artifacts_embed=1`, passed on by the Shell
   * around this one): the page hears the input it is given, and its height and messages go up to the page that embeds
   * it. A Shell of this computer is known at once; a site's Shell only once the session names its origin, so this is
   * set again then (before the page loads, and before the Shell's early messages are read).
   */
  let embedded = embedAsked && loopbackOuter();
  /**
   * The Shell shows the artifact view-only (`open_artifacts_card=read`: a card, or an embed that may not edit): every
   * request to frame-host says so (`card=read`), and the viewer gets no more than viewing there.
   */
  const cardRead = params.get('open_artifacts_card') === 'read';
  const client = randomId(16);
  const api = (name: string): string => {
    const url = new URL(`api/frame/${name}`, location.href);
    // Set on the query as it is, so what the name encoded stays encoded.
    if (cardRead) url.search = url.search ? `${url.search}&card=read` : '?card=read';
    return url.href;
  };
  const CHROME_PROTOCOL = 1;
  const STALE_MESSAGE = 'not run: the artifact was updated';
  const UNDECLARED_MESSAGE = 'the version this view runs does not declare it';
  const DEFAULT_CAP_BUDGETS = { mcp: { callTool: 130_000 }, sample: { sample: 330_000 }, endpoints: { fetch: 130_000 }, assets: { upload: 270_000 } };
  /** Calls answered after a decision or a long upload: acked so the page waits 900 s instead of its short timer. */
  const ACKED = new Set(['assets.upload', 'comments.sendToAgent', 'room.sendToAgentSession', 'artifact.publish']);
  /** A snapshot's view (`session.snapshot`): the page has this long to say it is ready, and to hold its reveal. */
  const SNAPSHOT_READY_S = 8;
  const SNAPSHOT_HOLD_MS = 5_000;
  /** How long a reload for a file change waits for the page to take down what it puts back afterwards. */
  const RELOAD_CAPTURE_MS = 250;
  /** The same, for a page that hands its own state over (`hot.snapshot`): its snapshot has this long. */
  const HOT_SNAPSHOT_MS = 1500;
  /** How long a page that decides about a change of its files (`hot.accept`) has to answer. */
  const HOT_VERDICT_MS = 2000;
  /** The shortest time between two notices that the page could not open something. */
  const BLOCKED_NOTICE_MS = 5000;
  /** Alt+C turns comment mode on and off; the page passes it up while it has focus (outside its fields). */
  const COMMENT_SHORTCUT = { id: 'toggle_comment_mode', key: 'KeyC', alt: true, skipInEditable: true };
  /** An embed's limits, as the protocol has them: its input's and a message's JSON text in UTF-8 bytes, its height in px. */
  const MAX_EMBED_INPUT_BYTES = 262_144;
  const MAX_EMBED_EMIT_BYTES = 65_536;
  const MAX_EMBED_HEIGHT = 100_000;
  /** On a site, the protocol's MAX_EMBEDS (keys held at once) and MAX_EMBED_RECT (the largest coordinate or size, px). */
  const MAX_EMBEDS = 12;
  const MAX_EMBED_RECT = 1_000_000;
  /** The protocol's ARTIFACT_ID: the Shell draws no embed of an id it would not take. */
  const ARTIFACT_ID = /^art_[0-9a-z]{10,40}$/;

  let session: FrameSession | null = null;
  let frame: HTMLIFrameElement | null = null;
  /** The frame that still shows the last page while the next one loads under it. */
  let leaving: HTMLIFrameElement | null = null;
  let pageWin: Window | null = null;
  let contentOrigin = '';
  let ver = '';
  /** The broker generation: a call stamped with another is refused. */
  let gen = 1;
  let ready = false;
  let readyTimer: ReturnType<typeof setTimeout> | null = null;
  let revealHeld = false;
  let revealed = false;
  let connected = false;
  /** The room's peers as the stream last gave them, for a page that connects (or reloads) after that event. */
  let peers: unknown[] = [];
  const subs = new Map<string, { kind: 'doc' | 'query'; path: string; spec: unknown; gen: number }>();
  const rerun = new Set<string>();
  let rerunTimer: ReturnType<typeof setTimeout> | null = null;

  /**
   * This tab's name for the page's window (`{"tab": "<id>"}`), kept across the shell's own reloads in the tab: the page
   * keeps its scroll position per tab.
   */
  const pageTab = ((): string => {
    const key = 'open-artifacts:tab';
    try {
      const have = sessionStorage.getItem(key);
      if (have && /^[0-9a-z]{1,32}$/.test(have)) return have;
      const made = randomId(10).toLowerCase();
      sessionStorage.setItem(key, made);
      return made;
    } catch {
      return randomId(10).toLowerCase();
    }
  })();

  function randomId(n: number): string {
    const a = new Uint8Array(n);
    crypto.getRandomValues(a);
    return Array.from(a, (b) => 'abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789'[b % 62]).join('');
  }

  // ---- talking to the backend ---------------------------------------------------------------------------------------

  async function post(name: string, body: unknown): Promise<Any> {
    const r = await fetch(api(name), { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body), credentials: 'same-origin' });
    const out = await r.json().catch(() => ({ error: { code: 'upstream_error', message: `HTTP ${r.status}` } }));
    if (!r.ok && !out.error) out.error = { code: 'upstream_error', message: `HTTP ${r.status}` };
    return out;
  }

  /**
   * One capability call. `own`: the shell's own (its comments UI), which a site answers with full author names; a call
   * relayed from the page never sets it, and gets what the declaration's `user` scopes allow.
   */
  async function cap(capName: string, method: string, arg: unknown, own = false): Promise<Any> {
    const receiver = capName === 'comments' && (method === 'create' || method === 'reply') ? comments.registration : null;
    const out = await post('cap', { cap: capName, method, args: [arg], client, brokerGen: gen, ...(own ? { shell: true } : {}) });
    if (out.error) throw out.error;
    if (receiver) reportPosted(receiver, out.result?.threadId);
    return out.result;
  }

  // ---- the event stream ---------------------------------------------------------------------------------------------

  let backoff = 500;
  function openStream(): void {
    const u = new URL(api(`events?c=${client}`));
    u.protocol = location.protocol === 'https:' ? 'wss:' : 'ws:';
    let ws: WebSocket;
    try {
      ws = new WebSocket(u.href, 'baoyu-sse');
    } catch {
      setTimeout(openStream, backoff);
      return;
    }
    ws.onmessage = (ev) => {
      let m: FrameEvent;
      try {
        m = JSON.parse(String(ev.data)) as FrameEvent;
      } catch {
        return;
      }
      onEvent(m);
    };
    ws.onopen = () => {
      backoff = 500;
    };
    ws.onclose = () => {
      if (connected) {
        connected = false;
        toPage({ __frame_room_ev: true, kind: 'connection', connected: false });
      }
      setTimeout(openStream, backoff);
      backoff = Math.min(backoff * 2, 10_000);
    };
  }

  let permissionRead: Promise<FrameSession | null>;
  /** An open page can gain or lose permission even when the viewer's role stays the same. */
  async function refreshPermissions(forExport = false): Promise<boolean> {
    if (!session || session.snapshot) return false;
    let read = fetch(api('session'), { credentials: 'same-origin', cache: 'no-store' })
      .then((response): Promise<FrameSession> | null => response.ok ? response.json() : null)
      .catch(() => null);
    permissionRead = read;
    let next = await read;
    // A permissions event or reconnect may race a print request. Only the latest answer counts.
    while (read !== permissionRead) {
      if (!forExport) return false;
      read = permissionRead;
      next = await read;
    }
    if (!next || next.id !== session.id || next.me.id !== session.me.id) {
      if (forExport) toast('Could not confirm export permission. Try again.');
      return false;
    }
    session.agent = next.agent;
    session.canExport = next.canExport;
    if (!next.comments.available && comments.on) setMode(false);
    session.comments = next.comments;
    if (!next.comments.available) {
      views?.close();
      setList(false);
      comments.threads = [];
      threadRead++;
      pushThreads();
      setPlaced({});
    }
    views?.setThreads(comments.threads);
    sendReport();
    if (forExport && !session.canExport) toast('The owner has turned off exports for viewers.');
    return session.canExport;
  }

  function refreshSharing(): void {
    void refreshPermissions().then(() => refreshThreads());
  }

  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') refreshSharing();
  });

  function onEvent(m: FrameEvent): void {
    if (m.t === 'hello') {
      connected = true;
      peers = m.peers || [];
      sendRoomState();
      for (const id of subs.keys()) rerun.add(id);
      scheduleRerun();
      // The count is the open threads' messages, worked out from the list.
      refreshSharing();
      // Missed while the stream was down: the server moved on.
      if (typeof m.brokerGen === 'number' && m.brokerGen !== gen) void rewired({ t: 'rewired', brokerGen: m.brokerGen, caps: session?.grants ?? [], reason: 'type' });
      else if (m.ver && ver && m.ver !== ver && m.ver !== deferredVer) updatePage(m.ver, null);
    } else if (m.t === 'db') {
      const paths = Array.isArray(m.paths) ? m.paths : [];
      for (const [id, s] of subs) if (!paths.length || paths.some((p) => touches(s, p))) rerun.add(id);
      scheduleRerun();
    } else if (m.t === 'room') {
      toPage({ __frame_room_ev: true, kind: 'msg', topic: m.topic, data: m.data, from: m.from, by: m.by });
    } else if (m.t === 'peers') {
      peers = m.peers || [];
      toPage({ __frame_room_ev: true, kind: 'peers', peers });
    } else if (m.t === 'files') {
      if (m.from === client) {
        ver = m.ver;
        return;
      }
      updatePage(m.ver, m.paths);
    } else if (m.t === 'permissions') {
      refreshSharing();
    } else if (m.t === 'comments') {
      void refreshThreads();
    } else if (m.t === 'rewired') {
      void rewired(m);
    }
  }

  /**
   * The server rewired (the type or the files changed under the page): cut
   * the page's pending calls (`__frame_cap_rewired`), take the new session,
   * and reload the page when the type itself changed (a files change reloads
   * on its own `files` event).
   */
  async function rewired(m: Extract<FrameEvent, { t: 'rewired' }>): Promise<void> {
    gen = m.brokerGen;
    dropSamples();
    toPage({ __frame_cap_rewired: true, caps: m.caps.map((c) => (c === 'artifact' ? 'self' : c)).concat(m.caps.includes('artifact') ? ['artifact'] : []), brokerGen: gen });
    try {
      const r = await fetch(api('session'), { credentials: 'same-origin' });
      if (r.ok) session = (await r.json()) as FrameSession;
    } catch {
      // keep the old one
    }
    if (m.reason === 'type') reloadPage(session?.ver ?? ver);
  }

  function touches(sub: { kind: string; path: string }, docPath: string): boolean {
    if (sub.kind === 'doc') return sub.path === docPath;
    return docPath.split('/').slice(0, -1).join('/') === sub.path;
  }

  function scheduleRerun(): void {
    if (rerunTimer) return;
    rerunTimer = setTimeout(() => {
      rerunTimer = null;
      const ids = [...rerun];
      rerun.clear();
      for (const id of ids) void runSub(id);
    }, 30);
  }

  async function runSub(id: string): Promise<void> {
    const s = subs.get(id);
    if (!s) return;
    const n = ++s.gen;
    try {
      const msg: Record<string, unknown> = { __frame_db_ev: true, sub: id };
      if (s.kind === 'doc') {
        const r = await cap('db', 'get', { path: s.path });
        msg.exists = !!r.exists;
        if (r.exists) msg.data = r.data;
      } else {
        const r = await cap('db', 'query', { path: s.path, spec: s.spec || {} });
        msg.docs = r.docs;
      }
      if (subs.get(id) === s && n === s.gen) toPage(msg);
    } catch (error) {
      if (subs.get(id) === s) toPage({ __frame_db_ev: true, sub: id, error });
    }
  }

  // ---- the page -----------------------------------------------------------------------------------------------------

  /**
   * The room as it is now. The stream's `hello` usually comes before the page has connected (it is opened first), and a
   * page that reloads starts again from nothing: each gets this when it connects, so `room.connected()` and `peers()`
   * do not wait for the next change.
   */
  function sendRoomState(): void {
    toPage({ __frame_room_ev: true, kind: 'connection', connected });
    toPage({ __frame_room_ev: true, kind: 'peers', peers });
  }

  function toPage(msg: unknown): void {
    if (!pageWin || !contentOrigin) return;
    try {
      pageWin.postMessage(msg, contentOrigin);
    } catch {
      // the page is reloading
    }
  }

  const pageUrl = (v: string): string => `${contentOrigin}/_f/${encodeURIComponent(v)}/${location.hash}`;

  /** A frame that loads the page at `v`. */
  function pageFrame(v: string): HTMLIFrameElement {
    const f = document.createElement('iframe');
    f.title = session?.title || 'Artifact';
    // `*`, not the default (the src's origin): an artifact id has a '_', and the browser does not delegate a feature to
    // an origin whose host has one, so the page got none of these. The outer page's frame-src keeps this frame on page
    // origins of this server.
    f.allow = 'clipboard-read *; clipboard-write *; fullscreen *; autoplay *; translator *; language-detector *';
    f.referrerPolicy = 'origin';
    // A restricted type's page (installed, or a project not trusted yet): no popups and no top navigation. Set before
    // src, so the first document has it.
    if (session?.sandbox) f.setAttribute('sandbox', session.sandbox);
    f.name = JSON.stringify({ tab: pageTab });
    f.src = pageUrl(v);
    f.addEventListener('load', () => {
      // A frame put in this one's place loads the page now.
      if (f !== frame) return;
      // A document that loaded without connecting (no runtime in it): the embeds the one before it showed go.
      const spoke = pageSpoke;
      if (!pageSpoke) forgetOverlays();
      pageSpoke = false;
      // A page that never spoke (it failed to load) takes the place of the one still shown too.
      takeOver();
      // A new document in the frame: the old one's model calls have no one to answer (one that connected keeps the
      // media calls it made before its load).
      dropSamples(spoke ? pageDoc : undefined);
      pageWin = f.contentWindow;
      chrome.answered = 0;
      chrome.sent = 0;
      // Once a page asked, every document the frame loads after it hears what is known of the agent, without asking.
      if (activity.known) toPage({ __frame_agent_activity: true, working: activity.working });
      // What the Shell knew of the last document's translation is gone with it.
      toOuter({ openArtifacts: 'translate_status', status: { state: 'idle', lang: null, usable: false }, fresh: true });
    });
    return f;
  }

  function mountPage(): void {
    frame = pageFrame(ver);
    // pageWin stays null until the page loads or speaks: before that the frame holds the initial about:blank, which
    // has this shell's origin, and anything sent there is lost.
    $('stage').append(frame);
    armReadyTimer();
  }

  let reloads = 0;
  /** A reload waiting for what the page takes down (`state` from the page module, `snapshot` from `hot`), by its number. */
  const captures = new Map<number, (part: 'state' | 'snapshot') => void>();
  /** What the page in the frame registered with `hot`: a snapshot to wait for, a handler that decides about changes. */
  let hotWants = { snapshot: false, accept: false };
  let updates = 0;
  /** A change offered to the page (`__frame_hot_update`) waiting for its verdict, by its number. */
  const verdicts = new Map<number, (m: Record<string, unknown> | null) => void>();
  /** The version a page that deferred a change will reload to when it asks (`hot.restart()`). */
  let deferredVer: string | null = null;

  /**
   * The artifact's files changed to `nextVer`. A page that decides about changes (`hot.accept`) is asked first: it may
   * take the change in place, keep its view for now, or have it reloaded. Any other page is reloaded.
   */
  function updatePage(nextVer: string, changed: string[] | null): void {
    if (!frame) return;
    if (!hotWants.accept || !ready || !pageWin) return reloadPage(nextVer);
    const id = ++updates;
    let answered = false;
    const settle = (m: Record<string, unknown> | null): void => {
      if (answered) return;
      answered = true;
      clearTimeout(timer);
      verdicts.delete(id);
      // A later change took over.
      if (id !== updates) return;
      if (m?.verdict === 'applied') {
        ver = nextVer;
        deferredVer = null;
      } else if (m?.verdict === 'deferred') {
        deferredVer = nextVer;
      } else {
        reloadPage(nextVer, m?.required === 'hard-reload');
      }
    };
    verdicts.set(id, settle);
    const timer = setTimeout(() => settle(null), HOT_VERDICT_MS);
    toPage({ __frame_hot_update: true, id, from: { ver }, to: { ver: nextVer }, changed, timeoutMs: HOT_VERDICT_MS - 250 });
  }

  /**
   * Loads the page again at `nextVer`. A page that is up first takes down what it puts back after the reload (its
   * scrolled boxes, focus, selection; then the input that comes meanwhile; and the state it hands over through
   * `hot.snapshot`), for at most {@link RELOAD_CAPTURE_MS}, or {@link HOT_SNAPSHOT_MS} with a snapshot. `fresh`: nothing
   * is taken down.
   */
  function reloadPage(nextVer: string, fresh = false): void {
    if (!frame) return;
    ver = nextVer;
    deferredVer = null;
    const n = ++reloads;
    if (fresh || !ready || !pageWin) return loadPageAgain(n);
    let went = false;
    const go = (): void => {
      if (went) return;
      went = true;
      captures.delete(n);
      loadPageAgain(n);
    };
    const waiting = new Set<'state' | 'snapshot'>(hotWants.snapshot ? ['state', 'snapshot'] : ['state']);
    captures.set(n, (part) => {
      waiting.delete(part);
      if (!waiting.size) go();
    });
    toPage({ __frame_hot_capture: true, gen: n, timeoutMs: HOT_SNAPSHOT_MS - 250 });
    setTimeout(go, hotWants.snapshot ? HOT_SNAPSHOT_MS : RELOAD_CAPTURE_MS);
  }

  function loadPageAgain(n: number): void {
    // A later reload took over.
    if (!frame || n !== reloads) return;
    const nextVer = ver;
    ready = false;
    revealed = false;
    revealHeld = false;
    hotWants = { snapshot: false, accept: false };
    // A change still waiting for the old page's verdict is taken by this load.
    updates++;
    shows(null);
    subs.clear();
    closeCard();
    comments.custom = false;
    comments.registration = null;
    comments.customPins = false;
    comments.movable = false;
    comments.pageButton = false;
    setPlaced({});
    views?.setPageButton(false);
    views?.setMovable(false);
    chrome.snapshot = null;
    lastSnapshotText = '';
    endPrint(false, 'failed');
    chrome.pendingExport = null;
    // A frame of its own for each version, not a new src for the one there: Safari sends a frame's next load with the
    // referrer policy of the page in it (no-referrer), so the load came without the Referer frame-host checks
    // (loadedByShell) and was refused. The new frame loads under the one shown, which stays in front and keeps taking
    // what the person does (the old page records it for the new one) until the new page speaks: as with a new src.
    const last = frame;
    frame = pageFrame(nextVer);
    pageWin = null;
    pageSpoke = false;
    // A frame of a reload that did not get to show its page goes; the page shown stays.
    if (leaving) last.remove();
    else leaving = last;
    leaving.before(frame);
    armReadyTimer();
    sendReport();
  }

  /** The page in `frame` started (or its load ended): it takes the place of the one still shown. */
  function takeOver(): void {
    if (!leaving || !frame) return;
    const focused = document.activeElement === leaving;
    leaving.remove();
    leaving = null;
    // The page puts its own focus back once it loads: the keyboard has to reach it.
    if (focused) frame.focus();
  }

  function armReadyTimer(): void {
    if (readyTimer) clearTimeout(readyTimer);
    // A snapshot's camera waits about ten seconds for what this shows to be final: a page not ready by then is shown
    // as the problem it is.
    const s = Math.min(session?.snapshot ? SNAPSHOT_READY_S : Infinity, Math.max(5, Number(session?.readyTimeoutS) || 60));
    readyTimer = setTimeout(() => {
      if (!ready) showProblem('This page did not start', `It did not say it was ready within ${s} seconds.`);
    }, s * 1000);
  }

  /**
   * What the shell shows is final (`data-open-artifacts-shell` on <html>, which a snapshot's camera waits for): the page,
   * revealed after its own load (an empty page artifact's empty state too), or the problem card. null: not yet.
   */
  function shows(state: 'revealed' | 'problem' | null): void {
    if (state) document.documentElement.dataset.openArtifactsShell = state;
    else delete document.documentElement.dataset.openArtifactsShell;
  }

  function reveal(): void {
    if (revealed) return;
    revealed = true;
    shows('revealed');
    toPage({ __frame_revealed: true });
    toPage({ __frame_size_poke: true });
  }

  const theme = (): 'light' | 'dark' => (matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light');
  const hostVisible = (): boolean => document.visibilityState !== 'hidden';

  function initMessage(): { __frame_init: FrameInit } {
    const s = session!;
    const capabilities: FrameInit['capabilities'] = {};
    for (const c of s.grants) capabilities[c] = { config: s.configs[c] ?? {} };
    return {
      __frame_init: {
        contract: s.contract,
        changes: [],
        flags: s.flags,
        capabilities,
        usable: [...s.grants, ...Object.keys(s.stubs)],
        theme: theme(),
        hostVisible: hostVisible(),
        hostOverlays: [],
        hostSides: {},
        // Alt+C for comment mode, also while the page has focus.
        hostKeys: s.comments?.available ? [COMMENT_SHORTCUT] : [],
        hot: { gen: 0, phase: 'final', from: null },
        capBudgets: DEFAULT_CAP_BUDGETS,
        capWants: true,
        brokerGen: gen,
        client,
        // Shown inside another page artifact: the input it gave so far (changes follow as `__frame_embed_input`).
        ...(embedded ? { embed: { embedded: true, input: embedInput.value } } : {}),
      },
    };
  }

  function viewportMessage(): unknown {
    return {
      __frame_viewport: true,
      composer: { available: false, visible: false, unread: 0 },
      safeAreaInsets: { top: 0, right: 0, bottom: 0, left: 0 },
      bottomInset: 0,
      topInset: 0,
    };
  }

  window.addEventListener('message', (ev) => {
    const m = ev.data;
    if (!m || typeof m !== 'object') return;
    // A whiteboard showing this page in place of a link card hears the page's offer of a private port through
    // each frame around it; the board alone decides whether to answer.
    if (frame && ev.source === frame.contentWindow && (m as { boardEmbed?: unknown }).boardEmbed === 'port') {
      const port = ev.ports[0];
      if (port !== undefined && window.parent !== window) {
        window.parent.postMessage({ boardEmbed: 'port', ...((m as { want?: unknown }).want === true ? { want: true } : {}) }, '*', [port]);
      }
      return;
    }
    if (frame && ev.source === frame.contentWindow && ev.origin === contentOrigin) {
      pageWin = ev.source as Window;
      takeOver();
      void fromPage(m);
      return;
    }
    if (outer && ev.source === outer && ev.origin === outerOrigin) fromOuter(adoptLegacyEnvelope(m) as ShellToPage);
    else if (outerPending && !session && ev.source === window.parent && ev.origin === askedOuter && outerEarly.length < 50) outerEarly.push(adoptLegacyEnvelope(m));
  });

  async function fromPage(m: Any): Promise<void> {
    if (m.__frame_connect === true) {
      // Each document's runtime connects before it can show an embed: one that connects is a new document (or the
      // same one before its init came), and the embeds of the one before it go.
      forgetOverlays();
      pageSpoke = true;
      toPage(initMessage());
      toPage(viewportMessage());
      toPage({ __frame_host_visible: { visible: hostVisible() } });
      sendRoomState();
      sendCommentsState();
      // A page reloaded while commenting comes back into comment mode.
      if (comments.on) reportMode();
      void refreshThreads();
      return;
    }
    if (m.__frame_cap === true && typeof m.id === 'string') return answerCap(m);
    if (m.__frame_cap_want === true) return answerWant(m);
    if (m.__frame_hot_state === true) {
      if (typeof m.gen === 'number') captures.get(m.gen)?.('state');
      return;
    }
    if (m.__frame_hot_snapshot === true) {
      if (typeof m.gen === 'number') captures.get(m.gen)?.('snapshot');
      return;
    }
    if (m.__frame_hot_demand === true) {
      hotWants = { snapshot: m.snapshot === true, accept: m.accept === true };
      return;
    }
    if (m.__frame_hot_verdict === true) {
      if (typeof m.id === 'number') verdicts.get(m.id)?.(m);
      return;
    }
    if (m.__frame_hot_restart === true) {
      reloadPage(deferredVer ?? ver, m.required === 'hard-reload');
      return;
    }
    if (m.__frame_ready === true) {
      if (!ready) {
        ready = true;
        if (readyTimer) clearTimeout(readyTimer);
        hideProblem();
      }
      if (!revealHeld) reveal();
      openAskedThread();
      return;
    }
    if (m.__frame_reveal_hold === true) {
      revealHeld = true;
      setTimeout(() => {
        revealHeld = false;
        if (ready) reveal();
      }, session?.snapshot ? SNAPSHOT_HOLD_MS : 15_000);
      return;
    }
    if (m.__frame_reveal_ready === true) {
      revealHeld = false;
      if (ready) reveal();
      return;
    }
    if (m.__frame_flags_ask === true) return toPage({ __frame_flags: true, values: session?.flags ?? {} });
    if (m.__frame_health === true) {
      if (m.level === 'error' || m.fatal) console.warn('[frame health]', m);
      return;
    }
    if (m.__frame_chrome_hello === true) return chromeHello();
    if (m.__frame_chrome_report === true) return chromeReport(m.snapshot);
    if (m.__frame_chrome_decline === true) return printing?.request === m.request ? endPrint(false, 'declined') : exportEnded(m.request, 'declined');
    if (m.__frame_print_ready === true) return printReady(m);
    if (isObj(m.__fr)) return reviewHeard(m.__fr);
    if (isObj(m.__ft_status)) return toOuter({ openArtifacts: 'translate_status', status: m.__ft_status as TranslateStatus });
    if (isObj(m.__ft_xl)) {
      const { id, texts } = m.__ft_xl;
      if (typeof id === 'number' && Array.isArray(texts)) toOuter({ openArtifacts: 'translate_text', id, texts });
      return;
    }
    if (m.__open_artifacts_export_done === true) return exportEnded(m.request, 'done');
    if (m.__frame_title_from_content === true && typeof m.title === 'string') {
      const out = await post('title', { title: m.title, ifUnnamed: m.ifUnnamed !== false }).catch(() => null);
      if (out && out.applied) document.title = out.title;
      return;
    }
    if (m.__frame_agent_activity_ask === true) {
      if (activity.asks++ < 8) {
        activity.asked = true;
        void pollActivity();
      }
      return;
    }
    if (m.__frame_comments_request === true) return commentsRequest(m);
    if (m.__open_artifacts_comments_placed === true) {
      if (session?.comments?.available && (m.registration === undefined || m.registration === comments.registration?.id)) onPlaced(m.map);
      return;
    }
    if (m.__frame_escape === true) return onEscape();
    if (m.__frame_bare_keys_want === true) return toPage({ __frame_bare_keys: !views?.open() && !comments.listOpen });
    if (m.__frame_anchor === true || m.type === 'current_anchor') return onAnchor(m.fragment);
    if (m.__open_artifacts_console === true) {
      (m.level === 'warn' ? console.warn : console.error)('[page]', String(m.text || ''));
      return;
    }
    if (m.__open_artifacts_comments_sent === true) {
      const done = sendTickets.get(m.ticket);
      // The page has listeners and is working on it: wait for its answer (up to two minutes).
      if (m.pending === true) return done?.(m);
      sendTickets.delete(m.ticket);
      done?.(m);
      return;
    }
    if (m.__open_artifacts_comments_moved === true) return void onMoved(m);
    if (m.__frame_nav === true && typeof m.url === 'string') return openFromPage(m);
    if (m.__frame_blocked === true) return tellBlocked(m.kind);
    if (m.__frame_host_key === true) return hostKey(m.id);
    if (typeof m.__frame_page_ring === 'boolean') {
      // The page's body has focus from the keyboard: the ring goes around the frame.
      frame?.toggleAttribute('data-page-ring', m.__frame_page_ring);
      return;
    }
    if (m.__frame_embed_size === true) return embedSize(m.height);
    if (m.__frame_embed_emit === true) return embedEmit(m.data);
    if (m.__frame_embed_show === true) return showOverlay(m);
    if (m.__frame_embed_place === true) return placeOverlay(m);
    if (m.__frame_embed_drop === true) return dropOverlay(m.key);
    // Others (__frame_size, __frame_layout, __frame_idle, analytics) need nothing here.
  }

  // ---- embed: shown inside another page artifact, or showing another artifact -----------------------------------------

  /** The input the page that embeds this one gave (`embedded` only), and its JSON text, so only a change is passed on. */
  const embedInput: { value: unknown; text: string } = { value: null, text: 'null' };

  /** `value` and its JSON text, or `null` when it has none or the text is over `max` bytes in UTF-8 (`embedJsonOf`). */
  function jsonOf(value: unknown, max: number): { value: unknown; text: string } | null {
    let text: string | undefined;
    try {
      text = JSON.stringify(value);
    } catch {
      return null;
    }
    if (typeof text !== 'string' || text.length > max || (text.length * 3 > max && new TextEncoder().encode(text).length > max)) return null;
    return { value: JSON.parse(text), text };
  }

  /** The outer Shell's `embed_input`: the page hears an input that changed. */
  function takeEmbedInput(input: unknown): void {
    if (!embedded) return;
    const next = jsonOf(input === undefined ? null : input, MAX_EMBED_INPUT_BYTES);
    if (!next || next.text === embedInput.text) return;
    embedInput.value = next.value;
    embedInput.text = next.text;
    toPage({ __frame_embed_input: true, input: next.value });
  }

  /** The page's height for the embed that shows it (px, or `null`: it fills what it is given), up to the Shell. */
  function embedSize(height: unknown): void {
    if (!embedded) return;
    if (height !== null && (typeof height !== 'number' || !Number.isFinite(height) || height < 0 || height > MAX_EMBED_HEIGHT)) return;
    toOuter({ openArtifacts: 'embed_size', height });
  }

  /** A message of the page for the page that embeds it, up to the Shell. */
  function embedEmit(data: unknown): void {
    const json = embedded ? jsonOf(data, MAX_EMBED_EMIT_BYTES) : null;
    if (json) toOuter({ openArtifacts: 'embed_emit', data: json.value });
  }

  const EMBED_PART = /^#[^\s#]{1,512}$/;

  /**
   * `embed.resolve({link, editable})`: the artifact a link names, for the page to show in an element. A snapshot's view
   * (`snapshot`), a page that is itself embedded (`nested`) and a page with no Shell around it (`unsupported`) show
   * none. Otherwise frame-host names the artifact (`{id, type, title, part}`). With a Shell of this computer the answer
   * is that Shell's address for it without its bar (`url`: view-only unless `editable`, at the part the link named) and
   * the address the embed's Open button opens (`open`), for the page to frame. With a site's Shell it is a key
   * ({@link overlayEmbed}).
   */
  async function resolveEmbed(a: Any): Promise<{ id: string; type: string; title: string; url: string; open: string } | FrameEmbedOverlay> {
    if (session?.snapshot) throw { code: 'snapshot', message: 'A snapshot shows no embedded artifacts.' };
    if (embedded) throw { code: 'nested', message: 'An embedded page cannot embed another artifact.' };
    if (!outer) throw { code: 'unsupported', message: 'Embedded artifacts show only inside an Open Artifacts Shell.' };
    // A site's Shell (the session names its origin, even one on a loopback address) draws the embed over the page.
    if (!loopbackOuter() || session?.outerOrigins?.includes(outerOrigin!)) return overlayEmbed(a);
    const found = await cap('embed', 'resolve', { link: a.link });
    const part = typeof found?.part === 'string' ? found.part : '';
    if (typeof found?.id !== 'string' || !found.id || (part && !EMBED_PART.test(part))) {
      throw { code: 'upstream_error', message: 'The artifact could not be found.' };
    }
    const path = `/a/${encodeURIComponent(found.id)}`;
    const url = new URL(path, outerOrigin!);
    url.search = `toolbar=0&ask=0&open_artifacts_embed=1${a.editable === false ? '&open_artifacts_card=read' : ''}`;
    url.hash = part;
    return { id: found.id, type: String(found.type ?? ''), title: String(found.title ?? ''), url: url.href, open: `${outerOrigin}${path}${part}` };
  }

  // ---- embed on a site: the Shell draws the artifact over the page --------------------------------------------------
  // A page on a site cannot frame the site's Shell (its own policy frames only its content hosts, and the Shell's
  // session cookie is not sent to a frame with a content host above it). So the Shell around this one draws the
  // artifact's Shell itself, over the page frame, where the page's placeholder is. This shell keeps what each key
  // stands for, so the page never learns more than it passed in, and moves the page's boxes into its own viewport.

  /** What an overlay key stands for, and where the page last put its placeholder (in the page's viewport). */
  interface Overlay {
    id: string;
    type: string;
    title: string;
    part: string;
    editable: boolean;
    /** The page's last show of it (scheme and input), sent again with its place when the Shell greets this shell. */
    shown: { scheme: 'light' | 'dark'; input: unknown } | null;
    place: { rect: FrameEmbedRect; clip: FrameEmbedRect | null; inert: boolean } | null;
  }
  const overlays = new Map<string, Overlay>();
  /** Counts the page frame's documents: an answer looked up for one that is gone makes no key. */
  let pageDoc = 0;
  /** A document of the page frame connected since the frame last loaded. */
  let pageSpoke = false;
  /** The page frame's box the places were last moved by, as text: when it moves or resizes, every place goes again. */
  let overlayBox = '';
  let boxWatch: ResizeObserver | null = null;
  let boxWatched: HTMLIFrameElement | null = null;

  /** 16 random characters of `[A-Za-z0-9_-]` (the protocol's EMBED_KEY). */
  function overlayKey(): string {
    const a = new Uint8Array(16);
    crypto.getRandomValues(a);
    return Array.from(a, (b) => 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_'[b & 63]).join('');
  }

  /**
   * On a site: frame-host looks the link up for this viewer, and the answer is a new key that stands for what it found
   * (`{overlay}`, nothing else). At most {@link MAX_EMBEDS} keys at once (`too_many`).
   */
  async function overlayEmbed(a: Any): Promise<FrameEmbedOverlay> {
    const full = { code: 'too_many', message: `This page already shows ${MAX_EMBEDS} artifacts, the most it can.` };
    if (overlays.size >= MAX_EMBEDS) throw full;
    const doc = pageDoc;
    const found = await cap('embed', 'resolve', { link: a.link });
    const part = typeof found?.part === 'string' ? found.part : '';
    if (typeof found?.id !== 'string' || !ARTIFACT_ID.test(found.id) || (part && !EMBED_PART.test(part))) {
      throw { code: 'upstream_error', message: 'The artifact could not be found.' };
    }
    if (doc !== pageDoc) throw { code: 'upstream_error', message: 'The page that asked is gone.' };
    // Another lookup may have taken the last place meanwhile.
    if (overlays.size >= MAX_EMBEDS) throw full;
    const key = overlayKey();
    overlays.set(key, {
      id: found.id,
      type: typeof found.type === 'string' ? found.type : '',
      title: typeof found.title === 'string' ? found.title : '',
      part,
      editable: a.editable !== false,
      shown: null,
      place: null,
    });
    return { overlay: key };
  }

  const coordinate = (v: unknown, min: number): v is number => typeof v === 'number' && Number.isFinite(v) && v >= min && v <= MAX_EMBED_RECT;
  /** A box the page sent: finite numbers of at most {@link MAX_EMBED_RECT} px, sizes not negative; else null. */
  function rectOf(v: Any): FrameEmbedRect | null {
    if (!v || typeof v !== 'object') return null;
    const { x, y, width, height } = v;
    return coordinate(x, -MAX_EMBED_RECT) && coordinate(y, -MAX_EMBED_RECT) && coordinate(width, 0) && coordinate(height, 0) ? { x, y, width, height } : null;
  }

  /** `__frame_embed_show`: the Shell draws what the key stands for, in the page's scheme, with its input. */
  function showOverlay(m: Any): void {
    const o = typeof m.key === 'string' ? overlays.get(m.key) : undefined;
    const input = jsonOf(m.input === undefined ? null : m.input, MAX_EMBED_INPUT_BYTES);
    if (!o || (m.scheme !== 'light' && m.scheme !== 'dark') || !input) return;
    o.shown = { scheme: m.scheme, input: input.value };
    sendFrame(m.key, o);
  }

  function sendFrame(key: string, o: Overlay): void {
    if (!o.shown) return;
    toOuter({ openArtifacts: 'embed_frame', key, id: o.id, type: o.type, title: o.title, part: o.part, editable: o.editable, scheme: o.shown.scheme, input: o.shown.input });
  }

  /**
   * The Shell greeted this shell (`chrome_hello`): it may have dropped what it drew while its frame was reloading, and
   * not taken what was sent meanwhile. Every embed goes again, with its place; the Shell keeps one it already draws.
   */
  function resendOverlays(): void {
    overlayBox = '';
    for (const [key, o] of overlays) {
      sendFrame(key, o);
      if (o.shown && o.place) sendPlace(key, o.place);
    }
  }

  /** `__frame_embed_place`: where the placeholder is, kept to send again when the page frame moves. */
  function placeOverlay(m: Any): void {
    const key = typeof m.key === 'string' ? m.key : '';
    const o = overlays.get(key);
    const rect = rectOf(m.rect);
    const clip = m.clip === null ? null : rectOf(m.clip);
    if (!o || !rect || (m.clip !== null && !clip) || typeof m.inert !== 'boolean') return;
    o.place = { rect, clip, inert: m.inert };
    watchPageBox();
    sendPlace(key, o.place);
  }

  /** The page frame's border box in this shell's viewport; null with no frame. */
  function pageBox(): FrameEmbedRect | null {
    const r = frame?.getBoundingClientRect();
    return r ? { x: r.left, y: r.top, width: r.width, height: r.height } : null;
  }

  /** A place moved from the page's viewport into this one: by the page frame's offset, the part that shows within it. */
  function sendPlace(key: string, place: NonNullable<Overlay['place']>): void {
    const box = pageBox();
    if (!box) return;
    overlayBox = JSON.stringify(box);
    // Held to the range the Shell takes: a box that far away shows nothing anyway (its clip is null).
    const at = (v: number): number => Math.max(-MAX_EMBED_RECT, Math.min(MAX_EMBED_RECT, v));
    const rect = { x: at(place.rect.x + box.x), y: at(place.rect.y + box.y), width: place.rect.width, height: place.rect.height };
    let clip: FrameEmbedRect | null = null;
    if (place.clip && !covering) {
      const left = Math.max(place.clip.x + box.x, box.x);
      const top = Math.max(place.clip.y + box.y, box.y);
      const right = Math.min(place.clip.x + place.clip.width + box.x, box.x + box.width);
      const bottom = Math.min(place.clip.y + place.clip.height + box.y, box.y + box.height);
      if (right > left && bottom > top) clip = { x: at(left), y: at(top), width: right - left, height: bottom - top };
    }
    toOuter({ openArtifacts: 'embed_place', key, rect, clip, inert: place.inert });
  }

  /**
   * This shell's own views over the page: comment mode (its pins), the comments list, a card or composer, the problem
   * card. The Shell draws its embeds above this whole frame, so they would hide those views: while one shows, every
   * embed is sent with no part showing (`clip: null`), and the page's placeholders keep their places.
   */
  let covering = false;
  function shellCovers(): boolean {
    return comments.on || comments.listOpen || !!views?.open() || !$('problem').hidden;
  }
  /** One of those views opened or closed: when that changes whether they cover the page, every place goes again. */
  function coverChanged(): void {
    const now = shellCovers();
    if (now === covering) return;
    covering = now;
    for (const [key, o] of overlays) if (o.place) sendPlace(key, o.place);
  }

  /** The page frame moved or resized (this window's size, the frame's): every place goes again, moved by its new box. */
  function replaceOverlays(): void {
    const box = pageBox();
    if (!box || JSON.stringify(box) === overlayBox) return;
    for (const [key, o] of overlays) if (o.place) sendPlace(key, o.place);
  }

  function watchPageBox(): void {
    if (typeof ResizeObserver !== 'function' || !frame || boxWatched === frame) return;
    boxWatch ??= new ResizeObserver(replaceOverlays);
    boxWatch.disconnect();
    boxWatch.observe(frame);
    boxWatched = frame;
  }

  /** `__frame_embed_drop`: the page took the embed away. */
  function dropOverlay(key: unknown): void {
    if (typeof key !== 'string' || !overlays.delete(key)) return;
    toOuter({ openArtifacts: 'embed_drop', key });
  }

  /** The page frame shows another document: the Shell drops every embed of the one before it at once. */
  function forgetOverlays(): void {
    pageDoc++;
    if (!overlays.size) return;
    overlays.clear();
    overlayBox = '';
    boxWatch?.disconnect();
    boxWatched = null;
    toOuter({ openArtifacts: 'embed_drop', key: null });
  }

  /** The Shell's `embed_event` about a key this page holds, to the page with its fields checked. */
  function overlayEvent(m: Any): void {
    if (typeof m.key !== 'string' || !overlays.has(m.key)) return;
    const base = { __frame_embed_event: true as const, key: m.key };
    let out: FrameEmbedEvent;
    if (m.event === 'hello') out = { ...base, event: 'hello' };
    else if (m.event === 'size') {
      if (m.height !== null && (typeof m.height !== 'number' || !Number.isFinite(m.height) || m.height < 0 || m.height > MAX_EMBED_HEIGHT)) return;
      out = { ...base, event: 'size', height: m.height };
    } else if (m.event === 'emit') {
      const json = jsonOf(m.data, MAX_EMBED_EMIT_BYTES);
      if (!json) return;
      out = { ...base, event: 'emit', data: json.value };
    } else if (m.event === 'refused') {
      if (typeof m.reason !== 'string' || !m.reason) return;
      out = { ...base, event: 'refused', reason: m.reason.slice(0, 64) };
    } else if (m.event === 'scroll') {
      if (!coordinate(m.dx, -MAX_EMBED_RECT) || !coordinate(m.dy, -MAX_EMBED_RECT)) return;
      out = { ...base, event: 'scroll', dx: m.dx, dy: m.dy };
    } else return;
    toPage(out);
  }

  const BLOCKED_TEXT: Record<string, string> = {
    link: 'This link can’t be opened here.',
    form: 'This form can’t be sent from here.',
    file: 'This file can’t be opened here.',
  };
  let lastBlockedNotice = 0;
  /** Says once in a while that the page tried to open something the frame cannot. */
  function tellBlocked(kind: unknown): void {
    const text = typeof kind === 'string' ? BLOCKED_TEXT[kind] : undefined;
    const now = Date.now();
    if (!text || now - lastBlockedNotice < BLOCKED_NOTICE_MS) return;
    lastBlockedNotice = now;
    toast(text);
  }

  let lastHostKey = 0;
  /** A shortcut the page passed up: only while the page really has focus, and not twice within 50 ms. */
  function hostKey(id: unknown): void {
    if (id !== COMMENT_SHORTCUT.id || !frame || document.activeElement !== frame || !document.hasFocus() || document.fullscreenElement) return;
    const now = performance.now();
    if (now - lastHostKey < 50) return;
    lastHostKey = now;
    toggleCommentsByKey(true);
  }
  function toggleCommentsByKey(fromPage: boolean): void {
    if (!session?.comments?.available) return;
    const on = !comments.on;
    setMode(on);
    // Keys go to comment mode now, not into the field the person was in.
    if (on && fromPage) toPage({ __frame_leave_field: true });
  }
  /** Alt+C pressed here (not in a field, a dialog or a menu). Alt turns the letter into another character on a Mac. */
  function isCommentShortcut(ev: KeyboardEvent): boolean {
    if (!ev.altKey || ev.metaKey || ev.ctrlKey || ev.shiftKey || ev.isComposing || ev.keyCode === 229) return false;
    const letter = /^[ -~]$/.test(ev.key) ? ev.key.toUpperCase() : ev.keyCode >= 65 && ev.keyCode <= 90 ? String.fromCharCode(ev.keyCode) : ev.code.slice(3);
    if (letter !== 'C') return false;
    const at = ev.target instanceof Element ? ev.target : null;
    return !at?.closest('input,textarea,select,[contenteditable]:not([contenteditable=false]),[role=dialog],[role=alertdialog],[role=menu],[role=listbox],[role=combobox]');
  }

  let lastOpened = 0;
  /**
   * Opens a link the page handed over: a web page in a new tab, an email or phone link in its app, a fragment of the
   * page in a new tab of this shell. Only right after the person's own click, and never while commenting.
   *
   * Nothing but the fragment for the page of a type somebody else wrote (`outsideLinks: false`): the message is the
   * page's word, and a click anywhere in it would otherwise let its script send what it read to any address. The
   * person is told the link cannot be opened here.
   */
  function openFromPage(m: Any): void {
    const activation = (navigator as Navigator & { userActivation?: { isActive: boolean } }).userActivation;
    if (comments.on || activation?.isActive === false) return;
    let url: URL;
    try {
      url = new URL(m.url);
    } catch {
      return;
    }
    const inApp = /^(mailto|tel|sms):$/.test(url.protocol);
    if (!inApp && url.protocol !== 'http:' && url.protocol !== 'https:') return;
    if (typeof m.rawHref === 'string' && m.rawHref[0] === '#' && url.origin === contentOrigin) {
      if (m.newTab === true) followLink(`${location.origin}${location.pathname}${location.search}${url.hash}`, true);
      return;
    }
    if (session?.outsideLinks === false) return tellBlocked('link');
    const now = performance.now();
    if (now - lastOpened < 50) return;
    lastOpened = now;
    url.username = '';
    url.password = '';
    followLink(url.href, !inApp);
  }
  function followLink(href: string, newTab: boolean): void {
    const a = document.createElement('a');
    a.href = href;
    if (newTab) a.target = '_blank';
    a.rel = 'noopener noreferrer';
    a.click();
  }

  
  async function answerCap(m: Any): Promise<void> {
    const reply = (body: { result?: unknown; error?: CapErrorBody }): void => toPage({ __frame_cap_r: true, id: m.id, ...body });
    const capName = m.cap === 'self' ? 'artifact' : String(m.cap);
    const a = Array.isArray(m.args) && m.args[0] && typeof m.args[0] === 'object' ? m.args[0] : {};
    if (m.brokerGen !== undefined && m.brokerGen !== gen) {
      if (capName === 'user') return reply({ result: null });
      return reply({ error: { code: ['db', 'downloads', 'files', 'paste', 'reads'].includes(capName) ? 'unavailable' : 'upstream_error', message: STALE_MESSAGE } });
    }
    // Usage telemetry the type pages send on their own: nothing to report it to locally, so it is dropped quietly.
    if (capName === 'analytics') return reply({ result: null });
    // A click in comment mode on a page that declares no `comments` still opens the shell's composer.
    const modeClick = capName === 'comments' && m.method === 'compose' && !!session?.comments?.available;
    if (session && !modeClick && !session.grants.includes(capName) && !(capName in session.stubs)) {
      return reply({ error: { code: 'not_granted', message: `${capName}: ${UNDECLARED_MESSAGE}` } });
    }
    // A stubbed `sample` goes the usual way below, to its one error.
    if (capName === 'sample' && session?.grants.includes('sample')) return answerSample(m, reply);
    // Connector calls: mcp-shell.ts (a stubbed `mcp` goes the usual way, to its one error).
    if (capName === 'mcp' && session?.grants.includes('mcp')) return answerMcp(m, reply);
    // Media made by the outer Shell, on a site: media-shell.ts.
    if (capName === 'media' && session?.grants.includes('media') && session.mediaBy === 'shell') return answerMediaViaShell(m, a, reply);
    // Media calls: streams from frame-host, below.
    if (capName === 'media' && session?.grants.includes('media')) return answerMedia(m, a, reply);
    const key = `${capName}.${m.method}`;
    if (ACKED.has(key)) toPage({ __frame_cap_ack: true, id: m.id });
    try {
      if (key === 'embed.resolve') return reply({ result: await resolveEmbed(a) });
      if (key === 'db.subscribe') {
        if (typeof a.sub !== 'string') throw { code: 'invalid_argument', message: 'subscribe needs an id.' };
        subs.set(a.sub, { kind: a.kind === 'doc' ? 'doc' : 'query', path: String(a.path), spec: a.spec || null, gen: 0 });
        reply({ result: {} });
        return void runSub(a.sub);
      }
      if (key === 'db.unsubscribe') {
        subs.delete(a.sub);
        return reply({ result: {} });
      }
      if (key === 'assets.upload') {
        if (!(a.blob instanceof Blob)) throw { code: 'invalid_request', message: 'upload() takes a Blob.' };
        const type = String(a.type || a.blob.type || '');
        const r = await fetch(api(`upload?type=${encodeURIComponent(type)}&gen=${gen}`), { method: 'POST', body: a.blob, headers: { 'Content-Type': 'application/octet-stream' } });
        const out = await r.json().catch(() => ({ error: { code: 'upstream_error', message: `HTTP ${r.status}` } }));
        if (out.error) throw out.error;
        return reply({ result: out.result });
      }
      if (capName === 'comments' && ['compose', 'open', 'placed', 'custom', 'mode'].includes(m.method)) return reply({ result: commentsUi(m.method, a) });
      if (key === 'comments.sendToAgent') return reply({ result: await sendToAgent(a) });
      if (key === 'room.sendToAgentSession' && a.deliver === 'stage') {
        if (!(await cap('room', 'canSendToAgentSession', {}))) throw { code: 'not_permitted', message: 'No agent session is available.' };
        const text = typeof a.data === 'string' ? a.data : JSON.stringify(a.data);
        await navigator.clipboard?.writeText(text).catch(() => {});
        toast('Copied for the agent session.');
        return reply({ result: { to: 'clipboard' } });
      }
      const result = await cap(capName, m.method, a);
      if (capName === 'comments' && ['create', 'reply', 'resolve', 'delete', 'move'].includes(m.method)) void refreshThreads();
      reply({ result });
    } catch (error) {
      const e = (error ?? {}) as Any;
      if (key === 'downloads.check') {
        const message = e.code === 'not_writer' ? e.message : 'Could not confirm export permission. Try again.';
        toast(message);
        if (chrome.pendingExport) exportEnded(chrome.pendingExport.request, 'failed');
        return reply({ error: { code: e.code || 'unavailable', message } });
      }
      reply({ error: { ...e, code: e.code || 'upstream_error', message: e.message || String(error) } });
    }
  }

  // ---- sample: each call is a stream from frame-host ----------------------------------------------------------------

  interface SampleCall {
    controller: AbortController;
    /** The call's id at frame-host (its `start` event), which tool results name. */
    sample: string | null;
    /** The round of the last `tool` event. */
    round: number;
    /** Answers the page once and stops the stream (no answer when the page is gone). */
    end(body: { result?: unknown; error?: CapErrorBody } | null): void;
  }
  /** The `sample` calls under way, by the page's call id. */
  const samples = new Map<string, SampleCall>();
  /** The calls waiting on the person to allow them where no Shell shows this artifact: the link shown for them. */
  const asking = new Map<string, string>();

  /**
   * The small link that sends the person to allow the page's model calls (`ask`): shown while a call waits on it, gone
   * once no call does. Never in a snapshot's picture.
   */
  function showAsk(): void {
    let link = document.getElementById('sampleAsk') as HTMLAnchorElement | null;
    const url = [...asking.values()].pop();
    if (!url || session?.snapshot) {
      link?.remove();
      return;
    }
    if (!link) {
      link = document.createElement('a');
      link.id = 'sampleAsk';
      link.className = 'sample-ask';
      link.target = '_blank';
      link.rel = 'noopener noreferrer';
      link.textContent = 'Allow in Open Artifacts';
      link.title = 'This page asks to use a model. Open Artifacts asks you first.';
      // A question asked without a call (permissions.request or manage) is done once the person followed the link.
      link.addEventListener('click', () => {
        for (const key of [...asking.keys()]) if (!samples.has(key)) asking.delete(key);
        setTimeout(showAsk);
      });
      document.body.append(link);
    }
    link.href = url;
  }

  const sampleError = (code: string, message: string): CapErrorBody => ({ code, message });

  /** "Don't allow" was answered in this view (a call ended `not_granted` with no permission recorded): it holds here. */
  let declinedHere = false;
  /** The Shell page where the person can allow the page, as the last state read gave it. */
  let permissionUrl = '';
  /** The outer Shell's answers to `sample_permission`, by the page's call id. */
  const permissionAsks = new Map<string, (state: 'granted' | 'prompt' | 'denied' | null) => void>();

  /** `permissions.state("sample")`: frame-host reads the person's permissions (never a dialog); a decline here holds. */
  async function samplePermission(): Promise<'granted' | 'prompt' | 'denied'> {
    try {
      const r = await fetch(api(`sample/state?client=${client}`), { credentials: 'same-origin' });
      const out = await r.json().catch(() => null);
      if (out && typeof out.url === 'string' && /^https?:\/\//i.test(out.url)) permissionUrl = out.url;
      const state = out?.state;
      if (state === 'granted' || state === 'denied') return state;
    } catch {
      // read as not decided
    }
    return declinedHere ? 'denied' : 'prompt';
  }

  /** The link to the Shell page for a permission question asked where no Shell shows the artifact; gone once followed. */
  function askAt(key: string, url: string): void {
    if (!url) return;
    asking.set(key, url);
    showAsk();
  }

  /** Asks the outer Shell (`sample_permission`) and waits for its answer, at most ten minutes. */
  function askOuter(id: string, op: 'request' | 'manage'): Promise<'granted' | 'prompt' | 'denied' | null> {
    return new Promise((resolve) => {
      const timer = setTimeout(() => done(null), 600_000);
      const done = (state: 'granted' | 'prompt' | 'denied' | null): void => {
        clearTimeout(timer);
        permissionAsks.delete(id);
        if (state === 'denied' && op === 'request') declinedHere = true;
        resolve(state);
      };
      permissionAsks.set(id, done);
      toOuter({ openArtifacts: 'sample_permission', id, op });
    });
  }

  /** The page's `sample` methods (`SAMPLE_METHODS`, and `limits`). */
  async function answerSample(m: Any, reply: (body: { result?: unknown; error?: CapErrorBody }) => void): Promise<void> {
    const args: unknown[] = Array.isArray(m.args) ? m.args : [];
    const id = String(m.id ?? '');
    // A site where the viewer's own key answers: the outer Shell runs the calls in the browser.
    if (session?.sampleBy === 'shell') return answerSampleViaShell(m, id, args, reply);
    switch (m.method) {
      case 'sample':
        return runSample(id, args);
      case 'toolResults': {
        reply({ result: null });
        const call = samples.get(String(args[0] ?? ''));
        if (!call || !call.sample) return;
        const out = await post('sample/tool', { sample: call.sample, round: call.round, results: Array.isArray(args[1]) ? args[1] : [] }).catch((e) => ({ error: sampleError('upstream_error', String(e?.message ?? e)) }));
        if (out?.error) call.end({ error: out.error });
        return;
      }
      case 'cancelCall':
        samples.get(String(args[0] ?? ''))?.end({ error: sampleError('cancelled', 'The call was cancelled.') });
        return reply({ result: null });
      case 'imagesRefused':
        return reply({ result: null });
      case 'state':
        return reply({ result: await samplePermission() });
      case 'request': {
        const now = await samplePermission();
        if (now !== 'prompt') return reply({ result: now });
        // The outer Shell asks the person, as it does for a call, without a model call. With no Shell showing the
        // artifact: the same link as a call's ask, and the page hears `prompt` (it learns more from its next call).
        if (!outer) {
          askAt(`request:${id}`, permissionUrl);
          return reply({ result: 'prompt' });
        }
        toPage({ __frame_cap_ack: true, id });
        return reply({ result: await askOuter(id, 'request') });
      }
      case 'manage':
        if (!outer) {
          if (!permissionUrl) await samplePermission();
          askAt(`manage:${id}`, permissionUrl);
          return reply({ result: null });
        }
        await askOuter(id, 'manage');
        return reply({ result: null });
      case 'limits': {
        try {
          const r = await fetch(api(`sample/limits?client=${client}`), { credentials: 'same-origin' });
          const out = await r.json().catch(() => ({ error: sampleError('upstream_error', `HTTP ${r.status}`) }));
          return reply(out?.error ? { error: out.error } : r.ok ? { result: out } : { error: sampleError('upstream_error', `HTTP ${r.status}`) });
        } catch (e) {
          return reply({ error: sampleError('upstream_error', String((e as Error)?.message ?? e)) });
        }
      }
      default:
        return reply({ error: sampleError('capability_removed', `sample.${String(m.method)} is not served here.`) });
    }
  }

  /**
   * One `sample` call: `POST api/frame/sample`, its NDJSON lines turned into the page's messages (`wait` → ack,
   * `delta` and `tool` → progress, `done` / `error` → the answer). The page cancelling, or going away, aborts it.
   */
  async function runSample(id: string, args: unknown[]): Promise<void> {
    if (samples.has(id)) return;
    const controller = new AbortController();
    let over = false;
    const call: SampleCall = {
      controller,
      sample: null,
      round: 0,
      end: (body) => {
        if (over) return;
        over = true;
        samples.delete(id);
        if (asking.delete(id)) showAsk();
        controller.abort();
        if (body) toPage({ __frame_cap_r: true, id, ...body });
      },
    };
    samples.set(id, call);
    const unask = (): void => {
      if (asking.delete(id)) showAsk();
    };
    /** One line; true once it ended the call. */
    const line = (text: string): boolean => {
      let ev: Any;
      try {
        ev = JSON.parse(text);
      } catch {
        return false;
      }
      if (!ev || typeof ev !== 'object') return false;
      const { t, ...rest } = ev;
      if (t === 'start' && typeof ev.sample === 'string') call.sample = ev.sample;
      else if (t === 'wait') toPage({ __frame_cap_ack: true, id });
      else if (t === 'ask' && typeof ev.url === 'string' && /^https?:\/\//i.test(ev.url)) {
        toPage({ __frame_cap_ack: true, id });
        asking.set(id, ev.url);
        showAsk();
      } else if (t === 'delta' && typeof ev.text === 'string') {
        unask();
        toPage({ __frame_cap_p: true, id, p: { type: 'text', text: ev.text } });
      } else if (t === 'tool' && Array.isArray(ev.calls)) {
        unask();
        if (typeof ev.sample === 'string') call.sample = ev.sample;
        call.round = Number(ev.round) || call.round + 1;
        toPage({ __frame_cap_p: true, id, p: { type: 'tool_use', calls: ev.calls } });
      } else if (t === 'done') {
        call.end({ result: rest });
        return true;
      } else if (t === 'error') {
        if (ev.code === 'not_granted') declinedHere = true;
        call.end({ error: { ...rest, code: typeof ev.code === 'string' ? ev.code : 'upstream_error', message: typeof ev.message === 'string' ? ev.message : 'The model call failed.' } });
        return true;
      }
      return false;
    };
    try {
      const [input, modelTier, options] = args;
      const r = await fetch(api('sample'), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ input, modelTier, options: options ?? {}, client, brokerGen: gen }),
        credentials: 'same-origin',
        signal: controller.signal,
      });
      if (!r.ok || !r.body) {
        const out = await r.json().catch(() => null);
        return call.end({ error: out?.error ?? sampleError('upstream_error', `HTTP ${r.status}`) });
      }
      const reader = r.body.getReader();
      const decoder = new TextDecoder();
      let buffered = '';
      for (;;) {
        const { value, done } = await reader.read();
        if (done) break;
        buffered += decoder.decode(value, { stream: true });
        let at: number;
        while ((at = buffered.indexOf('\n')) >= 0) {
          const text = buffered.slice(0, at).trim();
          buffered = buffered.slice(at + 1);
          if (text && line(text)) return;
        }
      }
      buffered += decoder.decode();
      if (buffered.trim() && line(buffered.trim())) return;
      call.end({ error: sampleError('upstream_error', 'The model call ended without an answer.') });
    } catch (e) {
      if (!over) call.end({ error: sampleError('upstream_error', `The model call failed: ${String((e as Error)?.message ?? e)}`) });
    }
  }

  // ---- sample through the outer Shell (`session.sampleBy === 'shell'`) ---------------------------------------------
  //
  // On a site the viewer's own key answers: the outer Shell keeps it and calls the endpoint itself. This frame only
  // carries the page's methods there (`sample_call`) and the events back (`sample_ev`), in the same shapes the local
  // stream has, so the page sees no difference. The key never comes here.

  /** What the outer Shell answers, by the id this frame gave the request. */
  const shellAnswers = new Map<string, (ev: Any) => void>();
  let shellSeq = 0;

  /** Whether the page declared `sample: {images: true}` (the outer Shell asks for that tier only then). */
  const sampleImagesDeclared = (): boolean => {
    const declared = session?.capabilities?.sample as Any;
    return !!declared && typeof declared === 'object' && declared.images === true;
  };

  /** Hands one method to the outer Shell; `onEvent` hears each `sample_ev` until it returns true. */
  function toShell(method: 'sample' | 'toolResults' | 'cancel' | 'state' | 'limits', args: unknown[], onEvent: (ev: Any) => boolean): string {
    const key = `s${++shellSeq}`;
    shellAnswers.set(key, (ev) => {
      if (onEvent(ev)) shellAnswers.delete(key);
    });
    toOuter({ openArtifacts: 'sample_call', id: key, method, args, images: sampleImagesDeclared() });
    return key;
  }

  /** One method answered once (`result`, or an `error` event), at most a minute. */
  function askShell(method: 'toolResults' | 'state' | 'limits', args: unknown[]): Promise<{ result?: unknown; error?: CapErrorBody }> {
    return new Promise((resolve) => {
      let key = '';
      const timer = setTimeout(() => {
        shellAnswers.delete(key);
        resolve({ error: sampleError('upstream_error', 'Open Artifacts did not answer.') });
      }, 60_000);
      key = toShell(method, args, (ev) => {
        clearTimeout(timer);
        if (ev?.t === 'error') resolve({ error: { code: typeof ev.code === 'string' ? ev.code : 'upstream_error', message: typeof ev.message === 'string' ? ev.message : 'The call failed.' } });
        else resolve({ result: ev?.value ?? null });
        return true;
      });
    });
  }

  async function answerSampleViaShell(m: Any, id: string, args: unknown[], reply: (body: { result?: unknown; error?: CapErrorBody }) => void): Promise<void> {
    // No Open Artifacts page around this one (the page was opened on its own): nothing holds the viewer's key.
    if (!outer) {
      if (m.method === 'state' || m.method === 'request') return reply({ result: 'prompt' });
      if (m.method === 'manage' || m.method === 'imagesRefused' || m.method === 'toolResults' || m.method === 'cancelCall') return reply({ result: null });
      return reply({ error: sampleError('capability_disabled', 'sample needs this page opened in Open Artifacts on this site, where your own API key answers it.') });
    }
    switch (m.method) {
      case 'sample':
        return runSampleViaShell(id, args);
      case 'toolResults': {
        reply({ result: null });
        const call = samples.get(String(args[0] ?? ''));
        if (!call || !call.sample) return;
        const out = await askShell('toolResults', [call.sample, Array.isArray(args[1]) ? args[1] : []]);
        if (out.error) call.end({ error: out.error });
        return;
      }
      case 'cancelCall':
        samples.get(String(args[0] ?? ''))?.end({ error: sampleError('cancelled', 'The call was cancelled.') });
        return reply({ result: null });
      case 'imagesRefused':
        return reply({ result: null });
      case 'state': {
        const out = await askShell('state', []);
        const state = out.result === 'granted' || out.result === 'denied' ? out.result : declinedHere ? 'denied' : 'prompt';
        return reply({ result: state });
      }
      case 'request': {
        const now = await askShell('state', []);
        if (now.result === 'granted' || now.result === 'denied') return reply({ result: now.result });
        toPage({ __frame_cap_ack: true, id });
        return reply({ result: await askOuter(id, 'request') });
      }
      case 'manage':
        await askOuter(id, 'manage');
        return reply({ result: null });
      case 'limits':
        return reply(await askShell('limits', []));
      default:
        return reply({ error: sampleError('capability_removed', `sample.${String(m.method)} is not served here.`) });
    }
  }

  /** One `sample` call run by the outer Shell: its events become the page's messages, as {@link runSample}'s lines do. */
  function runSampleViaShell(id: string, args: unknown[]): void {
    if (samples.has(id)) return;
    let over = false;
    let key = '';
    const call: SampleCall = {
      controller: new AbortController(),
      sample: null,
      round: 0,
      end: (body) => {
        if (over) return;
        over = true;
        samples.delete(id);
        shellAnswers.delete(key);
        // Cancelled here, or the page went away: the Shell stops the request to the endpoint.
        if (!body || body.error?.code === 'cancelled') toOuter({ openArtifacts: 'sample_call', id: `${key}.x`, method: 'cancel', args: [key] });
        if (body) toPage({ __frame_cap_r: true, id, ...body });
      },
    };
    samples.set(id, call);
    const [input, modelTier, options] = args;
    key = toShell('sample', [input, modelTier, options ?? {}], (ev) => {
      if (!ev || typeof ev !== 'object' || over) return over;
      const { t, ...rest } = ev;
      if (t === 'wait' || t === 'ask') toPage({ __frame_cap_ack: true, id });
      else if (t === 'delta' && typeof ev.text === 'string') toPage({ __frame_cap_p: true, id, p: { type: 'text', text: ev.text } });
      else if (t === 'tool' && Array.isArray(ev.calls)) {
        call.round = Number(ev.round) || call.round + 1;
        toPage({ __frame_cap_p: true, id, p: { type: 'tool_use', calls: ev.calls } });
      } else if (t === 'done') {
        over = true;
        samples.delete(id);
        toPage({ __frame_cap_r: true, id, result: rest });
        return true;
      } else if (t === 'error') {
        if (ev.code === 'not_granted') declinedHere = true;
        over = true;
        samples.delete(id);
        toPage({ __frame_cap_r: true, id, error: { ...rest, code: typeof ev.code === 'string' ? ev.code : 'upstream_error', message: typeof ev.message === 'string' ? ev.message : 'The model call failed.' } });
        return true;
      }
      return false;
    });
    // Tool results name the call by the Shell's id.
    call.sample = key;
  }

  /**
   * The page went away, or was rewired: its `sample` streams stop, unanswered (its runtime ends the calls itself).
   * `keepDoc`: a new document that connected loaded; the outer Shell's media calls it made itself go on.
   */
  function dropSamples(keepDoc?: number): void {
    for (const call of [...samples.values()]) call.end(null);
    for (const call of [...mediaCalls.values()]) call.end(null);
    mcpShell?.drop();
    if (keepDoc !== undefined && mediaShell?.dropBefore) mediaShell.dropBefore(keepDoc);
    else mediaShell?.drop();
  }

  // ---- media: each call is a stream from frame-host ------------------------------------------------------------------

  /** The media calls under way, by the page's call id: answering ends the call and stops its stream. */
  const mediaCalls = new Map<string, { end(body: { result?: unknown; error?: CapErrorBody } | null): void }>();

  /** A media read (`limits`, `provenance`): `{error}` or the answer. */
  async function mediaRead(path: string, reply: (body: { result?: unknown; error?: CapErrorBody }) => void): Promise<void> {
    try {
      const r = await fetch(api(path), { credentials: 'same-origin' });
      const out = await r.json().catch(() => null);
      if (out && out.error) return reply({ error: out.error });
      return reply(r.ok && out ? { result: out } : { error: { code: 'upstream_error', message: `HTTP ${r.status}` } });
    } catch (e) {
      return reply({ error: { code: 'upstream_error', message: String((e as Error)?.message ?? e) } });
    }
  }

  /** The page's `media` methods: `limits`, `provenance`, `call` (one call, streamed) and `cancel`. */
  async function answerMedia(m: Any, a: Any, reply: (body: { result?: unknown; error?: CapErrorBody }) => void): Promise<void> {
    const id = String(m.id ?? '');
    switch (m.method) {
      case 'limits':
        return mediaRead('media/limits', reply);
      case 'provenance':
        return mediaRead(`media/provenance?ref=${encodeURIComponent(String(a.ref ?? '').slice(0, 300))}`, reply);
      case 'cancel':
        mediaCalls.get(String(a.call ?? ''))?.end({ error: { code: 'cancelled', message: 'The call was cancelled.' } });
        return reply({ result: null });
      case 'call':
        return runMedia(id, a.request);
      default:
        return reply({ error: { code: 'capability_removed', message: `media.${String(m.method)} is not served here.` } });
    }
  }

  /**
   * One media call: `POST api/frame/media`, its NDJSON lines turned into the page's messages (acked at once: it may wait
   * for the person and run long; `progress` → progress; `ask` → the link to allow it; `done` / `error` → the answer).
   * The page cancelling, or going away, aborts it.
   */
  async function runMedia(id: string, request: unknown): Promise<void> {
    if (mediaCalls.has(id)) return;
    const controller = new AbortController();
    let over = false;
    const unask = (): void => {
      if (asking.delete(id)) showAsk();
    };
    const call = {
      end: (body: { result?: unknown; error?: CapErrorBody } | null): void => {
        if (over) return;
        over = true;
        mediaCalls.delete(id);
        unask();
        controller.abort();
        if (body) toPage({ __frame_cap_r: true, id, ...body });
      },
    };
    mediaCalls.set(id, call);
    toPage({ __frame_cap_ack: true, id });
    /** One line; true once it ended the call. */
    const line = (text: string): boolean => {
      let ev: Any;
      try {
        ev = JSON.parse(text);
      } catch {
        return false;
      }
      if (!ev || typeof ev !== 'object') return false;
      if (ev.t === 'ask' && typeof ev.url === 'string' && /^https?:\/\//i.test(ev.url)) {
        asking.set(id, ev.url);
        showAsk();
      } else if (ev.t === 'progress' && typeof ev.done === 'number') {
        unask();
        toPage({ __frame_cap_p: true, id, p: { done: ev.done, ...(typeof ev.total === 'number' ? { total: ev.total } : {}), ...(typeof ev.note === 'string' ? { note: ev.note } : {}) } });
      } else if (ev.t === 'done') {
        call.end({ result: ev.result });
        return true;
      } else if (ev.t === 'error') {
        call.end({ error: { code: typeof ev.code === 'string' ? ev.code : 'upstream_error', message: typeof ev.message === 'string' ? ev.message : 'The media call failed.', ...(typeof ev.fix === 'string' ? { fix: ev.fix } : {}) } });
        return true;
      }
      return false;
    };
    try {
      const r = await fetch(api('media'), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ client, request, brokerGen: gen }),
        credentials: 'same-origin',
        signal: controller.signal,
      });
      if (!r.ok || !r.body) {
        const out = await r.json().catch(() => null);
        return call.end({ error: out?.error ?? { code: 'upstream_error', message: `HTTP ${r.status}` } });
      }
      const reader = r.body.getReader();
      const decoder = new TextDecoder();
      let buffered = '';
      for (;;) {
        const { value, done } = await reader.read();
        if (done) break;
        buffered += decoder.decode(value, { stream: true });
        let at: number;
        while ((at = buffered.indexOf('\n')) >= 0) {
          const text = buffered.slice(0, at).trim();
          buffered = buffered.slice(at + 1);
          if (text && line(text)) return;
        }
      }
      buffered += decoder.decode();
      if (buffered.trim() && line(buffered.trim())) return;
      call.end({ error: { code: 'upstream_error', message: 'The media call ended without an answer.' } });
    } catch (e) {
      if (!over) call.end({ error: { code: 'upstream_error', message: `The media call failed: ${String((e as Error)?.message ?? e)}` } });
    }
  }

  // ---- media on a site: media-shell.js, loaded on the page's first media message -------------------------------------

  let mediaShell: MediaShellModule | null = null;
  let mediaShellLoading: Promise<MediaShellModule | null> | null = null;
  function loadMediaShell(): Promise<MediaShellModule | null> {
    if (mediaShell) return Promise.resolve(mediaShell);
    if (mediaShellLoading) return mediaShellLoading;
    mediaShellLoading = new Promise((resolve) => {
      const slot = '__openArtifactsMediaShell';
      let over = false;
      const done = (): void => {
        if (over) return;
        over = true;
        clearTimeout(timer);
        Reflect.deleteProperty(window, slot);
        if (!mediaShell) mediaShellLoading = null;
        resolve(mediaShell);
      };
      const timer = setTimeout(done, 15_000);
      const host: MediaShellHost = {
        api: (name) => api(name),
        toPage: (msg) => toPage(msg),
        toOuter: (msg) => {
          if (!outer || !outerOrigin) return false;
          toOuter(msg);
          return true;
        },
        edits: session?.mediaEdits === true,
        doc: () => pageDoc,
      };
      Object.defineProperty(window, slot, {
        configurable: true,
        value: (factory: (host: MediaShellHost) => MediaShellModule) => {
          if (!mediaShell) mediaShell = factory(host);
          done();
        },
      });
      const script = document.createElement('script');
      script.src = new URL('media-shell.js', location.href).href;
      script.async = true;
      script.addEventListener('load', done);
      script.addEventListener('error', done);
      document.head.appendChild(script);
    });
    return mediaShellLoading;
  }
  async function answerMediaViaShell(m: Any, a: Any, reply: (body: { result?: unknown; error?: CapErrorBody }) => void): Promise<void> {
    const mod = await loadMediaShell();
    if (!mod) return reply({ error: { code: 'upstream_error', message: 'The media side of this view did not load.' } });
    mod.answer(m, a, reply);
  }

  // ---- mcp: mcp-shell.js, loaded on the page's first connector message ----------------------------------------------

  let mcpShell: McpShellModule | null = null;
  let mcpShellLoading: Promise<McpShellModule | null> | null = null;
  const mcpShellHost: McpShellHost = {
    client,
    gen: () => gen,
    api: (name) => api(name),
    toPage: (msg) => toPage(msg),
    ask: (key, url) => {
      if (url) asking.set(key, url);
      else if (!asking.delete(key)) return;
      showAsk();
    },
  };
  function loadMcpShell(): Promise<McpShellModule | null> {
    if (mcpShell) return Promise.resolve(mcpShell);
    if (mcpShellLoading) return mcpShellLoading;
    mcpShellLoading = new Promise((resolve) => {
      const slot = '__openArtifactsMcpShell';
      let over = false;
      const done = (): void => {
        if (over) return;
        over = true;
        clearTimeout(timer);
        Reflect.deleteProperty(window, slot);
        if (!mcpShell) mcpShellLoading = null;
        resolve(mcpShell);
      };
      const timer = setTimeout(done, 15_000);
      Object.defineProperty(window, slot, {
        configurable: true,
        value: (factory: (host: McpShellHost) => McpShellModule) => {
          if (!mcpShell) mcpShell = factory(mcpShellHost);
          done();
        },
      });
      const script = document.createElement('script');
      script.src = new URL('mcp-shell.js', location.href).href;
      script.async = true;
      script.addEventListener('load', done);
      script.addEventListener('error', done);
      document.head.appendChild(script);
    });
    return mcpShellLoading;
  }
  async function answerMcp(m: Any, reply: (body: { result?: unknown; error?: CapErrorBody }) => void): Promise<void> {
    const mod = await loadMcpShell();
    if (!mod) return reply({ error: { code: 'upstream_error', message: 'The connector side of this view did not load.' } });
    mod.answer(m, reply as (body: { result?: unknown; error?: unknown }) => void);
  }

  /** `__frame_cap_want`: a grant with the cap's config, or none (the page's use() resolves null). */
  function answerWant(m: Any): void {
    const name = typeof m.cap === 'string' && /^[a-z][a-z0-9]{0,23}$/.test(m.cap) ? m.cap : null;
    if (!name || typeof m.ver !== 'string' || m.ver.length < 1 || m.ver.length > 128) return;
    const c = name === 'self' ? 'artifact' : name;
    const granted = !!session && c !== 'network' && session.grants.includes(c);
    toPage({ __frame_cap_grant: true, cap: m.cap, ver: m.ver, ...(granted ? { grant: { config: session!.configs[c] ?? {} } } : {}), brokerGen: gen });
  }

  // ---- the page's chrome -------------------------------------------------------

  interface Snapshot {
    v: 1;
    saved?: 'saved' | 'saving' | 'unsaved' | 'reconnecting' | 'readonly';
    unresolved?: number;
    leaveLosesWork?: true;
    actions?: { id: string; disabled?: boolean; why?: string }[];
    exports?: { format: string; disabled?: boolean; interactive?: boolean; bundle?: boolean; variants?: { id: string; disabled?: boolean }[] }[];
    handoffs?: { format: string; disabled?: boolean }[];
    destinations?: { id: string; name?: string; disabled?: boolean }[];
    [k: string]: unknown;
  }

  const chrome = {
    snapshot: null as Snapshot | null,
    /** Hellos answered and none/pokes sent for this load. */
    answered: 0,
    sent: 0,
    lastExportAt: 0,
    /** The export the page is running; `outer` when the outer Shell asked for it (it hears the outcome). */
    pendingExport: null as { request: string; at: number; outer: boolean } | null,
    lastActionAt: 0,
    /** What the outer Shell draws (`draws` of its last `chrome_hello`). */
    outerDraws: new Set<string>(),
  };

  /**
   * Whether the outer Shell draws the page's save state (it said so in its
   * `chrome_hello`). Then the page gets a poke and leaves its own save badge
   * out; otherwise `__frame_chrome_none`, and the page keeps drawing it.
   */
  function hostDrawsSave(): boolean {
    return !!outer && chrome.outerDraws.has('saved');
  }

  




  function toPageCmd(cmd: Record<string, unknown>): void {
    toPage({ __frame_chrome_cmd: true, ...cmd, ...(hostDrawsSave() ? {} : { rows: false }) });
  }

  function chromeHello(): void {
    if (chrome.answered >= 8) return;
    chrome.answered++;
    sendChromeAnswer();
  }

  function sendChromeAnswer(): void {
    if (chrome.sent >= 8) return;
    chrome.sent++;
    if (hostDrawsSave()) toPage({ __frame_chrome_poke: true, words: ['readonly'] });
    else toPage({ __frame_chrome_none: true });
  }

  const SAVED = ['saved', 'saving', 'unsaved', 'reconnecting', 'readonly'];
  const WHY = ['older_version', 'agent_working', 'draft_open', 'comments_on', 'needs_chat', 'unsaved', 'other'];
  const ACTION_ID = /^[a-z][a-z0-9_-]{0,31}$/;
  const FORMAT = /^[a-z0-9]{1,8}$/;
  const isObj = (v: unknown): v is Record<string, Any> => typeof v === 'object' && v !== null && !Array.isArray(v);
  const optBool = (v: unknown): boolean => v === undefined || typeof v === 'boolean';
  const clampN = (v: number): number => Math.max(0, Math.min(9999, v));

  
  function validateSnapshot(raw: unknown): Snapshot | null {
    if (!isObj(raw) || raw.v !== 1) return null;
    const out: Snapshot = { v: 1 };
    if (raw.saved !== undefined) {
      if (!SAVED.includes(raw.saved)) return null;
      out.saved = raw.saved;
    }
    if (raw.unresolved !== undefined) {
      if (typeof raw.unresolved !== 'number' || !Number.isFinite(raw.unresolved)) return null;
      out.unresolved = clampN(Math.floor(raw.unresolved));
    }
    if (raw.leaveLosesWork !== undefined) {
      if (raw.leaveLosesWork !== true) return null;
      out.leaveLosesWork = true;
    }
    if (raw.actions !== undefined) {
      if (!Array.isArray(raw.actions) || raw.actions.length > 18) return null;
      const seen = new Set<string>();
      out.actions = [];
      for (const a of raw.actions) {
        if (!isObj(a) || typeof a.id !== 'string' || !ACTION_ID.test(a.id) || !optBool(a.disabled)) return null;
        if (a.why !== undefined && !WHY.includes(a.why)) return null;
        if (seen.has(a.id)) continue;
        seen.add(a.id);
        out.actions.push({ id: a.id, ...(a.disabled ? { disabled: true } : {}), ...(a.why ? { why: a.why } : {}) });
      }
    }
    const formats = new Set<string>();
    if (raw.exports !== undefined) {
      if (!Array.isArray(raw.exports) || raw.exports.length > 8) return null;
      out.exports = [];
      for (const x of raw.exports) {
        if (!isObj(x) || typeof x.format !== 'string' || !FORMAT.test(x.format) || formats.has(x.format)) return null;
        if (!optBool(x.disabled) || !optBool(x.interactive) || !optBool(x.bundle)) return null;
        let variants: { id: string; disabled?: boolean }[] | undefined;
        if (x.variants !== undefined) {
          if (!Array.isArray(x.variants) || x.variants.length > 8) return null;
          variants = [];
          for (const v of x.variants) {
            if (!isObj(v) || typeof v.id !== 'string' || !ACTION_ID.test(v.id) || !optBool(v.disabled)) return null;
            variants.push({ id: v.id, ...(v.disabled ? { disabled: true } : {}) });
          }
        }
        formats.add(x.format);
        out.exports.push({ format: x.format, ...(x.disabled ? { disabled: true } : {}), ...(x.interactive ? { interactive: true } : {}), ...(x.bundle ? { bundle: true } : {}), ...(variants ? { variants } : {}) });
      }
    }
    if (raw.handoffs !== undefined) {
      if (!Array.isArray(raw.handoffs)) return null;
      out.handoffs = [];
      for (const h of raw.handoffs) {
        if (!isObj(h) || typeof h.format !== 'string' || !FORMAT.test(h.format) || formats.has(h.format) || !optBool(h.disabled)) return null;
        formats.add(h.format);
        out.handoffs.push({ format: h.format, ...(h.disabled ? { disabled: true } : {}) });
      }
      if (formats.size > 8) return null;
    }
    if (raw.destinations !== undefined) {
      if (!Array.isArray(raw.destinations) || raw.destinations.length > 8) return null;
      out.destinations = [];
      for (const d of raw.destinations) {
        if (!isObj(d) || typeof d.id !== 'string' || !optBool(d.disabled)) return null;
        // eslint-disable-next-line no-control-regex
        if (d.name !== undefined && (typeof d.name !== 'string' || [...d.name].length > 48 || /[\u0000-\u001f\u007f]/.test(d.name))) return null;
        out.destinations.push({ id: d.id, ...(d.name !== undefined ? { name: d.name } : {}), ...(d.disabled ? { disabled: true } : {}) });
      }
    }
    if (raw.shareNotice !== undefined) {
      const n = raw.shareNotice;
      if (!isObj(n) || typeof n.text !== 'string' || n.text.length > 2000 || n.tone !== 'warning') return null;
      out.shareNotice = { text: n.text, tone: 'warning' };
    }
    if (raw.hasContent !== undefined) {
      if (typeof raw.hasContent !== 'boolean') return null;
      out.hasContent = raw.hasContent;
    }
    if (raw.ownChat !== undefined) {
      if (raw.ownChat !== true) return null;
      out.ownChat = true;
    }
    if (raw.ground !== undefined) {
      if (typeof raw.ground !== 'string' || !/^#[0-9a-f]{6}$/i.test(raw.ground)) return null;
      out.ground = raw.ground;
    }
    for (const k of ['footInset', 'footSlotX', 'footSlotY', 'footSlotW']) {
      if (raw[k] === undefined) continue;
      if (typeof raw[k] !== 'number' || !Number.isFinite(raw[k])) return null;
      out[k] = clampN(raw[k]);
    }
    return out;
  }

  let lastSnapshotText = '';
  function chromeReport(raw: unknown): void {
    
    if (raw === null && chrome.snapshot) {
      chrome.snapshot = null;
      lastSnapshotText = '';
      sendReport();
      return;
    }
    const snap = validateSnapshot(raw);
    if (!snap) return;
    const text = JSON.stringify(snap);
    const first = chrome.snapshot === null;
    chrome.snapshot = snap;
    if (first && hostDrawsSave()) sendChromeAnswer();
    if (text === lastSnapshotText) return;
    lastSnapshotText = text;
    sendReport();
  }

  /** The export entries the outer Shell lists: one per format (and variant), labelled by format. */
  function exportItems(): { item: ChromeExportItem; format: string; variant?: string; interactive?: boolean }[] {
    const out: { item: ChromeExportItem; format: string; variant?: string; interactive?: boolean }[] = [];
    for (const x of chrome.snapshot?.exports ?? []) {
      if (x.disabled) continue;
      const label = x.format.toUpperCase();
      const live = (x.variants ?? []).filter((v) => !v.disabled);
      if (live.length) for (const v of live) out.push({ item: { label: `${label} (${v.id})` }, format: x.format, variant: v.id, ...(x.interactive ? { interactive: true } : {}) });
      else out.push({ item: { label, ...(x.interactive ? { description: 'Opens the page’s export options' } : {}) }, format: x.format, ...(x.interactive ? { interactive: true } : {}) });
    }
    return out;
  }

  const REQUEST = /^[A-Za-z0-9_-]{16,64}$/;

  /**
   * Starts an export in the page (`__frame_chrome_cmd {cmd:'export'}`) when the
   * format (and variant) is declared and enabled, rate-limited.
   */
  function startExport(format: string, variant: string | undefined, request: string, fromOuter: boolean): 'started' | 'busy' | 'unsupported' {
    if (format === SHELL_PRINT && variant === undefined && shellPrints()) return startPrint(request, fromOuter);
    const x = chrome.snapshot?.exports?.find((e) => e.format === format);
    if (!x || x.disabled) return 'unsupported';
    if (variant !== undefined && !(x.variants ?? []).some((v) => v.id === variant && !v.disabled)) return 'unsupported';
    const now = Date.now();
    if (now - chrome.lastExportAt < 250) return 'busy';
    if (chrome.pendingExport && now - chrome.pendingExport.at < 5000) return 'busy';
    chrome.lastExportAt = now;
    chrome.pendingExport = { request, at: now, outer: fromOuter };
    toPageCmd({ cmd: 'export', format, request, interactive: true, ...(variant ? { variant } : {}), sender: 'viewer' });
    return 'started';
  }

  /** `export {label}` from a v1 outer Shell. */
  async function runExport(label: string): Promise<void> {
    if (!(await refreshPermissions(true))) return;
    const hit = exportItems().find((x) => x.item.label === label);
    if (hit) startExport(hit.format, hit.variant, randomId(24), false);
  }

  /** `export_format` from the outer Shell: its request id goes to the page as it is, and the outcome back. */
  async function runExportFormat(c: Extract<ChromeCommand, { cmd: 'export_format' }>): Promise<void> {
    const request = typeof c.request === 'string' ? c.request : '';
    if (!REQUEST.test(request)) return;
    if (!(await refreshPermissions(true))) return toOuter({ openArtifacts: 'chrome_export', request, state: 'failed' });
    const variant = typeof c.variant === 'string' ? c.variant : undefined;
    const state = typeof c.format === 'string' ? startExport(c.format, variant, request, true) : 'unsupported';
    toOuter({ openArtifacts: 'chrome_export', request, state });
  }

  /** The page declined an export, or its file was saved. */
  function exportEnded(request: unknown, state: 'declined' | 'done' | 'failed'): void {
    const pending = chrome.pendingExport;
    if (!pending || pending.request !== request) return;
    chrome.pendingExport = null;
    if (pending.outer) toOuter({ openArtifacts: 'chrome_export', request: pending.request, state });
  }

  // ---- printing a page that declares no exports of its own ----------------------------------------------------------

  /** The format this shell offers when the page declares none: the browser's print dialog, for paper or a PDF. */
  const SHELL_PRINT = 'print';
  /** How long the page has to lay itself out for paper. */
  const PRINT_READY_MS = 60_000;
  /** Tallest page this shell prints, in CSS pixels. */
  const PRINT_MAX_HEIGHT = 500_000;
  const shellPrints = (): boolean => !!frame && !chrome.snapshot?.exports?.length;

  interface PrintJob {
    request: string;
    timer: ReturnType<typeof setTimeout> | null;
    sheet: HTMLStyleElement | null;
  }
  let printing: PrintJob | null = null;

  /** Asks the page to lay itself out for paper; it answers `__frame_print_ready` with its height and sheet height. */
  function startPrint(request: string, fromOuter: boolean): 'started' | 'busy' {
    const now = Date.now();
    if (now - chrome.lastExportAt < 250) return 'busy';
    if (printing?.sheet) endPrint(false, 'done');
    if (printing || (chrome.pendingExport && now - chrome.pendingExport.at < 5000)) return 'busy';
    chrome.lastExportAt = now;
    chrome.pendingExport = { request, at: now, outer: fromOuter };
    printing = { request, timer: setTimeout(() => endPrint(false, 'failed'), PRINT_READY_MS), sheet: null };
    toPageCmd({ cmd: 'export', format: SHELL_PRINT, request, sender: 'viewer' });
    return 'started';
  }

  const printNumber = (v: unknown): number => (typeof v === 'number' && Number.isFinite(v) ? v : 0);

  /** The page is laid out: this document prints the frame at its full height, one sheet per page of it. */
  async function printReady(m: Record<string, unknown>): Promise<void> {
    const job = printing;
    if (!job || job.sheet || m.request !== job.request || !frame) return;
    const allowed = await refreshPermissions(true);
    if (job !== printing || !frame) return;
    if (!allowed) return endPrint(false, 'failed');
    if (job.timer) clearTimeout(job.timer);
    job.timer = null;
    const height = Math.min(Math.ceil(printNumber(m.h)), PRINT_MAX_HEIGHT);
    const sheet = Math.min(Math.max(printNumber(m.page), height / 500), height);
    const width = Math.ceil(frame.getBoundingClientRect().width);
    if (!(width > 0) || !(sheet > 0)) return endPrint(false, 'failed');
    frame.dataset.printing = '';
    const style = document.createElement('style');
    style.textContent =
      `@page{size:${width + 64}px ${Math.ceil(sheet) + 64}px;margin:32px}` +
      '@media print{html,body{height:auto;overflow:visible;background:none}body>:not(#stage){display:none!important}' +
      '#stage{position:static}#stage iframe:not([data-printing]){display:none}' +
      `#stage iframe[data-printing]{position:static;display:block;outline:none;height:${height - 1}px!important}}`;
    document.head.append(style);
    job.sheet = style;
    addEventListener('afterprint', () => endPrint(true, 'done'), { once: true });
    window.print();
  }

  /** Printing is over (or never started): the page goes back to the screen, and the request hears how it went. */
  function endPrint(printed: boolean, state: 'declined' | 'done' | 'failed'): void {
    const job = printing;
    if (!job) return;
    printing = null;
    if (job.timer) clearTimeout(job.timer);
    job.sheet?.remove();
    if (frame) delete frame.dataset.printing;
    toPage({ __frame_print_done: true, printed });
    exportEnded(job.request, state);
  }

  // ---- what the page says about itself (its review module) ----------------------------------------------------------

  /** How long the page has to answer a review command. */
  const REVIEW_ANSWER_MS = 5000;
  let reviewSeq = 0;
  const reviewWaiting = new Map<number, (value: unknown) => void>();

  /** Sends the page a review command and waits for its answer: undefined when none came in time. */
  function askPage(op: string, fields: Record<string, unknown> = {}): Promise<unknown> {
    const n = ++reviewSeq;
    return new Promise((resolve) => {
      const timer = setTimeout(() => {
        reviewWaiting.delete(n);
        resolve(undefined);
      }, REVIEW_ANSWER_MS);
      reviewWaiting.set(n, (value) => {
        clearTimeout(timer);
        reviewWaiting.delete(n);
        resolve(value);
      });
      toPage({ __fr_cmd: { ...fields, op, n } });
    });
  }

  function reviewHeard(m: Record<string, unknown>): void {
    if (m.op === 'answer' && typeof m.n === 'number') reviewWaiting.get(m.n)?.(m.value);
  }

  /** What the page shows and what is wrong with it, for a snapshot to hand the agent with its picture. */
  async function lookAtPage(): Promise<{ outline: string; problems: string[] } | null> {
    const [view, problems] = await Promise.all([askPage('view'), askPage('problems')]);
    if (!isObj(view)) return null;
    return {
      outline: typeof view.outline === 'string' ? view.outline : '',
      problems: Array.isArray(problems) ? problems.filter((p): p is string => typeof p === 'string').slice(0, 40) : [],
    };
  }
  // The camera's: a snapshot visit asks it once the page is drawn (frame/snapshot-action.ts).
  Object.defineProperty(window, '__openArtifactsLook', { value: () => (session?.snapshot ? lookAtPage() : Promise.resolve(null)) });

  /** `action {id}` from the outer Shell: runs a declared, enabled page action. */
  function runAction(id: unknown): void {
    if (typeof id !== 'string') return;
    const action = chrome.snapshot?.actions?.find((a) => a.id === id);
    if (!action || action.disabled) return;
    const now = Date.now();
    if (now - chrome.lastActionAt < 250) return;
    chrome.lastActionAt = now;
    toPageCmd({ cmd: 'action', id });
  }

  
  const WHY_OUT: Record<string, ChromeWhy> = { needs_chat: 'needs_agent' };
  const whyOut = (why: string | undefined): ChromeWhy | undefined => (why ? (WHY_OUT[why] ?? (why as ChromeWhy)) : undefined);

  /** The snapshot's actions and export formats, as the outer Shell's report has them. */
  function snapshotChrome(snap: Snapshot | null): Pick<ChromeReport, 'saved' | 'leaveLosesWork' | 'actions' | 'formats' | 'shareNotice' | 'hasContent'> {
    if (!snap) return {};
    const actions: ChromeAction[] | undefined = snap.actions?.map((a) => {
      const why = whyOut(a.why);
      return { id: a.id, ...(a.disabled ? { disabled: true } : {}), ...(why ? { why } : {}) };
    });
    const formats: ChromeFormat[] | undefined = snap.exports?.map((x) => ({
      format: x.format,
      ...(x.disabled ? { disabled: true } : {}),
      ...(x.interactive ? { interactive: true } : {}),
      ...(x.variants?.length ? { variants: x.variants.map((v) => ({ id: v.id, ...(v.disabled ? { disabled: true } : {}) })) } : {}),
    }));
    return {
      ...(snap.saved ? { saved: snap.saved } : {}),
      ...(snap.leaveLosesWork ? { leaveLosesWork: true } : {}),
      ...(actions ? { actions } : {}),
      ...(formats ? { formats } : {}),
      ...(snap.shareNotice ? { shareNotice: snap.shareNotice as { text: string; tone: 'warning' } } : {}),
      ...(typeof snap.hasContent === 'boolean' ? { hasContent: snap.hasContent } : {}),
    };
  }

  // ---- the Open Artifacts Shell (outer) ------------------------------------------------------------------------------

  /**
   * Whether the owner's agent is at work: read once a page asks (`__frame_agent_activity_ask`), then every ten seconds
   * while the agent is available; a page that never asks costs no reads. `read` numbers the reads: only the latest one
   * answers and arms the next, so reads that overlap (an ask while one is out) leave one loop.
   */
  const activity = { asked: false, asks: 0, working: false, known: false, read: 0, timer: null as ReturnType<typeof setTimeout> | null };

  function toOuter(msg: PageToShell): void {
    if (!outer || !outerOrigin) return;
    try {
      // Both envelope keys: a Shell from before the rename reads `openArtifact`.
      outer.postMessage(withLegacyEnvelope(msg), outerOrigin);
    } catch {
      // the Shell went away
    }
  }

  function sendReport(): void {
    const snap = chrome.snapshot;
    // The page's own count when it keeps comments elsewhere; ours when they are in comments.json.
    const count = session?.comments?.available ? comments.count : (snap?.unresolved ?? 0);
    const report: ChromeReport = {
      comments: { available: !!session?.comments?.available, on: comments.on, open: comments.listOpen, count, pageButton: comments.pageButton },
      agent: { available: !!session?.agent?.available, listening: false, busy: activity.working },
      history: false,
      share: false,
      shareOn: false,
      // Older Shells list these by label (`exports` / `export`); newer ones use `formats`.
      exports: exportItems().length > 0,
      ...snapshotChrome(snap),
    };
    if (shellPrints()) report.formats = [{ format: SHELL_PRINT }];
    if (!session?.canExport) {
      report.exports = false;
      report.formats = [];
    }
    toOuter({ openArtifacts: 'chrome_report', protocol: CHROME_PROTOCOL, report });
  }

  function fromOuter(m: ShellToPage): void {
    if (m.openArtifacts === 'chrome_hello') {
      const draws = new Set(Array.isArray(m.draws) ? m.draws.filter((d): d is NonNullable<typeof d> => typeof d === 'string') : []);
      const before = hostDrawsSave();
      chrome.outerDraws = draws;
      resendOverlays();
      // The outer Shell started (or stopped) drawing the save state: tell the page, so it hides (or shows) its badge.
      if (hostDrawsSave() !== before && chrome.snapshot) {
        chrome.sent = Math.min(chrome.sent, 7);
        sendChromeAnswer();
      }
      return sendReport();
    }
    // This host watches the artifact's files itself (a change reloads the page here).
    if (m.openArtifacts === 'files_changed') return toOuter({ openArtifacts: 'files_changed_ok' });
    if (m.openArtifacts === 'sample_permission_r') {
      const state = m.state === 'granted' || m.state === 'prompt' || m.state === 'denied' ? m.state : null;
      return permissionAsks.get(String(m.id))?.(state);
    }
    if (m.openArtifacts === 'sample_ev') return shellAnswers.get(String(m.id))?.(m.ev);
    if (m.openArtifacts === 'media_ev') return mediaShell?.event(String(m.id), m.ev);
    if (m.openArtifacts === 'translate') return toPage({ __ft_cmd: { action: m.action, target: m.target, engineHost: m.engineHost === true } });
    if (m.openArtifacts === 'translate_text_r') return toPage({ __ft_xlr: { id: m.id, texts: m.texts, error: m.error } });
    if (m.openArtifacts === 'embed_input') return takeEmbedInput(m.input);
    if (m.openArtifacts === 'embed_event') return overlayEvent(m);
    if (m.openArtifacts !== 'chrome_cmd') return;
    const c = m as ChromeCommand;
    if (c.cmd === 'comments_mode') setMode(c.on ?? !comments.on);
    else if (c.cmd === 'comments_list') setList(c.open ?? !comments.listOpen);
    else if (c.cmd === 'exports') toOuter({ openArtifacts: 'chrome_exports', id: c.id, items: exportItems().map((x) => x.item) });
    else if (c.cmd === 'export') void runExport(c.label);
    else if (c.cmd === 'export_format') void runExportFormat(c);
    else if (c.cmd === 'action') runAction(c.id);
    else if (c.cmd === 'goto_anchor') gotoAnchor(c.hash);
  }

  async function pollActivity(): Promise<void> {
    const read = ++activity.read;
    if (activity.timer) clearTimeout(activity.timer);
    activity.timer = null;
    const out = await post('activity', {}).catch(() => null);
    if (read !== activity.read) return;
    const working = !!out?.working;
    if (!activity.known || working !== activity.working || activity.asked) {
      activity.asked = false;
      activity.known = true;
      activity.working = working;
      toPage({ __frame_agent_activity: true, working });
      sendReport();
    }
    if (session?.agent?.available) activity.timer = setTimeout(pollActivity, 10_000);
  }

  // ---- anchors (the page's #fragment) ---------------------------------------------------------------------------------

  const RESERVED_FRAGMENT = /^(sidebar|settings|customize|upgrade|downloads)$/;
  const validFragment = (f: unknown): string => (typeof f === 'string' && /^[A-Za-z0-9._~-]{1,128}$/.test(f) && !f.startsWith('comment-') && !RESERVED_FRAGMENT.test(f) ? f : '');
  let anchorTimer: ReturnType<typeof setTimeout> | null = null;

  /**
   * The page reports where it is: this shell's own URL follows (replaceState only; here: no pushState history), and so
   * does the Shell's address around it (`page_anchor`).
   */
  function onAnchor(fragment: unknown): void {
    const frag = validFragment(fragment);
    if (anchorTimer) clearTimeout(anchorTimer);
    anchorTimer = setTimeout(() => {
      const current = location.hash.slice(1);
      if (frag === current || (!frag && current && !validFragment(current))) return;
      history.replaceState(history.state, '', `${location.pathname}${location.search}${frag ? `#${frag}` : ''}`);
      toOuter({ openArtifacts: 'page_anchor', hash: frag ? `#${frag}` : '' });
    }, 250);
  }

  /** The Shell's address changed to a view of the page: the page goes there. */
  function gotoAnchor(hash: string): void {
    const frag = validFragment(hash.slice(1));
    if (!frag || frag === location.hash.slice(1)) return;
    history.replaceState(history.state, '', `${location.pathname}${location.search}#${frag}`);
    toPage({ __frame_anchor_goto: { fragment: frag } });
  }

  // ---- keys -------------------------------------------------------------------------------------------------------------

  function onEscape(): void {
    if (views?.open()) closeCard();
    else if (comments.listOpen) setList(false);
    else if (comments.on) setMode(false);
  }

  // ---- comments -----------------------------------------------------------------------------------------------------
  
  // and the list; the threads live behind the `comments` capability.

  type Point = { x: number; y: number } | null | undefined;

  
  const LINK_RETRY_MS = 300;
  const LINK_TRIES = 30;
  /** Most pins one `placed` map carries. */
  const MAX_PLACED = 256;
  /** The same distance that starts a stack of 36 px pins on a page. */
  const NEAR_PIN = 36 * 0.75;
  interface AnchorRegistration {
    id?: number;
    drafts: boolean;
    posted: boolean;
  }

  const comments = {
    on: false,
    listOpen: false,
    count: 0,
    threads: [] as PageThread[],
    /** The threads were listed at least once. */
    listed: false,
    /** The page registered custom anchors (`customAnchors`). */
    custom: false,
    registration: null as AnchorRegistration | null,
    /** …and wants its pins drawn outside comment mode too (`pinsOutsideMode`). */
    customPins: false,
    /** …and can move a thread to where a pin is dropped (`move`). */
    movable: false,
    /** The page draws its own comments button (`__frame_comments_request {drawn}`). */
    pageButton: false,
    placed: {} as Record<string, Point>,
  };
  const sendTickets = new Map<string, (m: Any) => void>();

  /** The comment views (comments.js), mounted once the bundle is there. */
  let views: FrameCommentsUi | null | undefined;
  function ui(): FrameCommentsUi | null {
    if (views !== undefined) return views;
    const bundle = window.__openArtifactsFrameComments;
    if (!bundle) return null;
    views = bundle.mount(
      $('comments-ui'),
      {
        cap: (method, arg) => cap('comments', method, arg, true),
        sendToAgent: (a) => sendToAgent(a, true),
        refresh: refreshThreads,
        agent: () => ({ available: !!session?.agent?.available, name: agentName(), ...(session?.agent?.wakesIdle === false ? { wakesIdle: false } : {}) }),
        activeChanged: () => {
          pushThreads();
          coverChanged();
        },
        listChanged: (open) => setList(open),
        modeChanged: (on) => setMode(on),
        composingChanged: (open) => {
          toPage({ __open_artifacts_comments: true, op: 'composing', state: open });
          coverChanged();
        },
        draftsChanged: pushDrafts,
        reveal: revealPin,
        move: (id, at) => movePin(id, at),
        toast,
      },
      
      { launcher: !outer },
    );
    views.setThreads(comments.threads);
    views.setPlaced(comments.placed);
    views.setMode(comments.on);
    views.setPageButton(comments.pageButton);
    views.setMovable(comments.movable);
    return views;
  }
  /** The views, or a note that they did not load (frame-host from source, not built). */
  function needUi(): FrameCommentsUi | null {
    const out = ui();
    if (!out) toast('Comments need the frame client built: node scripts/build.mjs --only frame');
    return out;
  }

  function setCount(n: number): void {
    if (n === comments.count) return;
    comments.count = n;
    sendCommentsState();
    sendReport();
  }

  function sendCommentsState(): void {
    const available = !!session?.comments?.available;
    toPage({ __frame_comments: true, offered: available, available, showsList: available, on: comments.on, listOpen: comments.listOpen, count: comments.count });
  }

  function reportMode(): void {
    const color = getComputedStyle(document.documentElement).getPropertyValue('--accent').trim();
    toPage({ __open_artifacts_comments: true, op: 'mode', on: comments.on, color });
  }

  function setMode(on: boolean): void {
    if (!session?.comments?.available) return;
    on = !!on;
    if (on === comments.on) return;
    comments.on = on;
    if (!on) {
      closeCard();
      if (!comments.customPins) setPlaced({});
    }
    ui()?.setMode(on);
    reportMode();
    pushDrafts();
    sendCommentsState();
    sendReport();
    coverChanged();
  }

  function setList(open: boolean): void {
    if (comments.listOpen === !!open) return;
    const views = open ? needUi() : ui();
    if (open && !views) return;
    comments.listOpen = !!open;
    views?.setList(comments.listOpen);
    sendCommentsState();
    sendReport();
    coverChanged();
  }

  /** `__frame_comments_request`: `{drawn}` the page draws its own comments button; `{show}` opens or closes the list. */
  function commentsRequest(m: Any): void {
    if (typeof m.drawn === 'boolean' && m.drawn !== comments.pageButton) {
      comments.pageButton = m.drawn;
      ui()?.setPageButton(m.drawn);
      sendReport();
    }
    if (typeof m.show === 'boolean') setList(m.show);
  }

  function setPlaced(map: Record<string, Point>): void {
    comments.placed = map;
    views?.setPlaced(map);
  }

  /** Where the page put each pin (viewport points): kept only while pins show, at most 256, each null or finite. */
  function onPlaced(raw: unknown): void {
    if (!comments.on && !comments.customPins) return;
    const out: Record<string, Point> = {};
    if (raw && typeof raw === 'object') {
      let n = 0;
      for (const [k, v] of Object.entries(raw as Record<string, Any>)) {
        if (n++ >= MAX_PLACED) break;
        out[k] = v && typeof v === 'object' && Number.isFinite(v.x) && Number.isFinite(v.y) ? { x: v.x, y: v.y } : null;
      }
    }
    setPlaced(out);
    // Pins show as soon as the page places them, before any card is opened.
    if (Object.keys(out).length) ui();
  }

  let threadRead = 0;
  let receiptTimer: ReturnType<typeof setTimeout> | undefined;
  async function refreshThreads(): Promise<void> {
    const read = ++threadRead;
    clearTimeout(receiptTimer);
    if (!session?.comments?.available) return;
    try {
      const r = await cap('comments', 'list', { all: true }, true);
      if (read !== threadRead) return;
      comments.threads = r.threads || [];
      comments.listed = true;
    } catch {
      return;
    }
    
    if (document.visibilityState !== 'hidden' && comments.threads.some((t) => t.agent?.status === 'pending' || t.deliveryStatus === 'unknown')) {
      receiptTimer = setTimeout(refreshThreads, 10_000);
    }
    setCount(comments.threads.reduce((n, t) => (t.resolved ? n : n + (t.messages?.length || 0)), 0));
    if (comments.threads.length) ui()?.setThreads(comments.threads);
    else views?.setThreads(comments.threads);
    pushThreads();
  }

  function pushThreads(): void {
    const active = views?.active() ?? null;
    const threads = comments.threads.map((t) => ({ id: t.id, anchor: t.anchor, resolved: t.resolved, active: t.id === active }));
    toPage({ __open_artifacts_comments: true, op: 'threads', registration: comments.registration?.id, threads });
  }

  function visibleDrafts() {
    return comments.registration?.drafts && comments.on && session?.comments.available ? (views?.drafts() ?? []) : [];
  }

  function pushDrafts(): void {
    const registration = comments.registration;
    if (!registration?.drafts) return;
    toPage({ __open_artifacts_comments: true, op: 'drafts', registration: registration.id, drafts: visibleDrafts() });
  }

  function reportPosted(receiver: AnchorRegistration | null, id: unknown): void {
    if (!receiver?.posted || receiver !== comments.registration || !session?.comments.available || typeof id !== 'string') return;
    toPage({ __open_artifacts_comments: true, op: 'posted', registration: receiver.id, ids: [id] });
  }

  /** Ask for all the pins at a shared anchor or viewport point together, with the chosen pin first. */
  function revealPin(id: string): void {
    const drafts = visibleDrafts();
    const pins = [...comments.threads.filter(t => !t.resolved || t.id === id), ...drafts];
    const chosen = pins.find(pin => pin.id === id);
    if (!chosen) return;
    const at = comments.placed[id];
    const ids = [id];
    if (comments.custom) {
      for (const pin of pins) {
        if (pin.id === id) continue;
        const p = comments.placed[pin.id];
        const same = typeof chosen.anchor === 'string' && chosen.anchor !== '' && pin.anchor === chosen.anchor;
        if (same || (p && at && Math.hypot(at.x - p.x, at.y - p.y) < NEAR_PIN)) ids.push(pin.id);
      }
    }
    pushThreads();
    toPage({
      __open_artifacts_comments: true, op: 'reveal', id, registration: comments.registration?.id,
      ...(ids.length > 1 ? { group: true, ids, whole: true } : {}),
    });
  }

  function commentsUi(method: string, a: Any): unknown {
    if (method === 'custom') {
      if (a.on && !session?.grants.includes('comments')) throw { code: 'not_granted', message: 'Comments are unavailable.' };
      if (!a.on && a.registration !== undefined && a.registration !== comments.registration?.id) return {};
      comments.registration = a.on ? {
        ...(Number.isSafeInteger(a.registration) ? { id: a.registration } : {}),
        drafts: a.drafts === true,
        posted: a.posted === true,
      } : null;
      comments.custom = !!a.on;
      comments.customPins = !!a.on && !!a.pins;
      comments.movable = !!a.on && !!a.move;
      views?.setMovable(comments.movable);
      setPlaced({});
      // the current state right after registering.
      if (a.on && comments.on) reportMode();
      if (a.on) {
        pushThreads();
        pushDrafts();
      }
      return {};
    }
    if (method === 'mode') {
      setMode(!!a.on);
      return {};
    }
    if (method === 'placed') {
      onPlaced(a.map);
      return {};
    }
    if (method === 'compose') {
      // While registered, compose is the viewer's click: it turns comment mode on.
      if (comments.custom && a.click && !comments.on) setMode(true);
      const views = needUi();
      if (!views) return { opened: false };
      const typed = views.draftText();
      // A composer with text in it stays (an area is drawn on purpose, so it replaces it).
      if (typed !== null && typed.trim() && !a.area) return { opened: false };
      // A click while an empty composer or a card is open closes it first.
      if (a.click && !a.area && views.open()) {
        views.close();
        return { opened: false };
      }
      views.compose(a.anchor, a.at, typeof a.label === 'string' ? a.label : undefined, typeof a.detail === 'string' ? a.detail : undefined, placeArg(a.place));
      return { opened: true };
    }
    if (method === 'open') {
      if (a.registration !== undefined && a.registration !== comments.registration?.id) return { opened: false };
      const id = String(a.id ?? '');
      const at = a.at || comments.placed[id];
      const display = needUi();
      if (visibleDrafts().some(draft => draft.id === id)) return { opened: !!display?.openDraft(id, at) };
      return { opened: !!display?.openThread(id, at) };
    }
    return {};
  }

  /** Closes the card or composer (the views tell the page which thread is open). */
  function closeCard(): void {
    views?.close();
  }

  // A press in the page outside comment mode: the card closes, and an empty composer.
  window.addEventListener('blur', () => {
    setTimeout(() => {
      if (!comments.on && frame && document.activeElement === frame) views?.outsidePress();
    });
  });

  /** A pin dropped at a viewport point: the page says what is there, then the thread moves. */
  let moveSeq = 0;
  const moves = new Map<number, string>();
  function movePin(id: string, at: { x: number; y: number }): void {
    if (!comments.movable) return;
    const n = ++moveSeq;
    moves.set(n, id);
    setTimeout(() => moves.delete(n), 5000);
    toPage({ __open_artifacts_comments: true, op: 'move', n, id, x: at.x, y: at.y });
  }
  async function onMoved(m: Any): Promise<void> {
    const id = moves.get(m.n);
    moves.delete(m.n);
    if (!id || m.refused || m.anchor === undefined) return;
    try {
      const place = placeArg(m.place);
      await cap('comments', 'move', { threadId: id, anchor: m.anchor, ...(typeof m.label === 'string' ? { label: m.label } : {}), ...(typeof m.detail === 'string' ? { detail: m.detail } : {}), ...(place ? { place } : {}) }, true);
    } catch (error) {
      toast((error as Any)?.message || 'Could not move the comment.');
    }
    void refreshThreads();
  }

  /**
   * Where the page says a comment is (`place`: the thing it is on and the page's space, for the agent), passed on as
   * data: the server checks it and keeps only what is well formed. Absent from an older page, and over 8 KB dropped.
   */
  function placeArg(value: unknown): Any {
    if (!value || typeof value !== 'object' || Array.isArray(value)) return undefined;
    try {
      return JSON.stringify(value).length <= 8192 ? value : undefined;
    } catch {
      return undefined;
    }
  }

  function boundedCommentText(value: unknown, maxBytes: number): string | undefined {
    if (typeof value !== 'string' || value.length > maxBytes || !value.trim()) return undefined;
    return new TextEncoder().encode(value).length <= maxBytes ? value : undefined;
  }

  const agentName = (): string => session?.agent?.name || 'the agent';

  /** A comment for the agent: a page that takes it itself (onSendToAgent) says so; otherwise the server wakes the agent. */
  /** `own`: from the shell's comments UI (see {@link cap}); a page's call returns what the page may see. */
  async function sendToAgent(a: Record<string, unknown>, own = false): Promise<unknown> {
    const addsMessage = !a.threadId || (typeof a.text === 'string' && a.text.trim()) || a.annotation;
    const receiver = addsMessage ? comments.registration : null;
    if ((await cap('comments', 'canSendToAgent', {}, own)) !== 'available') {
      throw { code: 'forbidden', message: 'Sending to the agent is unavailable. You can still post a comment.' };
    }
    const ticket = randomId(10);
    const asked = new Promise<Any>((resolve) => {
      let timer = setTimeout(() => {
        if (sendTickets.delete(ticket)) resolve({ handled: false });
      }, 1500);
      sendTickets.set(ticket, (m) => {
        if (m?.pending === true) {
          // The page's listeners are working on it: give them two minutes.
          clearTimeout(timer);
          timer = setTimeout(() => {
            if (sendTickets.delete(ticket)) resolve({ handled: false });
          }, 120_000);
          return;
        }
        clearTimeout(timer);
        resolve(m);
      });
    });
    toPage({ __open_artifacts_comments: true, op: 'send', ticket, payload: a });
    const r = await asked;
    const reply = boundedCommentText(r?.reply, 500);
    if (r?.handled === true) return { status: 'handled', ...(reply && { reply }) };
    const operation = typeof a.operation === 'string' ? a.operation : randomId(24);
    let out: Any;
    try {
      out = await cap('comments', 'sendToAgent', { ...a, operation }, own);
    } catch (error) {
      // If only the answer was lost, recover the original result without resubmitting the comment.
      if (!own || (error as CapErrorBody)?.code === 'forbidden') throw error;
      const saved = await cap('comments', 'submission', { operation }, true).catch(() => null);
      if (!saved) throw error;
      out = saved;
    }
    reportPosted(receiver, out?.threadId);
    void refreshThreads();
    return reply ? { ...out, reply } : out;
  }

  /** `?comment=<id>`: the thread is shown once the threads are listed, retried until the page placed its pin. */
  let askedThreadDone = false;
  function openAskedThread(): void {
    const id = params.get('comment');
    if (!id || askedThreadDone) return;
    askedThreadDone = true;
    const url = new URL(location.href);
    url.searchParams.delete('comment');
    history.replaceState(history.state, '', url.href);
    const start = (waits: number): void => {
      if (!comments.listed) {
        if (waits > 0) setTimeout(() => start(waits - 1), LINK_RETRY_MS);
        return;
      }
      const t = comments.threads.find((x) => x.id === id || x.id.startsWith(id));
      if (!t) return;
      const attempt = (n: number): void => {
        needUi()?.show(t.id);
        if (comments.placed[t.id] || n <= 1) return;
        setTimeout(() => attempt(n - 1), LINK_RETRY_MS);
      };
      attempt(LINK_TRIES);
    };
    start(LINK_TRIES);
  }

  // ---- problems, toasts ---------------------------------------------------------------------------------------------

  function showProblem(title: string, text: string): void {
    $('problemTitle').textContent = title;
    $('problemText').textContent = text;
    $('problemAgent').hidden = !session?.agent?.available;
    $('problemNote').textContent = '';
    $('problem').hidden = false;
    shows('problem');
    coverChanged();
  }
  const hideProblem = (): void => {
    $('problem').hidden = true;
    if (document.documentElement.dataset.openArtifactsShell === 'problem') shows(null);
    coverChanged();
  };
  let toastTimer: ReturnType<typeof setTimeout> | null = null;
  function toast(text: string): void {
    // A snapshot's picture has nothing of the shell's own on it.
    if (session?.snapshot) return;
    const t = $('toast');
    t.textContent = text;
    t.hidden = false;
    if (toastTimer) clearTimeout(toastTimer);
    toastTimer = setTimeout(() => (t.hidden = true), 3500);
  }

  $('problemReload').onclick = () => {
    hideProblem();
    reloadPage(ver);
  };
  $('problemAgent').onclick = async () => {
    const b = $<HTMLButtonElement>('problemAgent');
    b.disabled = true;
    const out = await post('agent', { text: `The ${session?.key} page of this artifact did not start within ${session?.readyTimeoutS} seconds. Please look at why.` }).catch((e) => ({ error: e }));
    b.disabled = false;
    $('problemNote').textContent = out?.error ? `Could not reach the agent: ${out.error.message || out.error}` : 'The agent has been asked.';
  };
  document.addEventListener('keydown', (ev) => {
    if (ev.key === 'Escape') onEscape();
    else if (session?.comments?.available && !document.fullscreenElement && isCommentShortcut(ev)) {
      ev.preventDefault();
      if (!ev.repeat) toggleCommentsByKey(false);
    }
  });
  document.addEventListener('visibilitychange', () => toPage({ __frame_host_visible: { visible: hostVisible() } }));
  matchMedia('(prefers-color-scheme: dark)').addEventListener('change', () => toPage({ __frame_theme: { theme: theme() } }));
  window.addEventListener('resize', () => {
    toPage(viewportMessage());
    replaceOverlays();
  });
  window.addEventListener('pageshow', () => {
    chrome.sent = Math.min(chrome.sent, 7);
    if (chrome.snapshot) sendChromeAnswer();
  });
  window.addEventListener('popstate', () => {
    const frag = validFragment(location.hash.slice(1));
    if (frag) toPage({ __frame_anchor_goto: { fragment: frag } });
  });

  // ---- start --------------------------------------------------------------------------------------------------------

  void (async () => {
    try {
      const r = await fetch(api('session'), { credentials: 'same-origin' });
      if (!r.ok) throw new Error(`HTTP ${r.status}`);
      session = (await r.json()) as FrameSession;
    } catch (error) {
      showProblem('This artifact cannot open', `The type server did not answer (${(error as Error)?.message || error}).`);
      return;
    }
    if (outerPending && session.outerOrigins?.includes(askedOuter)) {
      outerOrigin = askedOuter;
      outer = window.parent;
    }
    embedded = embedAsked && !!outer;
    const early = outer ? outerEarly.splice(0) : [];
    outerEarly.length = 0;
    contentOrigin = session.contentOrigin;
    ver = session.ver;
    gen = session.brokerGen;
    document.title = session.title || 'Artifact';
    comments.count = session.comments?.count || 0;
    openStream();
    mountPage();
    // No outer Shell: the views (and their launcher) are there from the start.
    if (!outer && session.comments?.available) ui();
    sendReport();
    for (const m of early) fromOuter(m as ShellToPage);
  })();
})();
