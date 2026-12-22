/**
 * Translates the page's words for the viewer, and puts them back.
 *
 * Loaded by client/page.ts the first time the shell sends a translation command (`__ft_cmd`). Commands: `probe`
 * (what language is the page in, and could it be translated into `target`), `translate` (with the browser's
 * translator, or the Shell's when `engineHost`: each text then goes up as `__ft_xl` and comes back as `__ft_xlr`) and
 * `revert`. Every answer goes up as `__ft_status`.
 *
 * Only text the page shows is touched: never code, `translate="no"`, `.notranslate`, a field, or text the person is
 * editing. Putting the words back leaves alone any text or `lang`/`dir` the page itself changed after it was
 * translated.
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
    errors: string[];
  }
  interface Engine {
    translate(text: string): Promise<string>;
  }
  interface BrowserTranslator {
    availability(options: { sourceLanguage: string; targetLanguage: string }): Promise<string>;
    create(options: { sourceLanguage: string; targetLanguage: string; monitor(target: EventTarget): void }): Promise<Engine>;
  }
  interface BrowserDetector {
    create(): Promise<{ detect(text: string): Promise<{ detectedLanguage: string; confidence?: number }[]> }>;
  }
  const w = window as Window & {
    /** Set by client/page.ts while it waits for this script. */
    __openArtifactsTranslate?: (start: (env: ModuleStart) => (command: Fields) => void) => void;
    Translator?: BrowserTranslator;
    LanguageDetector?: BrowserDetector;
  };

  /** How long one text may take to translate, and the most one text may be for the Shell's translator. */
  const TEXT_MS = 10_000;
  const HOST_TEXT_MAX = 100_000;
  /** How long the language pack may go without progress before the translation gives up. */
  const CREATE_MS = 60_000;
  const AVAILABILITY_MS = 2_500;
  const DETECT_MS = 5_000;
  /** How much of the page's text the language is told from, and of each node. */
  const SAMPLE_CHARS = 1_000;
  const NODE_CHARS = 2_000;
  const SAMPLE_NODES = 500;
  /** Letters of visible text looked at to tell whether a page is already in the target language. */
  const VISIBLE_LETTERS = 20_000;
  /** Fewer letters than this in the page's own language: the detector is not asked whether it is the target. */
  const DETECT_MIN_LETTERS = 200;
  const TAG = /^[a-zA-Z]{2,8}(-[a-zA-Z0-9]{1,8})*$/;

  const NOT_TEXT = new Set(['SCRIPT', 'STYLE', 'NOSCRIPT', 'TEXTAREA', 'IFRAME']);
  const KEPT_AS_IS = '.notranslate, code, pre, kbd, samp, var';
  const RIGHT_TO_LEFT_SCRIPTS = new Set(['adlm', 'arab', 'aran', 'hebr', 'nkoo', 'rohg', 'syrc', 'thaa']);
  /** Scripts a language writes in, where `Intl.Locale` names one that stands for several. */
  const WRITES_IN: Record<string, string[]> = { Jpan: ['Hani', 'Hira', 'Kana'], Kore: ['Hang'], Hans: ['Hani'], Hant: ['Hani'] };
  const LATIN_OR_COMMON = /[\p{scx=Latn}\p{scx=Zyyy}]/u;

  const base = (tag: string | null | undefined): string => (tag ?? '').toLowerCase().split('-')[0];
  const squash = (text: string): string => text.replace(/\s+/g, ' ').trim();

  /** Right to left when the tag's script is: the one it names, else the one its language is mostly written in. */
  function directionOf(tag: string): 'rtl' | 'ltr' {
    let script: string | undefined = tag.split('-')[1];
    if (!script || !/^[a-z]{4}$/i.test(script)) {
      try {
        script = new Intl.Locale(tag).maximize().script;
      } catch {
        script = undefined;
      }
    }
    return script && RIGHT_TO_LEFT_SCRIPTS.has(script.toLowerCase()) ? 'rtl' : 'ltr';
  }

  /** A promise that settles as `promise` does, or with `'timeout'` once `ms` pass; `extend` starts the wait over. */
  function deadline<T>(promise: Promise<T>, ms: number): { result: Promise<T | 'timeout'>; extend: () => void } {
    let timer: ReturnType<typeof setTimeout> | undefined;
    let settled = false;
    let expire: () => void = () => {};
    const late = new Promise<'timeout'>((resolve) => {
      expire = () => resolve('timeout');
    });
    const arm = (): void => {
      clearTimeout(timer);
      timer = setTimeout(expire, ms);
    };
    const stop = (): void => {
      settled = true;
      clearTimeout(timer);
    };
    promise.then(stop, stop);
    arm();
    return { result: Promise.race([promise, late]).finally(stop), extend: () => (settled ? undefined : arm()) };
  }
  const within = <T>(promise: Promise<T>, ms: number): Promise<T | 'timeout'> => deadline(promise, ms).result;

  /** A download's progress as a percent, when it says enough to tell. */
  function percentOf(ev: Partial<ProgressEvent>): number | null {
    const { loaded, total } = ev;
    if (typeof loaded !== 'number' || !Number.isFinite(loaded) || loaded < 0) return null;
    if (typeof total === 'number' && Number.isFinite(total) && total > 1 && loaded <= total) return Math.round((loaded / total) * 100);
    return loaded <= 1 ? Math.round(loaded * 100) : null;
  }

  // ---- what the page says --------------------------------------------------------------------------------------------

  /** What we changed, so putting it back leaves the page's own later changes alone. */
  const before = new Map<Text, string>();
  const ours = new WeakMap<Text, string>();
  const attrsBefore = { lang: new Map<Element, string | null>(), dir: new Map<Element, string | null>() };
  const attrsOurs = { lang: new WeakMap<Element, string>(), dir: new WeakMap<Element, string>() };

  const keptAsIs = (el: Element): boolean => el.closest('[translate]')?.getAttribute('translate')?.toLowerCase() === 'no' || el.closest(KEPT_AS_IS) !== null;
  const beingEdited = (node: Text): boolean =>
    document.designMode === 'on' || !!node.parentElement?.closest('[contenteditable]:not([contenteditable="false" i])');
  /** The words a node had before it was translated, unless the page has written it since. */
  const ownWords = (node: Text): string => (node.data === ours.get(node) ? before.get(node) : undefined) ?? node.data;

  /** The page's text nodes that may be translated (and that `keep` takes), up to `most`. */
  function words(keep?: (node: Text) => boolean, most = Infinity): Text[] {
    const found: Text[] = [];
    if (!document.body) return found;
    const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT, {
      acceptNode(node) {
        const parent = node.parentElement;
        if (!parent || NOT_TEXT.has(parent.tagName.toUpperCase()) || keptAsIs(parent) || !/\S/.test((node as Text).data)) return NodeFilter.FILTER_REJECT;
        return NodeFilter.FILTER_ACCEPT;
      },
    });
    while (found.length < most) {
      const node = walker.nextNode() as Text | null;
      if (!node) break;
      if (!keep || keep(node)) found.push(node);
    }
    return found;
  }

  /** The base language a node's nearest `lang` (inside the body) declared before we set it. */
  function declaredFor(node: Text): string | null {
    const holder = node.parentElement?.closest('body [lang]');
    if (!holder) return null;
    return base(attrsBefore.lang.has(holder) ? attrsBefore.lang.get(holder) : holder.getAttribute('lang'));
  }

  /** Letters of the scripts `tag` writes in, or null when the browser cannot tell. */
  function scriptLetters(tag: string): RegExp | null {
    try {
      const script = new Intl.Locale(tag).maximize().script;
      if (!script) return null;
      return new RegExp((WRITES_IN[script] ?? [script]).map((s) => `\\p{scx=${s}}`).join('|'), 'u');
    } catch {
      return null;
    }
  }

  /**
   * A node's letters, from `source` into `target`: `own` in the page's language, `readers` already in the target's
   * script, `rest` in another script. A node that declares the target language counts as read already.
   */
  interface Letters {
    own: number;
    readers: number;
    rest: number;
  }
  function letterCount(source: string, target: string): (node: Text) => Letters {
    const targetLetters = scriptLetters(target);
    const fromEnglish = base(source) === 'en';
    const intoEnglish = base(target) === 'en';
    return (node) => {
      const letters = ownWords(node).slice(0, NODE_CHARS).match(/\p{L}/gu) ?? [];
      if (!intoEnglish && declaredFor(node) === base(target)) return { own: 0, readers: letters.length, rest: 0 };
      let readers = 0;
      let rest = 0;
      if (fromEnglish) {
        for (const letter of letters) {
          if (LATIN_OR_COMMON.test(letter)) continue;
          if (targetLetters?.test(letter)) readers++;
          else rest++;
        }
      }
      return { own: letters.length - readers - rest, readers, rest };
    };
  }
  const worthIt = (n: Letters): boolean => n.own > 0 && n.own >= 3 * (3 * n.readers + n.rest);

  /** Nodes mostly in `source`, that no one is editing. */
  function toTranslate(source: string, target: string, most?: number): Text[] {
    const count = letterCount(source, target);
    return words((node) => !beingEdited(node) && worthIt(count(node)), most);
  }

  /** A page that does not say it is in the target language may be anyway: judged from its visible text. */
  async function inTargetAlready(source: string, target: string): Promise<boolean> {
    const count = letterCount(source, target);
    const bodySaysOther = base(document.body?.lang || source) !== base(source);
    let room = VISIBLE_LETTERS;
    const seen: (Letters & { node: Text })[] = [];
    for (const node of words(undefined, SAMPLE_NODES)) {
      const visible = node.parentElement!.checkVisibility({ opacityProperty: true, visibilityProperty: true });
      if (!visible || (bodySaysOther && declaredFor(node) === null)) continue;
      room -= Math.min(node.length, NODE_CHARS);
      if (room <= 0) break;
      seen.push({ node, ...count(node) });
    }
    const sum = (list: typeof seen, key: keyof Letters): number => list.reduce((n, e) => n + e[key], 0);
    const marked = seen.filter((e) => declaredFor(e.node) === base(source));
    if (sum(seen, 'readers') > sum(seen, 'own') || sum(marked, 'readers') > sum(marked, 'own')) return true;
    if (sum(marked, 'rest') > 0 && !marked.some(worthIt)) return true;
    const judged = marked.length ? marked : seen;
    if (base(document.documentElement.lang) !== 'en' || !scriptLetters(target)?.test('a') || sum(judged, 'own') < DETECT_MIN_LETTERS) return false;
    return base(await detect(judged.map((e) => e.node), 0.9)) === base(target);
  }

  /** Sets `name` on each element (that may be translated), keeping what it had unless we set that ourselves. */
  function setAttr(name: 'lang' | 'dir', elements: Iterable<Element>, value: string): void {
    for (const el of elements) {
      if (!el.isConnected || keptAsIs(el)) continue;
      const current = el.getAttribute(name);
      if (!attrsBefore[name].has(el) || current !== attrsOurs[name].get(el)) attrsBefore[name].set(el, current);
      el.setAttribute(name, value);
      attrsOurs[name].set(el, value);
    }
  }
  /** Marks the page, and each translated node's nearest `lang` and `dir`, as now in `target`. */
  function markAs(target: string, written: Text[]): void {
    const root = document.documentElement;
    const langs = new Set<Element>([root]);
    const dirs = new Set<Element>([root]);
    for (const node of written) {
      if (!node.isConnected) continue;
      const lang = node.parentElement?.closest('[lang]');
      const dir = node.parentElement?.closest('[dir]');
      if (lang) langs.add(lang);
      if (dir) dirs.add(dir);
    }
    setAttr('lang', langs, target);
    setAttr('dir', dirs, directionOf(target));
  }
  function unmark(): void {
    for (const name of ['lang', 'dir'] as const) {
      for (const [el, value] of attrsBefore[name]) {
        if (!el.isConnected || el.getAttribute(name) !== attrsOurs[name].get(el)) continue;
        if (value === null) el.removeAttribute(name);
        else el.setAttribute(name, value);
      }
      attrsBefore[name].clear();
    }
  }

  /** Gives back their words to the nodes that still show ours (those `only` takes). */
  function putBack(only?: (node: Text) => boolean): void {
    for (const [node, text] of before) {
      if (node.isConnected && node.data === ours.get(node) && (!only || only(node))) node.data = text;
    }
  }
  // Text that becomes editable gets its own words back: the person edits what the page really says.
  const editWatch = new MutationObserver(() => putBack(beingEdited));
  function putAllBack(): void {
    editWatch.disconnect();
    putBack();
    before.clear();
  }

  // ---- language and engines ------------------------------------------------------------------------------------------

  /** The last detection, by the text it was made from. */
  let detected: { sample: string; lang: string | null } | null = null;

  async function detect(nodes: Text[], confidence = 0.5): Promise<string | null> {
    const detector = w.LanguageDetector;
    if (!detector) return null;
    const sample = squash(nodes.map((n) => n.data.slice(0, NODE_CHARS)).join(' ')).slice(0, SAMPLE_CHARS);
    if (!sample) return null;
    if (detected?.sample === sample) return detected.lang;
    try {
      const made = await within(detector.create(), DETECT_MS);
      if (made === 'timeout') return null;
      const results = await within(made.detect(sample), DETECT_MS);
      if (results === 'timeout') return null;
      const best = results[0];
      const lang = best && typeof best.detectedLanguage === 'string' && (best.confidence ?? 0) >= confidence ? best.detectedLanguage : null;
      detected = { sample, lang };
    } catch {
      detected = { sample, lang: null };
    }
    return detected.lang;
  }
  const pageLanguage = async (): Promise<string | null> => document.documentElement.lang || detect(words(undefined, SAMPLE_NODES));

  async function canTranslate(source: string, target: string): Promise<'usable' | 'unusable' | 'timeout'> {
    const translator = w.Translator;
    if (!translator) return 'unusable';
    try {
      const said = await within(translator.availability({ sourceLanguage: source, targetLanguage: target }), AVAILABILITY_MS);
      if (said === 'timeout') return 'timeout';
      return said === 'available' || said === 'downloadable' || said === 'downloading' ? 'usable' : 'unusable';
    } catch {
      return 'unusable';
    }
  }

  w.__openArtifactsTranslate?.(({ send }) => {
    const status = (s: Fields): void => send({ __ft_status: s });

    /** What the page knows of its translation. */
    let from: string | null = null;
    let translated = false;
    let busy = false;

    // The Shell's translator: one text a request, answered by id.
    let lastId = Math.floor(Math.random() * 2 ** 31);
    const replies = new Map<number, (reply: Fields) => void>();
    /** The Shell said it will take no more of this page's text (or stopped answering). */
    let hostDone = false;
    const hostEngine: Engine = {
      translate: (text) =>
        new Promise<string>((resolve, reject) => {
          if (hostDone || text.length > HOST_TEXT_MAX) return resolve('');
          const id = ++lastId;
          const timer = setTimeout(() => {
            replies.delete(id);
            hostDone = true;
            resolve('');
          }, TEXT_MS);
          replies.set(id, (reply) => {
            clearTimeout(timer);
            replies.delete(id);
            if (Array.isArray(reply.texts) && typeof reply.texts[0] === 'string') return resolve(reply.texts[0]);
            if (reply.error === 'cap') {
              hostDone = true;
              return resolve('');
            }
            const name = typeof reply.error === 'string' && /^[A-Za-z][A-Za-z-]{0,39}$/.test(reply.error) ? reply.error : 'unknown';
            reject(Object.assign(new Error('the translator failed'), { name }));
          });
          send({ __ft_xl: { id, texts: [text] } });
        }),
    };

    /** The browser's translator from `source` into `target`, telling the Shell how its download goes. */
    async function browserEngine(source: string, target: string, lang: string | null): Promise<Engine | string> {
      const translator = w.Translator;
      const can = translator ? await canTranslate(source, target) : 'unusable';
      if (!translator || can !== 'usable') return can === 'timeout' ? 'engine-timeout' : 'engine-unavailable';
      let over = false;
      let lastPercent: number | null | undefined;
      let wait: ReturnType<typeof deadline<Engine>> | null = null;
      const making = translator.create({
        sourceLanguage: source,
        targetLanguage: target,
        monitor(monitor) {
          const onProgress = (ev: Event): void => {
            if (over) return monitor.removeEventListener('downloadprogress', onProgress);
            wait?.extend();
            const percent = percentOf(ev as ProgressEvent);
            if (percent === lastPercent) return;
            lastPercent = percent;
            status({ state: 'downloading', lang, ...(percent === null ? {} : { progress: { done: percent, total: 100 } }) });
          };
          monitor.addEventListener('downloadprogress', onProgress);
        },
      });
      wait = deadline(making, CREATE_MS);
      const made = await wait.result.finally(() => {
        over = true;
      });
      return made === 'timeout' ? 'engine-timeout' : made;
    }

    async function probe(target: string): Promise<void> {
      if (busy) return status({ state: 'translating', lang: from, usable: true });
      let lang = translated ? from : await pageLanguage();
      const other = lang !== null && base(lang) !== base(target);
      // A page already written in the target language says so, and the Shell offers nothing.
      if ('Translator' in w && !translated && other && (await inTargetAlready(lang!, target))) lang = target;
      let usable = before.size > 0;
      if (!usable && lang !== null && base(lang) !== base(target) && toTranslate(lang, target, 1).length > 0) {
        usable = (await canTranslate(base(lang), target)) === 'usable';
      }
      status({ state: before.size ? 'translated' : 'idle', lang, usable });
    }

    function revert(): void {
      if (busy) return;
      putAllBack();
      const lang = from ?? detected?.lang ?? null;
      unmark();
      translated = false;
      from = null;
      status({ state: 'reverted', lang });
    }

    async function translate(target: string, withHost: boolean): Promise<void> {
      if (busy) return;
      busy = true;
      try {
        const lang = translated ? from : await pageLanguage();
        const source = lang ? base(lang) : '';
        if (!source || source === base(target)) return status({ state: 'error', error: 'no-source-lang' });
        if (!translated) from = lang;
        let engine: Engine;
        if (withHost) {
          hostDone = false;
          engine = hostEngine;
        } else {
          const made = await browserEngine(source, target, lang);
          if (typeof made === 'string') {
            if (!translated) from = null;
            return status({ state: 'error', error: made });
          }
          engine = made;
        }
        translated = true;
        const nodes = toTranslate(lang!, target);
        const firstPass = before.size === 0;
        editWatch.observe(document, { subtree: true, attributeFilter: ['contenteditable'] });
        status({ state: 'translating', lang, progress: { done: 0, total: nodes.length } });
        const written: Text[] = [];
        for (let i = 0; i < nodes.length; i++) {
          const node = nodes[i];
          const showing = node.data;
          const own = ownWords(node);
          before.set(node, own);
          const text = await within(engine.translate(own), TEXT_MS);
          // Not over text the person began to edit, or that the page changed meanwhile.
          if (typeof text === 'string' && text !== 'timeout' && squash(text) && !beingEdited(node) && node.data === showing) {
            node.data = text;
            ours.set(node, text);
            written.push(node);
          }
          const done = i + 1;
          if (done % 4 === 0 || done === nodes.length) status({ state: 'translating', lang, progress: { done, total: nodes.length } });
        }
        if (!written.some((node) => node.isConnected)) {
          if (firstPass) {
            putAllBack();
            attrsBefore.lang.clear();
            attrsBefore.dir.clear();
            translated = false;
            from = null;
          }
          return status({ state: 'error', error: 'no-output' });
        }
        markAs(target, written);
        status({ state: 'translated', lang: target });
      } catch (error) {
        putAllBack();
        unmark();
        translated = false;
        from = null;
        status({ state: 'error', error: error instanceof Error ? error.name : 'unknown' });
      } finally {
        busy = false;
      }
    }

    return (command) => {
      if (command.action === 'reply') {
        const reply = command.reply as Fields | undefined;
        if (reply && typeof reply.id === 'number') replies.get(reply.id)?.(reply);
        return;
      }
      const target = typeof command.target === 'string' && command.target.length <= 35 && TAG.test(command.target) ? command.target : 'en';
      if (command.action === 'probe') void probe(target);
      else if (command.action === 'revert') revert();
      else if (command.action === 'translate') void translate(target, command.engineHost === true);
    };
  });
})();
