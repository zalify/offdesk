/**
 * The page's own behaviors, loaded right after the Frame Runtime (client/runtime.ts) in every page the server sends.
 * The runtime carries the capabilities; this carries what the person feels while using the page in the shell:
 *
 * - the window's scroll position, kept per tab and per page of the artifact;
 * - what a reload after a file change puts back (scroll boxes, focus, the selection, input typed meanwhile);
 * - links, forms and downloads, which leave the frame through the shell;
 * - the host's keyboard shortcuts, the body's tab stop and its focus ring;
 * - print layout, a fragment that does not jump, the guard on focus while the shell is hidden, and taps on touch screens;
 * - the review and translation modules, loaded when the shell first asks for them.
 *
 * A plain script: types are imported, nothing else, so Node can serve it from source with its types stripped, and
 * esbuild builds it as one IIFE.
 */

import type { FrameBoot } from '../wire.ts';

(() => {
  'use strict';
  const w = window as Window & {
    __OPEN_ARTIFACTS_FRAME?: FrameBoot;
    __openArtifactsPage?: true;
    /** What init said, kept by the runtime for when init came before this script started. */
    __openArtifactsShellInit?: { hostKeys: unknown; hostVisible: unknown };
  };
  if (w.__openArtifactsPage) return;
  w.__openArtifactsPage = true;

  const boot: Partial<FrameBoot> = w.__OPEN_ARTIFACTS_FRAME || {};
  const SHELL = boot.shellOrigin || '';
  const parentWin = window.parent;
  const framed = !!SHELL && !!parentWin && parentWin !== window;
  /** Inside another page of the artifact (a frame of the same origin), not straight in the shell's frame. */
  const nested = ((): boolean => {
    try {
      return window.frameElement !== null;
    } catch {
      return true;
    }
  })();

  type Fields = Record<string, unknown>;
  const isRecord = (value: unknown): value is Fields => value !== null && typeof value === 'object';

  function post(msg: Fields): void {
    if (!framed || nested) return;
    try {
      parentWin.postMessage(msg, SHELL);
    } catch {
      // the shell went away
    }
  }

  /** Handlers of the shell's messages, by the key that marks them. */
  const fromShell = new Map<string, (message: Fields) => void>();
  window.addEventListener('message', (ev: MessageEvent<unknown>) => {
    if (ev.source !== parentWin || ev.origin !== SHELL || !isRecord(ev.data)) return;
    for (const [key, handle] of fromShell) {
      if (key in ev.data) {
        try {
          handle(ev.data);
        } catch {
          // one behavior failing leaves the others working
        }
        return;
      }
    }
  });

  const session: Storage | null = (() => {
    try {
      return window.sessionStorage;
    } catch {
      return null;
    }
  })();
  function readStored(key: string): unknown {
    try {
      const raw = session?.getItem(key);
      return raw == null ? null : JSON.parse(raw);
    } catch {
      return null;
    }
  }
  function store(key: string, value: unknown): void {
    try {
      session?.setItem(key, JSON.stringify(value));
    } catch {
      // full, or no storage in this context
    }
  }
  function unstore(key: string): void {
    try {
      session?.removeItem(key);
    } catch {
      // no storage
    }
  }

  const nextFrame: (fn: () => void) => void = typeof requestAnimationFrame === 'function' ? (fn) => requestAnimationFrame(() => fn()) : (fn) => setTimeout(fn, 16);
  const loaded: Promise<void> = document.readyState === 'complete' ? Promise.resolve() : new Promise((done) => addEventListener('load', () => done(), { once: true }));
  const parsed: Promise<void> = document.readyState !== 'loading' ? Promise.resolve() : new Promise((done) => document.addEventListener('DOMContentLoaded', () => done(), { once: true }));

  /** This page within the artifact: its path under `/_f/<ver>/`, `index.html` left off. */
  const pagePath = ((): string => {
    const m = /^\/_f\/[^/]{1,128}\/(.*)$/.exec(location.pathname);
    return (m ? m[1]! : location.pathname).replace(/(^|\/)index\.html$/, '$1');
  })();

  /** The shell names this frame's window `{"tab": "<id>"}`: each tab of the shell keeps its own position. */
  const tab = ((): string | null => {
    try {
      const value: unknown = JSON.parse(window.name)?.tab;
      return typeof value === 'string' && /^[0-9a-z]{1,32}$/.test(value) ? value : null;
    } catch {
      return null;
    }
  })();

  /**
   * The address has a fragment that says where to be. A page with `<meta name="open-artifacts:fragment" content="no-jump">`
   * keeps its own state there: a fragment that names nothing on it is no place to go (a comment's still is).
   */
  const hasFragment = (): boolean => {
    try {
      const hash = location.hash;
      return hash.length > 1 && (hash.startsWith('#comment-') || !fragmentIsState(hash.slice(1)));
    } catch {
      return true;
    }
  };
  function fragmentIsState(fragment: string): boolean {
    const metas = document.querySelectorAll('meta[name="open-artifacts:fragment" i]');
    if (metas[metas.length - 1]?.getAttribute('content')?.trim().toLowerCase() !== 'no-jump') return false;
    return fragmentIds(fragment).every((id) => document.getElementById(id) === null && document.getElementsByName(id).length === 0);
  }
  /**
   * The ids a fragment may name, as the browser looks for them: as written, then decoded. A fragment that does not
   * decode (`#100%`) names only itself.
   */
  function fragmentIds(fragment: string): string[] {
    try {
      const decoded = decodeURIComponent(fragment);
      return decoded === fragment ? [fragment] : [fragment, decoded];
    } catch {
      return [fragment];
    }
  }
  /** The element the address's fragment names, if it says where to be and is short enough to keep for a reload. */
  function fragmentTarget(): Element | null {
    if (!hasFragment() || location.hash.length > 129) return null;
    for (const id of fragmentIds(location.hash.slice(1))) {
      const el = document.getElementById(id);
      if (el) return el;
    }
    return null;
  }

  function scrollWindowTo(top: number): void {
    try {
      window.scrollTo({ top, left: 0, behavior: 'instant' });
    } catch {
      window.scrollTo(0, top);
    }
  }

  function scrollBoxTo(box: Element, top: number, left: number): void {
    try {
      box.scrollTo({ top, left, behavior: 'instant' });
    } catch {
      box.scrollTop = top;
      box.scrollLeft = left;
    }
  }

  /** A selector that finds this element again in the same document: ids where there are some, else child positions. */
  function pathTo(el: Element): string | null {
    const steps: string[] = [];
    for (let at: Element | null = el, depth = 0; at && at !== document.documentElement && depth < 32; at = at.parentElement, depth++) {
      if (at.id && at.id.length <= 128) {
        steps.unshift(`#${CSS.escape(at.id)}`);
        return steps.join(' > ');
      }
      const parent: Element | null = at.parentElement;
      if (!parent) break;
      steps.unshift(`${at.localName}:nth-child(${Array.prototype.indexOf.call(parent.children, at) + 1})`);
    }
    return steps.length ? `:root > ${steps.join(' > ')}` : null;
  }

  function find(selector: unknown): Element | null {
    if (typeof selector !== 'string' || !selector || selector.length > 2048) return null;
    try {
      return document.querySelector(selector);
    } catch {
      return null;
    }
  }

  // ---- the window's scroll position, per tab -------------------------------------------------------------------------

  /** What a tab keeps of this window's position: the page it is on, its top, and the elements at the top then. */
  interface KeptScroll {
    p: string;
    y: number;
    a?: [string, number][];
  }
  const SCROLL_KEY = tab ? `open-artifacts:scroll:${tab}` : 'open-artifacts:scroll';
  const SCROLL_SAVE_MS = 150;

  /** Up to three elements at the viewport's top, each with how far above the top it starts: they outlast a reflow. */
  function topAnchors(): [string, number][] {
    const out: [string, number][] = [];
    if (!innerWidth || !innerHeight) return out;
    for (const x of [innerWidth / 2, innerWidth / 4, (innerWidth * 3) / 4]) {
      let el = document.elementFromPoint(x, 1);
      while (el && el !== document.body && el !== document.documentElement && el.getBoundingClientRect().height > innerHeight * 2) el = null;
      if (!el || el === document.body || el === document.documentElement) continue;
      const path = pathTo(el);
      if (path && !out.some(([p]) => p === path)) out.push([path, Math.round(-el.getBoundingClientRect().top)]);
    }
    return out;
  }

  function keptScroll(): KeptScroll | null {
    const value = readStored(SCROLL_KEY);
    if (!isRecord(value) || typeof value.y !== 'number' || !Number.isFinite(value.y) || value.y < 0 || typeof value.p !== 'string') return null;
    const anchors = Array.isArray(value.a)
      ? value.a.filter((a): a is [string, number] => Array.isArray(a) && typeof a[0] === 'string' && typeof a[1] === 'number' && Number.isFinite(a[1])).slice(0, 3)
      : undefined;
    return { p: value.p, y: value.y, ...(anchors?.length ? { a: anchors } : {}) };
  }

  /** Where the kept position is now: below the first of its anchors still on the page, else its plain top. */
  function keptTop(kept: KeptScroll): number {
    for (const [path, into] of kept.a ?? []) {
      const el = find(path);
      if (el) return Math.max(0, Math.round(el.getBoundingClientRect().top + scrollY + into));
    }
    return kept.y;
  }

  if (!nested) {
    let saveTimer: ReturnType<typeof setTimeout> | undefined;
    let ownScroll = false;
    let personScrolled = false;
    const save = (): void => {
      clearTimeout(saveTimer);
      saveTimer = undefined;
      const y = Math.round(scrollY);
      store(SCROLL_KEY, { p: pagePath, y, ...(y > 0 ? { a: topAnchors() } : {}) });
    };
    addEventListener(
      'scroll',
      () => {
        if (ownScroll) {
          ownScroll = false;
          return;
        }
        personScrolled = true;
        clearTimeout(saveTimer);
        saveTimer = setTimeout(save, SCROLL_SAVE_MS);
      },
      { passive: true },
    );
    addEventListener('pagehide', () => {
      if (saveTimer !== undefined) save();
    });

    const restore = (kept: KeptScroll): void => {
      const top = keptTop(kept);
      if (Math.round(scrollY) === top) return;
      ownScroll = true;
      scrollWindowTo(top);
    };
    void parsed.then(() => {
      const kept = keptScroll();
      // Another page of the artifact (or a tab that never scrolled) starts at the top.
      if (!kept || kept.p !== pagePath) {
        store(SCROLL_KEY, { p: pagePath, y: 0 });
        return;
      }
      // A fragment says where to be.
      if (hasFragment()) return;
      restore(kept);
      // The page was not tall enough yet: once it has loaded, unless the person scrolled meanwhile.
      if (Math.round(scrollY) !== keptTop(kept)) void loaded.then(() => nextFrame(() => !personScrolled && restore(kept)));
    });

    // A window opened in the background has no height yet: it goes to its fragment once it has one.
    if (!innerHeight) {
      addEventListener(
        'resize',
        () => {
          if (document.readyState === 'complete') document.querySelector(':target')?.scrollIntoView({ behavior: 'instant' });
        },
        { once: true },
      );
    }
  }

  // ---- what a reload after a file change puts back -------------------------------------------------------------------

  /**
   * The shell asks for this (`__frame_hot_capture`) just before it loads the page again for a file change. The new
   * page takes it at its start: only when it is the same page, and only for a few seconds.
   */
  interface ReloadState {
    gen: number;
    at: number;
    path: string;
    /** The last input recorded when this was taken: what came after is played into the new page. */
    seq: number;
    /** Scrolled elements with an id: id, top, left. */
    boxes?: [string, number, number][];
    /** Scrolled elements without one, above the fragment's target: how many steps up, its tag, top, left. */
    above?: [number, string, number, number][];
    focus?: { id: string; control?: ControlMark; value?: string; draftBase?: number; inactive?: true; sel?: [number, number] };
  }
  /** A focused control described by what the person sees of it, for an id the page generates anew on each load. */
  interface ControlMark {
    role: string;
    name: number;
    within: number[];
  }
  /** An input recorded between the capture and the new page. */
  interface RecordedInput {
    seq: number;
    type: string;
    id?: string;
    x?: number;
    y?: number;
    button?: number;
    key?: string;
    code?: string;
    shift?: true;
    checked?: boolean;
  }
  const RELOAD_KEY = 'open-artifacts:reload';
  const INPUT_KEY = 'open-artifacts:reload-input';
  const RELOAD_FRESH_MS = 10_000;
  const MAX_BOXES = 32;
  const MAX_UP = 64;
  const MAX_INPUTS = 256;
  const MAX_FIELD = 8192;
  const RESTORE_FRAMES = 30;
  const INPUT_TYPES = ['pointerdown', 'pointerup', 'click', 'keydown', 'keyup'];
  /** Ids a framework makes up on each render (React's `useId` and the like): they may name another control after a reload. */
  const MADE_UP_ID = /(?:^|\W)(?::[rR][0-9a-zH]+:|«[rR][0-9a-zH]+»|_[rR]_[0-9a-zH]+_)(?:\W|$)/;
  const TEXT_TYPES = /^(?:text|search|url|tel|)$/;

  const isField = (el: unknown): el is HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement =>
    el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement || el instanceof HTMLSelectElement;
  const isTextField = (el: unknown): el is HTMLInputElement | HTMLTextAreaElement =>
    el instanceof HTMLTextAreaElement || (el instanceof HTMLInputElement && TEXT_TYPES.test(el.type));

  // Keep a person's draft across edits, without treating a value the old page supplied as a draft.
  const edited = new WeakSet<Element>();
  const draftBase = (el: HTMLInputElement | HTMLTextAreaElement): number => hash(JSON.stringify([el.type, el.name, el.defaultValue]));
  // A draft restored in the background won't be the active element if another file change arrives.
  let backgroundDraft: HTMLInputElement | HTMLTextAreaElement | null = null;

  const SECRET_WORD = /^(?:pass(?:word|wd|code|phrase)?|pwd|secret|token|apikey|cv[vc]|ssn|iban|pin|(?:card|cc|account|acct|routing)(?:number|num|no))\d*$/;
  const SECRET_PAIR = /^(?:api key|(?:card|cc|account|acct|routing) (?:number|num|no))\d*$/;
  const SECRET_AUTOCOMPLETE = /\b(?:off|new-password|current-password|one-time-code|cc-[a-z-]+)\b/i;
  /** A field whose content is none of the shell's business: passwords, card numbers, autofilled values. */
  function isSecret(el: EventTarget | null | undefined): boolean {
    if (!isField(el)) return false;
    if ((el as Element & { __artifactSecret?: boolean }).__artifactSecret === true) return true;
    if (el instanceof HTMLInputElement && el.type === 'password') return true;
    for (const selector of [':autofill', ':-webkit-autofill']) {
      try {
        if (el.matches(selector)) return true;
      } catch {
        // not a selector this browser knows
      }
    }
    const named = [el.name, el.id].some((text) => {
      const words = text.replace(/([a-z0-9])([A-Z])/g, '$1 $2').toLowerCase().split(/[^a-z0-9]+/);
      return words.some((word, i) => SECRET_WORD.test(word) || SECRET_PAIR.test(`${word} ${words[i + 1] ?? ''}`));
    });
    return named || SECRET_AUTOCOMPLETE.test(el.getAttribute('autocomplete') ?? '') || SECRET_AUTOCOMPLETE.test(el.form?.getAttribute('autocomplete') ?? '');
  }

  const ROLE_OF_TAG: Record<string, string> = {
    a: 'link', area: 'link', aside: 'complementary', dialog: 'dialog', fieldset: 'group', form: 'form', li: 'listitem',
    main: 'main', nav: 'navigation', section: 'region', table: 'table', td: 'cell', th: 'columnheader', tr: 'row',
  };
  const GROUP_ROLES = /^(?:toolbar|group|radiogroup|region|listbox|tree|treegrid|grid|table|tablist|tabpanel|menu|menubar|dialog|alertdialog|navigation|complementary|form|search|main)$/;
  const ITEM_ROLES = /^(?:row|option|treeitem|gridcell|cell|tab|listitem|menuitem)$/;
  const CONTENT_NAMED = /^(?:button|link|summary|checkbox|radio|switch|columnheader|rowheader|menuitemcheckbox|menuitemradio|row|option|treeitem|gridcell|cell|tab|listitem|menuitem)$/;

  function roleOf(el: Element): string {
    const given = el.getAttribute('role')?.trim().split(/\s+/, 1)[0]?.toLowerCase();
    return (given || (el instanceof HTMLInputElement ? `input:${el.type}` : ROLE_OF_TAG[el.localName]) || el.localName).slice(0, 32);
  }
  const squeeze = (text: string | null | undefined): string => (text ?? '').slice(0, 1000).trim().replace(/\s+/g, ' ');
  function textOf(el: Element | null | undefined): string {
    if (!el) return '';
    let text = '';
    const walk = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
    for (let n = 0; n < 256 && text.length < 80 && walk.nextNode(); n++) {
      if (!walk.currentNode.parentElement?.closest('textarea,select,script,style')) text = squeeze(`${text} ${walk.currentNode.nodeValue ?? ''}`);
    }
    return text.slice(0, 80);
  }
  function nameOf(el: Element, fromContent: boolean): string {
    const labelledBy = (el.getAttribute('aria-labelledby') ?? '').split(/\s+/, 8).map((id) => (id ? textOf(document.getElementById(id)) : '')).join(' ');
    return (
      squeeze(el.getAttribute('aria-label')) ||
      squeeze(labelledBy) ||
      textOf(isField(el) ? el.labels?.[0] : null) ||
      textOf(el.localName === 'fieldset' ? el.querySelector(':scope > legend') : null) ||
      (fromContent ? textOf(el) : '') ||
      squeeze(el.getAttribute('title')) ||
      squeeze(el.getAttribute('placeholder'))
    );
  }
  function hash(text: string): number {
    let h = 0x811c9dc5;
    for (let i = 0; i < text.length; i++) h = Math.imul(h ^ text.charCodeAt(i), 0x01000193);
    return h >>> 0;
  }
  function markOf(el: Element): ControlMark {
    const role = roleOf(el);
    const within: number[] = [];
    let up = el.parentElement;
    for (let steps = 0; up && steps < MAX_UP && within.length < 8; up = up.parentElement, steps++) {
      const upRole = roleOf(up);
      const item = ITEM_ROLES.test(upRole);
      const label = item || GROUP_ROLES.test(upRole) ? nameOf(up, item) : '';
      if (label) within.push(hash(`${upRole} ${label}`));
    }
    return { role, name: hash(nameOf(el, CONTENT_NAMED.test(role))), within };
  }
  const sameMark = (a: ControlMark, b: ControlMark): boolean => a.role === b.role && a.name === b.name && a.within.join() === b.within.join();

  /** The element to focus again: by id, and for a made-up id only while it still names the same control. */
  function focusTargetOf(state: ReloadState): HTMLElement | SVGElement | null {
    const focus = state.focus;
    const el: Element | null = focus ? document.getElementById(focus.id) : null;
    if (!(el instanceof HTMLElement || el instanceof SVGElement) || isSecret(el)) return null;
    if (!MADE_UP_ID.test(focus!.id) || !focus!.control) return el;
    try {
      return sameMark(focus!.control, markOf(el)) ? el : null;
    } catch {
      return null;
    }
  }

  const scrolls = (el: Element, top: number, left: number): boolean => {
    const style = getComputedStyle(el);
    const can = /auto|scroll|overlay/;
    return (top === 0 || can.test(style.overflowY)) && (left === 0 || can.test(style.overflowX));
  };
  const isWindowScroller = (el: Element): boolean => el === document.body || el === document.documentElement || el === document.scrollingElement;

  function captureReload(gen: number, seq: number): ReloadState {
    const state: ReloadState = { gen, at: Date.now(), path: pagePath, seq };
    const offset = (el: Element): [number, number] => [Math.round(el.scrollTop), Math.round(el.scrollLeft)];
    const scrolled = [...document.querySelectorAll('[id]')].filter((el) => el.id.length <= 128 && offset(el).some(Boolean) && !isWindowScroller(el));
    if (scrolled.length) state.boxes = scrolled.slice(0, MAX_BOXES).map((el) => [el.id, ...offset(el)]);
    // Scrolled boxes without an id hold the fragment's target: found again by their steps up from it.
    const target = fragmentTarget();
    const above: [number, string, number, number][] = [];
    let up = target?.parentElement ?? null;
    for (let steps = 1; up && steps <= MAX_UP && above.length < MAX_BOXES; up = up.parentElement, steps++) {
      const top = Math.round(up.scrollTop);
      const left = Math.round(up.scrollLeft);
      if ((top || left) && (!up.id || up === document.body) && !isWindowScroller(up) && scrolls(up, top, left)) above.push([steps, up.localName, top, left]);
    }
    if (above.length) state.above = above;
    const focused = document.hasFocus();
    const active = !focused && document.activeElement === document.body && backgroundDraft?.isConnected ? backgroundDraft : document.activeElement;
    if (active instanceof HTMLElement && active.id && active !== document.body && (focused || edited.has(active)) && !isSecret(active)) {
      const focus: NonNullable<ReloadState['focus']> = { id: active.id };
      if (!focused) focus.inactive = true;
      if (MADE_UP_ID.test(active.id)) {
        try {
          focus.control = markOf(active);
        } catch {
          // described without it: focus only by id
        }
      }
      if (isTextField(active) && active.value.length <= MAX_FIELD) {
        focus.value = active.value;
        if (edited.has(active)) focus.draftBase = draftBase(active);
      }
      try {
        const field = active as HTMLInputElement;
        if (typeof field.selectionStart === 'number' && typeof field.selectionEnd === 'number') focus.sel = [field.selectionStart, field.selectionEnd];
      } catch {
        // a field type without a selection
      }
      state.focus = focus;
    }
    return state;
  }

  function takeReload(): ReloadState | null {
    const value = readStored(RELOAD_KEY);
    unstore(RELOAD_KEY);
    if (!isRecord(value) || value.path !== pagePath || typeof value.at !== 'number' || Date.now() - value.at > RELOAD_FRESH_MS) {
      unstore(INPUT_KEY);
      return null;
    }
    return value as unknown as ReloadState;
  }

  function takeInputs(): RecordedInput[] {
    const value = readStored(INPUT_KEY);
    unstore(INPUT_KEY);
    return Array.isArray(value)
      ? value.filter((e): e is RecordedInput => isRecord(e) && typeof e.seq === 'number' && typeof e.type === 'string' && INPUT_TYPES.includes(e.type)).slice(0, MAX_INPUTS)
      : [];
  }

  /** Puts the scrolled boxes back; true once every one is where it was (or gone from the page). */
  function restoreBoxes(state: ReloadState, done: WeakSet<Element>, force: boolean): boolean {
    let all = true;
    const wanted: [Element | null, number, number][] = (state.boxes ?? []).map(([id, top, left]) => [document.getElementById(id), top, left]);
    const target = fragmentTarget();
    for (const [steps, tag, top, left] of state.above ?? []) {
      let up: Element | null = target;
      for (let i = 0; up && i < Math.min(steps, MAX_UP); i++) up = up.parentElement;
      if (up && up.localName === tag && (!up.id || up === document.body) && !isWindowScroller(up) && scrolls(up, top, left)) wanted.push([up, top, left]);
    }
    for (const [el, top, left] of wanted) {
      if (!el) {
        all = false;
        continue;
      }
      if (done.has(el)) continue;
      // The page put it somewhere itself.
      if (el.scrollTop !== 0 || el.scrollLeft !== 0) {
        done.add(el);
        continue;
      }
      const fits = el.scrollHeight - el.clientHeight >= Math.abs(top) - 1 && el.scrollWidth - el.clientWidth >= Math.abs(left) - 1;
      if (fits || force) {
        scrollBoxTo(el, top, left);
        if (fits || el.scrollTop !== 0 || el.scrollLeft !== 0) done.add(el);
      }
      all &&= fits;
    }
    return all;
  }

  function restoreFocus(state: ReloadState): void {
    const active = document.activeElement;
    const el = focusTargetOf(state);
    if (!el || !state.focus || (active && active !== document.body && active !== el)) return;
    const { value, draftBase: base, sel, inactive } = state.focus;
    if (!inactive && document.hasFocus() && active !== el) el.focus({ preventScroll: true });
    if (!isTextField(el) || isSecret(el)) return;
    // The new page wins if it changed the field's default, or set a value itself. Restore before replaying
    // later keystrokes so they continue at the saved selection in the draft.
    if (typeof value === 'string' && base !== undefined && !el.readOnly && !el.disabled && asMarkupHasIt(el) && draftBase(el) === base) {
      el.value = value;
      edited.add(el);
      if (!document.hasFocus()) backgroundDraft = el;
    }
    if (sel && (value === undefined || el.value === value)) {
      try {
        el.setSelectionRange(sel[0], sel[1]);
      } catch {
        // the field cannot select now
      }
    }
  }

  const CLICKABLE = 'a[href],area[href],button,input[type=submit],input[type=reset],input[type=image],input[type=file]';
  /** A click that may be played again: not one that would follow a link, submit, or open a file chooser. */
  const replayableClick = (el: Element): boolean =>
    el.closest(CLICKABLE) === null && el.closest('a')?.hasAttributeNS('http://www.w3.org/1999/xlink', 'href') !== true && (isField(el) || el.closest('label') === null);

  /** The new page's fields the page itself already set (not as the markup has them): input does not overwrite them. */
  function fieldsThePageSet(state: ReloadState): Set<string> {
    const set = new Set<string>();
    for (const field of document.querySelectorAll<HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement>('input[id],textarea[id],select[id]')) {
      if (field.id === state.focus?.id && state.focus.value !== undefined && isTextField(field)) {
        if (field.value !== state.focus.value) set.add(field.id);
      } else if (!(field instanceof HTMLInputElement && field.type === 'radio') && !asMarkupHasIt(field)) set.add(field.id);
    }
    return set;
  }
  function asMarkupHasIt(field: HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement): boolean {
    if (field instanceof HTMLSelectElement) {
      const options = [...field.options];
      let i = options.length - 1;
      while (i >= 0 && !options[i]!.hasAttribute('selected')) i--;
      return field.selectedIndex === (i >= 0 ? i : options.length && !field.multiple ? 0 : -1);
    }
    if (field instanceof HTMLInputElement && (field.type === 'checkbox' || field.type === 'radio')) return field.checked === field.defaultChecked;
    if (field instanceof HTMLInputElement && (field.type === 'range' || field.type === 'color')) {
      // Their value is cleaned up from the markup (clamped, stepped, lower-cased): an untouched twin shows what it was.
      const twin = field.cloneNode(false) as HTMLInputElement;
      twin.value = twin.defaultValue;
      return twin.value === field.value;
    }
    return field.value === field.defaultValue;
  }

  const replayed = new WeakSet<Event>();
  /** Plays one recorded input into the new page: the event itself, and for text fields the text it would have typed. */
  function replay(input: RecordedInput, pageSet: Set<string>, stopped: Set<Element>): void {
    const target = input.id ? document.getElementById(input.id) : null;
    const at = target ?? (typeof input.x === 'number' && typeof input.y === 'number' ? document.elementFromPoint(input.x, input.y) : null) ?? document.activeElement ?? document.body;
    if (!at) return;
    const toggle = input.type === 'click' && typeof input.checked === 'boolean' && target instanceof HTMLInputElement && (target.type === 'checkbox' || target.type === 'radio');
    if (toggle ? (target as HTMLInputElement).checked === input.checked : target !== null && pageSet.has(target.id)) return;
    if (input.type === 'click' && (!target || !replayableClick(target))) return;
    if ((input.type === 'keydown' || input.type === 'keyup') && input.key === 'Escape') return;
    const base = { bubbles: true, cancelable: true, composed: true };
    const key = input.type === 'keydown' || input.type === 'keyup';
    const event: Event = key
      ? new KeyboardEvent(input.type, { ...base, key: input.key, code: input.code, shiftKey: input.shift === true })
      : input.type !== 'click' && typeof PointerEvent === 'function'
        ? new PointerEvent(input.type, { ...base, clientX: input.x, clientY: input.y, button: input.button ?? 0 })
        : new MouseEvent(input.type, { ...base, clientX: input.x, clientY: input.y, button: input.button ?? 0 });
    replayed.add(event);
    at.dispatchEvent(event);
    if (input.type === 'pointerdown' && isTextField(target) && target.value !== '') stopped.add(target);
    if (input.type !== 'keydown' || typeof input.key !== 'string') return;
    if (!isTextField(target) || target.readOnly || target.disabled || isSecret(target)) return;
    const typed = input.key.length === 1;
    if (!typed && !/^(?:Backspace|Delete|Shift|CapsLock)$/.test(input.key)) {
      stopped.add(target);
      return;
    }
    if (event.defaultPrevented || stopped.has(target) || !(typed || input.key === 'Backspace' || input.key === 'Delete')) return;
    if (document.hasFocus() && document.activeElement !== target) target.focus({ preventScroll: true });
    let from = target.selectionStart ?? target.value.length;
    let to = target.selectionEnd ?? target.value.length;
    if (!typed && from === to) {
      if (input.key === 'Backspace') from = Math.max(0, from - 1);
      else to = Math.min(target.value.length, to + 1);
    }
    target.setRangeText(typed ? input.key : '', from, to, 'end');
    const inputEvent = new InputEvent('input', {
      bubbles: true,
      data: typed ? input.key : null,
      inputType: typed ? 'insertText' : input.key === 'Backspace' ? 'deleteContentBackward' : 'deleteContentForward',
    });
    replayed.add(inputEvent);
    target.dispatchEvent(inputEvent);
  }

  const mac = ((): boolean => {
    try {
      return /^(?:Mac|iP)/.test(navigator.platform);
    } catch {
      return false;
    }
  })();
  let inputSeq = 0;
  let recording = false;
  const recorded: RecordedInput[] = [];
  /**
   * The modifier a shortcut or a composition is kept as (one keydown of it, which stops the text replay there), or null
   * for a key kept as it came out: a symbol typed with AltGr, or with Option on a Mac, is the symbol.
   */
  function standIn(k: KeyboardEvent, key: string): string | null {
    const typedWithOption = mac && k.altKey && !k.ctrlKey && !k.metaKey;
    const symbol = key.length === 1 && /[^\sA-Za-z0-9]/.test(key);
    if (symbol && (typedWithOption || k.getModifierState?.('AltGraph') === true)) return null;
    if (k.isComposing || key === 'Process' || key === 'Dead') return 'Process';
    for (const [held, name] of [
      [k.metaKey, 'Meta'],
      [k.ctrlKey, 'Control'],
      [k.altKey, 'AltGraph'],
    ] as const) {
      if (held) return name;
    }
    return null;
  }

  /** Inputs after a capture, kept for the new page: never what goes into a secret field. */
  function record(ev: Event): void {
    if (replayed.has(ev) || recorded.length >= MAX_INPUTS) return;
    const k = ev as KeyboardEvent;
    const p = ev as MouseEvent;
    let key = typeof k.key === 'string' ? k.key : undefined;
    let code = typeof k.code === 'string' ? k.code : undefined;
    if (key !== undefined && isSecret(ev.composedPath?.()[0] ?? ev.target)) return;
    const id = ev.target instanceof Element && ev.target.id ? ev.target.id : undefined;
    const stand = key === undefined ? null : standIn(k, key);
    if (stand !== null) {
      const last = recorded.at(-1);
      // Once, on its keydown.
      if (ev.type !== 'keydown' || (last && last.code === '' && last.key === stand && last.id === id)) return;
      key = stand;
      code = '';
    }
    const toggle = ev.type === 'click' && ev.target instanceof HTMLInputElement && /^(checkbox|radio)$/.test(ev.target.type) ? ev.target : null;
    const pressed = !ev.type.startsWith('key') && typeof p.clientX === 'number';
    recorded.push({
      seq: ++inputSeq,
      type: ev.type,
      ...(id === undefined ? {} : { id }),
      ...(pressed ? { x: Math.round(p.clientX), y: Math.round(p.clientY), button: p.button } : {}),
      ...(key === undefined ? {} : { key, code, ...(k.shiftKey && code !== '' ? { shift: true as const } : {}) }),
      ...(toggle ? { checked: toggle.checked } : {}),
    });
    store(INPUT_KEY, recorded);
  }
  function startRecording(): void {
    if (recording) return;
    recording = true;
    recorded.length = 0;
    unstore(INPUT_KEY);
    for (const type of INPUT_TYPES) addEventListener(type, record, { capture: true, passive: true });
    addEventListener(
      'pagehide',
      () => {
        for (const type of INPUT_TYPES) removeEventListener(type, record, true);
      },
      { once: true },
    );
  }

  fromShell.set('__frame_hot_capture', (m) => {
    const gen = typeof m.gen === 'number' ? m.gen : 0;
    if (!nested) {
      try {
        store(RELOAD_KEY, captureReload(gen, inputSeq));
      } catch {
        unstore(RELOAD_KEY);
      }
      startRecording();
    }
    post({ __frame_hot_state: true, gen });
  });

  if (!nested) {
    addEventListener('input', (ev) => {
      if ((ev.isTrusted || replayed.has(ev)) && isTextField(ev.target)) edited.add(ev.target);
    }, true);
    const state = takeReload();
    if (state) {
      // The person acting on the new page first takes over: nothing is put back after that.
      let personActed = false;
      for (const type of ['keydown', 'pointerdown']) addEventListener(type, (ev) => {
        if (ev.isTrusted) {
          personActed = true;
          backgroundDraft = null;
        }
      }, { capture: true, passive: true });
      const done = new WeakSet<Element>();
      void parsed.then(() => {
        let frames = 0;
        const step = (): void => {
          if (personActed) return;
          if (restoreBoxes(state, done, false)) return;
          if (++frames < RESTORE_FRAMES) nextFrame(step);
          else void loaded.then(() => nextFrame(() => !personActed && restoreBoxes(state, done, true)));
        };
        step();
      });
      // Hidden tabs may not get an animation frame until the person comes back.
      void loaded.then(() => {
        const restore = (): void => {
          if (personActed) {
            unstore(INPUT_KEY);
            return;
          }
          restoreFocus(state);
          const later = takeInputs().filter((input) => input.seq > state.seq);
          if (!later.length) return;
          const pageSet = fieldsThePageSet(state);
          const stopped = new Set<Element>();
          for (const input of later) {
            try {
              replay(input, pageSet, stopped);
            } catch {
              // one input that cannot play does not stop the rest
            }
          }
        };
        if (document.hidden) restore();
        else nextFrame(restore);
      });
    }
  }

  // ---- the page's fragment, mirrored on the shell's address ------------------------------------------------------------

  /**
   * The artifact's first page names the view it shows in its fragment (`#costs-emea`): it tells the shell each time that
   * changes, so the address there (and a link copied from it) opens the same view, and it goes to the view the shell
   * asks for (`__frame_anchor_goto`) when the address changes there.
   */
  const ANCHOR = /^[A-Za-z0-9._~-]{1,128}$/;
  if (!nested && pagePath === '') {
    const anchorNow = (): string => {
      const fragment = location.hash.slice(1);
      return ANCHOR.test(fragment) ? fragment : '';
    };
    let reported: string | undefined;
    const reportAnchor = (): void => {
      const fragment = anchorNow();
      const element = fragment !== '' && document.getElementById(fragment) !== null;
      const said = `${fragment} ${element}`;
      if (said === reported) return;
      reported = said;
      post({ __frame_anchor: true, fragment, ...(element ? { element: true } : {}) });
    };
    addEventListener('hashchange', reportAnchor);
    addEventListener('popstate', reportAnchor);
    void parsed.then(reportAnchor);
    // A page that routes with replaceState or pushState changes its fragment without a hashchange.
    for (const method of ['pushState', 'replaceState'] as const) {
      try {
        const original = History.prototype[method];
        history[method] = function (this: History, ...args: Parameters<History['pushState']>): void {
          try {
            original.apply(this, args);
          } finally {
            reportAnchor();
          }
        };
      } catch {
        // a page that froze history
      }
    }
    fromShell.set('__frame_anchor_goto', (m) => {
      const goto = isRecord(m.__frame_anchor_goto) ? m.__frame_anchor_goto : null;
      const fragment = typeof goto?.fragment === 'string' && ANCHOR.test(goto.fragment) ? goto.fragment : null;
      reported = undefined;
      if (fragment !== null && fragment !== anchorNow()) {
        try {
          location.replace(new URL(`#${fragment}`, location.href).href);
        } catch {
          // an address this page cannot take
        }
      }
      reportAnchor();
    });
  }

  // ---- links, forms and files ----------------------------------------------------------------------------------------

  /** The artifact's pages are served under `/_f/<version>/`. */
  const VERSIONED = /^\/_f\/[^/]{1,128}\//;
  /** Read each time: a page that takes a change of its files in place (`hot.accept`) moves to the new version. */
  const pageRoot = (): URL | null => {
    const m = VERSIONED.exec(location.pathname);
    return m ? new URL(m[0], location.origin) : null;
  };
  const isChromium = ((): boolean => {
    try {
      const brands = (navigator as Navigator & { userAgentData?: { brands?: { brand: string }[] } }).userAgentData?.brands;
      return Array.isArray(brands) && brands.some((b) => b?.brand === 'Chromium');
    } catch {
      return false;
    }
  })();

  /** The link an event went through, if any (an SVG `<a>` may hold its link as `xlink:href`). */
  function linkOf(ev: Event): Element | null {
    for (const at of ev.composedPath ? ev.composedPath() : [ev.target]) {
      if (at instanceof Element && hrefOf(at) !== null) return at;
    }
    return null;
  }
  function hrefOf(el: Element): string | null {
    if (el.localName !== 'a' && el.localName !== 'area') return null;
    const href = el.getAttribute('href');
    if (href === null && el.namespaceURI === 'http://www.w3.org/2000/svg') return el.getAttributeNS('http://www.w3.org/1999/xlink', 'href');
    return href;
  }
  const targetOf = (el: Element): string => (el.getAttribute('target') ?? document.querySelector('base[target]')?.getAttribute('target') ?? '').toLowerCase();
  /** Cmd, Ctrl or Shift, or the middle button: the person asked for a new tab. */
  const asksNewTab = (ev: MouseEvent): boolean => ev.type === 'auxclick' || ev.metaKey || ev.ctrlKey || ev.shiftKey;
  const opensElsewhere = (ev: MouseEvent, el: Element): boolean => asksNewTab(ev) || ev.altKey || !['', '_self', '_top', '_parent'].includes(targetOf(el));
  const plainClick = (ev: MouseEvent, el: Element): boolean =>
    ev.button === 0 && !(ev.metaKey || ev.ctrlKey || ev.shiftKey || ev.altKey) && !(el instanceof HTMLElement && el.isContentEditable);
  function hasFrameNamed(name: string, win: Window = window): boolean {
    try {
      for (let i = 0; i < win.length; i++) {
        const child = win[i];
        if (child && (child.name.toLowerCase() === name || hasFrameNamed(name, child))) return true;
      }
      return false;
    } catch {
      return true;
    }
  }
  /** A plain click on a link that would open a new tab: `_blank`, or a target that names no frame of this page. */
  function opensNewTab(ev: MouseEvent, el: Element): boolean {
    const target = targetOf(el);
    if (!plainClick(ev, el) || el.hasAttribute('download')) return false;
    return target === '_blank' || (!['', '_self'].includes(target) && (['_top', '_parent'].includes(target) || !hasFrameNamed(target)));
  }
  /** Read past any getter the page may have put on its own events. */
  const prevented = (ev: Event): boolean => Reflect.get(Event.prototype, 'defaultPrevented', ev) === true;
  function urlOf(href: string, base: string = document.baseURI): URL | null {
    try {
      return new URL(href, base);
    } catch {
      return null;
    }
  }

  let lastBlocked = 0;
  /** Tells the shell a link, form or file could not open here, so it can say so to the person (once a second at most). */
  function blocked(kind: 'link' | 'form' | 'file'): void {
    const now = Date.now();
    if (now - lastBlocked < 1000) return;
    lastBlocked = now;
    post({ __frame_blocked: true, kind });
  }

  /** Whether the last input was a key: a link followed with Enter keeps focus on the keyboard path in the shell. */
  let byKey = false;
  const noteInput = (ev: Event): void => {
    if (!(ev as KeyboardEvent).repeat) byKey = ev.type === 'keydown';
  };

  const OUTSIDE = /^https?:$/;
  /** Links handed to another app; a sandboxed frame cannot follow them itself. */
  const APP = /^(mailto|tel|sms):$/;

  /**
   * A link off the page's origin opens through the shell (a web page in a new tab, an email or phone link in its
   * app): the frame never leaves the artifact.
   */
  function onOutsideLink(ev: MouseEvent): void {
    if (ev.type === 'auxclick' && ev.button !== 1) return;
    const el = linkOf(ev);
    const href = el && hrefOf(el);
    if (!el || !href || href.trim()[0] === '#') return;
    const url = urlOf(href);
    if (!url || !(OUTSIDE.test(url.protocol) || APP.test(url.protocol)) || url.origin === location.origin) return;
    Event.prototype.preventDefault.call(ev);
    post({ __frame_nav: true, url: url.href, rawHref: href, newTab: opensElsewhere(ev, el), ...(asksNewTab(ev) ? { newTabGesture: true } : {}), ...(ev.isTrusted ? { byKey } : {}) });
  }

  /** A fragment link is told to the shell, which opens it in a new tab when the person asked for one. */
  function onFragmentLink(ev: MouseEvent): void {
    if (prevented(ev) || (ev.type === 'auxclick' && ev.button !== 1)) return;
    const el = linkOf(ev);
    const href = el && hrefOf(el);
    if (!el || !href || href[0] !== '#' || href.length < 2) return;
    const url = urlOf(href);
    if (url && url.origin === location.origin) post({ __frame_nav: true, url: url.href, rawHref: href, newTab: asksNewTab(ev) || ev.altKey });
  }

  /** Under a `<base href>`, a fragment link would leave the page: it goes to the fragment of this page instead. */
  function onBasedFragment(ev: MouseEvent): void {
    if (prevented(ev)) return;
    const el = linkOf(ev);
    if (!el || !plainClick(ev, el) || el.hasAttribute('download')) return;
    const href = hrefOf(el)?.trim();
    if (!href || href[0] !== '#' || !['', '_self'].includes((el.getAttribute('target') ?? '').toLowerCase())) return;
    const here = urlOf(href, location.href);
    const based = urlOf(href);
    if (!here || !based || here.href === based.href) return;
    ev.preventDefault();
    location.assign(here.href);
  }

  /** Opens another page of the artifact in this frame; what cannot open here is told to the shell. */
  function openInArtifact(url: URL): void {
    const root = pageRoot();
    if (!root) return;
    const fromRoot = !url.pathname.startsWith('/_');
    const to = fromRoot ? new URL(`.${url.pathname}${url.search}${url.hash}`, root) : url;
    const toPath = to.pathname.replace(VERSIONED, '').replace(/(^|\/)index\.html$/, '$1');
    const samePage = to.search === '' && VERSIONED.test(to.pathname) && toPath === pagePath;
    if (samePage && (fromRoot || to.hash !== '')) location.assign(new URL(to.hash || '#', location.href).href);
    else if (samePage || !VERSIONED.test(to.pathname)) blocked('link');
    else if (/\.html?$|\/$/i.test(to.pathname)) void openIfThere(to.href);
    else blocked(fromRoot ? 'link' : 'file');
  }
  async function openIfThere(href: string): Promise<void> {
    try {
      if ((await fetch(href, { method: 'HEAD' })).ok) {
        location.assign(href);
        return;
      }
    } catch {
      // not served
    }
    blocked('link');
  }

  /**
   * Links between the artifact's pages stay in it: a root-relative link (`/about.html`) opens that page of the
   * artifact, and a link that would open a new tab opens its page here.
   */
  function onArtifactLink(ev: MouseEvent): void {
    if (prevented(ev) || !pageRoot() || nested) return;
    const el = linkOf(ev);
    const href = el && hrefOf(el)?.trim();
    if (!el || !href) return;
    const newTab = opensNewTab(ev, el);
    if (href[0] === '#') {
      if (newTab) {
        ev.preventDefault();
        location.assign(new URL(href, location.href).href);
      }
      return;
    }
    const url = urlOf(href);
    if (!url || url.host !== location.host) return;
    if (newTab) {
      ev.preventDefault();
      openInArtifact(url);
      return;
    }
    const sameDocument = url.hash !== '' && url.pathname === location.pathname && url.search === location.search;
    const leaves = !VERSIONED.test(url.pathname) && !/^\/_(?!f(\/|$))/.test(url.pathname) && !sameDocument;
    if (leaves && plainClick(ev, el) && !el.hasAttribute('download') && ['', '_self'].includes(targetOf(el))) unlessRouted(ev, url, () => openInArtifact(url));
  }

  type Navigating = Event & {
    destination: { url: string };
    navigationType: string;
    downloadRequest: string | null;
    formData: FormData | null;
    sourceElement?: Element | null;
    intercept(...args: unknown[]): void;
  };
  const navigation = (window as Window & { navigation?: EventTarget }).navigation;
  const routed = new WeakSet<Event>();
  let watchedProto: { intercept(...args: unknown[]): void } | null = null;
  /** The page's own router (one that calls `navigation.intercept`) gets the link first; else `fallback` opens it. */
  function unlessRouted(ev: MouseEvent, url: URL, fallback: () => void): void {
    const proto = (window as Window & { NavigateEvent?: { prototype: Navigating } }).NavigateEvent?.prototype;
    if (!(navigation instanceof EventTarget) || !proto || typeof proto.intercept !== 'function') {
      ev.preventDefault();
      fallback();
      return;
    }
    if (watchedProto !== proto) {
      watchedProto = proto;
      const intercept = proto.intercept;
      proto.intercept = function (this: Navigating, ...args: unknown[]) {
        intercept.apply(this, args);
        routed.add(this);
      };
    }
    const onNavigate = (event: Event): void => {
      const nav = event as Navigating;
      if (nav.destination.url !== url.href) return;
      navigation.removeEventListener('navigate', onNavigate);
      queueMicrotask(() => {
        if (routed.has(nav) || prevented(nav) || prevented(ev)) return;
        nav.preventDefault();
        fallback();
      });
    };
    navigation.addEventListener('navigate', onNavigate);
    setTimeout(() => navigation.removeEventListener('navigate', onNavigate), 1000);
  }

  /** A PDF of the artifact opened in the frame would replace the page with a viewer that does not work here. */
  function onPdfLink(ev: MouseEvent): void {
    if (prevented(ev)) return;
    const el = linkOf(ev);
    const href = el && hrefOf(el)?.trim();
    if (!el || !href || el.hasAttribute('download') || !plainClick(ev, el)) return;
    const target = targetOf(el);
    if (!['', '_self', '_blank'].includes(target) || (target !== '_blank' && !isChromium)) return;
    const url = urlOf(href);
    if (!url || url.origin !== location.origin || !/\.pdf$/i.test(url.pathname)) return;
    ev.preventDefault();
    blocked('file');
  }

  /**
   * Whatever else would take the frame off the artifact (a script setting `location`, a form sent elsewhere) is
   * stopped where the browser has the Navigation API: a link goes to the shell to open, a form is told to the person.
   */
  function watchNavigations(): void {
    if (!(navigation instanceof EventTarget) || !('currentEntry' in navigation)) return;
    const web = /^https?:$/;
    const caught = /^(https?|about|data|blob):$/;
    navigation.addEventListener('navigate', (event) => {
      const nav = event as Navigating;
      if (nav.defaultPrevented || !nav.cancelable || nav.navigationType === 'traverse' || nav.downloadRequest !== null) return;
      const url = urlOf(nav.destination.url);
      if (!url || !(isChromium || caught.test(url.protocol)) || (url.protocol === location.protocol && url.host === location.host)) return;
      nav.preventDefault();
      const source = nav.sourceElement;
      const form = nav.formData !== null || (source === undefined ? web.test(url.protocol) && url.search !== '' : source !== null && source.localName === 'form');
      if (!form && (web.test(url.protocol) || APP.test(url.protocol))) post({ __frame_nav: true, url: url.href, rawHref: url.href, newTab: false });
      else if ((navigator as Navigator & { userActivation?: { isActive: boolean } }).userActivation?.isActive !== false) blocked(form ? 'form' : 'link');
    });
  }

  if (framed && !nested) {
    addEventListener('keydown', noteInput, true);
    addEventListener('pointerdown', noteInput, true);
    addEventListener('click', onOutsideLink, true);
    addEventListener('auxclick', onOutsideLink, true);
    addEventListener('click', onFragmentLink);
    addEventListener('auxclick', onFragmentLink);
    addEventListener('click', onBasedFragment);
    addEventListener('click', onArtifactLink);
    addEventListener('click', onPdfLink);
    watchNavigations();
  }

  // ---- the shell's shortcuts, the body's tab stop and its focus ring -------------------------------------------------

  /** A shortcut of the shell; `key` is a key name (`k`, `F6`) or, with Alt, a key code (`KeyC`). */
  interface HostKey {
    id: string;
    key: string;
    meta?: true;
    ctrl?: true;
    shift?: true;
    alt?: true;
    /** Not while the person types in a field (an empty waiting field aside, for Alt and a letter). */
    skipInEditable?: true;
  }
  const HOST_KEY_FLAGS = ['meta', 'ctrl', 'shift', 'alt', 'skipInEditable'] as const;
  /**
   * The shell may take Cmd or Ctrl shortcuts, a bare function key, or Alt and a letter kept out of fields: never
   * a key the page needs for typing.
   */
  function readHostKey(value: unknown): HostKey | null {
    if (!isRecord(value) || typeof value.id !== 'string' || !/^[a-z0-9_]{1,48}$/.test(value.id)) return null;
    if (typeof value.key !== 'string' || value.key.length < 1 || value.key.length > 32) return null;
    if (Object.keys(value).some((k) => k !== 'id' && k !== 'key' && !(HOST_KEY_FLAGS as readonly string[]).includes(k))) return null;
    const out: HostKey = { id: value.id, key: value.key };
    for (const flag of HOST_KEY_FLAGS) {
      if (value[flag] === true) out[flag] = true;
      else if (value[flag] !== undefined) return null;
    }
    const withCommand = out.meta === true || out.ctrl === true;
    const altLetter = out.alt === true && !out.shift && out.skipInEditable === true && /^Key[A-Z]$/.test(out.key);
    const functionKey = !out.shift && !out.alt && /^F([1-9]|1\d|2[0-4])$/.test(out.key);
    return withCommand || altLetter || functionKey ? out : null;
  }
  const onlyAlt = (k: HostKey): boolean => k.alt === true && !k.meta && !k.ctrl;

  /** The letter under the key, A to Z, also when Alt made another character of it (as on a Mac). */
  function letterOf(ev: KeyboardEvent): string | null {
    if (/^[ -~]$/.test(ev.key)) return /^[a-z]$/i.test(ev.key) ? ev.key.toUpperCase() : null;
    if (ev.keyCode >= 65 && ev.keyCode <= 90) return String.fromCharCode(ev.keyCode);
    return /^Key[A-Z]$/.test(ev.code) ? ev.code.slice(3) : null;
  }
  const TYPING_FIELD = 'input:not([type=checkbox],[type=radio],[type=range],[type=button],[type=submit],[type=reset],[type=image]),textarea,select';
  /** The person is typing: in a text field, an editable region, or a page in design mode. */
  function typingIn(ev: Event): boolean {
    if (document.designMode === 'on') return true;
    const at = ev.composedPath()[0] ?? ev.target;
    return at instanceof Element && (at.closest(TYPING_FIELD) !== null || (at instanceof HTMLElement && at.isContentEditable));
  }
  /** An empty field marked `data-frame-waiting-field` leaves Alt and a letter to the shell. */
  function inWaitingField(ev: Event): boolean {
    const at = ev.composedPath()[0] ?? ev.target;
    return at instanceof HTMLInputElement && at.hasAttribute('data-frame-waiting-field') && at.value === '';
  }
  function hostKeyPressed(ev: KeyboardEvent, keys: HostKey[]): HostKey | null {
    if (ev.isComposing || ev.keyCode === 229 || typeof ev.key !== 'string') return null;
    return (
      keys.find((k) => {
        if (ev.metaKey !== (k.meta === true) || ev.ctrlKey !== (k.ctrl === true) || ev.shiftKey !== (k.shift === true) || ev.altKey !== (k.alt === true)) return false;
        if (k.alt && k.ctrl && ev.getModifierState?.('AltGraph')) return false;
        const letter = /^Key([A-Z])$/.exec(k.key)?.[1];
        const same = !k.alt ? ev.key.toLowerCase() === k.key.toLowerCase() : letter && !k.meta ? letterOf(ev) === letter : ev.code.toLowerCase() === k.key.toLowerCase();
        return same && (!k.skipInEditable || !typingIn(ev) || (onlyAlt(k) && inWaitingField(ev)));
      }) ?? null
    );
  }

  let hostKeys: HostKey[] = [];
  function takeHostKeys(value: unknown): void {
    hostKeys = Array.isArray(value) ? value.slice(0, 16).map(readHostKey).filter((k): k is HostKey => k !== null) : [];
  }
  const sendHostKey = (ev: KeyboardEvent, k: HostKey): void => {
    ev.preventDefault();
    if (!ev.repeat) setTimeout(() => post({ __frame_host_key: true, id: k.id }), 0);
  };
  /** Alt and a letter goes to the shell before the page sees it; a shortcut with Cmd or Ctrl only if the page lets it be. */
  function onHostKeyFirst(ev: KeyboardEvent): void {
    const k = hostKeyPressed(ev, hostKeys.filter(onlyAlt));
    if (!k || ev.defaultPrevented || document.fullscreenElement) return;
    ev.stopImmediatePropagation();
    sendHostKey(ev, k);
  }
  function onHostKeyLast(ev: KeyboardEvent): void {
    const k = hostKeyPressed(ev, hostKeys.filter((key) => !onlyAlt(key)));
    if (k && !ev.defaultPrevented && !document.fullscreenElement) sendHostKey(ev, k);
  }
  /** The shell took the keyboard (comment mode turned on by its shortcut): the field the person was typing in lets go. */
  fromShell.set('__frame_leave_field', () => {
    heldFocus = null;
    let el = document.activeElement;
    while (el?.shadowRoot?.activeElement) el = el.shadowRoot.activeElement;
    if (el instanceof HTMLElement && (el.closest(TYPING_FIELD) !== null || el.isContentEditable)) el.blur();
  });

  const FOCUSABLE =
    'a[href],area[href],button,input:not([type=hidden]),select,textarea,iframe,object,embed,summary,audio[controls],video[controls],[contenteditable]:not([contenteditable=false]),[tabindex]';
  const TAB_STOP_DELAY_MS = 200;
  const scroller = (): Element => document.scrollingElement ?? document.documentElement;
  const scrollsOwnBox = (el: Element): boolean => {
    const style = getComputedStyle(el);
    return (/auto|scroll/.test(style.overflowY) && el.scrollHeight > el.clientHeight) || (/auto|scroll/.test(style.overflowX) && el.scrollWidth > el.clientWidth);
  };
  /** The window scrolls: there is something to reach with the arrow keys. */
  function windowScrolls(): boolean {
    const root = scroller();
    const style = getComputedStyle(root);
    const hidden = (axis: string): boolean => /hidden|clip/.test(axis);
    const down = root.scrollHeight > root.clientHeight && !hidden(style.overflowY);
    const across = root.scrollWidth > root.clientWidth && !hidden(style.overflowX);
    return down || across || (document.body !== null && scrollsOwnBox(document.body));
  }
  /** Tab already reaches something: a control, a scrolling box (the browser lets Tab stop there), a custom element. */
  function tabReachesSomething(): boolean {
    if (document.querySelector(FOCUSABLE)) return true;
    for (const el of document.body?.querySelectorAll('*') ?? []) {
      if (el.shadowRoot || el.localName.includes('-') || scrollsOwnBox(el)) return true;
    }
    return false;
  }

  /**
   * A page that scrolls but has nothing Tab can reach makes its body a tab stop (Chromium with a fine pointer), so the
   * keyboard can get into the page and scroll it; the shell draws the focus ring around the frame while the body has
   * it from the keyboard.
   */
  function keepTabStop(): void {
    if (!isChromium || matchMedia('(pointer: coarse)').matches) return;
    let ours: HTMLElement | null = null;
    let ring = false;
    let timer: ReturnType<typeof setTimeout> | null = null;
    let done = false;
    let keptScroll: { top: number; left: number } | null = null;
    let pointing = false;
    const showRing = (on: boolean): void => {
      if (on === ring) return;
      ring = on;
      post({ __frame_page_ring: on });
    };
    const leave = (): void => {
      done = true;
      showRing(false);
      if (timer) clearTimeout(timer);
      watcher.disconnect();
      sizes.disconnect();
    };
    const check = (): void => {
      timer = null;
      const body = document.body;
      if (done || !body) return;
      if (body !== ours && body.hasAttribute('tabindex')) return leave();
      const want = windowScrolls() && !tabReachesSomething();
      if (want === (body === ours)) return;
      if (want) body.setAttribute('tabindex', '0');
      else {
        body.removeAttribute('tabindex');
        showRing(false);
      }
      ours = want ? body : null;
      watcher.takeRecords();
    };
    const later = (): void => {
      if (!done && !timer) timer = setTimeout(check, TAB_STOP_DELAY_MS);
    };
    const watcher = new MutationObserver((records) => {
      // The page set the body's tabindex itself: it is the page's to manage.
      if (records.some((r) => r.target === document.body && r.attributeName === 'tabindex')) leave();
      else later();
    });
    const sizes = new ResizeObserver(later);
    watcher.observe(document, { subtree: true, childList: true, attributes: true, attributeFilter: ['tabindex', 'href', 'controls', 'contenteditable'] });
    sizes.observe(document.documentElement);
    const keepScroll = (): void => {
      if (pointing) return;
      const root = scroller();
      keptScroll = { top: root.scrollTop, left: root.scrollLeft };
      setTimeout(() => (keptScroll = null), 0);
    };
    addEventListener('resize', later);
    addEventListener('focus', keepScroll);
    addEventListener(
      'keydown',
      (ev: KeyboardEvent) => {
        if (done) return;
        if (ev.key === 'Tab') keepScroll();
        else if (ours?.matches(':focus-visible')) showRing(true);
      },
      true,
    );
    addEventListener(
      'pointerdown',
      () => {
        pointing = true;
        setTimeout(() => (pointing = false), 0);
      },
      true,
    );
    document.addEventListener('load', later, true);
    document.addEventListener(
      'focus',
      (ev) => {
        if (done) return;
        // Tab into the body must not move the page.
        if (keptScroll && ev.target === ours) scroller().scrollTo({ ...keptScroll, behavior: 'instant' });
        keptScroll = null;
        showRing(ev.target === ours && ours?.matches(':focus-visible') === true);
      },
      true,
    );
    document.addEventListener('blur', () => showRing(false), true);
    void document.fonts?.ready.then(later, () => {});
    later();
  }


  // ---- laid out for print --------------------------------------------------------------------------------------------

  /** How often the page is looked at while it settles for print, and how long it may keep changing before it prints. */
  const PRINT_LOOK_MS = 250;
  const PRINT_SETTLE_LIMIT_MS = 50_000;

  type Undo = () => void;
  /** What puts the page back once it is printed: run last to first. */
  let printUndo: Undo[] = [];
  let printTimer: ReturnType<typeof setTimeout> | undefined;
  /** What `afterprint` says (its `detail`): whether the sheets went to the print dialog. */
  let sentToPrint = false;

  /** Every media list and declaration block of these sheets and rules, imported sheets and nested rules included. */
  function* styleParts(sources: Iterable<CSSStyleSheet | CSSRule>): Generator<MediaList | CSSStyleDeclaration> {
    for (const source of sources) {
      const own = source as { media?: unknown; style?: unknown };
      if (own.media instanceof MediaList) yield own.media;
      if (own.style instanceof CSSStyleDeclaration) yield own.style;
      const inner = source instanceof CSSImportRule ? source.styleSheet : source;
      let rules: CSSRuleList | undefined;
      try {
        rules = (inner as { cssRules?: CSSRuleList } | null)?.cssRules;
      } catch {
        // a sheet from another origin keeps its rules to itself
      }
      if (rules) yield* styleParts(Array.from(rules));
    }
  }

  /**
   * A query that asks about the medium, or about a height the frame loses once it is as tall as the page, is answered
   * once, as on paper: `print` holds, `screen` does not.
   */
  function answerAsOnPaper(media: MediaList, undo: Undo[]): void {
    const written = media.mediaText;
    if (!/print|screen|height|orientation|aspect/.test(written)) return;
    const holds = matchMedia(written.replace(/print/g, 'all').replace(/screen/g, 'tty')).matches;
    media.mediaText = holds ? 'all' : 'not all';
    undo.push(() => {
      media.mediaText = written;
    });
  }

  /** Lengths in viewport heights become the pixels they are now: the frame is about to grow to the page's height. */
  function pinViewportHeights(style: CSSStyleDeclaration, undo: Undo[]): void {
    for (const name of Array.from(style)) {
      const written = style.getPropertyValue(name);
      if (!/\d[dsl]?vh/.test(written)) continue;
      const priority = style.getPropertyPriority(name);
      style.setProperty(name, written.replace(/([\d.]+)[dsl]?vh/g, (_all, amount: string) => `${(Number(amount) * innerHeight) / 100}px`), priority);
      undo.push(() => style.setProperty(name, written, priority));
    }
  }

  /** Boxes that scroll their content show all of it, so it all reaches the paper. */
  function unrollScrollers(undo: Undo[]): void {
    for (const box of document.querySelectorAll('body, body *')) {
      if (!(box instanceof HTMLElement) || box.scrollHeight <= box.clientHeight || !/auto|scroll/.test(getComputedStyle(box).overflowY)) continue;
      const { height, maxHeight } = box.style;
      box.style.height = 'auto';
      box.style.maxHeight = 'none';
      undo.push(() => {
        box.style.height = height;
        box.style.maxHeight = maxHeight;
      });
    }
  }

  /** The page as it prints: its style answered as on paper, its scroll boxes open. Run again while the page settles. */
  function asOnPaper(undo: Undo[]): void {
    const parts = [...styleParts([...document.styleSheets, ...(document.adoptedStyleSheets ?? [])])];
    for (const el of document.querySelectorAll('[style*=vh]')) if (el instanceof HTMLElement || el instanceof SVGElement) parts.push(el.style);
    for (const part of parts) {
      if (part instanceof MediaList) answerAsOnPaper(part, undo);
      else pinViewportHeights(part, undo);
    }
    unrollScrollers(undo);
  }

  /**
   * Cuts the page into sheets of one height, the tallest stretch between its forced page breaks (`break-before: page`),
   * each break pushed down to where a sheet starts. Returns the page's new height and the sheet's.
   */
  function cutIntoSheets(undo: Undo[]): { h: number; page: number } {
    const topOf = (el: Element): number => el.getBoundingClientRect().top + scrollY;
    const breaks: HTMLElement[] = [];
    const starts = [0];
    for (const el of document.body?.querySelectorAll('*') ?? []) {
      if (!(el instanceof HTMLElement) || getComputedStyle(el).breakBefore !== 'page') continue;
      const top = topOf(el);
      if (top > starts[starts.length - 1]!) {
        breaks.push(el);
        starts.push(top);
      }
    }
    const end = document.documentElement.scrollHeight;
    const page = Math.ceil(Math.max(...starts.map((top, i) => (starts[i + 1] ?? end) - top)));
    breaks.forEach((el, i) => {
      const written = el.style.marginTop;
      undo.push(() => {
        el.style.marginTop = written;
      });
      // With a margin taller than any it collapses with, the break starts that far below where its margin does.
      el.style.marginTop = `${page}px`;
      const marginStart = topOf(el) - page;
      el.style.marginTop = `${(i + 1) * page - marginStart}px`;
    });
    return { h: (breaks.length + 1) * page, page };
  }

  /** Puts the page back as it was before it was laid out for print, then says `afterprint`. */
  function unprint(): void {
    clearTimeout(printTimer);
    removeEventListener('pointerdown', unprint, true);
    const steps = printUndo;
    printUndo = [];
    while (steps.length) steps.pop()!();
  }

  /**
   * The shell prints the frame as one tall sheet of paper per page: the page shows everything (no scroll boxes, no
   * viewport heights, its print rules on), says `beforeprint`, waits until it stops changing and nothing is
   * `aria-busy`, lines its page breaks up with the sheets, and tells the shell the height to print. It stays laid out
   * until the shell says printing ended, or the person presses on it.
   */
  function layOutForPrint(request: string): void {
    unprint();
    sentToPrint = false;
    const undo = printUndo;
    undo.push(() => dispatchEvent(new CustomEvent('afterprint', { detail: sentToPrint })));
    for (const el of document.querySelectorAll('*')) {
      const { scrollTop } = el;
      if (scrollTop)
        undo.push(() => {
          el.scrollTop = scrollTop;
        });
    }
    const root = document.documentElement.style;
    for (const [name, value] of [
      ['scrollbar-width', 'none'],
      ['print-color-adjust', 'exact'],
    ] as const) {
      const written = root.getPropertyValue(name);
      const priority = root.getPropertyPriority(name);
      root.setProperty(name, value);
      undo.push(() => root.setProperty(name, written, priority));
    }
    // Nothing on the page can be pressed or typed into while it settles.
    const body = document.body;
    const wasInert = body?.inert ?? false;
    const letGo = (): void => {
      if (body) body.inert = wasInert;
    };
    if (body) {
      body.inert = true;
      undo.push(letGo);
    }
    asOnPaper(undo);
    dispatchEvent(new Event('beforeprint'));
    const giveUpAt = Date.now() + PRINT_SETTLE_LIMIT_MS;
    let lastHeight = -1;
    const look = (): void => {
      asOnPaper(undo);
      const height = document.querySelector('[aria-busy=true]') ? -1 : document.documentElement.scrollHeight;
      const still = height !== -1 && height === lastHeight;
      lastHeight = height;
      if (!still && Date.now() < giveUpAt) {
        printTimer = setTimeout(look, PRINT_LOOK_MS);
        return;
      }
      const sheets = cutIntoSheets(undo);
      printTimer = setTimeout(() => {
        letGo();
        sentToPrint = true;
        post({ __frame_print_ready: true, request, ...sheets });
        addEventListener('pointerdown', unprint, true);
      }, PRINT_LOOK_MS);
    };
    printTimer = setTimeout(look, PRINT_LOOK_MS);
  }

  // Print, the shell's own or one the page declared among its formats: either way the page is laid out as on paper.
  fromShell.set('__frame_chrome_cmd', (m) => {
    if (m.cmd === 'export' && m.format === 'print' && typeof m.request === 'string') layOutForPrint(m.request);
  });
  fromShell.set('__frame_print_done', (m) => {
    sentToPrint = m.printed === true;
    unprint();
  });

  // ---- focus while the shell is hidden -------------------------------------------------------------------------------

  /** The shell is not on screen (its tab is in the background). */
  let shellHidden = false;
  /** The field a script tried to focus while the shell was hidden: it gets the focus when the window does. */
  let heldFocus: Element | null = null;

  type FrameWindow = Window & typeof globalThis & { MathMLElement?: { prototype: object } };
  const guardedWindows = new WeakSet<object>();
  const isElement = (value: unknown): value is Element => isRecord(value) && (value as Partial<Node>).nodeType === 1;
  const takesTyping = (el: Element): boolean => el.matches(TYPING_FIELD) || (el as Partial<HTMLElement>).isContentEditable === true;

  /** A script's focus() or select() while the shell is hidden: remembered, and select() still selects the text. */
  function holdFocus(target: unknown, method: 'focus' | 'select'): void {
    heldFocus = isElement(target) && target.isConnected && target !== target.ownerDocument.body && takesTyping(target) ? target : null;
    const field = target as Partial<HTMLInputElement>;
    if (method === 'select' && typeof field.setSelectionRange === 'function') {
      try {
        field.setSelectionRange(0, (field.value ?? '').length);
      } catch {
        // a kind of input without a selection
      }
    }
  }

  /**
   * While the shell is hidden, a script cannot take the focus (it would take it from wherever the person is when they
   * come back): focus() and select() wait, unless the window has the focus or the person is acting on the page. In this
   * window and the artifact's frames inside it.
   */
  function guardFocus(win: FrameWindow): void {
    if (guardedWindows.has(win)) return;
    guardedWindows.add(win);
    const wrap = (owner: object | undefined, method: 'focus' | 'select'): void => {
      const original: unknown = owner ? Reflect.get(owner, method) : undefined;
      if (!owner || typeof original !== 'function') return;
      Reflect.set(owner, method, function (this: unknown, ...args: unknown[]): unknown {
        if (!shellHidden || document.hasFocus() || navigator.userActivation?.isActive === true) return Reflect.apply(original, this, args);
        holdFocus(this, method);
        return undefined;
      });
    };
    // window.focus() only while it is the browser's own.
    if (/\{\s*\[native code\]\s*\}$/.test(String(win.focus))) wrap(win, 'focus');
    for (const kind of [win.HTMLElement, win.SVGElement, win.MathMLElement]) wrap(kind?.prototype, 'focus');
    wrap(win.HTMLInputElement?.prototype, 'select');
    wrap(win.HTMLTextAreaElement?.prototype, 'select');
    const guardFrame = (el: Element): void => {
      try {
        const inner = el.localName === 'iframe' ? (el as HTMLIFrameElement).contentWindow : null;
        if (inner?.document) guardFocus(inner as FrameWindow);
      } catch {
        // another origin's frame guards itself
      }
    };
    win.document.addEventListener('load', (ev) => isElement(ev.target) && guardFrame(ev.target), true);
    for (const el of win.document.querySelectorAll('iframe')) guardFrame(el);
  }

  function keepHeldFocus(): void {
    // Anything taking the focus, or the person pressing on the page, settles where it goes.
    document.addEventListener('focusin', () => (heldFocus = null), true);
    document.addEventListener('pointerdown', () => (heldFocus = null), true);
    addEventListener('focus', () => {
      const el = heldFocus;
      heldFocus = null;
      const active = document.activeElement;
      if (!el || (active && active !== document.body)) return;
      setTimeout(() => {
        const now = document.activeElement;
        if (!el.isConnected || (now && now !== document.body)) return;
        try {
          (el as HTMLElement).focus({ preventScroll: true });
        } catch {
          // gone meanwhile
        }
      }, 0);
    });
  }

  /** What init says: kept by the runtime when init came before this script started, then from each init. */
  function takeInit(init: unknown): void {
    if (!isRecord(init)) return;
    takeHostKeys(init.hostKeys);
    if (typeof init.hostVisible === 'boolean') shellHidden = !init.hostVisible;
  }
  takeInit(w.__openArtifactsShellInit);
  fromShell.set('__frame_init', (m) => takeInit(m.__frame_init));
  fromShell.set('__frame_host_visible', (m) => {
    const shown = isRecord(m.__frame_host_visible) ? m.__frame_host_visible.visible : undefined;
    if (typeof shown === 'boolean') shellHidden = !shown;
  });

  // ---- taps on touch screens -----------------------------------------------------------------------------------------

  const TAP_RULES =
    'a[href],button,input,label,select,summary,textarea,[role=button],[role=checkbox],[role=link],[role=listbox],[role=menu],[role=radio],[role=switch],[role=tab]{touch-action:manipulation}';

  interface PageLayer {
    /** The full name, `a.b`. */
    name: string;
    /** Declared under a condition (`@media`, `@supports`, an import with either), or anonymous. */
    unsure: boolean;
  }

  /** The page's cascade layers in the order they are declared, nested ones after their parent. */
  function pageLayers(): PageLayer[] {
    const out: PageLayer[] = [];
    const walk = (rules: Iterable<CSSRule>, parent: string, unsure: boolean): void => {
      for (const rule of rules) {
        if (rule instanceof CSSStyleRule) continue;
        // An anonymous layer that says nothing about touch-action changes nothing for us.
        if (rule instanceof CSSLayerBlockRule && !rule.name && !rule.cssText.includes('touch-action')) continue;
        const conditional = unsure || rule instanceof CSSConditionRule || (rule instanceof CSSImportRule && (rule.media.length > 0 || !!rule.supportsText));
        let names: (string | null | undefined)[] = [];
        if (rule instanceof CSSLayerStatementRule) names = [...rule.nameList];
        else if (rule instanceof CSSLayerBlockRule) names = [rule.name];
        else if (rule instanceof CSSImportRule) names = [rule.layerName];
        let inside = parent;
        for (const name of names) {
          if (typeof name !== 'string') continue;
          out.push({ name: parent + name, unsure: conditional || !name });
          inside = `${parent}${name}.`;
        }
        let nested: CSSRuleList | undefined;
        try {
          nested = rule instanceof CSSImportRule ? rule.styleSheet?.cssRules : (rule as Partial<CSSGroupingRule>).cssRules;
        } catch {
          // another origin's sheet
        }
        if (nested) walk(Array.from(nested), inside, conditional);
      }
    };
    for (const sheet of [...document.styleSheets, ...document.adoptedStyleSheets.filter((s) => s !== tapSheet)]) {
      const conditional = sheet.media.length > 0 || sheet.disabled;
      let rules: CSSRuleList | undefined;
      try {
        rules = sheet.cssRules;
      } catch {
        // another origin's sheet
      }
      if (rules) walk(Array.from(rules), '', conditional);
    }
    return out;
  }

  /**
   * Where our rules go: inside the page's first layer, inside its first layer, and so on, where they lose to nearly all
   * of the page's own rules; null when one of those sits under a condition (the order could change). '' when the page
   * has no layers: an anonymous layer, which all of its rules win over.
   */
  function tapLayerSpot(layers: PageLayer[]): string | null {
    let spot = '';
    for (;;) {
      const first = layers.find((l) => !spot || l.name.startsWith(`${spot}.`));
      if (!first) return spot;
      if (first.unsure) return null;
      spot = first.name;
    }
  }

  let tapSheet: CSSStyleSheet | null = null;

  /**
   * On a touch screen that is not iOS, controls answer a tap at once instead of waiting to see whether it is a
   * double-tap to zoom (`touch-action: manipulation`). The rules sit in a cascade layer the page's own rules win over,
   * and stay out when the page's layers could change order.
   */
  function tapsAtOnce(): void {
    const sheet = new CSSStyleSheet();
    tapSheet = sheet;
    let written: string | null = null;
    let queued = false;
    const update = (): void => {
      queued = false;
      const others = document.adoptedStyleSheets.filter((s) => s !== sheet);
      if (document.adoptedStyleSheets[others.length] !== sheet) document.adoptedStyleSheets = [...others, sheet];
      const spot = tapLayerSpot(pageLayers());
      const text = spot === null ? '' : `@layer ${spot ? `${spot}.frame-tap` : ''}{${TAP_RULES}}`;
      if (text !== written) {
        written = text;
        sheet.replaceSync(text);
      }
    };
    const later = (): void => {
      if (queued) return;
      queued = true;
      requestIdleCallback(update, { timeout: 500 });
    };
    for (const type of ['load', 'error', 'DOMContentLoaded', 'pointerdown']) document.addEventListener(type, later, true);
    later();
  }

  function tapsAtOnceOnTouch(): void {
    if (!matchMedia('(pointer: coarse), (hover: none)').matches || CSS.supports('-webkit-touch-callout', 'default')) return;
    if (!('CSSLayerBlockRule' in window) || !('requestIdleCallback' in window)) return;
    // Only once the page can be zoomed (laid out wider than the screen), or on a Linux desktop.
    const check = (): void => {
      if (innerWidth <= screen.width && !navigator.userAgent.includes('X11; Linux')) return;
      removeEventListener('resize', check);
      tapsAtOnce();
    };
    addEventListener('resize', check);
    check();
  }

  // ---- the review and translation modules ----------------------------------------------------------------------------

  /** How long a module's script has to hand over its handler. */
  const MODULE_LOAD_MS = 15_000;
  /** What a module gets when it starts. */
  interface ModuleEnv {
    send: (message: Fields) => void;
    /** Script errors the page had before the module came (the first ten), for the module that takes them. */
    errors: string[];
  }
  type Command = (message: Fields) => void;

  const earlyErrors: string[] = [];
  const noteEarlyError = (error: unknown): void => {
    if (earlyErrors.length < 10) earlyErrors.push(error instanceof Error ? error.message : String(error));
  };
  const onEarlyError = (ev: ErrorEvent): void => noteEarlyError(ev.message);
  const onEarlyRejection = (ev: PromiseRejectionEvent): void => noteEarlyError(ev.reason);

  /**
   * A module of the page's origin, loaded the first time the shell sends it a command. Its script hands its handler to
   * a one-time global; commands that come meanwhile wait for it (at most 32). One that never loads drops them, and the
   * next command tries again.
   */
  function onDemand(slot: string, src: string, takesErrors = false): Command {
    let handle: Command | null = null;
    let waiting: Fields[] | null = null;
    return (command) => {
      if (handle) return handle(command);
      if (waiting) {
        if (waiting.length < 32) waiting.push(command);
        return;
      }
      waiting = [command];
      let over = false;
      const done = (): void => {
        if (over) return;
        over = true;
        clearTimeout(timer);
        Reflect.deleteProperty(window, slot);
        if (!handle) waiting = null;
      };
      const timer = setTimeout(done, MODULE_LOAD_MS);
      Object.defineProperty(window, slot, {
        configurable: true,
        value: (start: (env: ModuleEnv) => Command) => {
          if (handle || over) return;
          if (takesErrors) {
            removeEventListener('error', onEarlyError);
            removeEventListener('unhandledrejection', onEarlyRejection);
          }
          const started = start({ send: post, errors: takesErrors ? earlyErrors.splice(0) : [] });
          handle = started;
          const queued = waiting ?? [];
          waiting = null;
          done();
          for (const m of queued) started(m);
        },
      });
      const script = document.createElement('script');
      script.src = src;
      script.async = true;
      const gone = (): void => {
        script.remove();
        done();
      };
      script.addEventListener('load', gone);
      script.addEventListener('error', gone);
      (document.head || document.documentElement).append(script);
    };
  }

  const review = onDemand('__openArtifactsReview', '/_runtime/open-artifacts-review.js', true);
  fromShell.set('__fr_cmd', (m) => {
    if (isRecord(m.__fr_cmd)) review(m.__fr_cmd);
  });
  const translation = onDemand('__openArtifactsTranslate', '/_runtime/open-artifacts-translate.js');
  fromShell.set('__ft_cmd', (m) => {
    if (isRecord(m.__ft_cmd)) translation(m.__ft_cmd);
  });
  // The Shell's translator answering a text the page sent it: only ever after the module loaded.
  fromShell.set('__ft_xlr', (m) => {
    if (isRecord(m.__ft_xlr)) translation({ action: 'reply', reply: m.__ft_xlr });
  });

  if (framed && !nested) {
    addEventListener('keydown', onHostKeyFirst, true);
    addEventListener('keydown', onHostKeyLast);
    keepTabStop();
    guardFocus(window as FrameWindow);
    keepHeldFocus();
    tapsAtOnceOnTouch();
    addEventListener('error', onEarlyError);
    addEventListener('unhandledrejection', onEarlyRejection);
  }
})();
