import { useLayoutEffect, useState } from 'react';
import { FIELD_ATTRIBUTE, ROW_ATTRIBUTE, SOURCE_ATTRIBUTE, WHERE_ATTRIBUTE, type Dataset } from '@openartifactsai/data-core';
import { MAX_MARK_NUMBER_CHARACTERS } from '../page/numbers.ts';
import { usePageRuntime } from '../page/runtime.ts';

const address = [FIELD_ATTRIBUTE, ROW_ATTRIBUTE, WHERE_ATTRIBUTE];
const mark = `[${SOURCE_ATTRIBUTE}]` + address.map(name => `:not([${name}])`).join('');
type Examples = ReadonlyMap<string, string[]>;
const none: Examples = new Map();

/** A few renderings per scalar. Addressed cells and pages elsewhere in the editor don't represent this calculation. */
function renderedValues(root: Element, ids: Set<string>): Examples {
  const next = new Map<string, string[]>();
  for (const element of root.querySelectorAll(mark)) {
    const id = element.getAttribute(SOURCE_ATTRIBUTE)?.trim();
    if (!id || !ids.has(id)) continue;
    const list = next.get(id) ?? [];
    if (list.length >= 8) continue;
    const sample = element.textContent?.trim().replace(/\s+/g, ' ');
    if (!sample || sample.length > MAX_MARK_NUMBER_CHARACTERS || list.includes(sample)) continue;
    list.push(sample);
    next.set(id, list);
  }
  return next;
}

function equalExamples(a: Examples, b: Examples): boolean {
  if (a.size !== b.size) return false;
  for (const [id, samples] of a) {
    const other = b.get(id);
    if (!other || samples.length !== other.length || samples.some((text, i) => other[i] !== text)) return false;
  }
  return true;
}

/** Keep source previews in sync with formatting changes that don't change the actual result. */
export function useCalculationMarks(rows: readonly Dataset[]): Examples {
  const root = usePageRuntime(state => state.page?.root);
  const [values, set] = useState(none);
  const keys = rows.flatMap(({ id, source }) => source.kind === 'calc' &&
    (typeof source.result === 'number' || typeof source.result === 'string') ? [id] : []).join('\n');
  useLayoutEffect(() => {
    if (!root || !keys) return;
    const ids = new Set(keys.split('\n'));
    const update = () => {
      const next = renderedValues(root, ids);
      set(old => equalExamples(old, next) ? old : next);
    };
    const observer = new MutationObserver(update);
    observer.observe(root, { subtree: true, childList: true, characterData: true, attributeFilter: [SOURCE_ATTRIBUTE, ...address] });
    update();
    return () => observer.disconnect();
  }, [root, keys]);
  return root && keys ? values : none;
}
