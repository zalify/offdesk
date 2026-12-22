import type { ReportLoss } from './import-messages.ts';
import type { ZipArchive } from './zip-read.ts';

export function parseXml(text: string): Document {
  const parser = new DOMParser();
  return parser.parseFromString(text, 'application/xml');
}

export function localChildren(el: Element | Document, name?: string): Element[] {
  const out: Element[] = [];
  for (let child = el.firstElementChild; child; child = child.nextElementSibling) {
    if (!name || child.localName === name) out.push(child);
  }
  return out;
}

export function firstByLocal(el: Element | Document, name: string): Element | null {
  const all = el.getElementsByTagName('*');
  for (let i = 0; i < all.length; i++) {
    if (all[i]!.localName === name) return all[i]!;
  }
  return null;
}

export function allByLocal(el: Element | Document, name: string): Element[] {
  const out: Element[] = [];
  const all = el.getElementsByTagName('*');
  for (let i = 0; i < all.length; i++) {
    if (all[i]!.localName === name) out.push(all[i]!);
  }
  return out;
}

function resolveZipPath(baseDir: string, target: string): string {
  if (target.startsWith('/')) return target.slice(1);
  const parts = [...baseDir.split('/').filter(Boolean), ...target.split('/')];
  const out: string[] = [];
  for (const part of parts) {
    if (!part || part === '.') continue;
    if (part === '..') out.pop();
    else out.push(part);
  }
  return out.join('/');
}

function dirOf(path: string): string {
  const idx = path.lastIndexOf('/');
  return idx >= 0 ? path.slice(0, idx) : '';
}

export interface RelEntry {
  id: string;
  target: string;
  type: string;
  external: boolean;
}

export async function readRels(zip: ZipArchive, partPath: string, warn?: ReportLoss): Promise<Map<string, RelEntry>> {
  const dir = dirOf(partPath);
  const base = partPath.slice(dir ? dir.length + 1 : 0);
  const relsPath = dir ? `${dir}/_rels/${base}.rels` : `_rels/${base}.rels`;
  const text = await zip.readText(relsPath);
  const map = new Map<string, RelEntry>();
  if (!text) return map;
  const doc = parseXml(text);
  if (doc.documentElement.localName !== 'Relationships' || firstByLocal(doc, 'parsererror')) {
    warn?.('part');
    return map;
  }
  for (const rel of allByLocal(doc, 'Relationship')) {
    const id = rel.getAttribute('Id');
    const target = rel.getAttribute('Target');
    const type = rel.getAttribute('Type') ?? '';
    const external = rel.getAttribute('TargetMode') === 'External';
    if (!id || !target) warn?.('part');
    else {
      map.set(id, {
        id,
        target: external ? target : resolveZipPath(dir, target),
        type,
        external,
      });
    }
  }
  return map;
}
