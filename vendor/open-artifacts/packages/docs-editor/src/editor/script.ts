import type { Node as PMNode } from 'prosemirror-model';

/** Han, kana and Hangul: scripts whose characters fill the whole em square. */
const SQUARE = /[぀-ヿ㐀-䶿一-鿿豈-﫿가-힯]/gu;
const LATIN = /[A-Za-z]/g;
/** How much of the text is read: enough to tell, little enough for every keystroke. */
const SAMPLE = 4000;

const known = new WeakMap<PMNode, boolean>();

/**
 * Whether a doc is written mostly in Chinese, Japanese or Korean, from its first 4000 characters: at least one such
 * character for every two Latin letters (a word of English takes about as much room as two or three of them). Pure.
 */
export function squareScript(doc: PMNode): boolean {
  const cached = known.get(doc);
  if (cached !== undefined) return cached;
  let text = '';
  doc.descendants(node => {
    if (text.length >= SAMPLE) return false;
    if (node.isText) text += node.text;
    return true;
  });
  const square = text.match(SQUARE)?.length ?? 0;
  const latin = text.match(LATIN)?.length ?? 0;
  const result = square > 0 && square * 2 >= latin;
  known.set(doc, result);
  return result;
}

/** The text's own attributes that follow its words: `data-script="cjk"` when it is mostly CJK (text.css sets it looser). */
export const scriptAttributes = (doc: PMNode): Record<string, string> => (squareScript(doc) ? { 'data-script': 'cjk' } : {});
