import { parseDcDocument } from '@openartifactsai/dc';
import { cleanNoteCss } from '@openartifactsai/design-core';
import { type ClipboardPayload, payloadFromHtml } from './clipboard-data.ts';
import { newBoardSource } from './frame.ts';
import { sanitizeHtml } from './sanitize.ts';

/** Older copies have no tab stamp. Ask about their artboards just as for an external application. */
export function systemPayload(html: string) {
  const payload = payloadFromHtml(html);
  if (payload?.kind === 'objects' && payload.boards.length && !payload.transfer?.tab) payload.externalCode = true;
  return payload;
}

/** Rebuild editable artboards from ordinary markup. Take neither the sender's logic nor its imports. */
export function staticBoards(copy: Extract<ClipboardPayload, { kind: 'objects' }>) {
  const boards = copy.boards.map(board => {
    const { entry, source, path } = board;
    const markup = parseDcDocument(source).template?.text ?? source;
    const content = sanitizeHtml(markup);
    const title = entry.title || path.replace(/\.dc\.html$/, '');
    const placement = { ...entry };
    delete placement.is_interactive;
    return { ...board, entry: placement, source: newBoardSource({ title, content, width: entry.w, height: entry.h }) };
  });
  const notes = copy.notes.map(note => {
    const { live: _live, css, ...rest } = note;
    const allowed = cleanNoteCss(css);
    return allowed ? { ...rest, css: allowed } : rest;
  });
  return { ...copy, boards, notes };
}
