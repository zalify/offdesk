/**
 * Browsers retain a failed CSS font even after reconnecting. Give only those
 * faces a temporary source, scoped to the document displaying the deck.
 */
import { uiText } from '../i18n/locale.ts';
import { cssUrls, faceKey, familyName, fontFaceBlocks, fontFaceDescriptors } from '@openartifactsai/export-kit';

export interface FontRequest {
  url: string;
  family: string;
  sheet: boolean;
  descriptors?: FontFaceDescriptors;
}

type Resource = FontRequest;

export function fontResources(css: string, request: FontRequest): Resource[] {
  const files: Resource[] = [];
  for (const block of fontFaceBlocks(css)) {
    const props = fontFaceDescriptors(block);
    if (familyName(props.get('font-family')) !== familyName(request.family)) continue;
    const first = cssUrls(props.get('src') ?? '')[0];
    if (!first) continue;
    let url: URL;
    try { url = new URL(first.url, request.url); } catch { continue; }
    if (url.origin !== 'https://fonts.gstatic.com' || url.username || url.password) continue;
    files.push({
      family: request.family, url: url.href, sheet: false,
      descriptors: {
        weight: props.get('font-weight') ?? 'normal',
        style: props.get('font-style') ?? 'normal',
        unicodeRange: props.get('unicode-range') ?? 'U+0-10FFFF',
        display: 'swap',
      },
    });
  }
  return files;
}

interface Task {
  request: FontRequest;
  files?: Resource[];
  count: number;
  retryAt: number;
  sheetReadyBy: number;
  running?: AbortController;
  temporary: Set<FontFace>;
  download?: { url: string; data: Promise<Blob> };
}

const active = new WeakMap<Document, FontWatch>();
const WAIT = 15_000;

/** A simultaneous thumbnail capture can reuse a reconnect request. */
export function recoveringFont(doc: Document, url: string): Promise<Blob> | undefined {
  return active.get(doc)?.pending(url);
}

export function watchFonts(doc: Document, requests: Map<string, FontRequest>): void {
  if (!doc.fonts || !doc.defaultView?.FontFace) return;
  let watch = active.get(doc);
  if (requests.size === 0) {
    watch?.stop();
    return;
  }
  if (!watch) {
    watch = new FontWatch(doc, doc.defaultView);
    active.set(doc, watch);
  }
  watch.update(requests);
}

class FontWatch {
  private readonly doc: Document;
  private readonly win: Window & typeof globalThis;
  private readonly tasks = new Map<string, Task>();
  private timer = 0;
  private due = Infinity;
  private tries = 3;
  private readonly installed = new WeakSet<FontFace>();
  private readonly notices = new Set<FontFace>();
  private notify = 0;

  constructor(doc: Document, win: Window & typeof globalThis) {
    this.doc = doc;
    this.win = win;
    doc.fonts.addEventListener('loadingerror', this.inspect);
    doc.fonts.addEventListener('loadingdone', this.inspect);
    doc.head.addEventListener('error', this.inspect, true);
    win.addEventListener('online', this.retry);
    win.addEventListener('pagehide', this.hide);
  }

  update(next: Map<string, FontRequest>): void {
    for (const [id, task] of this.tasks) {
      if (next.has(id)) continue;
      task.running?.abort();
      for (const face of task.temporary) this.remove(task, face);
      this.tasks.delete(id);
    }
    for (const [id, request] of next) {
      if (!this.tasks.has(id)) this.tasks.set(id, { request, count: 0, retryAt: 0, temporary: new Set(), sheetReadyBy: Date.now() + 1500 });
    }
    this.schedule(200);
  }

  pending(url: string): Promise<Blob> | undefined {
    for (const task of this.tasks.values()) {
      if (task.download?.url === url) return task.download.data;
    }
    return undefined;
  }

  stop(): void {
    this.update(new Map());
    this.win.clearTimeout(this.timer);
    this.win.clearTimeout(this.notify);
    this.doc.fonts.removeEventListener('loadingerror', this.inspect);
    this.doc.fonts.removeEventListener('loadingdone', this.inspect);
    this.doc.head.removeEventListener('error', this.inspect, true);
    this.win.removeEventListener('online', this.retry);
    this.win.removeEventListener('pagehide', this.hide);
    active.delete(this.doc);
  }

  private hide = (event: PageTransitionEvent): void => { if (!event.persisted) this.stop(); };
  private inspect = (): void => this.schedule(50);
  private retry = (): void => {
    this.tries = Math.min(5, this.tries + 1);
    for (const task of this.tasks.values()) task.retryAt = 0;
    this.inspect();
  };

  private schedule(ms: number): void {
    if (!this.tasks.size || this.due <= Date.now() + ms) return;
    this.win.clearTimeout(this.timer);
    this.due = Date.now() + ms;
    this.timer = this.win.setTimeout(() => {
      this.due = Infinity;
      this.scan();
    }, ms);
  }

  private remove(task: Task, face: FontFace): void {
    this.doc.fonts.delete(face);
    task.temporary.delete(face);
    this.notices.delete(face);
  }

  private scan(): void {
    const all = Array.from(this.doc.fonts);
    const native = all.filter(face => !this.installed.has(face));
    const good = new Set(native.filter(face => face.status === 'loaded').map(faceKey));
    let busy = Array.from(this.tasks.values()).filter(t => t.running).length;
    for (const task of this.tasks.values()) {
      for (const face of task.temporary) if (good.has(faceKey(face))) this.remove(task, face);
      if (task.running || this.win.navigator.onLine === false || task.count >= this.tries) continue;
      const family = familyName(task.request.family);
      const original = native.filter(face => familyName(face.family) === family);
      const key = task.request.sheet ? null : faceKey({ family, ...task.request.descriptors });
      const broken = [...original, ...task.temporary].filter(face =>
        face.status === 'error' && !good.has(faceKey(face)) && (!key || key === faceKey(face)),
      );
      const missing = task.request.sheet && !original.length && !task.temporary.size;
      if (!missing && !broken.length) continue;
      if (missing && task.sheetReadyBy > Date.now()) { this.schedule(task.sheetReadyBy - Date.now()); continue; }
      const pending = task.retryAt - Date.now();
      if (pending > 0) { this.schedule(pending); continue; }
      if (busy >= 2) continue;
      if (this.doc.fonts.status === 'loading') { this.schedule(1000); continue; }
      const ready = new Set([...task.temporary].filter(f => f.status !== 'error').map(faceKey));
      const needs = new Set(broken.map(faceKey).filter(key => !ready.has(key)));
      if (!missing && !needs.size) continue;
      busy++;
      this.start(task, needs);
    }
  }

  private start(task: Task, needs: Set<string>): void {
    const controller = new AbortController();
    task.running = controller;
    task.count++;
    const timeout = this.win.setTimeout(() => controller.abort(), WAIT);
    void this.read(task, controller.signal, needs).catch(() => {
      // A substitute font is already visible. A later online event may be the first viable retry.
    }).finally(() => {
      this.win.clearTimeout(timeout);
      task.retryAt = Date.now() + WAIT * task.count;
      task.running = undefined;
      task.download = undefined;
      this.schedule(100);
    });
  }

  private async read(task: Task, signal: AbortSignal, needs: Set<string>): Promise<void> {
    const { request } = task;
    const fetch = async (url: string) => {
      const response = await this.win.fetch(url, { cache: 'reload', signal });
      if (!response.ok) throw new Error(uiText('Font unavailable'));
      return response;
    };
    if (!task.files) {
      if (request.sheet) {
        const css = await (await fetch(request.url)).text();
        const files = fontResources(css, request);
        if (files.length) task.files = files;
      } else task.files = [request];
    }
    for (const file of task.files ?? []) {
      const key = faceKey({ family: file.family, ...file.descriptors });
      if (needs.size && !needs.has(key)) continue;
      // If a whole stylesheet went missing, keep its Unicode ranges lazy. A failed
      // individual font is reloaded explicitly to bypass the cached network error.
      let source: ArrayBuffer | string = `url("${file.url}")`;
      if (needs.size) {
        const data = fetch(file.url).then(response => response.blob());
        task.download = { url: file.url, data };
        source = await (await data).arrayBuffer();
      }
      if (signal.aborted) return;
      const face = new this.win.FontFace(file.family, source, file.descriptors);
      if (needs.size) await face.load();
      if (signal.aborted) return;
      const existing = Array.from(this.doc.fonts).filter(other => faceKey(other) === key);
      if (existing.some(other => other.status === 'loaded' || other.status === 'loading')) continue;
      for (const old of task.temporary) if (faceKey(old) === key) this.remove(task, old);
      this.installed.add(face);
      task.temporary.add(face);
      this.doc.fonts.add(face);
      if (face.status === 'loaded') this.announce(face);
    }
  }

  /** Manually loaded faces need the same layout and thumbnail invalidation as CSS fonts. */
  private announce(face: FontFace): void {
    this.notices.add(face);
    if (this.notify) return;
    this.notify = this.win.setTimeout(() => {
      this.notify = 0;
      const fontfaces = [...this.notices];
      this.notices.clear();
      if (!fontfaces.length) return;
      const event = this.win.FontFaceSetLoadEvent
        ? new this.win.FontFaceSetLoadEvent('loadingdone', { fontfaces })
        : Object.assign(new this.win.Event('loadingdone'), { fontfaces });
      this.doc.fonts.dispatchEvent(event);
    }, 100);
  }
}
