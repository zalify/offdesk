import { create } from 'zustand';
import type { AddingCard } from './adding-card.ts';

export const useAddingCard = create<{ card: AddingCard | null }>()(() => ({ card: null }));

/** Marks the card of the video being added in the strip, for the add dialog to sit on. */
export const ADDING_CARD = '[data-adding-scene]';
