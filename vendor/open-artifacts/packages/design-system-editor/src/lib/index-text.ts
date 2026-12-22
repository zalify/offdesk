/**
 * The text of `design-system.json` for an index: two-space JSON with a final newline. A replacement character
 * (U+FFFD) is written as `\ufffd`, so the file still shows where text was lost when it was read.
 */
export function indexText(index: unknown): string {
  return `${JSON.stringify(index, null, 2)}\n`.replaceAll('\ufffd', '\\ufffd');
}
