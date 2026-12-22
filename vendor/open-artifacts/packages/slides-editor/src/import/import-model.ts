import type { DeckSize, Slide } from '@openartifactsai/slides-core';
import type { ImportMessage } from './import-messages.ts';

export function importedSlideId(mark: string, number: number): string {
  return `s-${mark.slice(0, 16)}-${number}`;
}

export interface ImportedAsset {
  /** Temporary placeholder token written into slide nodes, replaced after upload. */
  token: string;
  /** Original filename inside the archive. */
  name: string;
  /** MIME content type. */
  mime: string;
  /** Raw bytes. */
  bytes: Uint8Array;
  /** `sound` assets are written to `project/sound/`; others uploaded via `assets.upload`. */
  kind: 'image' | 'video' | 'sound';
}

export type ImportSummaryNote =
  | { key: ImportMessage; slides: number[] }
  | { key: 'substitution'; from: string; to: string; slides: number[] }
  | { key: 'comment'; slide: number; author: string; text: string };

export interface ImportedLayout {
  name: string;
  slide: Slide;
}

export interface ImportedDeck {
  layouts?: ImportedLayout[];
  title: string;
  size: DeckSize;
  slides: Slide[];
  assets: ImportedAsset[];
  notes: ImportSummaryNote[];
}

export class DeckImportError extends Error {
  readonly why: 'locked' | 'old' | 'empty' | 'big' | 'damaged' | 'other-file';
  constructor(why: DeckImportError['why'], message?: string) {
    super(message ?? why);
    this.why = why;
  }
}
