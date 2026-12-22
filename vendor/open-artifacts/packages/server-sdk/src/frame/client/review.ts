/**
 * What the page says about itself when the agent looks at it: an outline of what is on screen, what the person did
 * lately, script errors, and text the page cuts off or lets run sideways.
 *
 * Loaded by client/page.ts the first time the shell sends a review command (`__fr_cmd`); every answer goes back as
 * `__fr`. Commands: `on` and `stale` (answered `ready`), `off`, `view`, `look {path}`, `check {known}`, `problems`.
 *
 * A plain script: types are imported, nothing else, so Node can serve it from source with its types stripped, and
 * esbuild builds it as one IIFE.
 */

(() => {
  'use strict';
  type Fields = Record<string, unknown>;
  type Send = (message: Fields) => void;
  interface ModuleStart {
    send: Send;
    /** Script errors the page had before this module came. */
    errors: string[];
  }
  const w = window as Window & {
    /** Set by client/page.ts while it waits for this script. */
    __openArtifactsReview?: (start: (env: ModuleStart) => (command: Fields) => void) => void;
  };

  const MAX_EVENTS = 50;
  const MAX_ERRORS = 10;
  const MAX_OUTLINE_CHARS = 9000;
  /** Outline lines of the landmarks in view, and of a part and what it holds. */
  const VIEW_LINES = 16;
  const PART_LINES = 45;
  const MAX_CLIPPED_ELEMENTS = 6;
  /** How long one measure of the page's text may take, ms; a measure that runs out says nothing. */
  const MEASURE_MS = 150;
  const MAX_CUTS = 40;

  const CUT_OFF = 'text is cut off in ';
  const INTO_MARGIN = 'text runs into the bottom margin of ';
  const LANDMARKS = 'header,nav,main,section,article,aside,footer,h1,h2,h3,table,form,canvas,svg,img,button';
  const TEXT_HOLDERS = 'h1,h2,h3,h4,p,a,button,li,td,th,label';
  const EDITABLE = 'textarea,[contenteditable]';
  /** Text under these is not measured: it is not laid out as lines, or the person is writing it. */
  const NOT_MEASURED = 'svg,script,style,textarea,select,[role=img],[aria-hidden=true],[inert],[contenteditable]:not([contenteditable=false])';
  /** What a running animation changes when it moves or resizes its element: such text is measured once it stops. */
  const MOVES = /transform|translate|rotate|scale|height|width|top|left|right|bottom|margin|inset|grid|font/i;

  const squash = (text: string | null | undefined): string => (text ?? '').replace(/\s+/g, ' ').trim();
  const clip = (text: string | null | undefined, max: number): string => {
    const flat = squash(text);
    return flat.length > max ? `${flat.slice(0, max - 1)}…` : flat;
  };
  const shown = (el: Element): boolean => el.getClientRects().length > 0;
  const px = (value: string): number => parseFloat(value) || 0;
  const isSet = (value: string | null | undefined): boolean => !!value && value !== 'none';
  const hides = (overflow: string): boolean => overflow === 'hidden' || overflow === 'clip';
  const scrolls = (overflow: string): boolean => overflow === 'auto' || overflow === 'scroll';

  /** A selector that finds the element again: its id, or tag positions up from the nearest id. */
  function pathOf(start: Element): string {
    const steps: string[] = [];
    for (let el: Element | null = start; el && el !== document.documentElement && steps.length < 12; el = el.parentElement) {
      if (el.id && /^[A-Za-z][\w-]*$/.test(el.id)) {
        steps.unshift(`#${el.id}`);
        break;
      }
      let nth = 1;
      for (let sib = el.previousElementSibling; sib; sib = sib.previousElementSibling) if (sib.tagName === el.tagName) nth++;
      steps.unshift(`${el.tagName.toLowerCase()}:nth-of-type(${nth})`);
    }
    return steps.join(' > ') || 'html';
  }

  /** The words a person reads on an element, or none while it is being written in. */
  function wordsOf(el: Element): string {
    if (el.ownerDocument.designMode === 'on' || el.closest(EDITABLE) || el.querySelector(EDITABLE)) return '';
    return el instanceof HTMLElement ? el.innerText : (el.textContent ?? '');
  }
  const labelOf = (el: Element): string => clip(el.getAttribute('aria-label') || el.getAttribute('alt') || wordsOf(el), 48) || el.tagName.toLowerCase();

  function first(selector: unknown): Element | null {
    if (typeof selector !== 'string' || !selector) return null;
    try {
      return [...document.querySelectorAll(selector)].find(shown) ?? null;
    } catch {
      return null;
    }
  }

  // ---- the outline ---------------------------------------------------------------------------------------------------

  /** An element whose own text overflows a box that hides it (an ellipsis is a choice, not a cut). */
  function overflowsHidden(el: Element): boolean {
    const style = getComputedStyle(el);
    if (el.clientWidth <= 4 || style.textOverflow === 'ellipsis' || !squash(el.textContent)) return false;
    return (hides(style.overflowX) && el.scrollWidth > el.clientWidth + 2) || (hides(style.overflowY) && el.scrollHeight > el.clientHeight + 2);
  }

  /** One element: where it is on the page, its size, how its text is set, and what it says. */
  function describe(el: Element): string {
    const box = el.getBoundingClientRect();
    const style = getComputedStyle(el);
    const classes = el.classList.length ? ` .${clip(el.classList.value, 40)}` : '';
    const at = `@${Math.round(box.left)},${Math.round(box.top + scrollY)} ${Math.round(box.width)}x${Math.round(box.height)}`;
    const type = `${style.display} ${style.fontWeight} ${style.fontSize} ${style.color} on ${style.backgroundColor}`;
    return `${pathOf(el)}${classes} ${at} ${type}${overflowsHidden(el) ? ' CLIPPED' : ''} "${labelOf(el)}"`;
  }

  /** The landmarks in view, or `part` and what it holds, after where the window is scrolled to. */
  function outline(part: Element | null): string {
    const inView = (el: Element): boolean => {
      const box = el.getBoundingClientRect();
      return box.bottom > 0 && box.top < innerHeight;
    };
    const els = part ? [part, ...part.querySelectorAll(':not(svg *)')].filter(shown).slice(0, PART_LINES) : [...document.querySelectorAll(LANDMARKS)].filter((el) => shown(el) && inView(el)).slice(0, VIEW_LINES);
    const head = `Scrolled to ${Math.round(scrollY)} of ${document.documentElement.scrollHeight}`;
    return [head, ...els.map(describe)].join('\n').slice(0, MAX_OUTLINE_CHARS);
  }

  // ---- text the page cuts off ----------------------------------------------------------------------------------------

  /** A box that hides what overflows it, as one line of text meets it. */
  interface Clipper {
    el: Element;
    box: DOMRect;
    /** Height inside its vertical padding. */
    room: number;
    padBottom: number;
    x: boolean;
    y: boolean;
    /** It trims on purpose sideways: an ellipsis, a mask, or scrolled. */
    trims: boolean;
    /** Its height is capped on purpose: a max-height, a line clamp, a mask, or scrolled. */
    capped: boolean;
  }

  /** The boxes that clip `el`'s text, nearest first; null when the text is too faint, hidden, or moving to measure. */
  function clippersOf(el: Element, moving: Set<Element | null>, known: Map<Element, Clipper[] | null>): Clipper[] | null {
    if (known.has(el)) return known.get(el)!;
    const root = document.documentElement;
    const rootStyle = getComputedStyle(root);
    // The body's overflow is the viewport's when the root leaves its own visible.
    const bodyIsViewport = rootStyle.overflowX === 'visible' && rootStyle.overflowY === 'visible';
    const out: Clipper[] = [];
    let opacity = 1;
    let freeX = true;
    let freeY = true;
    /** Below an absolutely placed box: only its containing block and what holds that clip it. */
    let placed = false;
    let result: Clipper[] | null = out;
    for (let at: Element | null = el; at; at = at.parentElement) {
      const style = getComputedStyle(at);
      opacity *= Number(style.opacity || 1);
      if (moving.has(at) || style.display === 'none' || opacity < 0.35) {
        result = null;
        break;
      }
      const transformed = isSet(style.transform) || isSet(style.translate) || isSet(style.rotate);
      const containing = style.position !== 'static' || transformed;
      if (at === root) {
        const x = freeX && hides(bodyIsViewport && document.body ? getComputedStyle(document.body).overflowX : rootStyle.overflowX);
        if (x) out.push({ el: at, box: new DOMRect(-scrollX, -scrollY, root.clientWidth, innerHeight), room: innerHeight, padBottom: 0, x, y: false, trims: scrollX !== 0, capped: true });
      } else if (!(placed && !containing) && !(at === document.body && bodyIsViewport)) {
        const box = at.getBoundingClientRect();
        const scale = box.height / ((at as HTMLElement).offsetHeight || box.height || 1) || 1;
        const padBottom = px(style.paddingBottom) * scale;
        const x = freeX && hides(style.overflowX);
        const y = freeY && hides(style.overflowY);
        if (x || y) {
          const masked = isSet(style.maskImage) || isSet(style.scrollSnapType);
          out.push({
            el: at,
            box,
            room: box.height - px(style.paddingTop) * scale - padBottom,
            padBottom,
            x,
            y,
            trims: masked || at.scrollLeft !== 0 || style.textOverflow === 'ellipsis',
            capped: masked || at.scrollTop > 0 || isSet(style.maxHeight) || isSet(style.webkitLineClamp),
          });
        }
        // Text in a box that scrolls is reached by scrolling, along that axis, whatever clips further out.
        if (scrolls(style.overflowX) && at.scrollWidth > at.clientWidth) freeX = false;
        if (scrolls(style.overflowY) && at.scrollHeight > at.clientHeight) freeY = false;
      }
      if (containing) placed = false;
      if (style.position === 'absolute') placed = true;
      // A transformed or fixed box leaves the flow: the boxes further out do not frame its text.
      if (style.position === 'fixed' || transformed) break;
    }
    known.set(el, result);
    return result;
  }

  /** The clipper that cuts one line box of text off, and how; null when none does. */
  function cutBy(line: DOMRect, clippers: Clipper[]): [Element, string] | null {
    const slack = line.height * 0.3;
    for (const c of clippers) {
      const { box } = c;
      const pastX = c.x && (line.right - slack > box.right || line.left + slack < box.left);
      const pastY = c.y && (line.bottom - slack > box.bottom || line.top + slack < box.top);
      const besideX = box.width < line.height || line.right <= box.left + slack || line.left >= box.right - slack;
      const besideY = line.top >= box.bottom - slack || line.bottom <= box.top + slack;
      const roomy = c.room > line.height * 3;
      if (pastY && !c.capped && !besideX && (besideY ? roomy : c.room > line.height / 2)) return [c.el, CUT_OFF];
      if (pastX && !besideX && !besideY && !c.trims) return [c.el, CUT_OFF];
      // Wholly outside a box on purpose (a carousel's next slide, a capped list): nothing further out matters.
      if (pastX || pastY) return null;
      if (c.y && !c.capped && roomy && c.padBottom >= 24 && line.bottom > box.bottom - c.padBottom * 0.6) return [c.el, INTO_MARGIN];
    }
    return null;
  }

  /** What hides part of the page's text, a line per box; null when the measure ran out of time or fonts still load. */
  function cutText(): string[] | null {
    const until = performance.now() + MEASURE_MS;
    const moving = new Set<Element | null>();
    for (const animation of document.getAnimations()) {
      const effect = animation.effect;
      if (!(effect instanceof KeyframeEffect) || effect.pseudoElement || animation.playState === 'finished') continue;
      if (MOVES.test(Object.keys(effect.getKeyframes()[0] ?? {}).join())) moving.add(effect.target);
    }
    const found = new Map<Element, string>();
    const known = new Map<Element, Clipper[] | null>();
    const range = document.createRange();
    const texts = document.createTreeWalker(document.body ?? document.documentElement, NodeFilter.SHOW_TEXT);
    for (let node = texts.nextNode(); node && found.size < MAX_CUTS; node = texts.nextNode()) {
      if (performance.now() > until) return null;
      const text = node.nodeValue ?? '';
      const holder = node.parentElement;
      if (!holder || text.length > 20_000 || !/[\p{L}\p{N}]/u.test(text) || holder.closest(NOT_MEASURED)) continue;
      if (holder.checkVisibility?.({ visibilityProperty: true, contentVisibilityAuto: true }) === false) continue;
      const clippers = clippersOf(holder, moving, known);
      if (!clippers?.length) continue;
      range.setStart(node, 0);
      range.setEnd(node, text.trimEnd().length);
      for (const line of range.getClientRects()) {
        const cut = line.width > 0 ? cutBy(line, clippers) : null;
        if (cut && found.get(cut[0]) !== CUT_OFF) found.set(cut[0], cut[1]);
      }
    }
    if (found.size >= MAX_CUTS || document.fonts?.status === 'loading') return null;
    return [...found].map(([el, what]) => what + pathOf(el));
  }

  // ---- what the page tells the agent ---------------------------------------------------------------------------------

  w.__openArtifactsReview?.(({ send, errors: early }) => {
    const errors: string[] = early.map((e) => clip(e, 200)).slice(-MAX_ERRORS);
    const events: { at: number; kind: string; what: string }[] = [];
    const noteError = (error: unknown): void => {
      errors.push(clip(error instanceof Error ? error.message : String(error), 200));
      errors.splice(0, errors.length - MAX_ERRORS);
    };
    const note = (kind: string, what: string): void => {
      const last = events[events.length - 1];
      // A scroll replaces the scroll before it, a repeat replaces itself.
      if (last?.kind === kind && (kind === 'scroll' || last.what === what)) events.pop();
      events.push({ at: Date.now(), kind, what });
      events.splice(0, events.length - MAX_EVENTS);
    };
    addEventListener('error', (ev) => noteError(ev.message));
    addEventListener('unhandledrejection', (ev) => noteError(ev.reason));
    addEventListener('scrollend', () => note('scroll', `to ${Math.round(scrollY)}px`), { passive: true });
    addEventListener(
      'click',
      (ev) => {
        const at = ev.composedPath()[0];
        if (ev.isTrusted && at instanceof Element) note('click', `${pathOf(at)} "${labelOf(at)}"`);
      },
      true,
    );
    addEventListener(
      'change',
      (ev) => {
        const t = ev.target;
        if (!ev.isTrusted || !(t instanceof Element)) return;
        let value: string | undefined;
        if (t instanceof HTMLSelectElement) value = t.selectedOptions[0]?.text;
        else if (t instanceof HTMLInputElement) value = /^(checkbox|radio)$/.test(t.type) ? String(t.checked) : t.type === 'range' ? t.value : undefined;
        note('change', `${pathOf(t)}${value === undefined ? '' : ` to ${clip(value, 60)}`}`);
      },
      true,
    );

    /** Problems a person would see: script errors, sideways scrolling, and text cut off (`measure`). */
    function problems(measure: boolean): string[] {
      const out: string[] = [];
      const width = document.documentElement.clientWidth;
      if (document.documentElement.scrollWidth > width + 1) {
        const wide = [...(document.body?.querySelectorAll(':not(svg *)') ?? [])].find((el) => el.getBoundingClientRect().right > width + 1);
        out.push(`the page scrolls sideways at ${width}px wide${wide ? `, because of ${pathOf(wide)}` : ''}`);
      }
      let clipped = 0;
      for (const el of document.body?.querySelectorAll(TEXT_HOLDERS) ?? []) {
        if (clipped >= MAX_CLIPPED_ELEMENTS) break;
        if (overflowsHidden(el)) {
          clipped++;
          out.push(CUT_OFF + pathOf(el));
        }
      }
      if (measure) out.push(...(cutText() ?? []));
      return [...new Set(out)];
    }
    /** What was wrong before the agent first asked: `check` tells only what is new since. */
    let before: string[] | null = null;

    return (command) => {
      const answer = (value: unknown): void => send({ __fr: { op: 'answer', n: command.n, value } });
      const baseline = (before ??= problems(false));
      switch (command.op) {
        case 'on':
          send({ __fr: { op: 'ready' } });
          break;
        case 'stale':
          if (command.leaving !== true) send({ __fr: { op: 'ready' } });
          break;
        case 'view': {
          const theme = document.documentElement.dataset.theme ?? (matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : '');
          const now = Date.now();
          answer({
            w: innerWidth,
            h: innerHeight,
            dark: theme === 'dark',
            outline: outline(null),
            events: events.splice(0).map((e) => ({ t: Math.round((now - e.at) / 1000), kind: e.kind, what: e.what })),
            errors: [...errors],
          });
          break;
        }
        case 'look': {
          const part = first(command.path);
          answer({
            outline: command.path && !part ? 'Nothing visible matches.' : outline(part),
            overflow: problems(true),
            errors: [...errors],
          });
          break;
        }
        case 'check': {
          const known = Array.isArray(command.known) ? command.known.map(String) : baseline;
          answer({ problems: [...errors.splice(0).map((e) => `script error: ${e}`), ...problems(true).filter((p) => !known.includes(p))] });
          break;
        }
        case 'problems':
          answer([...errors.map((e) => `script error: ${e}`), ...problems(true)]);
          break;
        default:
          break;
      }
    };
  });
})();
