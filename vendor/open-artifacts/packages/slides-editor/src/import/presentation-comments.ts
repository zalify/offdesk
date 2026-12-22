import type { ImportSummaryNote } from './import-model.ts';
import { allByLocal, firstByLocal, parseXml, type RelEntry } from './presentation-xml.ts';
import type { ZipArchive } from './zip-read.ts';

type PartLinks = ReadonlyMap<string, RelEntry>;

/** Show review text in Details without adding it to slides, notes or discussion threads. */
export function presentationComments(zip: ZipArchive, links: PartLinks) {
  const authors = new Map<string, string>();
  const previews: ImportSummaryNote[] = [];
  let loaded = false;
  let remaining = 64 * 1024;

  async function read(link: RelEntry): Promise<Document | null> {
    if (link.external) return null;
    const data = await zip.readText(link.target).catch(() => null);
    const doc = data ? parseXml(data) : null;
    return doc && !firstByLocal(doc, 'parsererror') ? doc : null;
  }

  async function loadNames(): Promise<void> {
    for (const link of links.values()) {
      if (!/\/(commentAuthors|authors)$/i.test(link.type)) continue;
      const doc = await read(link);
      if (!doc) continue;
      for (const author of [...allByLocal(doc, 'cmAuthor'), ...allByLocal(doc, 'author')]) {
        const id = author.getAttribute('id');
        if (id) authors.set(id, (author.getAttribute('name') ?? '').trim().slice(0, 120));
      }
    }
  }

  async function collect(rels: PartLinks, slide: number): Promise<boolean> {
    let found = false;
    for (const link of rels.values()) {
      if (!/\/comments?$/i.test(link.type)) continue;
      found = true;
      if (remaining <= 0 || link.external) continue;
      if (!loaded) {
        await loadNames();
        loaded = true;
      }
      const doc = await read(link);
      if (!doc) continue;
      for (const item of [...allByLocal(doc, 'cm'), ...allByLocal(doc, 'reply')]) {
        const author = authors.get(item.getAttribute('authorId') ?? '') ?? '';
        const body = firstByLocal(item, 'txBody');
        const raw = body ? allByLocal(body, 'p').map(p => allByLocal(p, 't').map(t => t.textContent).join('')).join('\n')
          : firstByLocal(item, 'text')?.textContent;
        const message = raw?.trim();
        if (!message) continue;
        const text = message.length > remaining ? message.slice(0, remaining) + '\u2026' : message;
        previews.push({ key: 'comment', slide, author, text });
        remaining -= text.length + author.length + 16;
        if (remaining <= 0) break;
      }
    }
    return found;
  }

  return { collect, previews };
}
