import { cardColors, isPlainObject, readCardBook, type CardBook, type CardPage } from '@openartifactsai/motion-core';
import type { StageParts } from '../stage.ts';
import { fontFamilies } from '../fonts.ts';
import type { StageModule } from '../../protocol.ts';
import { createSheet, fillLabel, fitSheet, type CardView, type Sheet } from './layout.ts';
import { themeCss } from './style.ts';

function matches(first: object, second: object): boolean {
  return Object.keys(first).length === Object.keys(second).length && Object.keys(first).every((key) => Object.hasOwn(second, key));
}

const unit = (key: string): string => (['angle', 'light'].includes(key) ? 'deg' : ['corners', 'weight'].includes(key) ? 'px' : '');

export class Cards {
  private book: CardBook;
  private readonly sheets = new Map<string, Sheet>();
  private readonly bindings = new Map<string, Element>();
  private readonly words = new Map<string, string>();
  private container: HTMLElement | null = null;
  private css: HTMLStyleElement | null = null;
  readonly frames: string[];

  constructor(book: CardBook) {
    this.book = book;
    this.frames = book.frames.map((frame) => frame.id);
    this.indexText();
  }

  get dark(): boolean {
    return this.book.dark;
  }
  get values(): CardBook['values'] {
    return this.book.values;
  }
  get id(): string {
    return this.book.id;
  }
  get palette(): Record<string, string> {
    return cardColors(this.book);
  }
  get root(): HTMLElement | null {
    return this.container;
  }

  private indexText(): void {
    for (const [key, text] of Object.entries(this.book.text)) this.words.set(key, text);
    for (const frame of this.book.frames) {
      for (const [key, text] of Object.entries(frame.text)) this.words.set(frame.id + '.' + key, text);
    }
  }

  private style(): void {
    const root = this.container!;
    root.className = 'look look-' + this.book.id;
    root.dataset.tone = this.dark ? 'dark' : 'light';
    for (const [name, value] of Object.entries(this.palette)) root.style.setProperty('--c-' + name, value);
    for (const [name, value] of Object.entries(this.values)) {
      root.setAttribute('data-k-' + name, String(value));
      root.style.setProperty('--k-' + name, typeof value === 'boolean' ? String(+value) : String(value) + unit(name));
    }
    for (const [name, font] of Object.entries({
      head: fontFamilies.display,
      body: fontFamilies.sans,
      mono: fontFamilies.mono,
      alt: fontFamilies.serif,
    }))
      root.style.setProperty('--f-' + name, font);
    root.style.setProperty('--pen', (this.values.weight ?? 4) + 'px');
    root.style.setProperty('--window-corner', (this.values.corners ?? 22) + 'px');
    root.style.setProperty('--window-shadow', String(Number(this.values.shadow ?? 48) / 220));
    this.css!.textContent = themeCss(this.book);
  }

  init(): this {
    if (!mounted) return this;
    const { stage, fxCanvas } = mounted;
    if (this.container?.parentNode === stage) return this;
    this.container = document.createElement('div');
    this.container.dataset.cards = '';
    this.css = document.createElement('style');
    stage.insertBefore(this.css, fxCanvas);
    stage.insertBefore(this.container, fxCanvas);
    this.style();
    if (this.book.missing)
      console.warn('No usable style named ' + this.book.missing + ' in the film. Check look.json and the numbered styles files.');
    const html = new Map(modules.filter((file) => file.kind === 'html').map((file) => [file.name, file.text]));
    this.book.frames.forEach((frame, i) => {
      const page = createSheet(frame, i, html, this.book.logo);
      this.sheets.set(frame.id, page);
      for (const [key, node] of page.fields) this.bindings.set(frame.id + '.' + key, node);
    });
    this.fit();
    return this;
  }

  private fit(id?: string): void {
    const container = this.container;
    if (!container) return;
    const previous = [...container.children];
    const measuring = this.frames.filter((key) => id === undefined || key === id);
    if (!measuring.length) return;
    container.replaceChildren(...measuring.map((key) => this.sheets.get(key)!.el));
    try {
      this.frames.forEach((key, i) => {
        if (key === id || id === undefined) fitSheet(this.sheets.get(key)!, i, this.book);
      });
    } finally {
      container.replaceChildren(...previous);
    }
  }

  refit(id: string): void {
    this.fit(id);
  }

  frame(id: string): CardView | null {
    const sheet = this.sheets.get(id);
    if (!sheet) return null;
    return { el: sheet.el, parts: sheet.parts, spilt: sheet.spilt };
  }

  show(...ids: string[]): void {
    const active = ids.flatMap((key) => this.sheets.get(key)?.el ?? []);
    if (!this.container) return;
    const mounted = this.container.children;
    if (mounted.length !== active.length || active.some((el, i) => el !== mounted[i])) this.container.replaceChildren(...active);
  }

  text(key: string): string | null {
    return this.words.get(key) ?? null;
  }
  raw(key: string): string | null {
    return this.bindings.has(key) ? this.text(key) : null;
  }

  bind(node: Element, key: string): Element {
    const label = this.text(key);
    if (label !== null) {
      this.bindings.get(key)?.removeAttribute('data-text');
      this.bindings.set(key, node);
      node.setAttribute('data-text', key);
      fillLabel(node, label);
    }
    return node;
  }

  setText(key: string, value: unknown): boolean {
    const node = this.bindings.get(key);
    if (!node) return false;
    const text = String(value);
    this.words.set(key, text);
    fillLabel(node, text);
    this.fit();
    return true;
  }

  async retune(next: unknown): Promise<boolean> {
    if (!this.container || !isPlainObject(next) || !isPlainObject(next.text) || !Array.isArray(next.frames)) return false;
    if (
      next.id !== this.id ||
      next.logo !== this.book.logo ||
      !matches(this.book.text, next.text) ||
      next.frames.length !== this.frames.length
    )
      return false;
    const rows = next.frames;
    const changed = this.book.frames.some((page: CardPage, i) => {
      const value: unknown = rows[i];
      return (
        !isPlainObject(value) ||
        value.id !== page.id ||
        value.layout !== page.layout ||
        value.body !== page.body ||
        !isPlainObject(value.text) ||
        !matches(page.text, value.text)
      );
    });
    if (changed) return false;
    const modules = [{ name: 'look.json', text: JSON.stringify({ ...next, v: 1, look: this.id }) }];
    if (this.book.design) modules.push({ name: 'styles-1.json', text: JSON.stringify({ v: 1, styles: [this.book.design] }) });
    const fresh = readCardBook(modules);
    if (
      !fresh ||
      fresh.frames.length !== rows.length ||
      !matches(fresh.text, this.book.text) ||
      fresh.frames.some((page, i) => !matches(page.text, this.book.frames[i]!.text))
    )
      return false;
    this.book = fresh;
    this.indexText();
    this.style();
    for (const [key, node] of this.bindings) fillLabel(node, this.words.get(key)!);
    this.fit();
    return true;
  }
}

let active: Cards | undefined;
let mounted: Pick<StageParts, 'stage' | 'fxCanvas'> | null = null;

let modules: readonly StageModule[] = [];

export function registerCards(list: readonly StageModule[]): void {
  modules = list;
}

export function attachCards(parts: Pick<StageParts, 'stage' | 'fxCanvas'>): void {
  mounted = parts;
  active?.init();
}

export function look(): Cards {
  if (!active) {
    const book = readCardBook(modules);
    if (!book) throw Error('kit.look() needs a modules/look.json file with v: 1 and a frames array.');
    active = new Cards(book);
    if (mounted) active.init();
  }
  return active;
}

interface Slideshow {
  width: number;
  height: number;
  duration: number;
  fps: number;
  background: string;
  chapters: Array<{ t: number; label: string }>;
  render(t: number): void;
}

export function stills(options?: { duration?: number }): Slideshow {
  const deck = look();
  const order = deck.frames;
  const length = Math.max(order.length, 1);
  const requested = Number(options?.duration);
  const duration = Number.isFinite(requested) && requested > 0 ? requested : length * 3;
  const seconds = duration / length;
  return {
    duration,
    fps: 30,
    height: 1080,
    width: 1920,
    get background() {
      return deck.palette.bg!;
    },
    get chapters() {
      return order.map((id, k) => {
        const title = ['head', 'quote', 'label'].map((field) => deck.text(id + '.' + field)).find(Boolean);
        const label = (title || id).replaceAll('*', '').replace(/\s+/g, ' ').trim().slice(0, 48);
        return { t: k * seconds, label };
      });
    },
    render(t) {
      const id = order[Math.max(0, Math.min(length - 1, Math.floor(t / seconds)))];
      if (id) deck.show(id);
    },
  };
}
