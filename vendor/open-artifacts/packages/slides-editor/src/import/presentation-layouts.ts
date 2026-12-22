import type { ReportLoss } from './import-messages.ts';
import { LIMITS } from '@openartifactsai/slides-core';
import { firstByLocal, localChildren, parseXml, readRels, type RelEntry } from './presentation-xml.ts';
import type { ZipArchive } from './zip-read.ts';

export interface PresentationPart {
  doc: Document;
  rels: Map<string, RelEntry>;
}

export function relatedPart(part: PresentationPart, type: string): string | undefined {
  for (const rel of part.rels.values()) {
    if (!rel.external && rel.type.endsWith('/' + type)) return rel.target;
  }
  return undefined;
}

export function slideTemplates(zip: ZipArchive) {
  const cache = new Map<string, Promise<PresentationPart | null>>();
  const layoutPaths = new Set<string>();

  async function read(path: string): Promise<PresentationPart | null> {
    const text = await zip.readText(path);
    if (!text) return null;
    const doc = parseXml(text);
    if (!['sldMaster', 'sldLayout'].includes(doc.documentElement.localName)) return null;
    return { doc, rels: await readRels(zip, path) };
  }

  async function load(path: string | undefined, missing: ReportLoss) {
    if (!path) return null;
    if (!cache.has(path)) cache.set(path, read(path));
    const part = await cache.get(path);
    if (!part) missing('template');
    return part ?? null;
  }

  return {
    async forSlide(slide: PresentationPart, missing: ReportLoss) {
      const path = relatedPart(slide, 'slideLayout');
      if (path) layoutPaths.add(path);
      const layout = await load(path, missing);
      const master = await load(relatedPart(layout ?? slide, 'slideMaster'), missing);
      return { layout, master };
    },
    async all(presentation: PresentationPart, missing: ReportLoss) {
      const used = new Set(layoutPaths);
      for (const rel of presentation.rels.values()) {
        if (rel.external || !rel.type.endsWith('/slideMaster')) continue;
        const master = await load(rel.target, missing);
        if (!master) continue;
        for (const entry of master.rels.values()) {
          if (!entry.external && entry.type.endsWith('/slideLayout')) layoutPaths.add(entry.target);
        }
      }
      const layouts: Array<{ layout: PresentationPart; master: PresentationPart | null; name: string }> = [];
      for (const path of layoutPaths) {
        if (layouts.length >= LIMITS.layouts) {
          missing('layouts');
          break;
        }
        const layout = await load(path, missing);
        if (!layout) continue;
        if (!used.has(path) && (firstByLocal(layout.doc, 'pic') || firstByLocal(layout.doc, 't')?.textContent?.trim())) {
          missing('unused');
        }
        const master = await load(relatedPart(layout, 'slideMaster'), missing);
        const name = firstByLocal(layout.doc, 'cSld')?.getAttribute('name')?.trim()
          || layout.doc.documentElement.getAttribute('matchingName')?.trim()
          || layout.doc.documentElement.getAttribute('type') || String(layouts.length + 1);
        layouts.push({ layout, master, name: name.slice(0, 80) });
      }
      return layouts;
    },
  };
}

export function showMaster(part: PresentationPart | null): boolean {
  const show = part?.doc.documentElement.getAttribute('showMasterSp');
  return show !== 'false' && show !== '0';
}

export function placeholder(shape: Element): Element | null {
  const nonVisual = localChildren(shape).find(e => e.localName.startsWith('nv'));
  return nonVisual ? firstByLocal(nonVisual, 'ph') : null;
}

/** Slide placeholders refer to layout slots by index. Layouts inherit the master's type. */
export function placeholderDefaults(part: PresentationPart | null) {
  const tree = part && firstByLocal(part.doc, 'spTree');
  const byIndex = new Map<string, Element>();
  const byType = new Map<string, Element>();
  for (const shape of tree ? localChildren(tree) : []) {
    const ph = placeholder(shape);
    if (!ph) continue;
    byIndex.set(ph.getAttribute('idx') ?? '0', shape);
    byType.set(ph.getAttribute('type') ?? 'obj', shape);
  }
  return (slot: Element, master = false) => {
    const index = slot.getAttribute('idx') ?? '0';
    const type = slot.getAttribute('type') ?? 'obj';
    if (!master) return byIndex.get(index) ?? byType.get(type);
    const parent = type === 'ctrTitle' ? 'title' : ['subTitle', 'obj', 'chart', 'tbl', 'pic'].includes(type) ? 'body' : type;
    return byType.get(type) ?? byType.get(parent) ?? byIndex.get(index);
  };
}
