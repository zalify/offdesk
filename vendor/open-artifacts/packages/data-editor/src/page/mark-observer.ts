import { FIELD_ATTRIBUTE, ROW_ATTRIBUTE, WHERE_ATTRIBUTE, readSourceAddress, type SourceAddress } from '@openartifactsai/data-core';
import { EMPTY_VALUE_PATTERN, MAX_MARK_NUMBER_CHARACTERS } from './numbers.ts';
import { DERIVED_SOURCE_ATTRIBUTE, MARK_SOURCE_ATTRIBUTE, ROW_KEY_ATTRIBUTE, ROW_KEY_VALUES_ATTRIBUTE } from './sources.ts';

const marks = `[${MARK_SOURCE_ATTRIBUTE}]`;
const keyed = `table${marks}[${ROW_KEY_ATTRIBUTE}]`;
export const PLACEHOLDER_CLASS = 'dash-skeleton';

export function emptyReading(text: string): boolean {
  return text !== '' && EMPTY_VALUE_PATTERN.test(text);
}

/** Page scripts can fill or replace a reading between draws. Ignore changes to unmarked prose
 * and repeated labels that leave the value used by the source check unchanged. */
export function observeReadings(root: Element, whole: (address: SourceAddress) => boolean, invalidate: () => void) {
  const readings = new WeakMap<Element, string | boolean>();
  function signature(element: Element, text: string): string | boolean {
    if (whole(readSourceAddress(element))) return emptyReading(text);
    const label = text.replace(/\s+/g, ' ');
    return label.length <= MAX_MARK_NUMBER_CHARACTERS || emptyReading(label) ? label : true;
  }
  const hasReading = (node: Node): boolean => node instanceof Element && (node.matches(marks) || !!node.querySelector(marks));
  const changesReadings = (records: MutationRecord[]): boolean => {
    const visited = new Set<Element>();
    for (const record of records) {
      if (record.type === 'attributes') return true;
      if ([...record.removedNodes, ...record.addedNodes].some(hasReading)) return true;
      const start = record.target instanceof Element ? record.target : record.target.parentElement;
      if (start?.closest(keyed)) return true;
      for (let parent = start; parent && parent !== root && !visited.has(parent); parent = parent.parentElement) {
        visited.add(parent);
        if (!parent.matches(marks)) continue;
        if (parent.classList.contains(PLACEHOLDER_CLASS) ||
          readings.get(parent) !== signature(parent, (parent.textContent ?? '').trim())) return true;
      }
    }
    return false;
  };
  const observer = new MutationObserver((records) => {
    if (changesReadings(records)) invalidate();
  });
  observer.observe(root, {
    subtree: true, characterData: true, childList: true,
    attributeFilter: [MARK_SOURCE_ATTRIBUTE, FIELD_ATTRIBUTE, ROW_ATTRIBUTE, WHERE_ATTRIBUTE,
      ROW_KEY_ATTRIBUTE, ROW_KEY_VALUES_ATTRIBUTE, 'colspan', 'rowspan'],
  });
  return {
    remember(element: Element, text: string) {
      if (element.hasAttribute(DERIVED_SOURCE_ATTRIBUTE)) readings.delete(element);
      else readings.set(element, signature(element, text));
    },
    // Cell addresses written while checking a table are already accounted for in this pass.
    checked() { observer.takeRecords(); },
    dispose() { observer.disconnect(); },
  };
}
