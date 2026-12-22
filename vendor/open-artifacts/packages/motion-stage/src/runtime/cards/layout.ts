import { isFiniteNumber, type CardBook, type CardPage } from '@openartifactsai/motion-core';
import { assetUrl } from '../assets.ts';
import { el } from '../kit/dom.ts';
import { decorate, type CardLayers } from './art.ts';
import { fitRules, paper } from './style.ts';

export interface CardView {
  el: HTMLElement;
  parts: Record<string, Element>;
  spilt: boolean;
}

export interface Sheet extends CardView, CardLayers {
  fields: Map<string, Element>;
}

export function fillLabel(node: Element, value: string): void {
  const pieces: Node[] = [];
  for (const [index, text] of value.split(/(\*[^*\n]+\*)/g).entries()) {
    if (index % 2) pieces.push(el('em', { class: 'hl', text: text.slice(1, -1) }));
    else if (text) pieces.push(document.createTextNode(text));
  }
  node.replaceChildren(...pieces);
}

function media(html: ReadonlyMap<string, string>, name: string | undefined, logo = false): Element | null {
  if (!name) return null;
  if (!/\.html$/i.test(name)) {
    const url = assetUrl(name);
    return url ? el('img', { src: url, alt: '' }) : null;
  }
  const text = html.get(name);
  if (!text) return null;
  const fragment = document.createElement('template');
  fragment.innerHTML = text;
  const host = el('div', { class: 'app-html' });
  host.append(fragment.content);
  for (const node of host.querySelectorAll(
    'script, style, template, object, embed, iframe, link, meta, base, form, foreignObject, animate, set',
  ))
    node.remove();
  for (const node of host.querySelectorAll('*')) {
    for (const attr of node.getAttributeNames()) {
      const raw = node.getAttribute(attr)!;
      if (
        /^on|^(?:srcset|action|poster)$/i.test(attr) ||
        (/(?:^|:)(?:href|src)$/i.test(attr) && !raw.startsWith('#')) ||
        /url\s*\(\s*(?!#)|@import|image-set/i.test(raw)
      )
        node.removeAttribute(attr);
    }
  }
  return logo ? host.querySelector('svg') : host;
}

export function createSheet(page: CardPage, index: number, html: ReadonlyMap<string, string>, logo?: string): Sheet {
  const parts: Record<string, Element> = Object.create(null);
  const fields = new Map<string, Element>();
  const ground = el('div', { class: 'fr-ground' });
  const over = el('div', { class: 'fr-over' });
  const content = el('div', { class: 'fr-safe' });
  const section = el(
    'section',
    { class: 'fr fr-' + page.layout, attrs: { 'data-frame': page.id, 'data-layout': page.layout, 'data-i': String(index) } },
    [ground, content, over],
  );
  function label(node: Element, slot: string, role = slot): void {
    node.setAttribute('data-text', page.id + '.' + slot);
    if (!node.hasAttribute('data-fit')) node.setAttribute('data-fit', role);
    if (!node.hasAttribute('data-part')) node.setAttribute('data-part', slot);
    fields.set(slot, node);
    fillLabel(node, page.text[slot]!);
  }
  function add(parent: Element, slot: string, type = 'p', role = slot): void {
    if (!Object.hasOwn(page.text, slot)) return;
    const child = el(type, { class: 'tx tx-' + role });
    label(child, slot, role);
    parent.append(child);
  }
  function mark(parent: Element): void {
    const graphic = media(html, logo, true);
    if (!graphic) return;
    graphic.classList.add('fr-mark');
    graphic.setAttribute('data-part', 'mark');
    parent.append(graphic);
  }
  const header = ['screen', 'points'].includes(page.layout) ? el('header', { class: 'fr-top' }) : content;
  if (header !== content) content.append(header);
  if (page.layout === 'title') mark(header);
  if (page.layout === 'end') {
    const brand = el('div', { class: 'e-brand', attrs: { 'data-part': 'brand' } });
    mark(brand);
    add(brand, 'wordmark', 'b');
    if (brand.childElementCount) content.append(brand);
  }
  if (!['quote', 'end'].includes(page.layout)) add(header, 'kicker');
  if (!['stat', 'quote'].includes(page.layout)) add(header, 'head', page.layout === 'title' ? 'h1' : 'h2');
  if (['title', 'statement', 'screen'].includes(page.layout)) add(header, 'sub');
  if (header !== content && !header.childElementCount) {
    header.remove();
    section.classList.add('is-wide');
  }
  switch (page.layout) {
    case 'points': {
      const items = el('ul', { class: 'pts', attrs: { 'data-part': 'points' } });
      for (let i = 1; i <= 4; i++) {
        if (!Object.hasOwn(page.text, 'item' + i)) continue;
        const words = el('div', { class: 'pt-tx' });
        add(words, 'item' + i, 'b', 'item');
        add(words, 'note' + i, 'span', 'itemnote');
        const number = el('i', { class: 'pt-n', text: String(i).padStart(2, '0'), attrs: { 'data-n': String(i) } });
        items.append(el('li', { class: 'pt', attrs: { 'data-part': 'point' + i } }, [number, words]));
      }
      content.append(items);
      break;
    }
    case 'stat': {
      const stat = el('div', { class: 'st', attrs: { 'data-part': 'stat' } });
      const details = el('div', { class: 'st-tx' });
      add(stat, 'value', 'div');
      add(details, 'before');
      add(details, 'label');
      stat.append(details);
      content.append(stat);
      add(content, 'note');
      break;
    }
    case 'quote': {
      const details = el('div');
      content.append(el('i', { class: 'q-mark', attrs: { 'data-part': 'qmark' } }));
      add(content, 'quote', 'blockquote');
      add(details, 'name', 'b');
      add(details, 'role', 'span');
      const icon = media(html, page.body);
      if (icon) {
        icon.classList.add('q-face');
        icon.setAttribute('data-part', 'face');
      }
      if (details.childElementCount) content.append(el('footer', { class: 'q-by', attrs: { 'data-part': 'by' } }, [icon, details]));
      break;
    }
    case 'end': {
      const action = el('div', { class: 'e-act' });
      add(action, 'cta', 'span');
      add(action, 'url', 'span');
      if (action.childElementCount) content.append(action);
      break;
    }
    case 'screen': {
      const bar = el('div', { class: 'app-bar' }, [el('i'), el('i'), el('i')]);
      add(bar, 'address', 'span');
      const body = el('div', { class: 'app-body', attrs: { 'data-part': 'body' } });
      const panel = el('div', { class: 'app', attrs: { 'data-part': 'pane' } }, [bar, body]);
      const wrap = el('div', { class: 'app-wrap', attrs: { 'data-part': 'window' } }, [panel]);
      content.append(wrap);
      const picture = media(html, page.body);
      if (picture) {
        if (picture instanceof HTMLImageElement) picture.classList.add('app-shot');
        body.append(picture);
        for (const field of picture.querySelectorAll('[data-text]')) {
          const key = field.getAttribute('data-text')!;
          if (Object.hasOwn(page.text, key) && !fields.has(key)) label(field, key, 'ui');
          else field.removeAttribute('data-text');
        }
        for (const pop of picture.querySelectorAll('[data-pop]')) wrap.append(pop);
      }
    }
  }
  for (const nested of [false, true]) {
    for (const node of content.querySelectorAll('[data-part]')) {
      if (Boolean(node.closest('.app-html,.fr-mark *,[data-pop]')) !== nested) continue;
      parts[node.getAttribute('data-part')!] ??= node;
    }
  }
  return { el: section, content, ground, over, fields, parts: { ...parts, ground, over }, spilt: false };
}

export function fitSheet(sheet: Sheet, index: number, book: CardBook): void {
  const { content, fields } = sheet;
  const page = book.frames[index]!;
  const measured = [...fields].map(([key, node]) => {
    const role = node.getAttribute('data-fit') ?? key;
    const fit = fitRules(book, role, page.layout);
    const style = (node as HTMLElement).style;
    style.removeProperty('font-size');
    const base = parseFloat(getComputedStyle(node).fontSize);
    const scale = book.id === 'editorial' && role === 'head' ? Number(book.values.size) / 100 : 1;
    const start = base * scale * (isFiniteNumber(fit.grow) ? Math.max(1, Math.min(3, fit.grow)) : 1);
    const min = Math.min(start, Math.max(isFiniteNumber(fit.min) ? fit.min : 16, base * (isFiniteNumber(fit.floor) ? fit.floor : 0.53)));
    return {
      element: node,
      style,
      start,
      min,
      lines: isFiniteNumber(fit.lines) ? fit.lines : role === 'value' ? 1 : role === 'head' ? 4 : 6,
    };
  });
  const tooLarge = () => content.scrollHeight > content.clientHeight + 2 || content.scrollWidth > content.clientWidth + 2;
  for (let step = 0; step <= 20; step++) {
    let adjust = false;
    for (const item of measured) {
      const size = Math.max(item.min, item.start * (1 - step * 0.05));
      item.style.fontSize = size + 'px';
      if (size > item.min) adjust = true;
    }
    const overflows = measured.some(({ element, lines }) => {
      const line = parseFloat(getComputedStyle(element).lineHeight);
      return element.scrollWidth > element.clientWidth + 2 || (line > 0 && element.clientHeight > line * lines + 2);
    });
    sheet.spilt = tooLarge() || overflows;
    if (!sheet.spilt || !adjust) break;
  }
  paper(book, sheet.ground, index);
  sheet.over.replaceChildren();
  decorate(book, index, sheet);
}
