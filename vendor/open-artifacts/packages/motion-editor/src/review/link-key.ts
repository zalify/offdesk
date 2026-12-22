/** ⌥⌘L on Apple, Ctrl+Alt+L elsewhere; never with both ⌘ and Ctrl. */
export function isMomentLinkKey(event: Pick<KeyboardEvent, 'altKey' | 'metaKey' | 'ctrlKey' | 'shiftKey' | 'code' | 'key'>): boolean {
  if (!event.altKey || event.shiftKey || event.metaKey === event.ctrlKey) return false;
  return event.code === 'KeyL' || event.key.toLowerCase() === 'l';
}
