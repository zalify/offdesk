/**
 * The words of the annotation tools and the numbered pins, and the short description of the marks the agent reads in
 * a comment's `detail`.
 *
 * {@link ANNOTATE_WORDS} is the list an editor's language files translate (each value is a key of its dictionary;
 * `{1}`, `{2}` are filled after translation). A language test that collects the kit's labels adds
 * `Object.values(ANNOTATE_WORDS)`, as it does for the video shrink words.
 */

import { cutToBytes } from '@openartifactsai/motion-core/ink';
import { uiText } from '../language.ts';
import { annotationColorName } from '@openartifactsai/runtime';
import type { AnnotationMark, AnnotationTarget } from './types.ts';

export const ANNOTATE_WORDS = {
  toolbar: 'Marking tools',
  tools: 'Drawing tools',
  tool: 'Marking tool',
  pick: 'Comment',
  pickDetail: 'Click something to comment on it, or drag across an area. Draw with the other tools to show what you mean.',
  /** The pick's tip where a drag with it comments on no area (`AnnotateSurface.areas` false). */
  pickDetailNoArea: 'Click something to comment on it. Draw with the other tools to show what you mean.',
  pen: 'Pen',
  shapes: 'Shapes',
  line: 'Line',
  arrow: 'Arrow',
  rect: 'Rectangle',
  ellipse: 'Ellipse',
  step: 'Step',
  text: 'Text',
  color: 'Ink color',
  width: 'Line width',
  red: 'Red',
  orange: 'Orange',
  blue: 'Blue',
  green: 'Green',
  black: 'Black',
  white: 'White',
  thin: 'Thin',
  medium: 'Medium',
  thick: 'Thick',
  extraThick: 'Extra thick',
  undo: 'Undo',
  redo: 'Redo',
  clear: 'Clear all',
  nothingToUndo: 'Nothing to undo yet',
  nothingToRedo: 'Nothing to redo yet',
  nothingToClear: 'Nothing to clear yet',
  write: 'Write comment',
  nothingToWrite: 'Draw something first',
  close: 'Close',
  more: 'More drawing actions',
  discardTitle: 'Discard your marks?',
  discardBody: 'You have marks that aren’t posted yet. Discarding removes them.',
  discardWordsTitle: 'Discard your comment?',
  discardWordsBody: 'You have words that aren’t posted yet. Discarding removes them.',
  discardBothTitle: 'Discard your marks and words?',
  discardBothBody: 'You have marks and words that aren’t posted yet. Discarding removes them all.',
  keepEditing: 'Keep editing',
  discard: 'Discard',
  layer: 'Drawing layer',
  textLabel: 'Text label',
  /** The composer's button that takes up the pen: the feature's verb, with its noun and count once there are marks. */
  addMarks: 'Add marks',
  markCount: 'Marks · {1}',
  capturing: 'Taking the picture…',
  captureFailed: 'Couldn’t take the picture of your marks.',
  tryAgain: 'Try again',
  postWithout: 'Post without picture',
  elsewhere: 'Finish or discard the comment you’re writing first.',
  pictureNote: 'The place may have changed. This is how it looked when the comment was posted.',
  pictureAlt: 'The marks as they were posted',
  deleted: 'Deleted {1}',
  noMarks: 'No marks to select',
  oneMarkToSelect: '1 mark to select',
  marksToSelect: '{1} marks to select',
  stepName: 'Step {1}',
  textName: 'Text “{1}”',
  drawing: 'Drawing',
  where: '{1}, {2}% to {3}% across, {4}% to {5}% down',
  pinOpen: 'Comment: {1} (#{2}, {3})',
  pinResolved: 'Comment: {1} (#{2}, {3}, resolved)',
  pinFresh: 'Comment: {1} (#{2}, {3}, new activity)',
  pinDraft: 'New comment',
} as const;

export type AnnotateWord = keyof typeof ANNOTATE_WORDS;

/** One of the words, translated, with `{1}`, `{2}`… filled in. */
export function annotateWord(key: AnnotateWord, ...values: (string | number)[]): string {
  const text = uiText(ANNOTATE_WORDS[key]);
  return values.length === 0 ? text : text.replace(/\{(\d+)\}/g, (all, i: string) => (values[Number(i) - 1] !== undefined ? String(values[Number(i) - 1]) : all));
}

/* -------------------------------------------------------------------------- */
/* The marks in words, for the agent                                           */
/* -------------------------------------------------------------------------- */

/** A mark's colour in words (`red`, … for the toolbar's colours), else its hex. */
export const colorName = annotationColorName;

/** At most this many bytes of words go before a comment's detail. */
export const WORDS_MOST_BYTES = 300;

/** A target in a few words: `“Title” (title-1)`, or its id. */
function named(target: AnnotationTarget | undefined): string | null {
  if (!target) return null;
  const label = target.label?.replace(/\s+/g, ' ').trim();
  return label ? `“${label.length > 30 ? `${label.slice(0, 29)}…` : label}” (${target.id})` : target.id;
}

/** One mark in words: `red box around “Title” (title-1)`. */
export function markWords(mark: AnnotationMark, targets: readonly AnnotationTarget[]): string {
  const color = colorName(mark.color);
  const thing = (i: number | undefined): string | null => (i === undefined ? null : named(targets[i]));
  const around = (mark.covers ?? []).map(thing).filter((t): t is string => t !== null);
  const aroundText = around.length ? ` around ${around.join(', ')}` : '';
  const ends = (): string => {
    const from = thing(mark.from);
    const to = thing(mark.to);
    return `${from ? ` from ${from}` : ''}${to ? ` to ${to}` : ''}`;
  };
  switch (mark.kind) {
    case 'freehand':
      return `${color} ${mark.reads === 'ring' ? 'ring' : mark.reads === 'box' ? 'drawn box' : mark.reads === 'arrow' ? 'drawn arrow' : mark.reads === 'cross' ? 'cross-out stroke' : mark.reads === 'scribble' ? 'scribble' : 'stroke'}${aroundText}${mark.reads === 'arrow' ? ends() : ''}`;
    case 'rect':
      return `${color} box${aroundText}`;
    case 'ellipse':
      return `${color} ellipse${aroundText}`;
    case 'line':
    case 'arrow':
      return `${color} ${mark.bend ? 'curved ' : ''}${mark.kind}${ends()}`;
    case 'step': {
      const near = thing(mark.near);
      return `${color} step ${mark.value}${near ? ` on ${near}` : ''}`;
    }
    case 'text': {
      const near = thing(mark.near);
      const text = mark.text.replace(/\s+/g, ' ').trim();
      return `${color} text “${text.length > 40 ? `${text.slice(0, 39)}…` : text}”${near ? ` by ${near}` : ''}`;
    }
  }
}

/** The marks in words, for a comment's `detail`: `marks: red box around …; orange arrow …`, at most 300 bytes. */
export function marksWords(marks: readonly AnnotationMark[], targets: readonly AnnotationTarget[] = []): string {
  if (marks.length === 0) return '';
  return cutToBytes(`marks: ${marks.map((mark) => markWords(mark, targets)).join('; ')}`, WORDS_MOST_BYTES);
}
