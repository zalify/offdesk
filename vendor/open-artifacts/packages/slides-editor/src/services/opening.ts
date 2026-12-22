/** A static first look while the rest of a large deck is still loading. */
import { create } from 'zustand';
import {
  DECK_PATH, DECK_STYLESHEET_PATH, parseDeckIndex, resolveOrder, slideIdFromPath, slidePath, type Slide,
} from '@openartifactsai/slides-core';
import type { FileListing } from '@openartifactsai/runtime';
import { configureDeck, deckFaces, readSlide } from '../state/deck.ts';
import { initialSlide } from './location.ts';

export const useOpening = create<{ preview: Slide | null }>(() => ({ preview: null }));

/** Only files confirmed by the ordinary host listing may appear, never an unverified preload. */
export function openingPreview() {
  let files: FileListing = {};
  let ids: string[] = [];
  let stopped = false;
  const text = new Map<string, string>();
  const stop = () => {
    stopped = true;
    text.clear();
  };
  function update() {
    const raw = text.get(DECK_PATH);
    if (!raw || (files[DECK_STYLESHEET_PATH] && !text.has(DECK_STYLESHEET_PATH))) return;
    const { index, error } = parseDeckIndex(raw);
    if (error) return stop();
    const id = initialSlide(resolveOrder(index.order, ids));
    if (!id) return stop();
    const content = text.get(slidePath(id));
    if (content === undefined) return;
    configureDeck(index, text.get(DECK_STYLESHEET_PATH), ids);
    const entry = readSlide(id, content, deckFaces(index));
    if (!entry.held) useOpening.setState({ preview: entry.slide });
    stop();
  }
  return {
    listing(next: FileListing) {
      if (stopped) return;
      files = next;
      ids = Object.keys(files).map(slideIdFromPath).filter((v): v is string => !!v);
      if (!files[DECK_PATH] || ids.length === 0) stop();
    },
    file(path: string, value: string) {
      if (stopped) return;
      text.set(path, value);
      try { update(); } catch { stop(); }
    },
    close() {
      stop();
      useOpening.setState({ preview: null });
    },
  };
}
