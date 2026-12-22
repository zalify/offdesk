/**
 * Keys that start typing on the picture: with a title or a layer with words picked, Enter types at the end of its
 * words and a letter types over all of them. While typing, a letter pressed with the focus lost goes back to the words.
 */

import { isComposingKey } from '@openartifactsai/ui';
import { flushSync } from 'react-dom';
import { findLayer } from '@openartifactsai/motion-stage';
import { filmSizeNow } from '../layers/layer-actions.ts';
import { directEditing } from '../layers/reader.ts';
import { selectRows, useLayers } from '../layers/store.ts';
import { allTitlesNow, useTitles } from '../titles/store.ts';
import { titleRect } from '../titles/title-rect.ts';
import { pickedPlace, pickedWord } from './picked-word.ts';
import { isWordTypingKey } from './text-store.ts';
import { startTitleTyping, startTyping, useTyping } from './typing.ts';

/** Where a key may start typing from: nothing in particular, or what stands for a thing on the picture. */
const PASSES_THROUGH = 'body, [data-picture-word], [data-title-handle], [data-layer-box] *, [data-laid-box] *';

/** A key that puts a letter in (a dead key or an input method's too). */
const typesALetter = (event: KeyboardEvent): boolean => (isWordTypingKey(event) && event.key.length === 1) || event.key === 'Dead' || event.key === 'Process' || event.keyCode === 229;

export function watchTypingKeys(view: Window = window): () => void {
  const onKey = (event: KeyboardEvent): void => {
    if (event.defaultPrevented || !directEditing()) return;
    const focus = view.document.activeElement ?? view.document.body;
    const letter = typesALetter(event);
    if (useTyping.getState().session !== null) {
      if (letter && focus.matches('body')) view.document.querySelector<HTMLTextAreaElement>('[data-type-on-picture] textarea')?.focus({ preventScroll: true });
      return;
    }
    if (isComposingKey(event) || !focus.matches(PASSES_THROUGH) || view.document.querySelector('[data-layer-box][data-live]') !== null) return;
    const plain = !event.metaKey && !event.ctrlKey && !event.altKey;
    const enter = event.key === 'Enter' && plain && !event.repeat;
    if (!enter && !letter) return;
    const from = enter ? 'end' : undefined;
    const titleId = useTitles.getState().picked;
    const title = titleId === null ? undefined : allTitlesNow().find((each) => each.id === titleId);
    const box = titleId === null ? undefined : useTitles.getState().boxes.get(titleId);
    let start: (() => void) | null = null;
    if (title !== undefined && box !== undefined) start = () => startTitleTyping(title, titleRect(title, box, filmSizeNow()), from);
    else {
      const { pickedId } = useLayers.getState();
      const row = pickedId === null ? null : findLayer(selectRows(useLayers.getState()) ?? [], pickedId);
      const word = row === null ? null : pickedWord(row, useTyping.getState().listed);
      if (row !== null && word !== null) start = () => startTyping(word, pickedPlace(word, row), from);
    }
    if (start === null) return;
    if (enter) event.preventDefault();
    event.stopImmediatePropagation();
    // The field takes the focus before the key lands, so a letter goes into it.
    flushSync(start);
  };
  view.addEventListener('keydown', onKey, true);
  return () => view.removeEventListener('keydown', onKey, true);
}
