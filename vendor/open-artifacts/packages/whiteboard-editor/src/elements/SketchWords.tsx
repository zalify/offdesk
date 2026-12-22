/**
 * The words of a screen sketch, written in the board's fonts over its
 * drawing and scaled with the element (inked as {@link sketchWordInk}
 * says); words a moved part covers are cut away where it lies.
 */

import { TEXT_SIZE_STYLES, type ColorScheme, type ImageElement, type SketchWord } from '@openartifactsai/whiteboard-core';
import { sketchWordClip, sketchWordInk, wordHaloShadow } from '../lib/screen-sketch.ts';
import type { ViewStyle } from './style.ts';

/** The style of one word as drawn at the sketch's own size. */
export function sketchWordStyle(word: SketchWord, style: string | undefined, scheme: ColorScheme): ViewStyle {
  const size = TEXT_SIZE_STYLES[word.size];
  const clip = sketchWordClip(word);
  const ink = sketchWordInk(word, style, scheme);
  return {
    left: word.x,
    top: word.y,
    ...(word.wrap !== undefined ? { width: word.wrap } : {}),
    whiteSpace: word.wrap === undefined ? 'nowrap' : 'normal',
    ...(word.center === true ? { textAlign: 'center' } : {}),
    fontSize: size.px,
    fontWeight: size.weight,
    fontFamily: size.px >= TEXT_SIZE_STYLES.large.px ? 'var(--wb-face-large)' : 'var(--wb-face)',
    ...(ink.color !== undefined ? { color: ink.color } : {}),
    ...(ink.halo !== undefined ? { textShadow: wordHaloShadow(ink.halo) } : {}),
    ...(clip !== undefined ? { clipPath: clip } : {}),
  };
}

export function SketchWords({ element, style, scheme }: { element: ImageElement; style: string | undefined; scheme: ColorScheme }) {
  const at = element.sketchAt;
  if (at === undefined || element.sketchWords === undefined) return null;
  return (
    <div
      className="wb-sketch-words"
      aria-hidden="true"
      style={{ width: at.w, height: at.h, transform: `scale(${element.w / at.w}, ${element.h / at.h})` }}
    >
      {element.sketchWords.map((word, index) => (
        <div key={index} className="wb-sketch-word" style={sketchWordStyle(word, style, scheme)}>
          {word.text}
        </div>
      ))}
    </div>
  );
}
