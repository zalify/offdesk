/**
 * The film's documents as the store keeps them, without the rest of the model: names and limits, the document shapes
 * and their checks, and the split of a large module into parts. For code outside the page that writes a film's
 * folder, such as the daemon's import of a source ZIP, so it carries none of the fonts' and palettes' data.
 */

export * from './json.ts';
export * from './limits.ts';
export * from './names.ts';
export * from './documents.ts';
export { fileInterval } from './local-footage.ts';
export * from './film/split.ts';
