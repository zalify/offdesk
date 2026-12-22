/** Name rules shared by the Theme tab's reader, writer and memory. */

const LOWER_WORD = /^[a-z][-a-z\d]*$/;

/** A slot name in a `data-slots` mark or a sheet comment: a lower-case word, at most 32 characters. */
export const isSlotName = (name: string): boolean => name.length <= 32 && LOWER_WORD.test(name);

/** A mark key: a property name, optionally with one digit after a dot (`color`, `background.2`). */
export function isMarkKey(key: string): boolean {
  const dot = key.indexOf('.');
  const prop = dot < 0 ? key : key.slice(0, dot);
  if (prop.length > 32 || !/^[a-z][-a-z]*$/.test(prop)) return false;
  return dot < 0 || /^\.\d$/.test(key.slice(dot));
}

/** A family name that can be written without quoting rules: letters first, then letters, digits, spaces, `_` and `-`. */
export const isPlainFamily = (name: string): boolean => name.length <= 40 && /^[A-Za-z][-\w ]*$/.test(name);

const GENERIC_NAMES = new Set(['sans-serif', 'serif', 'monospace']);

/**
 * A stack entry that names no face of its own: a generic family or a system font. `loose` also counts any
 * `-apple…` and `blinkmac…` spelling.
 */
export function isGenericFace(name: string, loose = false): boolean {
  const lower = name.toLowerCase();
  if (GENERIC_NAMES.has(lower) || lower.startsWith('ui-') || lower.startsWith('system-ui')) return true;
  return loose ? lower.startsWith('-apple') || lower.startsWith('blinkmac') : lower.startsWith('-apple-system') || lower.startsWith('blinkmacsystemfont');
}

/** A remembered look: an installed system's key, optionally `/` and one of its theme ids. */
export function isLookId(id: string): boolean {
  const slash = id.indexOf('/');
  const key = slash < 0 ? id : id.slice(0, slash);
  if (key.length > 64 || !/^[\da-z][-\w]*$/.test(key) || /[A-Z]/.test(key)) return false;
  if (slash < 0) return true;
  const theme = id.slice(slash + 1);
  return theme.length <= 64 && /^[\dA-Za-z][-.\w]*$/.test(theme);
}
