/**
 * The words being typed on the paused picture. Whatever draws or reads the stage lifts them off first; they are laid
 * again once it has had its turn. A fault ends the typing, never the film.
 */

import type { TypingAsk } from '../../protocol.ts';
import { film } from '../film.ts';
import { say } from '../port.ts';
import { takeTurn } from '../render.ts';
import { stageParts } from '../stage.ts';
import { titleElement } from '../hand-titles/index.ts';
import { typedCopy } from '../retouch/copies.ts';
import { TypingLayer } from './layer.ts';

let layer: TypingLayer | null = null;
let key: number | null = null;
let layingAgain = false;

function lay(): void {
  try {
    const typed = layer?.lay() ?? null;
    if (typed !== null) say({ type: 'typed', typed });
  } catch {
    try {
      layer?.lift();
    } catch {
      // The next load puts the nodes right.
    }
    layer = null;
    if (key !== null) say({ type: 'typed', typed: { key, none: true } });
  }
}

/** Takes the typed words off for whatever draws or reads the stage now; they come back after its turn. */
export function untype(): void {
  if (layer === null) return;
  layer.lift();
  if (layingAgain) return;
  layingAgain = true;
  takeTurn(async () => {
    layingAgain = false;
    lay();
  });
}

/** What the page says is being typed (null: nothing any more). */
export function setTyping(ask: TypingAsk | null): void {
  takeTurn(async () => {
    if (ask === null) {
      layer?.end();
      layer = null;
      return;
    }
    const stage = stageParts()?.stage;
    if (!film.loaded || !stage) return;
    layer ??= new TypingLayer({ stage, title: titleElement, copy: typedCopy });
    key = ask.key;
    layer.set(ask);
    lay();
  });
}
